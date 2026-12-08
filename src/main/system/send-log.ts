// F4〈系統元件〉紀錄：寫 send_log，只能新增（F2）。LineBridge 新寫。
// 只依賴 db 的寫入介面（SendLogStore），不 import repository 類別（ARCHITECTURE〈模組化介面〉）。
// 一項送出的每個狀態各寫一列；同一項的各列用同一個 requestedAt 對應，所以 requestedAt 由這裡給，在同一個程序內嚴格遞增
// （同一毫秒的兩項也不會相同）。寫入失敗只回代碼，不拋出：紀錄失敗不能讓送出流程中斷在半途（呼叫者決定要不要記 log）。
import type { SendLogEntry } from '../db/index.js';

/** 紀錄元件的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。`send_log_write_failed`：寫入 DB 失敗。 */
export const SEND_LOG_ERROR_CODES = ['send_log_write_failed'] as const;
export type SendLogErrorCode = typeof SEND_LOG_ERROR_CODES[number];

/** 紀錄元件需要的寫入契約。 */
export interface SendLogStore {
  append(entry: SendLogEntry): number;
}

/** 失敗時 `cause` 是下層的代碼：repository 拋出的代碼（例如 send_log_invalid_state），或 SQLite 錯誤的 code（例如 ERR_SQLITE_ERROR）。 */
export type SendLogWriteResult = { ok: true; id: number } | { ok: false; code: SendLogErrorCode; cause?: string };

/** 純函式：拋出的錯誤 → 下層代碼。只取代碼形式的字串（小寫或大寫加底線），不取自由文字（可能含訊息內容）。 */
export function causeOf(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if (/^[a-z][a-z0-9_]*$/.test(error.message)) return error.message;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? code : undefined;
}

export interface SendLogger {
  /** 新一項的請求時間（毫秒）：目前時間，但一定大於上一次給出的值。 */
  nextRequestedAt(): number;
  record(entry: SendLogEntry): SendLogWriteResult;
}

/**
 * 純函式：核准的結果（F5〈規則〉：拒絕和逾時都要寫 send_log）→ 這一項要寫的 send_log 狀態與 error 代碼；核准時回 null（接著排入佇列）。
 * 取消（MCP 連線中斷）沒有對應的 send_log 狀態，記成 expired + approval_cancelled；建立待核准項目失敗記成 failed。
 */
export function approvalLogState(outcome: 'approved' | 'rejected' | 'expired' | 'cancelled' | 'error', code?: string):
  { state: 'rejected' | 'expired' | 'failed'; error: string } | null {
  if (outcome === 'approved') return null;
  if (outcome === 'rejected') return { state: 'rejected', error: code ?? 'approval_rejected' };
  if (outcome === 'error') return { state: 'failed', error: code ?? 'approval_store_failed' };
  return { state: 'expired', error: code ?? (outcome === 'cancelled' ? 'approval_cancelled' : 'approval_expired') };
}

/** 純函式：目前時間 `now` 與上一次給出的值 → 這次的 requestedAt。 */
export function nextIncreasing(now: number, previous: number): number {
  return now > previous ? now : previous + 1;
}

export function createSendLogger(store: SendLogStore, now: () => number = Date.now): SendLogger {
  let previous = 0;
  return {
    nextRequestedAt() {
      previous = nextIncreasing(now(), previous);
      return previous;
    },
    record(entry) {
      try {
        return { ok: true, id: store.append(entry) };
      } catch (error) {
        const cause = causeOf(error);
        return cause ? { ok: false, code: 'send_log_write_failed', cause } : { ok: false, code: 'send_log_write_failed' };
      }
    },
  };
}
