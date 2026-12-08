// F6 儀表板（T4.2）：聊天室列表與單一聊天室的權限。LineBridge 新寫；聊天室名稱與訊息範圍沿用 message-query.ts 的 SQL。
// 只讀 conversations、messages、permissions、send_log（T4.3）；寫入權限走 PermissionRepository.setLevel。
import type { SQLInputValue } from 'node:sqlite';
import type { ChatType } from '../../../shared/contracts/account.js';
import type { DatabaseSync } from '../sqlite.js';
import { CONVERSATION_TITLE_SQL, MESSAGE_SCOPE_WHERE_SQL, PEER_CONTACT_JOIN } from './message-query.js';
import { isPermissionLevel, type PermissionLevel } from './permissions.js';

export interface DashboardChatRecord {
  chatType: ChatType;
  chatId: string;
  /** 空字串表示 LINE 沒有提供名稱。 */
  title: string;
  unreadCount: number;
  /** 最新一則訊息的時間（毫秒）；沒有訊息時為 null。 */
  latestMessageAt: number | null;
  /** 設定過的等級；沒有設定過為 null。 */
  level: PermissionLevel | null;
}

/** 送出紀錄的一列（send_log 加上聊天室名稱，T4.3）。 */
export interface DashboardSendLogRecord {
  id: number;
  chatType: string;
  chatId: string;
  /** 空字串表示 LINE 沒有提供名稱，或 DB 裡已沒有這個聊天室。 */
  title: string;
  text: string | null;
  /** 毫秒。 */
  requestedAt: number;
  state: string;
  error: string | null;
}

type Row = Record<string, unknown>;

const SELECT_CHATS_SQL = `SELECT c.chat_type,
         c.chat_id,
         COALESCE(${CONVERSATION_TITLE_SQL}, '') AS title,
         c.unread_count,
         (SELECT MAX(m.occurred_at) FROM messages m
          WHERE m.chat_type = c.chat_type AND m.chat_id = c.chat_id AND ${MESSAGE_SCOPE_WHERE_SQL}) AS latest_occurred_at,
         p.level
  FROM conversations c
  ${PEER_CONTACT_JOIN}
  LEFT JOIN permissions p ON p.chat_type = c.chat_type AND p.chat_id = c.chat_id`;

function toRecord(row: Row): DashboardChatRecord {
  const latest = row.latest_occurred_at;
  return {
    chatType: String(row.chat_type) as ChatType,
    chatId: String(row.chat_id),
    title: typeof row.title === 'string' ? row.title : '',
    unreadCount: Number(row.unread_count),
    latestMessageAt: latest === null || latest === undefined ? null : Number(latest),
    level: isPermissionLevel(row.level) ? row.level : null,
  };
}

/** 紀錄頁篩選：時間（毫秒，含 from、不含 to）、內容與聊天室名稱的部分字串。 */
export interface SendLogFilter {
  from?: number;
  to?: number;
  text?: string;
  chat?: string;
}

/** 部分比對的 LIKE 樣式：\ % _ 跳脫成一般字元。 */
function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export class DashboardRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 全部聊天室（hidden 也列出，才能改回來）：未讀數多的在前，同數時最新訊息在前（F6〈畫面區塊〉）。 */
  listChats(): DashboardChatRecord[] {
    const rows = this.db.prepare(`${SELECT_CHATS_SQL}
      ORDER BY c.unread_count DESC, COALESCE(latest_occurred_at, 0) DESC, c.chat_type ASC, c.chat_id ASC`).all() as Row[];
    return rows.map(toRecord);
  }

  /**
   * 最近的 `limit` 筆送出紀錄，新到舊（F6：最近 50 筆 send_log）。
   * filter（2026-12-09 紀錄頁篩選欄）：requested_at 在 [from, to)、內容包含 text、聊天室名稱包含 chat（不分大小寫，% _ 當一般字元）。
   */
  listSendLog(limit: number, filter: SendLogFilter = {}): DashboardSendLogRecord[] {
    const where: string[] = [];
    const params: Record<string, SQLInputValue> = { limit };
    if (filter.from !== undefined) { where.push('s.requested_at >= $from'); params.from = filter.from; }
    if (filter.to !== undefined) { where.push('s.requested_at < $to'); params.to = filter.to; }
    if (filter.text) { where.push(`s.text LIKE $text ESCAPE '\\'`); params.text = likePattern(filter.text); }
    if (filter.chat) { where.push(`COALESCE(${CONVERSATION_TITLE_SQL}, '') LIKE $chat ESCAPE '\\'`); params.chat = likePattern(filter.chat); }
    const rows = this.db.prepare(`SELECT s.id, s.chat_type, s.chat_id, COALESCE(${CONVERSATION_TITLE_SQL}, '') AS title,
             s.text, s.requested_at, s.state, s.error
      FROM send_log s
      LEFT JOIN conversations c ON c.chat_type = s.chat_type AND c.chat_id = s.chat_id
      ${PEER_CONTACT_JOIN}
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY s.id DESC LIMIT $limit`).all(params) as Row[];
    return rows.map((row) => ({
      id: Number(row.id),
      chatType: String(row.chat_type),
      chatId: String(row.chat_id),
      title: typeof row.title === 'string' ? row.title : '',
      text: typeof row.text === 'string' ? row.text : null,
      requestedAt: Number(row.requested_at),
      state: String(row.state),
      error: typeof row.error === 'string' ? row.error : null,
    }));
  }

  /** 一個聊天室；DB 裡沒有時回 null。 */
  getChat(chatType: string, chatId: string): DashboardChatRecord | null {
    const params: Record<string, SQLInputValue> = { chatType, chatId };
    const row = this.db.prepare(`${SELECT_CHATS_SQL} WHERE c.chat_type = $chatType AND c.chat_id = $chatId`).get(params) as Row | undefined;
    return row ? toRecord(row) : null;
  }
}
