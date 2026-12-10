// F9 call_answer 與 call_log 表（002_call_agent.sql）。LineBridge 新寫。
// 「可接聽」只有 IPC（儀表板）會修改；MCP 沒有修改它的工具。
import type { DatabaseSync } from '../sqlite.js';

export const CALL_LOG_ACTIONS = ['get_state', 'answer', 'decline', 'hang_up', 'set_camera', 'open_stream', 'stream_connect', 'stream_close'] as const;
export type CallLogAction = typeof CALL_LOG_ACTIONS[number];

export interface CallLogRecord {
  callId: string | null;
  chatType: string | null;
  chatId: string | null;
  action: CallLogAction;
  /** 結果碼（'ok' 或錯誤代碼）。不寫內容。 */
  result: string;
  /** 哪個 agent（登記的 id；LineBridge 啟動的 agent 是 'launched'；沒有登記是 null）。 */
  agentId?: string | null;
}

export interface CallLogRow extends CallLogRecord {
  id: number;
  at: number;
  agentId: string | null;
}

interface CallLogDbRow {
  id: number | bigint;
  at: number | bigint;
  call_id: string | null;
  chat_type: string | null;
  chat_id: string | null;
  action: string;
  result: string;
  agent_id: string | null;
}

export class CallRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 這個聊天室的個別接聽權限：true 可接聽、false 不可接聽、null 用預設。 */
  getCallAnswer(chatType: string, chatId: string): boolean | null {
    const row = this.db.prepare('SELECT allowed FROM call_answer WHERE chat_type = ? AND chat_id = ?').get(chatType, chatId) as
      { allowed: number | bigint } | undefined;
    return row ? Number(row.allowed) === 1 : null;
  }

  /** 這個聊天室實際能不能接（個別設定，沒有時用 defaultOn）。 */
  isCallAnswer(chatType: string, chatId: string, defaultOn: boolean): boolean {
    return this.getCallAnswer(chatType, chatId) ?? defaultOn;
  }

  /** 設定個別接聽權限（IPC 專用）；null 刪掉個別設定、改用預設。 */
  setCallAnswer(chatType: string, chatId: string, on: boolean | null): void {
    if (on === null) {
      this.db.prepare('DELETE FROM call_answer WHERE chat_type = ? AND chat_id = ?').run(chatType, chatId);
      return;
    }
    this.db.prepare(`INSERT INTO call_answer(chat_type, chat_id, allowed) VALUES (?, ?, ?)
      ON CONFLICT(chat_type, chat_id) DO UPDATE SET allowed = excluded.allowed, updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)`)
      .run(chatType, chatId, on ? 1 : 0);
  }

  /** 有個別接聽權限的聊天室（儀表板列表用）。 */
  listCallAnswer(): { chatType: string; chatId: string; on: boolean }[] {
    const rows = this.db.prepare('SELECT chat_type, chat_id, allowed FROM call_answer ORDER BY chat_type, chat_id').all() as unknown as
      { chat_type: string; chat_id: string; allowed: number | bigint }[];
    return rows.map((row) => ({ chatType: row.chat_type, chatId: row.chat_id, on: Number(row.allowed) === 1 }));
  }

  appendLog(record: CallLogRecord): void {
    this.db.prepare('INSERT INTO call_log(call_id, chat_type, chat_id, action, result, agent_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(record.callId, record.chatType, record.chatId, record.action, record.result, record.agentId ?? null);
  }

  /** 最近的 limit 筆紀錄，新到舊。 */
  listLog(limit: number): CallLogRow[] {
    const rows = this.db.prepare('SELECT id, at, call_id, chat_type, chat_id, action, result, agent_id FROM call_log ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as CallLogDbRow[];
    return rows.flatMap((row) => (CALL_LOG_ACTIONS as readonly string[]).includes(row.action)
      ? [{ id: Number(row.id), at: Number(row.at), callId: row.call_id, chatType: row.chat_type, chatId: row.chat_id,
          action: row.action as CallLogAction, result: row.result, agentId: row.agent_id }]
      : []);
  }
}
