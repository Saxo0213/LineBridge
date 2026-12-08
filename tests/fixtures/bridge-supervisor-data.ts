// bridge-supervisor 測試的假資料：假的失敗代碼分類、退避參數、啟動結果、進度事件與預期的狀態。不含任何真實使用者資料。
import type { SyncClassification } from '../../src/main/bridge/supervisor.ts';
import type { OfficialSyncStart } from '../../src/main/bridge/sync-start.ts';

export const FAKE_SYNC_CLASSIFICATION: SyncClassification = {
  schemaChangedDetails: new Set(['source_schema_unsupported', 'snapshot_database_header_invalid', 'mid_or_schema_mismatch']),
  lineNotRunningDetails: new Set(['process_missing']),
};
export const FAKE_EMPTY_CLASSIFICATION: SyncClassification = { schemaChangedDetails: new Set(), lineNotRunningDetails: new Set() };

/** SyncSupervisor 替身：start 的成功結果，以及 busy 的回傳值（沒有進行中的工作）。 */
export const FAKE_START_OK: OfficialSyncStart = { ok: true };
export const FAKE_SUPERVISOR_BUSY = false;

/** 退避：起始值、上限、次數與預期的間隔序列。 */
export const FAKE_RETRY_BACKOFF = { initialMs: 30_000, maxMs: 600_000, steps: 7,
  delays: [30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000] };

const WAITING_FOR_LINE = { state: 'waiting_for_line', retry: true };
const RETRYING = { state: 'retrying', retry: true };
const SCHEMA_CHANGED = { state: 'schema_changed', retry: false };
const STOPPED = { state: 'stopped', retry: false };

/** [code, detail, 預期分類]，用 FAKE_SYNC_CLASSIFICATION。 */
type SyncCase = readonly [string | null, string | null, { state: string; retry: boolean }];
export const FAKE_SYNC_WAITING_CASES: readonly SyncCase[] = [['external_monitor_reader_failed', 'process_missing', WAITING_FOR_LINE]];
export const FAKE_SYNC_RETRY_CASES: readonly SyncCase[] = [
  ['external_monitor_reader_failed', 'snapshot_hot_journal', RETRYING],
  ['external_monitor_database_failed', null, RETRYING],
];
export const FAKE_SYNC_SCHEMA_CASES: readonly SyncCase[] = [
  ['external_monitor_reader_failed', 'source_schema_unsupported', SCHEMA_CHANGED],
  ['external_monitor_reader_startup_failed', 'mid_or_schema_mismatch', SCHEMA_CHANGED],
];
export const FAKE_SYNC_STOP_CASES: readonly SyncCase[] = [
  ['external_monitor_source_changed', null, STOPPED],
  [null, null, STOPPED],
];
/** 用 FAKE_EMPTY_CLASSIFICATION 分類。 */
export const FAKE_SYNC_EMPTY_LIST_CASE: SyncCase = ['external_monitor_reader_failed', 'process_missing', RETRYING];

/** 啟動結果與預期分類。 */
export const FAKE_START_NO_PROCESS = { result: { ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
  message: 'external_monitor_reader_startup_failed:reader_inventory:process_missing' } as const, expected: WAITING_FOR_LINE };
export const FAKE_START_SCHEMA_CHANGED = { result: { ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
  message: 'snapshot_database_header_invalid' } as const, expected: SCHEMA_CHANGED };
export const FAKE_START_NOT_RETRYABLE = { result: { ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
  message: 'LINE history import is not available in this build.' } as const, expected: STOPPED };

/** [failed 訊息, 預期代碼]。 */
export const FAKE_FAILED_STAGE_CASES: readonly (readonly [string | null, string])[] = [
  ['source_schema_unsupported', 'source_schema_unsupported'],
  ['external_monitor_reader_failed:process_missing', 'external_monitor_reader_failed:process_missing'],
  ['LINE import failed.', 'sync_import_failed'],
  [null, 'sync_import_failed'],
];

/** supervisor 的設定（都不排程重試）。 */
export const FAKE_SUPERVISOR_RETRY_MS = 1;

/** [進度事件, 預期發布的狀態]。 */
export const FAKE_PROGRESS_SCHEMA_CHANGED = {
  progress: [{ stage: 'importing_history', message: null }, { stage: 'failed', message: 'source_schema_unsupported' }],
  statuses: [{ state: 'importing', code: null, retryInMs: null }, { state: 'schema_changed', code: 'source_schema_unsupported', retryInMs: null }],
};
export const FAKE_PROGRESS_STOPPED = {
  progress: [{ stage: 'importing_history', message: null }, { stage: 'failed', message: 'LINE import failed.' }],
  lastStatus: { state: 'stopped', code: 'sync_import_failed', retryInMs: null },
};
export const FAKE_PROGRESS_RETRYABLE = {
  progress: [{ stage: 'monitoring', message: null }, { stage: 'failed', message: 'external_monitor_database_failed' }],
  statuses: [{ state: 'monitoring', code: null, retryInMs: null }],
};

/** 啟動結果與預期的失敗代碼。 */
export const FAKE_START_FAILURE_CODE_CASES = [
  { result: { ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true, message: 'reader_inventory_failed' } as const,
    expected: 'reader_inventory_failed' },
  { result: { ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
    message: 'LINE history import is not available in this build.' } as const, expected: 'EXTERNAL_IMPORT_UNAVAILABLE' },
];
