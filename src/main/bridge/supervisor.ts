// T2.5 同步的 supervisor：自動重試與同步狀態（syncStatus）。
// 重試計時器照搬 D:\LINEJS\apps\desktop\src\main\connected-facade.ts（約第 594–667 行：MONITOR_RETRY_CODES、
//   clearMonitorRetry、scheduleMonitorRetry，以及第 3373 行 commit 後重設間隔）：只有暫時性的代碼才重試，
//   間隔從 initialMs 起每次加倍，最長 maxMs；計時到時，沒有進行中的匯入或監控才呼叫 resume。
// LineBridge 新增（LINEJS 沒有，T2.5 規格要求）：
//   - 啟動失敗（例如官方 LINE 沒有執行，讀不到帳號）時，用同一組退避間隔重新啟動（LINEJS 靠使用者在畫面上重新綁定）。
//   - 依下層代碼判斷狀態：`process_missing` → 等待官方 LINE；schema 變更的代碼 → 停止同步，不再重試。
//   - 狀態只在改變時通知（onStatus），不會每次重試都噴錯誤。
// 數值（間隔）由 src/main/index.ts 傳入（ARCHITECTURE〈模組化介面〉）。
import type { ExternalMonitorRetryHooks } from './monitor.js';
import type { OfficialSyncStart } from './sync-start.js';

/** LINEJS MONITOR_RETRY_CODES：暫時性的代碼。需要使用者處理的代碼（authority、checkpoint、來源變更）不重試。 */
export const MONITOR_RETRY_CODES: ReadonlySet<string> = new Set([
  'external_monitor_database_failed', 'external_monitor_reader_failed',
  'external_monitor_reader_startup_failed', 'external_monitor_unknown',
]);

/** LineBridge 新增的狀態分類（由組裝點傳入，ARCHITECTURE〈模組化介面〉）。 */
export interface SyncClassification {
  /** 官方 DB 結構變更的下層代碼：停止同步，不重試。 */
  schemaChangedDetails: ReadonlySet<string>;
  /** 官方 LINE 沒有執行時 bridge 回報的下層代碼。 */
  lineNotRunningDetails: ReadonlySet<string>;
}

/** 代碼格式：`code` 或 `code:phase:detail`（小寫加底線）。不符合的（自由文字）不當成代碼。 */
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}(:[a-z][a-z0-9_]{0,63}){0,3}$/;

/**
 * 同步狀態（syncStatus 事件的內容）。錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）：
 * - waiting_for_line：官方 LINE 沒有執行，依退避間隔重試。
 * - retrying：暫時性失敗，依退避間隔重試。
 * - schema_changed：官方 DB 結構變更，停止同步，不重試（需要更新 LineBridge）。
 * - stopped：需要使用者處理的失敗，停止同步，不重試。
 * - sync_import_failed：失敗階段沒有代碼（LINEJS 的英文 fallback）時的 `code`。
 * `code` 是下層代碼（例如 `external_monitor_reader_failed:process_missing`），沒有時為 null。
 */
export type SyncState = 'starting' | 'importing' | 'monitoring' | 'waiting_for_line' | 'retrying' | 'schema_changed' | 'stopped';
export interface SyncStatus {
  state: SyncState;
  code: string | null;
  /** 下次重試前的等待時間（毫秒），沒有排程時為 null。 */
  retryInMs: number | null;
}

export interface SyncSupervisorConfig {
  /** 第一次重試的等待時間（LINEJS MONITOR_RETRY_INITIAL_MS）。 */
  retryInitialMs: number;
  /** 等待時間的上限（LINEJS MONITOR_RETRY_MAX_MS）。 */
  retryMaxMs: number;
  classification: SyncClassification;
}

export interface SyncSupervisorDeps extends SyncSupervisorConfig {
  /** 讀取官方 LINE 帳號後啟動匯入或監控（startOfficialLineSync）。signal 在 shutdown 時中止。 */
  start(signal: AbortSignal): Promise<OfficialSyncStart>;
  /** LINEJS resumeExternalMonitor('auto_retry')。 */
  resume(): Promise<void>;
  /** LINEJS 計時器的檢查：closing 或 externalImportOwner 存在時不重試。 */
  busy(): boolean;
  onStatus(status: SyncStatus): void;
}

/** 下一次的等待時間（LINEJS：加倍，最長 maxMs）。 */
export function nextRetryDelay(currentMs: number, maxMs: number): number {
  return Math.min(currentMs * 2, maxMs);
}

/** 下層代碼裡的原因碼（`code:phase:detail` 或 `code:detail` 的各段）。 */
function codeParts(code: string | null | undefined): string[] {
  return code ? code.split(':') : [];
}

/**
 * 依失敗代碼決定狀態與是否重試。
 * - `monitorCode` 是監控的代碼（LINEJS 的 retry 判斷用這個），`detail` 是下層原因碼。
 */
export function classifySyncFailure(monitorCode: string | null, detail: string | null,
  classification: SyncClassification): { state: SyncState; retry: boolean } {
  const parts = [...codeParts(monitorCode), ...codeParts(detail)];
  if (parts.some((part) => classification.schemaChangedDetails.has(part))) return { state: 'schema_changed', retry: false };
  if (!monitorCode || !MONITOR_RETRY_CODES.has(monitorCode)) return { state: 'stopped', retry: false };
  return { state: parts.some((part) => classification.lineNotRunningDetails.has(part)) ? 'waiting_for_line' : 'retrying', retry: true };
}

/** 啟動失敗的代碼：message 符合代碼格式時是下層代碼（例如 `OFFICIAL_IDENTITY_UNAVAILABLE` 的 reader 原因碼），否則用 result.code。 */
export function startFailureCode(result: Extract<OfficialSyncStart, { ok: false }>): string {
  return CODE_PATTERN.test(result.message) ? result.message : result.code;
}

/** 失敗階段的代碼：message 符合代碼格式時用它，否則（LINEJS 的英文 fallback）用 `sync_import_failed`。 */
export function failedStageCode(message: string | null): string {
  return message !== null && CODE_PATTERN.test(message) ? message : 'sync_import_failed';
}

/** 啟動結果的狀態。 */
export function classifyStartFailure(result: Extract<OfficialSyncStart, { ok: false }>,
  classification: SyncClassification): { state: SyncState; retry: boolean } {
  const parts = codeParts(startFailureCode(result));
  if (parts.some((part) => classification.schemaChangedDetails.has(part))) return { state: 'schema_changed', retry: false };
  if (!result.retryable) return { state: 'stopped', retry: false };
  return { state: parts.some((part) => classification.lineNotRunningDetails.has(part)) ? 'waiting_for_line' : 'retrying', retry: true };
}

export class SyncSupervisor {
  private readonly deps: SyncSupervisorDeps;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delayMs: number;
  private closing = false;
  private lastDetail: string | null = null;
  private status: SyncStatus | null = null;
  /** shutdown 時中止進行中的啟動（帳號讀取）。 */
  private readonly abort = new AbortController();
  /** 進行中的啟動；shutdown 等它結束後才回傳（M2 里程碑審查：關閉 DB 前要等帳號讀取清理完）。 */
  private inFlight: Promise<OfficialSyncStart> | null = null;

  constructor(deps: SyncSupervisorDeps) {
    this.deps = deps;
    this.delayMs = deps.retryInitialMs;
  }

  /** 傳給 createExternalMonitorRuntime 的 retry hook（LINEJS clearMonitorRetry／重設／scheduleMonitorRetry）。 */
  readonly retryHooks: ExternalMonitorRetryHooks = {
    clear: () => this.clearTimer(),
    resetDelay: () => { this.delayMs = this.deps.retryInitialMs; },
    schedule: (code) => {
      const decision = classifySyncFailure(code ?? null, this.lastDetail, this.deps.classification);
      const fullCode = code ? (this.lastDetail ? `${code}:${this.lastDetail}` : code) : null;
      this.lastDetail = null;
      if (this.closing || !decision.retry) {
        if (code) this.publish({ state: decision.state, code: fullCode, retryInMs: null });
        return;
      }
      this.arm(() => { void this.deps.resume(); }, decision.state, fullCode);
    },
  };

  /** createExternalMonitorRuntime 的 onDiagnostic：記下最近一次的下層代碼，給緊接著的 schedule 使用。 */
  observeDiagnostic(diagnostic: { detail: string | null }): void {
    this.lastDetail = diagnostic.detail;
  }

  /** createExternalMonitorRuntime 的 onProgress：匯入中／監控中；失敗見 observeFailure。 */
  observeProgress(progress: { stage: string; message?: string | null }): void {
    if (progress.stage === 'monitoring') this.publish({ state: 'monitoring', code: null, retryInMs: null });
    else if (progress.stage === 'failed') this.observeFailure(progress.message ?? null);
    else if (progress.stage !== 'complete') this.publish({ state: 'importing', code: null, retryInMs: null });
  }

  /**
   * 失敗階段（M2 里程碑審查）：初次匯入遇到不是 ExternalMonitorDiagnosticFailure 的錯誤（例如 `reader_source_unsupported:…`）時，
   * LINEJS 以 schedule(null) 結束、不重試，狀態會停在匯入中。這裡依 failed 的 message（`code` 或 `code:detail`）補上停止的狀態。
   * 會重試的代碼交給 schedule 處理；schedule 已經發布重試或停止狀態時不覆蓋。
   */
  private observeFailure(message: string | null): void {
    const state = this.status?.state;
    if (state !== 'starting' && state !== 'importing' && state !== 'monitoring') return;
    const code = failedStageCode(message);
    const [monitorCode = null, ...rest] = codeParts(code);
    const decision = classifySyncFailure(monitorCode, rest.length > 0 ? rest.join(':') : null, this.deps.classification);
    if (decision.retry) return;
    this.publish({ state: decision.state, code, retryInMs: null });
  }

  /** 啟動同步；失敗時依代碼決定重試或停止。 */
  async run(): Promise<OfficialSyncStart> {
    if (this.closing) return { ok: false, code: 'SERVICE_CLOSING', message: 'Service is closing.', retryable: false };
    if (this.status === null) this.publish({ state: 'starting', code: null, retryInMs: null });
    const pending = this.deps.start(this.abort.signal);
    this.inFlight = pending;
    let result: OfficialSyncStart;
    try {
      result = await pending;
    } finally {
      if (this.inFlight === pending) this.inFlight = null;
    }
    if (result.ok || this.closing) return result;
    const decision = classifyStartFailure(result, this.deps.classification);
    const code = startFailureCode(result);
    if (decision.retry) this.arm(() => { void this.run(); }, decision.state, code, true);
    else this.publish({ state: decision.state, code, retryInMs: null });
    return result;
  }

  /** 停止重試、中止進行中的啟動，等它結束（不論成功或失敗）。 */
  async shutdown(): Promise<void> {
    this.closing = true;
    this.clearTimer();
    this.abort.abort();
    await this.inFlight?.catch(() => undefined);
  }

  /**
   * 排一次重試。rearmWhenBusy：〔補強〕重新啟動（LineBridge 新增的重試）計時到時剛好忙碌，就再排一次，
   * 不然同步會一直停在「重試中」卻不再嘗試。監控的 resume 照 LINEJS：忙碌時略過，由進行中的工作決定後續。
   */
  private arm(action: () => void, state: SyncState, code: string | null, rearmWhenBusy = false): void {
    this.clearTimer();
    const delay = this.delayMs;
    this.delayMs = nextRetryDelay(delay, this.deps.retryMaxMs);
    this.publish({ state, code, retryInMs: delay });
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.closing) return;
      if (this.deps.busy()) {
        if (rearmWhenBusy) this.arm(action, state, code, true);
        return;
      }
      action();
    }, delay);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** 狀態或代碼改變時才通知（重試間隔改變不算）。 */
  private publish(next: SyncStatus): void {
    const prev = this.status;
    this.status = next;
    if (prev && prev.state === next.state && prev.code === next.code) return;
    try { this.deps.onStatus(next); } catch { /* 通知失敗不影響同步 */ }
  }
}
