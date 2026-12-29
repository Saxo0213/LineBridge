// 來源：D:\LINEJS\apps\desktop\src\main\connected-facade.ts beginExternalImport（約第 3407–3647 行）（照搬；刪除：
//   accounts／line_accounts／admin binding／ACTIVE_CONTROL／loginAttempts／workers.binding 帳號檢查（admin binding、mode 已切除）、
//   bound.modeRevision 與所有 expectedModeRevision／fence.expectedModeRevision 檢查（mode_revision 已切除）、
//   createFirstImportProgressLog 進度檔與 progressLogReady／latestCompletedPage（只供該檔）、options.audit、track（改為 owner.task）、
//   IpcResult accepted／failure（renderer IPC；改回傳 ExternalImportStart）；
//   改成 hook：clearMonitorRetry／scheduleMonitorRetry（T2.5，runtime.options.retry）、publishSnapshot（runtime.options.onProgress）；
//   LineBridge：externalMonitor.bindVerifiedExternalSource 拆成呼叫端的 bindVerifiedExternalSource（決定 sourceId／generation）
//   加上 externalMonitor.beginInitialImport（建立 checkpoint），見「LineBridge：」註解）
// 〔補強〕初次匯入不拷貝快照（readOfficialSnapshot、snapshotDigest、總筆數核對都不用）：直接讀 LINE 的資料庫，
//   走 runDirectMonitor 的 initialImport，從 checkpoint 的 cursor 接著讀，第一輪讀到最後一頁就標記完成。
import type { ExternalInitialImportState, ExternalMonitorStore } from '../db/index.js';
import { ExternalMonitorDiagnosticFailure, externalMonitorDatabaseFailure, externalMonitorFailureDetail,
  externalMonitorProgressMessage } from './external-monitor-diagnostics.js';
import type { DirectImportBinding, ExternalImportProgress, ExternalMonitorRuntime, ExternalSourceSelection } from './monitor.js';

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

/** 直接讀沒有快照：checkpoint 的 import_schema_version 記 reader 的 schema。 */
const DIRECT_SCHEMA_VERSION = 'line-profile-mid-v1';

const failure = (code: Extract<ExternalImportStart, { ok: false }>['code'], message: string, retryable = false): ExternalImportStart =>
  ({ ok: false, code, message, retryable });

/**
 * 初次匯入與進入監控：已完成初次匯入的來源直接監控；否則直接讀 LINE 的資料庫，從 checkpoint 的 cursor 接著讀，
 * 第一輪讀到最後一頁時標記完成，接著就是平常的監控（runDirectMonitor）。
 * 立即回傳；匯入與監控在背景執行，進度透過 runtime.options.onProgress 回報。
 */
export async function beginExternalImport(runtime: ExternalMonitorRuntime, input: {
  ownMid: string;
  /** LINEJS capability.selectedSource*：目前已選的來源，沒有時為 null。 */
  selectedSource: ExternalSourceSelection | null;
  bindVerifiedExternalSource: BindVerifiedExternalSource;
}): Promise<ExternalImportStart> {
  const options = runtime.options;
  const externalMonitor: ExternalMonitorStore = options.externalMonitor;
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
    const abort = new AbortController();
    const owner: { abort: AbortController; task?: Promise<unknown> } = { abort };
    runtime.state.externalImportOwner = owner;
    options.retry?.clear();
    const setProgress = (progress: ExternalImportProgress) => {
      runtime.setExternalImportProgress(progress);
    };
    setProgress({ stage: 'checking_source', copiedBytes: null, totalBytes: null, committedRows: previousState?.committedCount ?? '0',
      eligibleRows: previousState?.eligibleCount ?? null, message: null });
    const task = (async () => {
      try {
        if (previousState?.initialImportComplete && expectedSource && input.selectedSource) {
          let fence: ReturnType<ExternalMonitorStore['readBatchFence']>;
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
        await runtime.runDirectMonitor({ ownMid, signal: abort.signal, setProgress, initialImport: {
          async bind(sourceIdentityDigest, signal): Promise<DirectImportBinding> {
            if (signal.aborted || abort.signal.aborted) throw new Error('External import cancelled.');
            // LineBridge：LINEJS bindVerifiedExternalSource = 選定來源 + 建立 checkpoint，拆成以下兩步。
            const bound = await input.bindVerifiedExternalSource({ ownMid, sourceIdentityDigest });
            if (expectedSource && (expectedSource.sourceId !== bound.sourceId || expectedSource.generation !== bound.generation)) {
              throw new Error('LINE source identity changed. Start the import again to use its new checkpoint.');
            }
            // 已有 checkpoint（上次讀到一半）時不動，接著讀；snapshot_digest 欄沒有快照可記，存來源識別值。
            externalMonitor.beginInitialImport({ sourceId: bound.sourceId, generation: bound.generation,
              snapshotDigest: sourceIdentityDigest, schemaVersion: DIRECT_SCHEMA_VERSION, highWater: null,
              eligibleCount: null, signal });
            const state = externalMonitor.getInitialImportState({ sourceId: bound.sourceId, generation: bound.generation, signal });
            if (!state) throw new Error('Imported LINE source checkpoint could not be verified.');
            const fence = externalMonitor.readBatchFence({ sourceId: bound.sourceId, generation: bound.generation, signal });
            return { sourceId: bound.sourceId, generation: bound.generation, checkpoint: fence.expectedCheckpoint ?? {},
              committedCount: state.committedCount, complete: state.initialImportComplete };
          },
        } });
      } catch (error) {
        if (abort.signal.aborted) {
          setProgress({ stage: 'complete', copiedBytes: null, totalBytes: null,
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
          setProgress({ stage: 'failed', copiedBytes: null, totalBytes: null,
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
