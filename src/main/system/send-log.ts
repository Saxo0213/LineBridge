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

export type SendLogWriteResult = { ok: true; id: number } | { ok: false; code: SendLogErrorCode };

export interface SendLogger {
  /** 新一項的請求時間（毫秒）：目前時間，但一定大於上一次給出的值。 */
  nextRequestedAt(): number;
  record(entry: SendLogEntry): SendLogWriteResult;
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
      } catch {
        return { ok: false, code: 'send_log_write_failed' };
      }
    },
  };
}
