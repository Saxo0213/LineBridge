// T4.2 儀表板：聊天室列表的查詢、權限預覽／執行的 IPC、畫面的純函式。只用假資料，只斷言輸入輸出。
import { afterEach, describe, expect, it } from 'vitest';
import { DashboardRepository, migrate, openDatabase, PermissionRepository, type DashboardChatRecord,
  type DatabaseSync } from '../../src/main/db/index.ts';
import { createDashboardIpcHandlers, type DashboardStore } from '../../src/main/ipc/index.ts';
import { DashboardIpcError, unwrapDashboardResult } from '../../src/renderer/api.ts';
import { chatKey, replaceChat, totalUnread } from '../../src/renderer/components/dashboard-model.ts';
import type { DashboardChat } from '../../src/shared/ipc-contract.ts';
import { FAKE_DASHBOARD_CHATS, FAKE_PENDING_A, seedDashboardUnread } from '../fixtures/dashboard.ts';
import { at, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT, isoAt, seedReadFixture } from '../fixtures/mcp-read.ts';

let db: DatabaseSync | null = null;
afterEach(() => {
  db?.close();
  db = null;
});

function setup(): { repo: DashboardRepository; store: DashboardStore } {
  const opened = openDatabase(':memory:');
  db = opened;
  migrate(opened);
  seedReadFixture(opened);
  seedDashboardUnread(opened);
  const repo = new DashboardRepository(opened);
  const permissions = new PermissionRepository(opened);
  const store: DashboardStore = {
    listChats: () => repo.listChats(),
    getChat: (chatType, chatId) => repo.getChat(chatType, chatId),
    setLevel: (chatType, chatId, level) => permissions.setLevel(chatType, chatId, level),
  };
  return { repo, store };
}

describe('DashboardRepository', () => {
  it('lists every chat, most unread first, then newest message first', () => {
    const { repo } = setup();
    expect(repo.listChats()).toEqual<DashboardChatRecord[]>([
      { chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, title: 'Fake Community', unreadCount: 5, latestMessageAt: null, level: null },
      { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', unreadCount: 3, latestMessageAt: at(6), level: null },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 3, latestMessageAt: at(4.8), level: null },
      { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group', unreadCount: 0, latestMessageAt: at(7), level: 'hidden' },
    ]);
  });

  it('reads one chat, or null when the chat is not in the DB', () => {
    const { repo } = setup();
    expect(repo.getChat('group', FAKE_HIDDEN_CHAT)?.level).toBe('hidden');
    expect(repo.getChat('direct', FAKE_GROUP_CHAT)).toBeNull();
  });
});

describe('createDashboardIpcHandlers', () => {
  it('lists chats with the default level applied', () => {
    const { store } = setup();
    const result = createDashboardIpcHandlers({ store, listPending: () => [] }).listChats();
    expect(result.ok && result.value.map((chat) => [chat.chatId, chat.level, chat.levelIsDefault, chat.latestMessageAt])).toEqual([
      [FAKE_COMMUNITY_CHAT, 'read', true, null],
      [FAKE_DIRECT_CHAT, 'read', true, isoAt(6)],
      [FAKE_GROUP_CHAT, 'read', true, isoAt(4.8)],
      [FAKE_HIDDEN_CHAT, 'hidden', false, isoAt(7)],
    ]);
  });

  it('returns an empty list without a DB, and the broker pending list as given', () => {
    const handlers = createDashboardIpcHandlers({ store: null, listPending: () => [FAKE_PENDING_A] });
    expect(handlers.listChats()).toEqual({ ok: true, value: [] });
    expect(handlers.listPending()).toEqual({ ok: true, value: [FAKE_PENDING_A] });
  });

  it('previews a change without writing', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers({ store, listPending: () => [] });
    expect(handlers.previewPermission({ chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'confirm' })).toEqual({
      ok: true, value: { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', from: 'read', to: 'confirm' } });
    expect(repo.getChat('group', FAKE_GROUP_CHAT)?.level).toBeNull();
  });

  it('applies a confirmed change and returns the updated row', () => {
    const { repo, store } = setup();
    const changes: unknown[] = [];
    const handlers = createDashboardIpcHandlers({ store, listPending: () => [] }, { onPermissionChanged: (change) => changes.push(change) });
    const result = handlers.applyPermission({ chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' });
    expect(result.ok && [result.value.level, result.value.levelIsDefault]).toEqual(['auto', false]);
    expect(repo.getChat('group', FAKE_GROUP_CHAT)?.level).toBe('auto');
    expect(changes).toEqual([{ chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' }]);
  });

  it('does not write when the level changed after the preview', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers({ store, listPending: () => [] });
    expect(handlers.applyPermission({ chatType: 'group', chatId: FAKE_HIDDEN_CHAT, from: 'read', to: 'auto' }))
      .toEqual({ ok: false, code: 'dashboard_permission_changed', cause: null });
    expect(repo.getChat('group', FAKE_HIDDEN_CHAT)?.level).toBe('hidden');
  });

  it.each([
    ['preview', { chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'admin' }, 'permission_invalid_level'],
    ['preview', { chatType: 'square', chatId: FAKE_GROUP_CHAT, level: 'read' }, 'permission_invalid_chat_type'],
    ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'admin' }, null],
    ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto', extra: 1 }, null],
  ] as const)('rejects invalid %s input %j', (kind, input, cause) => {
    const { store } = setup();
    const errors: unknown[] = [];
    const handlers = createDashboardIpcHandlers({ store, listPending: () => [] }, { onError: (code, c) => errors.push([code, c]) });
    const result = kind === 'preview' ? handlers.previewPermission(input) : handlers.applyPermission(input);
    expect(result).toEqual({ ok: false, code: 'dashboard_invalid_input', cause });
    expect(errors).toEqual([['dashboard_invalid_input', cause]]);
  });

  it('reports a missing chat, a missing DB and a failed write by code', () => {
    const { store } = setup();
    const missing = { chatType: 'direct', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' };
    expect(createDashboardIpcHandlers({ store, listPending: () => [] }).applyPermission(missing))
      .toEqual({ ok: false, code: 'dashboard_chat_not_found', cause: null });
    expect(createDashboardIpcHandlers({ store: null, listPending: () => [] }).previewPermission({ ...missing, level: 'read' }))
      .toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
    const failing: DashboardStore = { ...store, setLevel: () => { throw Object.assign(new Error('fake'), { code: 'ERR_SQLITE_ERROR' }); } };
    expect(createDashboardIpcHandlers({ store: failing, listPending: () => [] })
      .applyPermission({ chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' }))
      .toEqual({ ok: false, code: 'dashboard_write_failed', cause: 'ERR_SQLITE_ERROR' });
  });
});

describe('unwrapDashboardResult', () => {
  it('returns the value, or throws with the code and the lower-layer cause', () => {
    expect(unwrapDashboardResult({ ok: true, value: 3 })).toBe(3);
    let thrown: unknown = null;
    try {
      unwrapDashboardResult({ ok: false, code: 'dashboard_write_failed', cause: 'ERR_SQLITE_ERROR' });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(DashboardIpcError);
    expect([(thrown as DashboardIpcError).code, (thrown as DashboardIpcError).cause]).toEqual(['dashboard_write_failed', 'ERR_SQLITE_ERROR']);
  });
});

describe('dashboard-model', () => {
  it('sums unread counts', () => {
    expect(totalUnread(FAKE_DASHBOARD_CHATS)).toBe(6);
    expect(totalUnread([])).toBe(0);
  });

  it('replaces only the row with the same chat type and id', () => {
    const [first, second, third] = FAKE_DASHBOARD_CHATS as [DashboardChat, DashboardChat, DashboardChat];
    const updated: DashboardChat = { ...second, level: 'auto' };
    expect(replaceChat(FAKE_DASHBOARD_CHATS, updated)).toEqual([first, updated, third]);
    expect(chatKey({ chatType: 'group', chatId: 'a' })).not.toBe(chatKey({ chatType: 'direct', chatId: 'a' }));
  });
});
