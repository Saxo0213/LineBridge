// 來源：D:\LINEJS\apps\desktop\src\main\connected-facade.ts runDirectMonitor（約第 3293–3405 行）、resumeExternalMonitorOnStartup（約第 3649–3727 行）、
//   resumeExternalMonitor／facade 的 recordExternalMonitorDiagnostic 包裝（約第 610–680 行）；runLifecycle 來源：D:\LINEJS\apps\desktop\src\main\services\line-service.ts（約第 1841–1846 行，無 signal 版本）
// （照搬；刪除：accountId／ownMid 帳號查詢與 line_accounts／line_account_sources 選取 SQL（改由呼叫端傳入已選的來源）、
//   modeRevision 與 fence.expectedModeRevision 檢查（mode_revision 已切除）、requestMonitorDispatch（Agent 回執）、todoJudge.kick（todo）、
//   queueNewExternalAttachments／queueBridgeIdentityProof（download bridge）、options.audit（LineBridge 沒有 audit 服務）、track／inFlight（改為 owner.task）；
//   改成 hook：collectNewExternalAttachmentsLocally、sweepRecoveredExternalAttachments（T2.4）、clearMonitorRetry／monitorRetryDelayMs 重設／scheduleMonitorRetry（T2.5）、
//   options.publish、publishSnapshot（進度改為 onProgress callback）；
//   LineBridge：ExternalInitialImportState 沒有 sourceIdentityDigest，比對改用呼叫端保存的 sourceIdentityDigest，見「LineBridge：」註解；
//   新增 onPollComplete hook（T4.3：每一輪讀完最後一頁時通知，不改變監控邏輯））
// ensureOfficialSnapshotImporter 來源：同檔約第 621–642 行（照搬；options.audit 改為 logger 只記原因碼）
/* eslint-disable @typescript-eslint/no-non-null-assertion -- 照搬 LINEJS 原文，保留其非空斷言 */
import { randomUUID } from 'node:crypto';
import type { ExternalChangedMessage, ExternalDirectPollInput, ExternalDirectPollResult, ExternalMonitorStore } from '../db/index.js';
import type { Logger } from '../logger.js';
import { classifyExternalMonitorFailure, clearExternalMonitorDiagnostic, ExternalMonitorDiagnosticFailure, externalMonitorBootstrapReason, externalMonitorDatabaseFailure,
  externalMonitorFailureDetail, externalMonitorProgressMessage, recordExternalMonitorDiagnostic as persistExternalMonitorDiagnostic,
  safeErrorCode, type ExternalMonitorDiagnosticProducer, type ExternalMonitorFailureDetail, type ExternalMonitorFailurePhase } from './external-monitor-diagnostics.js';
import { importCursor, sameJsonValue, toExternalObservation } from './normalize.js';
import type { DirectMonitorPage, ImportCursor } from './protocol.js';
import type { OfficialSnapshotImporter } from './runtime-importer.js';

/** 來源：@line-agent/contracts LineAccountSummary['externalImportProgress']（D:\LINEJS\packages\contracts\src\ipc.ts 約第 401–408 行）。 */
export type ExternalImportProgress = {
  stage: 'checking_source' | 'closing_line_window' | 'copying_snapshot' | 'counting_rows' | 'importing_history' | 'syncing' | 'monitoring' | 'complete' | 'failed';
  copiedBytes: string | null;
  totalBytes: string | null;
  committedRows: string;
  eligibleRows: string | null;
  message: string | null;
};

/**
 * LineBridge：LINEJS 從 line_accounts／line_account_sources 讀出的已選來源（selected_source_id、generation、identity_digest、own_mid）。
 * 一台機器只有一個帳號，這些值由呼叫端保存（F2：owner MID 存在 meta）。
 */
export type ExternalSourceSelection = {
  ownMid: string;
  sourceId: string;
  generation: number;
  sourceIdentityDigest: string;
};

/**
 * 〔補強〕初次匯入直接讀 LINE 的資料庫（不拷貝快照）。reader 回報來源識別值時呼叫 bind：
 * 綁定來源、建立或讀回 checkpoint，回傳要接著讀的 cursor 與已寫入筆數。
 */
export type DirectInitialImport = {
  bind(sourceIdentityDigest: string, signal: AbortSignal): Promise<DirectImportBinding> | DirectImportBinding;
};
export type DirectImportBinding = {
  sourceId: string;
  generation: number;
  checkpoint: Record<string, unknown>;
  committedCount: string;
  /** 初次匯入已完成：照平常的同步執行。 */
  complete: boolean;
};

/** T2.5：LINEJS facade 的 clearMonitorRetry、monitorRetryDelayMs 重設、scheduleMonitorRetry 呼叫點。 */
export interface ExternalMonitorRetryHooks {
  clear(): void;
  /** LINEJS：每頁 commit 成功後 `monitorRetryDelayMs = MONITOR_RETRY_INITIAL_MS`。 */
  resetDelay(): void;
  schedule(code: string | null | undefined): void;
}

/** T2.4：LINEJS facade 在 page commit 之後呼叫的附件收集。錯誤不得影響監控。 */
export interface ExternalAttachmentHooks {
  /** LINEJS collectNewExternalAttachmentsLocally：第一輪完成後、這次 commit 改變的訊息。 */
  collectNewExternalAttachmentsLocally(changed: readonly ExternalChangedMessage[]): Promise<void>;
  /** LINEJS sweepRecoveredExternalAttachments：每次監控執行、第一輪完成時一次。 */
  sweepRecoveredExternalAttachments(signal: AbortSignal): Promise<void>;
}

export interface ExternalMonitorRuntimeOptions {
  /** LineBridge：只依賴 db 模組的契約（ExternalMonitorStore），由 src/main/index.ts 傳入實作。 */
  externalMonitor: ExternalMonitorStore;
  /** LINEJS ConnectedFacadeOptions.officialSnapshotImporter：啟動時建立成功的 importer。 */
  officialSnapshotImporter?: OfficialSnapshotImporter;
  /** Reason code of a failed reader bootstrap. Used only when `officialSnapshotImporter` is missing. */
  officialSnapshotImporterFailure?: ExternalMonitorFailureDetail;
  /** Creates the importer again when the bootstrap failed. The runtime calls it at most once for each start. */
  createOfficialSnapshotImporter?: () => Promise<OfficialSnapshotImporter>;
  externalMonitorDiagnosticPath?: string;
  /** LINEJS externalImportProgress.set + publishSnapshot。 */
  onProgress?(progress: ExternalImportProgress): void;
  /** LINEJS options.publish({ type: 'externalMonitorRoundComplete' })：一輪結束且有資料變動。 */
  onRoundComplete?(): void;
  /** LineBridge（T4.3，F6「最後一次 poll 的時間」）：每一輪監控讀完最後一頁時呼叫，不管有沒有資料變動。 */
  onPollComplete?(): void;
  attachments?: ExternalAttachmentHooks;
  retry?: ExternalMonitorRetryHooks;
  /**
   * LineBridge（取代 LINEJS options.audit.failure）：每次記錄診斷時同步呼叫，在 retry.schedule 之前。
   * T2.5 supervisor 用 detail 判斷官方 LINE 沒有執行或 schema 變更。
   */
  onDiagnostic?(diagnostic: { stage: string; code: string; detail: string | null; phase: string | null }): void;
  logger?: Logger;
}

export type ExternalMonitorRuntime = ReturnType<typeof createExternalMonitorRuntime>;

/** Facade 狀態與 runDirectMonitor／resumeExternalMonitorOnStartup。初次匯入（beginExternalImport）在 initial-import.ts。 */
export function createExternalMonitorRuntime(options: ExternalMonitorRuntimeOptions) {
  const externalMonitor = options.externalMonitor;
  const state = {
    closing: false,
    externalImportOwner: null as { abort: AbortController; task?: Promise<unknown> } | null,
    externalImportProgress: null as ExternalImportProgress | null,
    pendingMonitorRefresh: null as { sourceId: string; generation: number; pending: boolean } | null,
  };
  /**
   * The official snapshot importer. A failed bootstrap does not stay for the whole app run: when it is missing at the time of a
   * start, `ensureOfficialSnapshotImporter` calls the factory once for that start. A success is kept for later calls.
   */
  let officialImporter = options.officialSnapshotImporter;
  let officialImporterFailure = options.officialSnapshotImporterFailure;
  let officialImporterCreation: Promise<OfficialSnapshotImporter | undefined> | undefined;
  function ensureOfficialSnapshotImporter(): Promise<OfficialSnapshotImporter | undefined> {
    if (officialImporter || !options.createOfficialSnapshotImporter) return Promise.resolve(officialImporter);
    const create = options.createOfficialSnapshotImporter;
    officialImporterCreation ??= create().then((created) => { officialImporter = created; officialImporterFailure = undefined; return created; },
      (error: unknown) => {
        officialImporterFailure = externalMonitorBootstrapReason(error);
        // LineBridge：LINEJS 寫 options.audit（切除），改寫 logger，只記原因碼。
        options.logger?.warn('native-reader', 'bootstrap failed', { reason: officialImporterFailure ?? null });
        return undefined;
      }).finally(() => { officialImporterCreation = undefined; });
    return officialImporterCreation;
  }
  let lifecycleTail: Promise<unknown> = Promise.resolve();
  function runLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    const result = lifecycleTail.then(operation);
    lifecycleTail = result.catch(() => undefined);
    return result;
  }
  function setExternalImportProgress(progress: ExternalImportProgress): void {
    state.externalImportProgress = progress;
    options.onProgress?.(progress);
  }
  async function recordExternalMonitorDiagnostic(errorCode: string | undefined,
    ...args: Parameters<typeof persistExternalMonitorDiagnostic>): Promise<void> {
    // LineBridge：LINEJS 先寫 options.audit（切除），再寫本機診斷檔。audit 改成 logger，只記錄代碼
    // （ARCHITECTURE〈錯誤代碼〉：保留元件代碼與下層原因碼）。
    const [, stage, code, detail, phase, producer] = args;
    options.logger?.warn('external-monitor', 'diagnostic', { stage, code, detail: detail ?? null, phase: phase ?? null,
      producer: producer ?? null, errorCode: errorCode ?? null });
    try { options.onDiagnostic?.({ stage, code, detail: detail ?? null, phase: phase ?? null }); } catch { /* 通知失敗不影響監控 */ }
    await persistExternalMonitorDiagnostic(args[0], args[1], args[2], args[3], args[4], args[5]);
  }

  async function runDirectMonitor(input: {
    ownMid: string; signal: AbortSignal;
    setProgress(progress: ExternalImportProgress): void;
  } & ({ sourceId: string; generation: number; sourceIdentityDigest: string; checkpoint: Record<string, unknown> }
    | { initialImport: DirectInitialImport })): Promise<void> {
    const importer = (await ensureOfficialSnapshotImporter())?.readOfficialMonitor;
    // 〔補強〕初次匯入直接讀：來源在 reader 回報識別值時才綁定；第一輪讀到最後一頁就標記初次匯入完成。
    const initialImport = 'initialImport' in input ? input.initialImport : null;
    let source: { sourceId: string; generation: number; sourceIdentityDigest: string } | null = 'initialImport' in input ? null
      : { sourceId: input.sourceId, generation: input.generation, sourceIdentityDigest: input.sourceIdentityDigest };
    let importing = initialImport !== null;
    let committedRows = '0';
    let eligibleRows: string | null = null;
    const progress = (): ExternalImportProgress => ({ stage: importing ? 'importing_history' : 'monitoring', copiedBytes: null, totalBytes: null,
      committedRows, eligibleRows, message: null });
    let readerReady = false;
    let diagnosticPhase: ExternalMonitorFailurePhase = 'facade_checkpoint_fence';
    let readinessDiagnosticClear: Promise<void> | undefined;
    const repository = async <T>(operation: () => T | Promise<T>): Promise<T> => {
      try { return await operation(); } catch (error) {
        const failure = externalMonitorDatabaseFailure(error, readerReady ? 'runtime' : 'startup');
        throw new ExternalMonitorDiagnosticFailure(failure.code, failure.stage, failure.detail, diagnosticPhase, failure.errorCode);
      }
    };
    if (!importer) throw new ExternalMonitorDiagnosticFailure('external_monitor_reader_startup_failed', 'startup',
      officialImporterFailure, 'reader_resource_verification');
    const committer: Pick<ExternalMonitorStore, 'commitDirectPoll'> = externalMonitor;
    let checkpoint: Record<string, unknown> = 'initialImport' in input ? {} : input.checkpoint;
    // The first complete native polling round establishes the monitor high-water mark.
    // Pages within that round remain archive-only, even when the reader paginates.
    let firstMonitorRoundComplete = false;
    if (source) {
      const known = source;
      const initialState = await repository(() => externalMonitor.getInitialImportState({ sourceId: known.sourceId,
        generation: known.generation, signal: input.signal }));
      // LineBridge：checkpoint 沒有 sourceIdentityDigest；來源身分由呼叫端保存的 input.sourceIdentityDigest 交給 reader 驗證。
      if (!initialState?.initialImportComplete) {
        throw new ExternalMonitorDiagnosticFailure('external_monitor_checkpoint_changed', 'startup', undefined, 'facade_checkpoint_fence');
      }
      committedRows = initialState.committedCount;
      eligibleRows = initialState.eligibleCount;
    }
    input.setProgress(progress());
    const selectMonitorRefresh = (selected: { sourceId: string; generation: number }) => {
      if (!state.pendingMonitorRefresh
        || state.pendingMonitorRefresh.sourceId !== selected.sourceId || state.pendingMonitorRefresh.generation !== selected.generation) {
        state.pendingMonitorRefresh = { sourceId: selected.sourceId, generation: selected.generation, pending: false };
      }
      return state.pendingMonitorRefresh;
    };
    // 〔補強〕初次匯入時來源綁定後才選（見 onSourceIdentity）。
    let pendingMonitorRefresh = source ? selectMonitorRefresh(source) : { sourceId: '', generation: 0, pending: false };
    try { await importer({
      expectedMid: input.ownMid, sourceIdentityDigest: source?.sourceIdentityDigest ?? null,
      cursor: importCursor(checkpoint) as ImportCursor | null, signal: input.signal,
      ...(initialImport ? { onSourceIdentity: async (sourceIdentityDigest: string, callbackSignal?: AbortSignal) => {
        const bound = await initialImport.bind(sourceIdentityDigest, callbackSignal ?? input.signal);
        source = { sourceId: bound.sourceId, generation: bound.generation, sourceIdentityDigest };
        pendingMonitorRefresh = selectMonitorRefresh(source);
        checkpoint = bound.checkpoint;
        committedRows = bound.committedCount;
        importing = !bound.complete;
        input.setProgress(progress());
        return importCursor(checkpoint) as ImportCursor | null;
      } } : {}),
      onPhase: (phase) => { diagnosticPhase = phase; },
      onReady: () => {
        if (input.signal.aborted) return;
        readerReady = true;
        readinessDiagnosticClear = clearExternalMonitorDiagnostic(options.externalMonitorDiagnosticPath);
      },
      onProgress: () => {
        input.setProgress(progress());
      },
      onDirectoryPage: async (page, callbackSignal) => {
        diagnosticPhase = 'directory_callback_ack';
        const signal = callbackSignal ?? input.signal;
        if (signal.aborted) throw new Error('Direct LINE monitoring cancelled.');
        if (!source) throw new Error('Direct LINE source page arrived before source binding.');
        const bound = source;
        const stored = await repository(() => externalMonitor.storeNativeDirectoryPage({ sourceId: bound.sourceId,
          generation: bound.generation, rows: page.rows, signal }));
        // A changed name must reach the open window even when no message arrives.
        if (stored.contactsChanged > 0 || stored.conversationsChanged > 0) pendingMonitorRefresh.pending = true;
      },
      onPage: async (page, callbackSignal) => {
        diagnosticPhase = 'first_poll_callback_ack';
        const signal = callbackSignal ?? input.signal;
        if (signal.aborted) throw new Error('Direct LINE monitoring cancelled.');
        if (page.rows.length > 100 || page.tailRows.length > 100 || (page.rows.length > 0 && !page.lastCursor)) {
          throw new Error('Direct LINE source page is malformed.');
        }
        if (!source) throw new Error('Direct LINE source page arrived before source binding.');
        const bound = source;
        const fence = await repository(() => externalMonitor.readBatchFence({ sourceId: bound.sourceId,
          generation: bound.generation, signal }));
        if (!sameJsonValue(fence.expectedCheckpoint, checkpoint)) {
          throw new Error('Direct LINE source checkpoint or authority changed.');
        }
        if (signal.aborted) throw new Error('Direct LINE monitoring cancelled.');
        // Count-only diagnostic, sent by the bridge once per state change (reason code only, never ids or content).
        // LineBridge：LINEJS 寫 options.audit（切除），改寫 logger。
        if (page.fingerprintStatus !== undefined && page.fingerprintStatus !== 'ok') {
          options.logger?.warn('native-reader', 'fingerprint unsupported', { detail: `fingerprint_${page.fingerprintStatus}` });
        }
        const poll = directPollInput({ sourceId: bound.sourceId, generation: bound.generation,
          expectedCheckpoint: fence.expectedCheckpoint, checkpoint, batchId: `direct-${randomUUID()}`, page, signal });
        const dispatchEligible = firstMonitorRoundComplete;
        const committed: ExternalDirectPollResult = await repository(() => committer.commitDirectPoll(poll));
        options.retry?.resetDelay();
        // Only after the first full round (not the backlog) and only for rows that this commit changed.
        if (dispatchEligible && !committed.replayed) {
          if (options.attachments) void options.attachments.collectNewExternalAttachmentsLocally(committed.changedMessages).catch(() => undefined);
        }
        // The repository commits this cursor atomically with the page. Advance
        // the local predecessor only after that transaction resolves.
        checkpoint = poll.cursor;
        if (!committed.replayed) committedRows = (BigInt(committedRows) + BigInt(committed.projected)).toString();
        if (importing) {
          // 〔補強〕初次匯入的第一輪讀到最後一頁：標記完成，之後是平常的同步。
          if (!page.hasMore) {
            await repository(() => externalMonitor.completeDirectInitialImport({ sourceId: bound.sourceId,
              generation: bound.generation, expectedCheckpoint: checkpoint, signal }));
            importing = false;
          }
          input.setProgress(progress());
        }
        if (!page.hasMore) {
          // One time for each monitor run: the backlog of the first round gets its verification now.
          if (!firstMonitorRoundComplete && options.attachments) void options.attachments.sweepRecoveredExternalAttachments(input.signal).catch(() => undefined);
          firstMonitorRoundComplete = true;
        }
        if (!committed.replayed && committed.changedMessages.length > 0) pendingMonitorRefresh.pending = true;
        if (!committed.replayed && committed.unreadChanged > 0) pendingMonitorRefresh.pending = true;
        if (!page.hasMore && pendingMonitorRefresh.pending) {
          options.onRoundComplete?.();
          pendingMonitorRefresh.pending = false;
        }
        // LineBridge（T4.3）：通知失敗不影響監控。
        if (!page.hasMore) { try { options.onPollComplete?.(); } catch { /* advisory */ } }
        return importCursor(checkpoint);
      },
    }); } catch (error) {
      await readinessDiagnosticClear;
      const stage = readerReady ? 'runtime' : 'startup';
      const phase = error instanceof ExternalMonitorDiagnosticFailure && error.phase ? error.phase : diagnosticPhase;
      throw new ExternalMonitorDiagnosticFailure(classifyExternalMonitorFailure(error, stage), stage, externalMonitorFailureDetail(error), phase,
        error instanceof ExternalMonitorDiagnosticFailure ? error.errorCode : safeErrorCode(error));
    }
  }

  /** Shared by the startup resume and the retry timer. A failure schedules the next retry. */
  function resumeExternalMonitor(selected: ExternalSourceSelection | null, producer: ExternalMonitorDiagnosticProducer): Promise<void> {
    return resumeExternalMonitorOnStartup(selected, producer)
      .catch((error: unknown) => {
        const stage = error instanceof ExternalMonitorDiagnosticFailure ? error.stage : 'startup';
        const code = classifyExternalMonitorFailure(error, stage);
        void recordExternalMonitorDiagnostic(error instanceof ExternalMonitorDiagnosticFailure ? error.errorCode : safeErrorCode(error),
          options.externalMonitorDiagnosticPath, stage, code, externalMonitorFailureDetail(error),
          error instanceof ExternalMonitorDiagnosticFailure ? error.phase : 'facade_startup_selection', producer);
        options.logger?.warn('external-monitor', producer === 'auto_retry' ? 'retry failed' : 'startup resume failed', { code });
        options.retry?.schedule(code);
      });
  }

  async function resumeExternalMonitorOnStartup(selected: ExternalSourceSelection | null,
    producer: ExternalMonitorDiagnosticProducer = 'startup_resume'): Promise<void> {
    if (!officialImporter?.readOfficialMonitor) return;
    await runLifecycle(async () => {
    if (state.closing || state.externalImportOwner) return;
    // LineBridge：LINEJS 在這裡用 SQL 選出唯一的 PRIMARY_ADMIN 帳號與其已選來源；改由呼叫端傳入 selected。
    if (!selected) return;
    const candidate = selected;
    const generation = Number(candidate.generation);
    if (!Number.isSafeInteger(generation) || generation < 1) return;
    let initialState: ReturnType<ExternalMonitorStore['getInitialImportState']>;
    try {
      initialState = externalMonitor.getInitialImportState({ sourceId: candidate.sourceId, generation });
    } catch (error) {
      const diagnostic = externalMonitorDatabaseFailure(error, 'startup');
      await recordExternalMonitorDiagnostic(diagnostic.errorCode, options.externalMonitorDiagnosticPath, diagnostic.stage, diagnostic.code,
        undefined, 'facade_checkpoint_fence', producer);
      setExternalImportProgress({ stage: 'failed', copiedBytes: null, totalBytes: null,
        committedRows: '0', eligibleRows: null, message: diagnostic.code });
      options.retry?.schedule(diagnostic.code);
      return;
    }
    // LineBridge：checkpoint 沒有 sourceIdentityDigest，只檢查初次匯入已完成。
    if (state.closing || state.externalImportOwner || !initialState?.initialImportComplete) return;
    const resumedState = initialState;
    const abort = new AbortController();
    const owner: { abort: AbortController; task?: Promise<unknown> } = { abort };
    state.externalImportOwner = owner;
    const setProgress = (progress: ExternalImportProgress) => {
      setExternalImportProgress(progress);
    };
    setProgress({ stage: 'monitoring', copiedBytes: null, totalBytes: null,
      committedRows: resumedState.committedCount, eligibleRows: resumedState.eligibleCount, message: null });
    const task = (async () => {
      try {
        let fence: ReturnType<ExternalMonitorStore['readBatchFence']>;
        try {
          fence = externalMonitor.readBatchFence({ sourceId: candidate.sourceId,
            generation, signal: abort.signal });
        } catch (error) {
          const failure = externalMonitorDatabaseFailure(error, 'startup');
          throw new ExternalMonitorDiagnosticFailure(failure.code, failure.stage, failure.detail, 'facade_checkpoint_fence', failure.errorCode);
        }
        await runDirectMonitor({ ownMid: candidate.ownMid, sourceId: candidate.sourceId,
          generation, sourceIdentityDigest: candidate.sourceIdentityDigest, checkpoint: fence.expectedCheckpoint ?? {}, signal: abort.signal, setProgress });
      } catch (error) {
        const failureStage = error instanceof ExternalMonitorDiagnosticFailure ? error.stage : 'startup';
        const failureCode = abort.signal.aborted ? null : classifyExternalMonitorFailure(error, failureStage);
        if (failureCode) await recordExternalMonitorDiagnostic(error instanceof ExternalMonitorDiagnosticFailure ? error.errorCode : safeErrorCode(error),
          options.externalMonitorDiagnosticPath, failureStage, failureCode,
          externalMonitorFailureDetail(error), error instanceof ExternalMonitorDiagnosticFailure ? error.phase : undefined, producer);
        options.retry?.schedule(failureCode);
        setProgress({ stage: abort.signal.aborted ? 'complete' : 'failed', copiedBytes: null, totalBytes: null,
          committedRows: resumedState.committedCount, eligibleRows: resumedState.eligibleCount,
          message: abort.signal.aborted || !failureCode ? 'External monitoring paused.'
            : externalMonitorProgressMessage(failureCode, externalMonitorFailureDetail(error)) });
      } finally {
        if (state.externalImportOwner?.abort === abort) state.externalImportOwner = null;
      }
    })();
    owner.task = task;
    void task.catch(() => undefined);
    });
  }

  /** LINEJS facade shutdown() 中與外部監控有關的部分：closing、clearMonitorRetry、abort 目前的匯入／監控。 */
  async function shutdown(): Promise<void> {
    state.closing = true;
    options.retry?.clear();
    const owner = state.externalImportOwner;
    owner?.abort.abort();
    await owner?.task?.catch(() => undefined);
  }

  return { state, options, runLifecycle, setExternalImportProgress, recordExternalMonitorDiagnostic, ensureOfficialSnapshotImporter,
    officialImporter: () => officialImporter,
    runDirectMonitor, resumeExternalMonitor, resumeExternalMonitorOnStartup, shutdown };
}

/**
 * LINEJS runDirectMonitor onPage 內建立 `poll: ExternalDirectPollInput` 的那一段（照搬；只抽成函式供資料測試）。
 * forward／tail rows 轉成 observation，tailWindow／presenceWindows／unreadCounts 原樣複製，沒有新資料時 cursor 沿用目前 checkpoint。
 */
export function directPollInput(input: { sourceId: string; generation: number; expectedCheckpoint: Record<string, unknown> | null;
  checkpoint: Record<string, unknown>; batchId: string; page: DirectMonitorPage; signal?: AbortSignal }): ExternalDirectPollInput {
  const page = input.page;
  const nextCursor = page.rows.length ? page.lastCursor! : importCursor(input.checkpoint);
  return { sourceId: input.sourceId,
    generation: input.generation,
    expectedCheckpoint: input.expectedCheckpoint, batchId: input.batchId,
    cursor: nextCursor ?? {}, forwardObservations: page.rows.map(toExternalObservation),
    tailObservations: page.tailRows.map(toExternalObservation),
    ...(page.tailWindow === undefined ? {} : { tailWindow: { upper: page.tailWindow.upper, lower: page.tailWindow.lower,
      ids: [...page.tailWindow.ids] } }),
    ...(page.presenceWindows === undefined ? {} : { presenceWindows: page.presenceWindows.map((window) => ({ chatId: window.chatId,
      upper: window.upper, lowerTime: window.lowerTime, ids: [...window.ids] })) }),
    ...(page.unreadCounts === undefined ? {} : { unreadCounts: { entries: page.unreadCounts.entries.map(([id, n]): [string, number] => [id, n]) } }),
    ...(page.readCounts === undefined ? {} : { readCounts: { entries: page.readCounts.entries.map(([id, n]): [string, number] => [id, n]) } }),
    ...(input.signal === undefined ? {} : { signal: input.signal }) };
}
