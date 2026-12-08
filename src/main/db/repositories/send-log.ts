// F2 send_log 表：代傳紀錄，只能新增（001_init.sql 的 trigger 擋 UPDATE、DELETE、REPLACE）。LineBridge 新寫。
// 一項送出的每個狀態（queued → sent／failed／unknown／skipped…）各新增一列；同一項的各列以 (chat_type, chat_id, requested_at) 對應，
// requested_at 由系統的紀錄元件給（同一個程序內嚴格遞增，src/main/system/send-log.ts）。
import type { DatabaseSync } from '../sqlite.js';

/** send_log repository 的錯誤代碼（拋出的 Error message）。`send_log_invalid_state`：state 不在 SEND_LOG_STATES。 */
export const SEND_LOG_STORE_ERROR_CODES = ['send_log_invalid_state'] as const;

/** send_log.state（和 001_init.sql 的 CHECK 一致）。 */
export const SEND_LOG_STATES = ['queued', 'sent', 'confirmed', 'failed', 'unknown', 'skipped', 'denied', 'rejected', 'expired'] as const;
export type SendLogState = typeof SEND_LOG_STATES[number];

export function isSendLogState(value: unknown): value is SendLogState {
  return typeof value === 'string' && (SEND_LOG_STATES as readonly string[]).includes(value);
}

export interface SendLogEntry {
  chatType: string;
  chatId: string;
  /** 要送出的文字；沒有文字的項目為 null。 */
  text: string | null;
  /** 這一項的請求時間（毫秒）。 */
  requestedAt: number;
  state: SendLogState;
  /** 送達確認找到的訊息 ID（confirmed 時）。 */
  messageId?: string | null;
  /** 失敗原因的代碼（不是自由文字）。 */
  error?: string | null;
}

export interface SendLogRecord extends SendLogEntry {
  id: number;
  messageId: string | null;
  error: string | null;
}

interface SendLogRow {
  id: number | bigint;
  chat_type: string;
  chat_id: string;
  text: string | null;
  requested_at: number | bigint;
  state: string;
  message_id: string | null;
  error: string | null;
}

function toRecord(row: SendLogRow): SendLogRecord | null {
  if (!isSendLogState(row.state)) return null;
  return { id: Number(row.id), chatType: row.chat_type, chatId: row.chat_id, text: row.text, requestedAt: Number(row.requested_at),
    state: row.state, messageId: row.message_id, error: row.error };
}

export class SendLogRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 新增一列，回傳 id。state 不合法時拋出（DB 的 CHECK 也會擋）。 */
  append(entry: SendLogEntry): number {
    if (!isSendLogState(entry.state)) throw new Error('send_log_invalid_state');
    const result = this.db.prepare(`INSERT INTO send_log(chat_type, chat_id, text, requested_at, state, message_id, error)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(entry.chatType, entry.chatId, entry.text, entry.requestedAt, entry.state,
      entry.messageId ?? null, entry.error ?? null);
    return Number(result.lastInsertRowid);
  }

  /** 最近的 `limit` 列，新到舊（儀表板送出紀錄用，F6）。 */
  listRecent(limit: number): SendLogRecord[] {
    const rows = this.db.prepare(`SELECT id, chat_type, chat_id, text, requested_at, state, message_id, error FROM send_log
      ORDER BY id DESC LIMIT ?`).all(limit) as unknown as SendLogRow[];
    return rows.flatMap((row) => toRecord(row) ?? []);
  }
}
