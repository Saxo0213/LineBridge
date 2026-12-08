// 來源：D:\LINEJS\apps\desktop\src\main\connected-facade.ts beginExternalImport（約第 3407–3647 行）（照搬；刪除：
//   accounts／line_accounts／admin binding／ACTIVE_CONTROL／loginAttempts／workers.binding 帳號檢查（admin binding、mode 已切除）、
//   bound.modeRevision 與所有 expectedModeRevision／fence.expectedModeRevision 檢查（mode_revision 已切除）、
//   createFirstImportProgressLog 進度檔與 progressLogReady／latestCompletedPage（只供該檔）、options.audit、track（改為 owner.task）、
//   IpcResult accepted／failure（renderer IPC；改回傳 ExternalImportStart）；
//   改成 hook：clearMonitorRetry／scheduleMonitorRetry（T2.5，runtime.options.retry）、publishSnapshot（runtime.options.onProgress）；
//   LineBridge：externalMonitor.bindVerifiedExternalSource 拆成呼叫端的 bindVerifiedExternalSource（決定 sourceId／generation）
//   加上 externalMonitor.beginInitialImport（建立 checkpoint），見「LineBridge：」註解）
/* eslint-disable @typescript-eslint/no-non-null-assertion -- 照搬 LINEJS 原文，保留其非空斷言 */
import type { ExternalInitialImportState, ExternalMonitorRepository } from '../db/repositories/external-monitor.js';
import { ExternalMonitorDiagnosticFailure, externalMonitorDatabaseFailure, externalMonitorFailureDetail,
  externalMonitorProgressMessage } from './external-monitor-diagnostics.js';
import type { ExternalImportProgress, ExternalMonitorRuntime, ExternalSourceSelection } from './monitor.js';
import { importCursor, sameJsonValue, toExternalObservation } from './normalize.js';

/** LineBridge：取代 IpcResult。code 與 LINEJS failure(...) 的 code 相同。 */
export type ExternalImportStart =
  | { ok: true }
  | { ok: false; code: 'SERVICE_CLOSING' | 'EXTERNAL_IMPORT_UNAVAILABLE' | 'EXTERNAL_IMPORT_BUSY'; message: string; retryable: boolean };

/**
 * LineBridge：LINEJS bindVerifiedExternalSource 中「依 sourceIdentityDigest 找出或建立來源、決定 sourceId／generation」的部分。
 * 呼叫端要保存結果（sourceId、generation、sourceIdentityDigest、ownMid），之後啟動時用來 resumeExternalMonitorOnStartup。
 */
export type BindVerifiedExternalSource = (input: { ownMid: string; sourceIdentityDigest: string }) =>
  Promise<{ sourceId: string; generation: number }> | { sourceId: string; generation: number };

const failure = (code: Extract<ExternalImportStart, { ok: false }>['code'], message: string, retryable = false): ExternalImportStart =>
  ({ ok: false, code, message, retryable });

/**
 * 初次匯入：init → … → closed（controller.readOfficialSnapshot），完成時驗證列數與 snapshotDigest（completeInitialImport），
 * 之後直接進入監控（runDirectMonitor）。已完成初次匯入的來源直接進入監控。
 * 立即回傳；匯入與監控在背景執行，進度透過 runtime.options.onProgress 回報。
 */
export async function beginExternalImport(runtime: ExternalMonitorRuntime, input: {
  ownMid: string;
  /** LINEJS capability.selectedSource*：目前已選的來源，沒有時為 null。 */
  selectedSource: ExternalSourceSelection | null;
  bindVerifiedExternalSource: BindVerifiedExternalSource;
}): Promise<ExternalImportStart> {
  const options = runtime.options;
  const externalMonitor: ExternalMonitorRepository = options.externalMonitor;
  if (runtime.state.closing) return failure('SERVICE_CLOSING', 'Service is closing.');
  if (!await runtime.ensureOfficialSnapshotImporter()) return failure('EXTERNAL_IMPORT_UNAVAILABLE', 'LINE history import is not available in this build.');
  return runtime.runLifecycle(async () => {
    if (runtime.state.externalImportOwner) return failure('EXTERNAL_IMPORT_BUSY', 'An official LINE import is already running.', true);
    const ownMid = input.ownMid;
    let previousState: ExternalInitialImportState | null = null;
    let expectedSource: { sourceId: string; generation: number } | null = null;
    if (input.selectedSource) {
      expectedSource = { sourceId: input.selectedSource.sourceId, generation: input.selectedSource.generation };
      previousState = externalMonitor.getInitialImportState({ ...expectedSource });
    }
    if (runtime.state.closing) return failure('SERVICE_CLOSING', 'Service is closing.');
    const officialImporter = runtime.officialImporter();
    const abort = new AbortController();
    const owner: { abort: AbortController; task?: Promise<unknown> } = { abort };
    runtime.state.externalImportOwner = owner;
    options.retry?.clear();
    let lastSnapshotCopyProgress: { copiedBytes: string | null; totalBytes: string | null } | null = null;
    const setProgress = (progress: ExternalImportProgress) => {
      runtime.setExternalImportProgress(progress);
    };
    setProgress({ stage: 'checking_source', copiedBytes: null, totalBytes: null, committedRows: previousState?.committedCount ?? '0',
      eligibleRows: previousState?.eligibleCount ?? null, message: null });
    const task = (async () => {
      try {
        let bound: { sourceId: string; generation: number } | null = null;
        let checkpoint: Record<string, unknown> | null = previousState?.cursor ?? null;
        let state = previousState;
        let startingCommittedCount = previousState?.committedCount ?? '0';
        let readyCursor: { createdTime: string; id: string } | null = null;
        let activeSnapshotDigest: string | null = null;
        let activeSourceIdentityDigest: string | null = null;
        // LineBridge：checkpoint 沒有 sourceIdentityDigest；綁定時的值記在這裡，取代 LINEJS state.sourceIdentityDigest。
        let boundSourceIdentityDigest: string | null = null;
        if (previousState?.initialImportComplete && expectedSource && input.selectedSource) {
          let fence: ReturnType<ExternalMonitorRepository['readBatchFence']>;
          try {
            fence = externalMonitor.readBatchFence({ sourceId: expectedSource.sourceId,
              generation: expectedSource.generation, signal: abort.signal });
          } catch (error) {
            throw externalMonitorDatabaseFailure(error, 'startup');
          }
          await runtime.runDirectMonitor({ ownMid, sourceId: expectedSource.sourceId,
            generation: expectedSource.generation,
            sourceIdentityDigest: input.selectedSource.sourceIdentityDigest, checkpoint: fence.expectedCheckpoint ?? {},
            signal: abort.signal, setProgress });
          return;
        }
        const completion = await officialImporter!.readOfficialSnapshot({
          expectedMid: ownMid, signal: abort.signal,
          onProgress(progress) {
            if (progress.phase === 'snapshot_copy') {
              lastSnapshotCopyProgress = { copiedBytes: progress.bytesCopied, totalBytes: progress.totalBytes };
            }
            const byteProgress = ['snapshot_hash', 'snapshot_reread'].includes(progress.phase)
              ? lastSnapshotCopyProgress ?? { copiedBytes: null, totalBytes: null }
              : { copiedBytes: progress.bytesCopied, totalBytes: progress.totalBytes };
            const stage = ['snapshot_copy', 'snapshot_hash', 'snapshot_reread'].includes(progress.phase) ? 'copying_snapshot'
              : progress.phase === 'close_line_window' ? 'closing_line_window'
              : progress.phase === 'count' ? 'counting_rows'
                : progress.phase === 'page_read' ? 'importing_history' : 'checking_source';
            setProgress({ stage, ...byteProgress,
              committedRows: runtime.state.externalImportProgress?.committedRows ?? state?.committedCount ?? '0',
              eligibleRows: progress.eligibleCount ?? state?.eligibleCount ?? null, message: null });
          },
          async onReady(metadata) {
            if (abort.signal.aborted) throw new Error('External import cancelled.');
            activeSnapshotDigest = metadata.snapshotDigest;
            activeSourceIdentityDigest = metadata.sourceIdentityDigest;
            // LineBridge：LINEJS bindVerifiedExternalSource = 選定來源 + 建立 checkpoint，拆成以下兩步。
            bound = await input.bindVerifiedExternalSource({ ownMid, sourceIdentityDigest: metadata.sourceIdentityDigest });
            externalMonitor.beginInitialImport({ sourceId: bound.sourceId, generation: bound.generation,
              snapshotDigest: metadata.snapshotDigest, schemaVersion: metadata.schemaVersion, highWater: metadata.highWatermark,
              eligibleCount: metadata.eligibleCount, signal: abort.signal });
            boundSourceIdentityDigest = metadata.sourceIdentityDigest;
            state = externalMonitor.getInitialImportState({ sourceId: bound.sourceId, generation: bound.generation, signal: abort.signal });
            if (!state || boundSourceIdentityDigest !== metadata.sourceIdentityDigest) throw new Error('Imported LINE source checkpoint could not be verified.');
            if (expectedSource && (expectedSource.sourceId !== bound.sourceId || expectedSource.generation !== bound.generation)) {
              throw new Error('LINE source identity changed. Start the import again to use its new checkpoint.');
            }
            if (state.initialImportComplete) throw new Error('Initial history import is already complete.');
            let restartFromBeginning = false;
            if (state.snapshotDigest !== metadata.snapshotDigest || state.schemaVersion !== metadata.schemaVersion
              || !sameJsonValue(state.highWater, metadata.highWatermark)
              || state.eligibleCount !== metadata.eligibleCount) {
              externalMonitor.resetUnfinishedInitialImport({ sourceId: bound.sourceId, generation: bound.generation,
                expectedCheckpoint: state.cursor,
                snapshotDigest: metadata.snapshotDigest, schemaVersion: metadata.schemaVersion, highWater: metadata.highWatermark,
                eligibleCount: metadata.eligibleCount, signal: abort.signal });
              checkpoint = {};
              restartFromBeginning = true;
              state = externalMonitor.getInitialImportState({ sourceId: bound.sourceId, generation: bound.generation, signal: abort.signal });
              if (state?.committedCount !== '0') throw new Error('The saved snapshot changed; its unfinished rows were cleared. Start again to import the new snapshot.');
            } else checkpoint = state.cursor;
            const fence = externalMonitor.readBatchFence({ sourceId: bound.sourceId, generation: bound.generation, signal: abort.signal });
            checkpoint = fence.expectedCheckpoint;
            if (!sameJsonValue(checkpoint, state.cursor)) throw new Error('External import checkpoint changed before reading.');
            startingCommittedCount = state.committedCount;
            readyCursor = restartFromBeginning ? null : importCursor(checkpoint ?? {});
            if (abort.signal.aborted) throw new Error('External import cancelled.');
            setProgress({ stage: 'importing_history', copiedBytes: runtime.state.externalImportProgress?.copiedBytes ?? null,
              totalBytes: runtime.state.externalImportProgress?.totalBytes ?? null, committedRows: state.committedCount,
              eligibleRows: state.eligibleCount, message: null });
            return readyCursor;
          },
          async onCatalogPage(page, callbackSignal) {
            if (abort.signal.aborted || callbackSignal?.aborted) throw new Error('External import cancelled.');
            if (!bound || !state || !checkpoint || !activeSnapshotDigest || !Number.isSafeInteger(page.pageNumber) || page.pageNumber < 1 ||
              !/^[0-9a-f]{64}$/.test(page.batchDigest) || page.rows.length > 1000 || (page.rows.length === 0 && page.hasMore)) {
              throw new Error('External import catalog page is malformed or arrived before source verification.');
            }
            const fence = externalMonitor.readBatchFence({ sourceId: bound.sourceId,
              generation: bound.generation, signal: callbackSignal ?? abort.signal });
            if (!sameJsonValue(fence.expectedCheckpoint, checkpoint)) throw new Error('External import checkpoint changed during catalog commit.');
            if (boundSourceIdentityDigest !== activeSourceIdentityDigest ||
              state.snapshotDigest !== activeSnapshotDigest) {
              throw new Error('External import account authority changed.');
            }
            externalMonitor.storeNativeCatalogPage({ sourceId: bound.sourceId, generation: bound.generation,
              expectedCheckpoint: checkpoint ?? {}, snapshotDigest: activeSnapshotDigest,
              batchId: `catalog:${page.requestId}:${page.pageNumber}:${page.batchDigest}`, records: page.rows,
              signal: callbackSignal ?? abort.signal });
          },
          async onDirectoryPage(page, callbackSignal) {
            if (abort.signal.aborted || callbackSignal?.aborted) throw new Error('External import cancelled.');
            if (!bound || !state || !activeSnapshotDigest) throw new Error('External import directory page arrived before source verification.');
            externalMonitor.readBatchFence({ sourceId: bound.sourceId,
              generation: bound.generation, signal: callbackSignal ?? abort.signal });
            if (boundSourceIdentityDigest !== activeSourceIdentityDigest) {
              throw new Error('External import account authority changed.');
            }
            externalMonitor.storeNativeDirectoryPage({ sourceId: bound.sourceId, generation: bound.generation,
              rows: page.rows, signal: callbackSignal ?? abort.signal });
          },
          async onPage(page) {
            if (abort.signal.aborted) throw new Error('External import cancelled.');
            if (!bound || !state || !checkpoint) throw new Error('External import page arrived before source verification.');
            if (page.rows.length > 2000 || (page.rows.length > 0 && page.lastCursor === null) || (page.rows.length === 0 && page.hasMore)) {
              throw new Error('External import page is malformed.');
            }
            if (page.rows.length === 0 && page.lastCursor === null && !page.hasMore) {
              // The native reader emits this terminal page when the durable
              // resume cursor already reaches the snapshot high water mark.
              // It carries no new checkpoint; keep the committed cursor and
              // count intact (which is `{}` only for a genuinely empty import).
              return;
            }
            const fence = externalMonitor.readBatchFence({ sourceId: bound.sourceId, generation: bound.generation, signal: abort.signal });
            if (!sameJsonValue(fence.expectedCheckpoint, checkpoint)) throw new Error('External import checkpoint changed during page commit.');
            if (abort.signal.aborted) throw new Error('External import cancelled.');
            const observations = page.rows.map(toExternalObservation);
            externalMonitor.stageAndProjectBatch({ sourceId: bound.sourceId, generation: bound.generation,
              expectedCheckpoint: checkpoint, batchId: `initial-${page.pageNumber}-${page.batchDigest}`,
              cursor: page.lastCursor ?? {}, initialImport: true, signal: abort.signal, observations });
            if (abort.signal.aborted) throw new Error('External import cancelled.');
            checkpoint = page.lastCursor ?? {};
            state = externalMonitor.getInitialImportState({ sourceId: bound.sourceId, generation: bound.generation, signal: abort.signal });
            if (!state) throw new Error('External import checkpoint disappeared after commit.');
            setProgress({ stage: 'importing_history', copiedBytes: runtime.state.externalImportProgress?.copiedBytes ?? null,
              totalBytes: runtime.state.externalImportProgress?.totalBytes ?? null, committedRows: state.committedCount,
              eligibleRows: state.eligibleCount, message: null });
          },
        });
        if (abort.signal.aborted) throw new Error('External import cancelled.');
        const suffixCountIsValid = Number.isSafeInteger(completion.rowCount) && completion.rowCount >= 0;
        const durableTotal = suffixCountIsValid
          ? (BigInt(startingCommittedCount) + BigInt(completion.rowCount)).toString() : null;
        if (!bound || !state || completion.sourceIdentityDigest !== boundSourceIdentityDigest
          || completion.snapshotDigest !== state.snapshotDigest || durableTotal !== state.committedCount
          || (state.eligibleCount !== null && state.committedCount !== state.eligibleCount)) {
          throw new Error('External import completion did not match its verified source and row count.');
        }
        const completedBinding = bound as { sourceId: string; generation: number };
        const finalCursor = completion.highWatermark ?? {};
        const fence = externalMonitor.readBatchFence({ sourceId: completedBinding.sourceId, generation: completedBinding.generation, signal: abort.signal });
        if (!sameJsonValue(fence.expectedCheckpoint, finalCursor)) throw new Error('External import did not reach the verified high water mark.');
        if (abort.signal.aborted) throw new Error('External import cancelled.');
        externalMonitor.completeInitialImport({ sourceId: completedBinding.sourceId, generation: completedBinding.generation,
          expectedCheckpoint: fence.expectedCheckpoint!, finalCursor,
          highWater: completion.highWatermark, signal: abort.signal });
        await runtime.runDirectMonitor({ ownMid, sourceId: completedBinding.sourceId,
          generation: completedBinding.generation,
          sourceIdentityDigest: boundSourceIdentityDigest!, checkpoint: finalCursor, signal: abort.signal, setProgress });
      } catch (error) {
        if (abort.signal.aborted) {
          setProgress({ stage: 'complete', copiedBytes: runtime.state.externalImportProgress?.copiedBytes ?? null,
            totalBytes: runtime.state.externalImportProgress?.totalBytes ?? null,
            committedRows: runtime.state.externalImportProgress?.committedRows ?? previousState?.committedCount ?? '0',
            eligibleRows: runtime.state.externalImportProgress?.eligibleRows ?? previousState?.eligibleCount ?? null,
            message: 'External monitoring paused.' });
        } else {
          const monitorFailure = error instanceof ExternalMonitorDiagnosticFailure ? error : null;
          const safeCode = monitorFailure?.code ?? null;
          if (monitorFailure) await runtime.recordExternalMonitorDiagnostic(monitorFailure.errorCode, options.externalMonitorDiagnosticPath, monitorFailure.stage, monitorFailure.code,
            monitorFailure.detail, monitorFailure.phase, 'manual_start');
          // Every ExternalMonitorDiagnosticFailure comes from the monitor phase or from a database call. Only transient codes retry.
          options.retry?.schedule(safeCode);
          setProgress({ stage: 'failed', copiedBytes: runtime.state.externalImportProgress?.copiedBytes ?? null,
            totalBytes: runtime.state.externalImportProgress?.totalBytes ?? null,
            committedRows: runtime.state.externalImportProgress?.committedRows ?? previousState?.committedCount ?? '0',
            eligibleRows: runtime.state.externalImportProgress?.eligibleRows ?? previousState?.eligibleCount ?? null,
            message: monitorFailure ? externalMonitorProgressMessage(monitorFailure.code, monitorFailure.detail)
              : externalMonitorFailureDetail(error) ?? 'LINE import failed.' });
        }
      } finally {
        if (runtime.state.externalImportOwner?.abort === abort) runtime.state.externalImportOwner = null;
      }
    })();
    owner.task = task;
    void task.catch(() => undefined);
    return { ok: true } as const;
  });
}
