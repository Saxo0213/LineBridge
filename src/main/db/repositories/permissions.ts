// F5 permissions 表：以聊天室為單位保存權限等級（F2〈LineBridge 自有表〉）。LineBridge 新寫，不參考 LINEJS（F5 開頭）。
// 沒有資料列的聊天室在 DB 層回傳 null，表示使用預設等級（settings 的 default_permission_level，沒有設定時是 read）；
// 套用預設值在 src/main/index.ts 組合權限判斷的資料時做。
// 只有 IPC（儀表板）會呼叫 setLevel；MCP 沒有修改權限的工具（F5〈規則〉）。
import type { DatabaseSync } from '../sqlite.js';

/** 權限等級（F5〈權限等級〉），和 001_init.sql permissions.level 的 CHECK 一致。 */
export const PERMISSION_LEVELS = ['hidden', 'read', 'confirm', 'auto'] as const;
export type PermissionLevel = typeof PERMISSION_LEVELS[number];

export function isPermissionLevel(value: unknown): value is PermissionLevel {
  return typeof value === 'string' && (PERMISSION_LEVELS as readonly string[]).includes(value);
}

export interface PermissionRecord {
  chatType: string;
  chatId: string;
  level: PermissionLevel;
  updatedAt: number;
}

interface PermissionRow {
  chat_type: string;
  chat_id: string;
  level: string;
  updated_at: number | bigint;
}

function toRecord(row: PermissionRow): PermissionRecord | null {
  if (!isPermissionLevel(row.level)) return null;
  return { chatType: row.chat_type, chatId: row.chat_id, level: row.level, updatedAt: Number(row.updated_at) };
}

export class PermissionRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 這個聊天室設定過的等級；沒有設定過回傳 null。 */
  getLevel(chatType: string, chatId: string): PermissionLevel | null {
    const row = this.db.prepare('SELECT chat_type, chat_id, level, updated_at FROM permissions WHERE chat_type = ? AND chat_id = ?')
      .get(chatType, chatId) as PermissionRow | undefined;
    return row ? toRecord(row)?.level ?? null : null;
  }

  /** 設定等級（IPC 專用）。等級不合法時拋出，DB 的 CHECK 也會擋。updated_at 取 DB 目前時間（毫秒）。 */
  setLevel(chatType: string, chatId: string, level: PermissionLevel): void {
    if (!isPermissionLevel(level)) throw new Error('permission_invalid_level');
    this.db.prepare(`INSERT INTO permissions(chat_type, chat_id, level) VALUES (?, ?, ?)
      ON CONFLICT(chat_type, chat_id) DO UPDATE SET level = excluded.level,
        updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)`).run(chatType, chatId, level);
  }

  /** 移除這個聊天室的個別設定，改回使用預設等級（IPC 專用）。 */
  clearLevel(chatType: string, chatId: string): void {
    this.db.prepare('DELETE FROM permissions WHERE chat_type = ? AND chat_id = ?').run(chatType, chatId);
  }

  /** 所有設定過的聊天室（儀表板列表用）。 */
  listPermissions(): PermissionRecord[] {
    const rows = this.db.prepare('SELECT chat_type, chat_id, level, updated_at FROM permissions ORDER BY chat_type, chat_id')
      .all() as unknown as PermissionRow[];
    return rows.flatMap((row) => toRecord(row) ?? []);
  }
}
