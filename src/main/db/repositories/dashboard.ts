// F6 儀表板（T4.2）：聊天室列表與單一聊天室的權限。LineBridge 新寫；聊天室名稱與訊息範圍沿用 message-query.ts 的 SQL。
// 只讀 conversations、messages、permissions；寫入權限走 PermissionRepository.setLevel。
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

export class DashboardRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 全部聊天室（hidden 也列出，才能改回來）：未讀數多的在前，同數時最新訊息在前（F6〈畫面區塊〉）。 */
  listChats(): DashboardChatRecord[] {
    const rows = this.db.prepare(`${SELECT_CHATS_SQL}
      ORDER BY c.unread_count DESC, COALESCE(latest_occurred_at, 0) DESC, c.chat_type ASC, c.chat_id ASC`).all() as Row[];
    return rows.map(toRecord);
  }

  /** 一個聊天室；DB 裡沒有時回 null。 */
  getChat(chatType: string, chatId: string): DashboardChatRecord | null {
    const params: Record<string, SQLInputValue> = { chatType, chatId };
    const row = this.db.prepare(`${SELECT_CHATS_SQL} WHERE c.chat_type = $chatType AND c.chat_id = $chatId`).get(params) as Row | undefined;
    return row ? toRecord(row) : null;
  }
}
