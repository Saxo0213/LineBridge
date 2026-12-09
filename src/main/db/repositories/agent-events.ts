// F9 message_received 的來源：同步寫入的新訊息（LineBridge 新寫）。
// 用 messages 的 rowid 當水位：啟動時取目前最大值，之後每輪只看比水位大的資料列，所以初次匯入與舊訊息不觸發。
// 只回 id 與聊天室，不回訊息內容（F9：事件 prompt 不含內容）。
import type { DatabaseSync } from '../sqlite.js';

export interface IncomingMessageRow {
  rowid: number;
  messageId: string;
  chatType: string;
  chatId: string;
  title: string;
}

interface DbRow {
  rowid: number | bigint;
  message_id: string;
  chat_type: string;
  chat_id: string;
  title: string;
}

export class AgentEventRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 目前 messages 的最大 rowid；沒有訊息時是 0。 */
  maxMessageRowid(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS max FROM messages').get() as { max: number | bigint };
    return Number(row.max);
  }

  /** 水位之後、別人傳來的訊息（sender_id 不是自己），依寫入順序，最多 limit 筆。 */
  listIncomingAfter(afterRowid: number, ownMid: string, limit: number): IncomingMessageRow[] {
    const rows = this.db.prepare(`SELECT m.rowid AS rowid, m.message_id, m.chat_type, m.chat_id, c.title
      FROM messages m JOIN conversations c ON c.chat_type = m.chat_type AND c.chat_id = m.chat_id
      WHERE m.rowid > ? AND m.sender_id <> ? ORDER BY m.rowid LIMIT ?`).all(afterRowid, ownMid, limit) as unknown as DbRow[];
    return rows.map((row) => ({ rowid: Number(row.rowid), messageId: row.message_id, chatType: row.chat_type, chatId: row.chat_id,
      title: row.title }));
  }
}
