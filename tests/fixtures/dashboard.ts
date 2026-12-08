// T4.1 儀表板事件、T4.2 聊天室列表的假資料。聊天室 id 與送出內容都是假的。
import type { DatabaseSync } from '../../src/main/db/index.ts';
import type { DashboardChat, DashboardEvent } from '../../src/shared/ipc-contract.ts';
import { FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT } from './mcp-read.ts';

/** T4.2：在 seedReadFixture 之上設定未讀數（direct 與 group 同數，用來確認同數時最新訊息在前）。 */
export const FAKE_UNREAD = [
  { chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, unread: 5 },
  { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, unread: 3 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, unread: 3 },
] as const;

export function seedDashboardUnread(db: DatabaseSync): void {
  const update = db.prepare('UPDATE conversations SET unread_count = ? WHERE chat_type = ? AND chat_id = ?');
  for (const row of FAKE_UNREAD) update.run(row.unread, row.chatType, row.chatId);
}

/** T4.2 純函式用的畫面列。 */
export const FAKE_DASHBOARD_CHATS: DashboardChat[] = [
  { chatType: 'group', chatId: 'fake-group-1', title: 'Fake Group', unreadCount: 4, latestMessageAt: '2026-12-08T01:00:00.000Z',
    level: 'read', levelIsDefault: true },
  { chatType: 'direct', chatId: 'fake-direct-1', title: '', unreadCount: 2, latestMessageAt: null, level: 'confirm', levelIsDefault: false },
  { chatType: 'group', chatId: 'fake-group-2', title: 'Fake Quiet', unreadCount: 0, latestMessageAt: null, level: 'hidden', levelIsDefault: false },
];

export const FAKE_PENDING_A = {
  id: 'fake-pending-a', chatType: 'group', chatId: 'fake-group-1', items: [{ type: 'text', text: 'Fake hello' }],
  requestedAt: 1_765_000_000_000, expiresAt: 1_765_000_600_000,
};
export const FAKE_PENDING_B = {
  id: 'fake-pending-b', chatType: 'direct', chatId: 'fake-direct-1', items: [{ type: 'file', path: 'C:\\Fake\\a.png' }],
  requestedAt: 1_765_000_001_000, expiresAt: 1_765_000_601_000,
};

export const FAKE_DASHBOARD_EVENTS: DashboardEvent[] = [
  { type: 'syncStatus', state: 'importing', code: null, retryInMs: null },
  { type: 'syncStatus', state: 'retrying', code: 'external_monitor_reader_failed:process_missing', retryInMs: 30_000 },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:00.000Z' },
  { type: 'pendingSendCreated', ...FAKE_PENDING_A },
  { type: 'pendingSendCreated', ...FAKE_PENDING_B },
  { type: 'pendingSendResolved', id: 'fake-pending-a', state: 'approved' },
  { type: 'sendLogAppended', id: 41, state: 'queued' },
  { type: 'sendLogAppended', id: 42, state: 'sent' },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:05.000Z' },
];
