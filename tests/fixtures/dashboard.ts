// T4.1 儀表板事件、T4.2 聊天室列表、T4.3 送出紀錄與同步狀態的假資料。聊天室 id 與送出內容都是假的。
import { DashboardRepository, migrate, openDatabase, PermissionRepository, SendLogRepository, SettingsRepository,
  type DatabaseSync, type SendLogEntry } from '../../src/main/db/index.ts';
import type { DashboardIpcDeps, DashboardStore } from '../../src/main/ipc/index.ts';
import { INITIAL_SYNC_SNAPSHOT } from '../../src/shared/dashboard-sync.ts';
import type { DashboardChat, DashboardEvent, DashboardPendingSend, DashboardSyncSnapshot } from '../../src/shared/ipc-contract.ts';
import { FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, seedReadFixture } from './mcp-read.ts';

/** DB 裡沒有的聊天室（送出紀錄的名稱為空字串）。 */
export const FAKE_MISSING_CHAT = 'cfake0000000000000000000000000000f';

/** T4.3：send_log 的假資料（依寫入順序；送出紀錄新到舊）。 */
export const FAKE_SEND_LOG: SendLogEntry[] = [
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, text: 'fake outgoing hello', requestedAt: 1_765_000_000_000, state: 'queued' },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, text: 'fake outgoing hello', requestedAt: 1_765_000_000_000, state: 'sent' },
  { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, text: null, requestedAt: 1_765_000_001_000, state: 'failed', error: 'file_dialog_not_found' },
  { chatType: 'group', chatId: FAKE_MISSING_CHAT, text: 'fake missing chat', requestedAt: 1_765_000_002_000, state: 'rejected' },
];

export function seedSendLog(db: DatabaseSync): void {
  const repo = new SendLogRepository(db);
  for (const entry of FAKE_SEND_LOG) repo.append(entry);
}

/** in-memory DB（seedReadFixture、未讀數、送出紀錄）與儀表板 store（和 src/main/index.ts createDashboardStore 相同的組合）。 */
export function openDashboardFixture(): { db: DatabaseSync; repo: DashboardRepository; store: DashboardStore } {
  const db = openDatabase(':memory:');
  migrate(db);
  seedReadFixture(db);
  seedDashboardUnread(db);
  seedSendLog(db);
  const repo = new DashboardRepository(db);
  const permissions = new PermissionRepository(db);
  const settings = new SettingsRepository(db);
  const store: DashboardStore = {
    listChats: () => repo.listChats(),
    getChat: (chatType, chatId) => repo.getChat(chatType, chatId),
    setLevel: (chatType, chatId, level) => permissions.setLevel(chatType, chatId, level),
    listSendLog: (limit) => repo.listSendLog(limit),
    isSendStopped: () => settings.isSendStopped(),
    setSendStopped: (stopped) => settings.setSendStopped(stopped),
  };
  return { db, repo, store };
}

export function dashboardDeps(store: DashboardStore | null, pending: DashboardPendingSend[] = [],
  snapshot: DashboardSyncSnapshot = INITIAL_SYNC_SNAPSHOT,
  decidePending: DashboardIpcDeps['decidePending'] = () => null): DashboardIpcDeps {
  return { store, listPending: () => pending, getSyncSnapshot: () => snapshot, decidePending };
}

/** T4.5：approval broker 的假 id（crypto.randomUUID 的形狀）。 */
export const FAKE_PENDING_IDS = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] as const;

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
  { type: 'syncStatus', seq: 1, state: 'importing', code: null, retryInMs: null },
  { type: 'syncProgress', seq: 2, stage: 'copying_snapshot', copiedBytes: '512', totalBytes: '2048', committedRows: '0', eligibleRows: null },
  { type: 'syncProgress', seq: 3, stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '300', eligibleRows: '1200' },
  { type: 'syncStatus', seq: 4, state: 'retrying', code: 'external_monitor_reader_failed:process_missing', retryInMs: 30_000 },
  { type: 'syncPolled', seq: 5, at: '2026-12-08T00:59:58.000Z' },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:00.000Z' },
  { type: 'pendingSendCreated', ...FAKE_PENDING_A },
  { type: 'pendingSendCreated', ...FAKE_PENDING_B },
  { type: 'pendingSendResolved', id: 'fake-pending-a', state: 'approved' },
  { type: 'sendLogAppended', id: 41, state: 'queued' },
  { type: 'sendLogAppended', id: 42, state: 'sent' },
  { type: 'syncPolled', seq: 6, at: '2026-12-08T01:00:04.000Z' },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:05.000Z' },
];

/** FAKE_DASHBOARD_EVENTS 全部套用後的同步狀態。 */
export const FAKE_SYNC_SNAPSHOT_AFTER_EVENTS: DashboardSyncSnapshot = {
  status: { state: 'retrying', code: 'external_monitor_reader_failed:process_missing', retryInMs: 30_000 },
  lastPollAt: '2026-12-08T01:00:04.000Z',
  progress: { stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '300', eligibleRows: '1200' },
  versions: { status: 4, lastPollAt: 6, progress: 3 },
};

/** T4.3 到達順序測試：較舊（seq 小）與較新（seq 大）的同步事件，以及只含其中一方的快照。 */
export const FAKE_OLD_POLL = { type: 'syncPolled', seq: 10, at: '2026-12-08T01:00:00.000Z' } as const satisfies DashboardEvent;
export const FAKE_NEW_POLL = { type: 'syncPolled', seq: 11, at: '2026-12-08T02:00:00.000Z' } as const satisfies DashboardEvent;
export const FAKE_OLD_STATUS = { type: 'syncStatus', seq: 12, state: 'monitoring', code: null, retryInMs: null } as const satisfies DashboardEvent;
export const FAKE_NEW_STATUS = { type: 'syncStatus', seq: 13, state: 'schema_changed', code: 'source_schema_unsupported',
  retryInMs: null } as const satisfies DashboardEvent;
export const FAKE_OLD_PROGRESS = { type: 'syncProgress', seq: 14, stage: 'counting_rows', copiedBytes: null, totalBytes: null,
  committedRows: '0', eligibleRows: null } as const satisfies DashboardEvent;
export const FAKE_NEW_PROGRESS = { type: 'syncProgress', seq: 15, stage: 'importing_history', copiedBytes: null, totalBytes: null,
  committedRows: '40', eligibleRows: '80' } as const satisfies DashboardEvent;
