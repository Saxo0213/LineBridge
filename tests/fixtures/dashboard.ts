// T4.1 儀表板事件、T4.2 聊天室列表、T4.3 送出紀錄與同步狀態的假資料。聊天室 id 與送出內容都是假的。
import { DashboardRepository, migrate, openDatabase, PermissionRepository, SendLogRepository, SettingsRepository,
  type DatabaseSync, type SendLogEntry } from '../../src/main/db/index.ts';
import type { DashboardIpcDeps, DashboardIpcResult, DashboardStore } from '../../src/main/ipc/index.ts';
import type { ApprovalDecideResult } from '../../src/main/permissions/index.ts';
import { INITIAL_SYNC_SNAPSHOT } from '../../src/shared/dashboard-sync.ts';
import type { DashboardChat, DashboardEvent, DashboardPendingSend, DashboardSendLogEntry, DashboardSyncProgress,
  DashboardSyncSnapshot } from '../../src/shared/ipc-contract.ts';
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
    clearLevel: (chatType, chatId) => permissions.clearLevel(chatType, chatId),
    getDefaultLevel: () => settings.getDefaultPermissionLevel(),
    setDefaultLevel: (level) => settings.setDefaultPermissionLevel(level),
    listSendLog: (limit, filter) => repo.listSendLog(limit, filter),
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
/** 沒有 DB 時傳給 dashboardDeps 的 store；沒有等待中的送出。 */
export const FAKE_NO_DASHBOARD_STORE = null;
export const FAKE_NO_PENDING_SENDS: DashboardPendingSend[] = [];
/** pending send 的決定：核准（其他為拒絕）。 */
export const FAKE_APPROVE_DECISION = 'approve';
/** 時限永遠不到的計時器替身回傳的 timer id。 */
export const FAKE_NEVER_TIMER_ID = 0;

/** T4.3：listSendLog 的結果（FAKE_SEND_LOG 新到舊，附 seedReadFixture 的聊天室名稱；DB 裡沒有的聊天室名稱是空字串）。 */
export const FAKE_SEND_LOG_ENTRIES: DashboardSendLogEntry[] = [
  { id: 4, chatType: 'group', chatId: FAKE_MISSING_CHAT, title: '', text: 'fake missing chat',
    requestedAt: new Date(1_765_000_002_000).toISOString(), state: 'rejected', error: null },
  { id: 3, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', text: null,
    requestedAt: new Date(1_765_000_001_000).toISOString(), state: 'failed', error: 'file_dialog_not_found' },
  { id: 2, chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', text: 'fake outgoing hello',
    requestedAt: new Date(1_765_000_000_000).toISOString(), state: 'sent', error: null },
  { id: 1, chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', text: 'fake outgoing hello',
    requestedAt: new Date(1_765_000_000_000).toISOString(), state: 'queued', error: null },
];

/** T4.3：送出紀錄只取最新幾筆（輸入筆數、預期的 id）。 */
export const FAKE_SEND_LOG_LIMIT_CASE = { limit: 2, ids: [4, 3] } as const;

/** 紀錄頁篩選欄（2026-12-09）：條件 → 符合的 id（新到舊）。%、_ 當一般字元；空白字串不算條件；時間含 from、不含 to。 */
export const FAKE_SEND_LOG_FILTER_CASES: { filter: Record<string, unknown>; ids: number[] }[] = [
  { filter: {}, ids: [4, 3, 2, 1] },
  { filter: { text: 'HELLO' }, ids: [2, 1] },
  { filter: { chat: 'buddy' }, ids: [3] },
  { filter: { text: '%' }, ids: [] },
  { filter: { text: '   ', chat: '' }, ids: [4, 3, 2, 1] },
  { filter: { from: new Date(1_765_000_001_000).toISOString() }, ids: [4, 3] },
  { filter: { to: new Date(1_765_000_001_000).toISOString() }, ids: [2, 1] },
  { filter: { from: new Date(1_765_000_000_000).toISOString(), to: new Date(1_765_000_002_000).toISOString(), chat: 'group' }, ids: [2, 1] },
];
/** 不合法的篩選條件：多餘欄位、時間格式不對、文字超過 200 字。 */
export const FAKE_SEND_LOG_INVALID_FILTERS: unknown[] = [{ state: 'sent' }, { from: '2026-12-09' }, { text: 'x'.repeat(201) }, 'text'];
export const FAKE_SEND_LOG_INVALID_RESULT = { ok: false, code: 'dashboard_invalid_input', cause: null } as const;

/** T4.3：全域停送開關的權限設定（送出前再確認用）。 */
export const FAKE_SEND_STOP_LEVELS = [
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'auto' },
  { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, level: 'confirm' },
] as const;

/** 送出前再確認的一筆：目標、是否已核准、預期代碼（null＝可以送出）。 */
export type FakeRecheckCase = [{ chatType: string; chatId: string }, boolean, string | null];

/** T4.3：停送開關的初始值與送出前再確認的結果。 */
export const FAKE_SEND_STOP_INITIAL: { result: DashboardIpcResult<boolean>; rechecks: FakeRecheckCase[] } = {
  result: { ok: true, value: false },
  rechecks: [[{ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false, null]],
};

/** T4.3：依序切換停送開關：輸入、回傳結果、之後送出前再確認的結果。 */
export const FAKE_SEND_STOP_STEPS: { input: { stopped: boolean }; result: DashboardIpcResult<boolean>; rechecks: FakeRecheckCase[] }[] = [
  { input: { stopped: true }, result: { ok: true, value: true }, rechecks: [
    [{ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false, 'permission_send_stopped'],
    [{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }, true, 'permission_send_stopped'],
  ] },
  { input: { stopped: false }, result: { ok: true, value: false }, rechecks: [[{ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false, null]] },
];

/** T4.3：DB 寫入失敗的錯誤，與對應的 IPC 結果。 */
export const FAKE_STORE_WRITE_ERROR = Object.assign(new Error('fake'), { code: 'ERR_SQLITE_ERROR' });
export const FAKE_STORE_WRITE_FAILED: DashboardIpcResult<boolean> = { ok: false, code: 'dashboard_write_failed', cause: 'ERR_SQLITE_ERROR' };

/** T4.3：不影響同步狀態的事件。 */
export const FAKE_NON_SYNC_EVENT: DashboardEvent = { type: 'sendLogAppended', id: 1, state: 'sent' };

/** T4.3：不合法的停送開關輸入。 */
export const FAKE_INVALID_SEND_STOPPED_INPUTS: unknown[] = [{ stopped: 'yes' }, { stopped: true, extra: 1 }, null, true];

/** T4.5：不是陣列的 items。 */
export const FAKE_PENDING_ITEMS_NOT_A_LIST: unknown = 'not a list';
export const FAKE_PENDING_ITEMS_NOT_A_LIST_VIEW = [{ kind: 'unknown' }];

/** T4.3：匯入進度 → 百分比（M4 里程碑審查 P3：假資料集中在 fixtures）。 */
export const FAKE_PROGRESS_PERCENT_CASES: [DashboardSyncProgress, number | null][] = [
  [{ stage: 'copying_snapshot', copiedBytes: '512', totalBytes: '2048', committedRows: '0', eligibleRows: null }, 25],
  [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '300', eligibleRows: '1200' }, 25],
  [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '99999999999999999999', eligibleRows: '99999999999999999999' }, 100],
  [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: '0' }, null],
  [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: null }, null],
  [{ stage: 'counting_rows', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: '10' }, null],
  [{ stage: 'copying_snapshot', copiedBytes: 'x', totalBytes: '10', committedRows: '0', eligibleRows: null }, null],
];

/** T4.5：approval broker 的假 id（crypto.randomUUID 的形狀）。 */
export const FAKE_PENDING_IDS = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] as const;
/** 假 id 用完之後 newId 回傳的值（測試不應該用到）。 */
export const FAKE_PENDING_ID_FALLBACK = 'unexpected';

/** T4.5：固定的現在時刻與等待上限（F5：600 秒）。 */
export const FAKE_PENDING_NOW = 1_765_000_000_000;
export const FAKE_PENDING_TIMEOUT_MS = 600_000;

/** T4.5：核准第一筆、拒絕第二筆之後，等待中的呼叫拿到的結果與 pending_sends 的資料列。 */
export const FAKE_PENDING_DECIDED = {
  outcomes: [{ outcome: 'approved', id: FAKE_PENDING_IDS[0] }, { outcome: 'rejected', id: FAKE_PENDING_IDS[1], code: 'approval_rejected' }],
  rows: [{ state: 'approved', decidedAt: FAKE_PENDING_NOW }, { state: 'rejected', decidedAt: FAKE_PENDING_NOW }],
  decisions: ['approve', 'reject'],
} as const;

/** T4.5：IPC 的成功與固定錯誤結果。 */
export const FAKE_DECIDE_OK: DashboardIpcResult<null> = { ok: true, value: null };
export const FAKE_DECIDE_NOT_FOUND: DashboardIpcResult<null> = { ok: false, code: 'dashboard_pending_not_found', cause: 'approval_not_pending' };

/** T4.5：核准／拒絕的輸入（renderer 送來的 `{ id }`）。 */
export const FAKE_DECISION_INPUT_A = { id: FAKE_PENDING_IDS[0] };
export const FAKE_DECISION_INPUT_B = { id: FAKE_PENDING_IDS[1] };
/** T4.5：核准元件替身的成功回傳。 */
export const FAKE_BROKER_OK: ApprovalDecideResult = { ok: true };

/** T4.5：核准元件的回傳結果 → dashboard IPC 的結果（下層代碼保留在 cause，M4 里程碑審查 P2）。 */
export const FAKE_DECIDE_RESULT_CASES: [ApprovalDecideResult, DashboardIpcResult<null>][] = [
  [{ ok: false, code: 'approval_not_pending' }, { ok: false, code: 'dashboard_pending_not_found', cause: 'approval_not_pending' }],
  [{ ok: false, code: 'approval_expired' }, { ok: false, code: 'dashboard_pending_expired', cause: 'approval_expired' }],
  [{ ok: false, code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' },
    { ok: false, code: 'dashboard_write_failed', cause: 'approval_store_failed:ERR_SQLITE_ERROR' }],
  [{ ok: false, code: 'approval_store_failed' }, { ok: false, code: 'dashboard_write_failed', cause: 'approval_store_failed' }],
];

/** T4.5：不合法的核准／拒絕輸入。 */
export const FAKE_INVALID_DECISION_INPUTS: [string, unknown][] = [
  ['a missing id', {}],
  ['an id that is not a UUID', { id: 'fake-pending-a' }],
  ['an extra field', { id: FAKE_PENDING_IDS[0], extra: 1 }],
  ['a non-object', FAKE_PENDING_IDS[0]],
];

/** T4.5：倒數（expiresAt、現在時刻、剩餘秒數、顯示文字）。 */
export const FAKE_COUNTDOWN_CASES: [number, number, number, string][] = [
  [FAKE_PENDING_NOW + FAKE_PENDING_TIMEOUT_MS, FAKE_PENDING_NOW, 600, '10:00'],
  [FAKE_PENDING_NOW + FAKE_PENDING_TIMEOUT_MS, FAKE_PENDING_NOW + 1, 600, '10:00'],
  [FAKE_PENDING_NOW + 61_000, FAKE_PENDING_NOW, 61, '1:01'],
  [FAKE_PENDING_NOW + 999, FAKE_PENDING_NOW, 1, '0:01'],
  [FAKE_PENDING_NOW, FAKE_PENDING_NOW, 0, '0:00'],
  [FAKE_PENDING_NOW, FAKE_PENDING_NOW + 5_000, 0, '0:00'],
];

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

/** T4.5：待確認送出的請求（approval broker 的 request；M4 里程碑審查 P3：假資料集中在 fixtures）。 */
export const FAKE_PENDING_REQUEST_A = { chatType: FAKE_PENDING_A.chatType, chatId: FAKE_PENDING_A.chatId, items: FAKE_PENDING_A.items };
export const FAKE_PENDING_REQUEST_B = { chatType: FAKE_PENDING_B.chatType, chatId: FAKE_PENDING_B.chatId, items: FAKE_PENDING_B.items };

/** T4.5：卡片要顯示的項目（文字、檔案、不認得的形狀）與顯示結果。 */
export const FAKE_PENDING_ITEMS_MIXED: unknown[] = [...FAKE_PENDING_A.items, ...FAKE_PENDING_B.items, { type: 'sticker', id: 1 }, null];
export const FAKE_PENDING_ITEMS_MIXED_VIEW = [{ kind: 'text', text: 'Fake hello' }, { kind: 'file', path: 'C:\\Fake\\a.png' },
  { kind: 'unknown' }, { kind: 'unknown' }];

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
  { type: 'agentQuestionsChanged' },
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

/**
 * 聊天室列表重新讀取的時機（M4 里程碑審查 P2）：依序套用的事件、套用後的 key。
 * 匯入中與 poll 不改變 key；進度到 complete、狀態變成 monitoring 時改成那個事件的 seq。
 */
export const FAKE_CHAT_REFRESH_STEPS: [DashboardEvent, number][] = [
  [{ type: 'syncStatus', seq: 20, state: 'importing', code: null, retryInMs: null }, 0],
  [{ type: 'syncProgress', seq: 21, stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '10', eligibleRows: '20' }, 0],
  [{ type: 'syncProgress', seq: 22, stage: 'complete', copiedBytes: null, totalBytes: null, committedRows: '20', eligibleRows: '20' }, 22],
  [{ type: 'syncStatus', seq: 23, state: 'monitoring', code: null, retryInMs: null }, 23],
  [{ type: 'syncPolled', seq: 24, at: '2026-12-08T03:00:00.000Z' }, 23],
  [{ type: 'syncStatus', seq: 25, state: 'retrying', code: 'external_monitor_reader_failed:process_missing', retryInMs: 30_000 }, 22],
  [{ type: 'syncStatus', seq: 26, state: 'monitoring', code: null, retryInMs: null }, 26],
];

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

/** 共用的 IPC 錯誤結果：輸入不合法、DB 沒有開啟或核准元件還沒建立。 */
export const FAKE_INVALID_INPUT_RESULT = { ok: false, code: 'dashboard_invalid_input', cause: null } as const;
export const FAKE_UNAVAILABLE_RESULT = { ok: false, code: 'dashboard_unavailable', cause: null } as const;

/** T4.3：getSyncSnapshot 回傳 main 保存的最新值。 */
export const FAKE_SYNC_SNAPSHOT_RESULT = { ok: true, value: FAKE_SYNC_SNAPSHOT_AFTER_EVENTS } as const;
/** T4.3：還沒有任何同步事件時，聊天室列表的刷新 key。 */
export const FAKE_CHAT_REFRESH_INITIAL_KEY = 0;
/** T4.3：listSendLog 的結果，以及沒有 DB 時的空清單。 */
export const FAKE_SEND_LOG_RESULT = { ok: true, value: FAKE_SEND_LOG_ENTRIES } as const;
export const FAKE_SEND_LOG_EMPTY_RESULT = { ok: true, value: [] } as const;
/** T4.3：送出前再確認的設定（和 src/main/index.ts 相同：社群與討論串不能送出）。 */
export const FAKE_SEND_RECHECK_CONFIG = { unsendableChatTypes: ['community', 'thread'] } as const;
/** T4.3：打開停送開關的輸入；不合法輸入之後停送開關仍是關閉。 */
export const FAKE_SEND_STOP_ON_INPUT = { stopped: true };
export const FAKE_SEND_STOPPED_AFTER_INVALID = false;
