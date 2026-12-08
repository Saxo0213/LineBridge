// send-queue 測試的假資料：假的佇列設定、每一項的假結果與預期輸出、假的送出紀錄與假錯誤。不含任何真實使用者資料。
import { FAKE_DIRECT } from './permissions.ts';

/** 假的佇列設定：間隔 1–5 秒，失敗後略過同一批的其餘項目。 */
export const FAKE_QUEUE_CONFIG = { minIntervalMs: 1000, maxIntervalMs: 5000, skipAfterFailure: true };
/** 同樣的間隔，但失敗後不略過（skipAfterFailure 關閉）。 */
export const FAKE_NO_SKIP_QUEUE_CONFIG = { ...FAKE_QUEUE_CONFIG, skipAfterFailure: false };
/** 間隔範圍顛倒的設定與預期錯誤。 */
export const FAKE_REVERSED_MIN_INTERVAL_MS = 6000;
export const EXPECTED_INVALID_CONFIG_ERROR = 'send_queue_invalid_config';
/** 立即結束的等待、固定的亂數與時間。 */
export const FAKE_RANDOM = 0.5;
export const FAKE_NOW = 1_000_000;
/** 讓假送出丟出例外的項目標記，與它丟出的假錯誤訊息。 */
export const FAKE_THROW_ITEM = 'throw';
export const FAKE_SEND_ERROR_MESSAGE = 'fake';

/** [每一項的結果（或 'throw'）, 預期回傳]，skipAfterFailure 開啟。 */
export const FAKE_ALL_SENT = { items: ['sent', 'sent', 'sent'], expected: ['sent', 'sent', 'sent'] } as const;
export const FAKE_SKIP_AFTER_FAILED = { items: ['sent', 'failed', 'sent', 'sent'], expected: ['sent', 'failed', 'skipped', 'skipped'] } as const;
export const FAKE_SKIP_AFTER_UNKNOWN = { items: ['unknown', 'sent'], expected: ['unknown', 'skipped'] } as const;
export const FAKE_THROW_IS_UNKNOWN = { items: ['sent', 'throw', 'sent'], expected: ['sent', 'unknown', 'skipped'] } as const;
/** skipAfterFailure 關閉時。 */
export const FAKE_NO_SKIP = { items: ['failed', 'sent', 'unknown', 'sent'], expected: ['failed', 'sent', 'unknown', 'sent'] } as const;
/** 兩批同時進行：第一批失敗不影響第二批。 */
export const FAKE_FAILING_BATCH = { items: ['failed', 'sent'], expected: ['failed', 'skipped'] } as const;
export const FAKE_CLEAN_BATCH = { items: ['sent', 'sent'], expected: ['sent', 'sent'] } as const;
/** 開始前就取消：全部略過。 */
export const FAKE_CANCELLED_BATCH = { items: ['sent', 'sent'], expected: ['skipped', 'skipped'] } as const;

/** [亂數, 設定, 預期間隔]。 */
export const FAKE_INTERVAL_CASES = [
  [0, FAKE_QUEUE_CONFIG, 1000],
  [0.5, FAKE_QUEUE_CONFIG, 3000],
  [0.99999999, FAKE_QUEUE_CONFIG, 5000],
  [0.7, { minIntervalMs: 2000, maxIntervalMs: 2000 }, 2000],
] as const;
/** [上次送出結束時間, 間隔, 目前時間, 預期等待]。 */
export const FAKE_WAIT_CASES = [
  [0, 3000, 50_000, 0],
  [50_000, 3000, 51_000, 2000],
  [50_000, 3000, 60_000, 0],
] as const;

/** [核准結果, 錯誤代碼, 預期寫入的 send_log 狀態]。 */
export const FAKE_APPROVAL_LOG_CASES = [
  ['approved', undefined, null],
  ['rejected', 'approval_rejected', { state: 'rejected', error: 'approval_rejected' }],
  ['expired', 'approval_expired', { state: 'expired', error: 'approval_expired' }],
  ['cancelled', undefined, { state: 'expired', error: 'approval_cancelled' }],
  ['error', undefined, { state: 'failed', error: 'approval_store_failed' }],
] as const;

/** 送出紀錄的假時間與假文字。 */
export const FAKE_LOGGER_NOW = 1_700_000_000_000;
export const FAKE_LOG_TEXT = 'Fake text';
export const FAKE_LOG_TARGET = { chatType: FAKE_DIRECT.chatType, chatId: FAKE_DIRECT.chatId };
/** 一項先後記下 queued、sent 時，listRecent 的預期列（新到舊；id 由 DB 給，比對時歸零）。 */
/** 比對 send_log 列時把自動編號的 id 換成這個值。 */
export const NORMALIZED_LOG_ROW_ID = 0;
export function expectedQueuedThenSentRows(requestedAt: number) {
  const item = { ...FAKE_LOG_TARGET, text: FAKE_LOG_TEXT, requestedAt, id: NORMALIZED_LOG_ROW_ID, messageId: null, error: null };
  return [{ ...item, state: 'sent' }, { ...item, state: 'queued' }];
}
export const FAKE_LIST_LIMIT = 10;
/** 同一項先後寫入的兩個狀態。 */
export const FAKE_QUEUED_STATE = { state: 'queued' } as const;
export const FAKE_SENT_STATE = { state: 'sent' } as const;
/** 假的 append：固定回傳 id 1。 */
export const FAKE_APPENDED_ID = 1;

/** [上次的時間, 目前時間, 預期的下一個時間]。 */
export const FAKE_NEXT_INCREASING_CASES = [
  [100, 0, 100],
  [100, 100, 101],
  [99, 101, 102],
] as const;
/** 時間固定在 5 時，連續三次的預期時間。 */
export const FAKE_FIXED_NOW = 5;
export const EXPECTED_FIXED_NOW_SEQUENCE = [5, 6, 7];

/** 直接寫入的 skipped 列，與預期讀回的 [state, error]。 */
export const FAKE_SKIPPED_ENTRY = { chatType: 'direct', chatId: 'c1', text: null, requestedAt: 1, state: 'skipped', error: 'send_queue_skipped' } as const;
export const EXPECTED_SKIPPED_ROWS = [['skipped', 'send_queue_skipped']];
/** 試圖改寫或刪除 send_log 的 SQL 與預期錯誤。 */
export const FAKE_UPDATE_SEND_LOG = "UPDATE send_log SET state = 'sent'";
export const FAKE_DELETE_SEND_LOG = 'DELETE FROM send_log';
export const EXPECTED_APPEND_ONLY_ERROR = /append-only/;

/** 合法的 queued 列，與一個未知的狀態。 */
export const FAKE_QUEUED_ENTRY = { chatType: 'direct', chatId: 'c1', text: null, requestedAt: 1, state: 'queued' } as const;
export const FAKE_UNKNOWN_STATE = 'done';
export const EXPECTED_INVALID_STATE_ERROR = 'send_log_invalid_state';
/** 寫入失敗時的預期結果：下層代碼保留在 cause；沒有代碼時不帶 cause。 */
export const EXPECTED_INVALID_STATE_RESULT = { ok: false, code: 'send_log_write_failed', cause: 'send_log_invalid_state' };
export const fakeSqliteError = () => Object.assign(new Error('SQLITE_FULL: database or disk is full'), { code: 'ERR_SQLITE_ERROR' });
export const EXPECTED_SQLITE_RESULT = { ok: false, code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR' };
export const fakeUncodedError = () => new Error('disk full');
export const EXPECTED_UNCODED_RESULT = { ok: false, code: 'send_log_write_failed' };
/** 寫入 queued 與 sent 兩列都成功（id 由資料庫給，不比對）。 */
export const EXPECTED_RECORD_OK = true;
