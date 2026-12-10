// T4.2 儀表板：聊天室列表的查詢、權限預覽／執行的 IPC、畫面的純函式。只用假資料，只斷言輸入輸出。
import { afterEach, describe, expect, it } from 'vitest';
import type { DashboardRepository, DatabaseSync } from '../../src/main/db/index.ts';
import { createDashboardIpcHandlers, type DashboardStore } from '../../src/main/ipc/index.ts';
import { DashboardIpcError, unwrapDashboardResult } from '../../src/renderer/api.ts';
import { CHAT_KIND_FILTERS, chatKey, filterChatsByKind, filterChatsByName, replaceChat, totalUnread } from '../../src/renderer/components/dashboard-model.ts';
import type { DashboardChat } from '../../src/shared/ipc-contract.ts';
import { dashboardDeps, FAKE_DASHBOARD_CHATS, openDashboardFixture } from '../fixtures/dashboard.ts';
import {
  EXPECTED_APPLIED_LEVEL, EXPECTED_APPLIED_RESULT, EXPECTED_PENDING_LIST_RESULT, expectedInvalidInputResult, FAKE_BROKER_PENDING_LIST, EXPECTED_CHAT_NOT_FOUND_RESULT, EXPECTED_EMPTY_LIST_RESULT, EXPECTED_HIDDEN_LEVEL,
  EXPECTED_IPC_CHAT_SUMMARY, EXPECTED_OK_VALUE, EXPECTED_PERMISSION_CHANGED_RESULT, EXPECTED_PREVIEW_RESULT, EXPECTED_REPOSITORY_CHATS,
  EXPECTED_THROWN_CODE_AND_CAUSE, EXPECTED_TOTAL_UNREAD, EXPECTED_UNAVAILABLE_RESULT, EXPECTED_WRITE_FAILED_RESULT, FAKE_APPLY_INPUT,
  FAKE_GROUP_TARGET, FAKE_HIDDEN_TARGET, FAKE_INVALID_PERMISSION_INPUTS, FAKE_KEY_DIRECT, FAKE_KEY_GROUP, FAKE_MISMATCHED_TARGET,
  FAKE_MISSING_APPLY_INPUT, FAKE_MISSING_PREVIEW_LEVEL, FAKE_OK_RESULT, FAKE_PREVIEW_INPUT, FAKE_REPLACED_LEVEL, FAKE_SET_LEVEL_ERROR,
  FAKE_STALE_APPLY_INPUT, EXPECTED_EMPTY_TOTAL_UNREAD, FAKE_EMPTY_CHAT_LIST, FAKE_NO_STORE, PREVIEW_CASE_KIND,
  EXPECTED_APPLY_TO_DEFAULT_RESULT, EXPECTED_CLEARED_LEVEL, EXPECTED_DEFAULT_APPLY_RESULT, EXPECTED_DEFAULT_PREVIEW_RESULT,
  EXPECTED_INITIAL_DEFAULT_RESULT, EXPECTED_PREVIEW_TO_DEFAULT_RESULT, EXPECTED_SUMMARY_AFTER_DEFAULT_HIDDEN, FAKE_APPLY_TO_DEFAULT_INPUT,
  FAKE_DEFAULT_APPLY_INPUT, FAKE_DEFAULT_CHANGED_BEFORE_APPLY, FAKE_DEFAULT_PREVIEW_INPUT, FAKE_INVALID_DEFAULT_INPUTS,
  FAKE_PREVIEW_TO_DEFAULT_INPUT, FAKE_STALE_DEFAULT_APPLY_INPUT,
} from '../fixtures/dashboard-chats-data.ts';

let db: DatabaseSync | null = null;
afterEach(() => {
  db?.close();
  db = null;
});

function setup(): { repo: DashboardRepository; store: DashboardStore } {
  const opened = openDashboardFixture();
  db = opened.db;
  return opened;
}

describe('DashboardRepository', () => {
  it('lists every chat, most unread first, then newest message first', () => {
    const { repo } = setup();
    expect(repo.listChats()).toEqual(EXPECTED_REPOSITORY_CHATS);
  });

  it('reads one chat, or null when the chat is not in the DB', () => {
    const { repo } = setup();
    expect(repo.getChat(FAKE_HIDDEN_TARGET.chatType, FAKE_HIDDEN_TARGET.chatId)?.level).toBe(EXPECTED_HIDDEN_LEVEL);
    expect(repo.getChat(FAKE_MISMATCHED_TARGET.chatType, FAKE_MISMATCHED_TARGET.chatId)).toBeNull();
  });
});

describe('createDashboardIpcHandlers', () => {
  it('lists chats with the default level applied', () => {
    const { store } = setup();
    const result = createDashboardIpcHandlers(dashboardDeps(store)).listChats();
    expect(result.ok && result.value.map((chat) => [chat.chatId, chat.level, chat.levelIsDefault, chat.latestMessageAt])).toEqual(EXPECTED_IPC_CHAT_SUMMARY);
  });

  it('returns an empty list without a DB, and the broker pending list as given', () => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_STORE, FAKE_BROKER_PENDING_LIST));
    expect(handlers.listChats()).toEqual(EXPECTED_EMPTY_LIST_RESULT);
    expect(handlers.listPending()).toEqual(EXPECTED_PENDING_LIST_RESULT);
  });

  it('previews a change without writing', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(handlers.previewPermission(FAKE_PREVIEW_INPUT)).toEqual(EXPECTED_PREVIEW_RESULT);
    expect(repo.getChat(FAKE_GROUP_TARGET.chatType, FAKE_GROUP_TARGET.chatId)?.level).toBeNull();
  });

  it('applies a confirmed change and returns the updated row', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(handlers.applyPermission(FAKE_APPLY_INPUT)).toEqual(EXPECTED_APPLIED_RESULT);
    expect(repo.getChat(FAKE_GROUP_TARGET.chatType, FAKE_GROUP_TARGET.chatId)?.level).toBe(EXPECTED_APPLIED_LEVEL);
  });

  it('does not write when the level changed after the preview', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(handlers.applyPermission(FAKE_STALE_APPLY_INPUT)).toEqual(EXPECTED_PERMISSION_CHANGED_RESULT);
    expect(repo.getChat(FAKE_HIDDEN_TARGET.chatType, FAKE_HIDDEN_TARGET.chatId)?.level).toBe(EXPECTED_HIDDEN_LEVEL);
  });

  it('previews and applies "default", which removes the chat\'s own level', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(handlers.previewPermission(FAKE_PREVIEW_TO_DEFAULT_INPUT)).toEqual(EXPECTED_PREVIEW_TO_DEFAULT_RESULT);
    expect(handlers.applyPermission(FAKE_APPLY_TO_DEFAULT_INPUT)).toEqual(EXPECTED_APPLY_TO_DEFAULT_RESULT);
    expect(repo.getChat(FAKE_HIDDEN_TARGET.chatType, FAKE_HIDDEN_TARGET.chatId)?.level).toEqual(EXPECTED_CLEARED_LEVEL);
  });

  it('does not apply "default" when the default level changed after the preview', () => {
    const { repo, store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    store.setDefaultLevel(FAKE_DEFAULT_CHANGED_BEFORE_APPLY);
    expect(handlers.applyPermission(FAKE_APPLY_TO_DEFAULT_INPUT)).toEqual(EXPECTED_PERMISSION_CHANGED_RESULT);
    expect(repo.getChat(FAKE_HIDDEN_TARGET.chatType, FAKE_HIDDEN_TARGET.chatId)?.level).toBe(EXPECTED_HIDDEN_LEVEL);
  });

  it('changes the default level: chats without their own level follow it, the others keep theirs', () => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(handlers.getDefaultPermission()).toEqual(EXPECTED_INITIAL_DEFAULT_RESULT);
    expect(handlers.applyPermission(FAKE_APPLY_INPUT)).toEqual(EXPECTED_APPLIED_RESULT);
    expect(handlers.previewDefaultPermission(FAKE_DEFAULT_PREVIEW_INPUT)).toEqual(EXPECTED_DEFAULT_PREVIEW_RESULT);
    expect(handlers.applyDefaultPermission(FAKE_DEFAULT_APPLY_INPUT)).toEqual(EXPECTED_DEFAULT_APPLY_RESULT);
    const listed = handlers.listChats();
    expect(listed.ok && listed.value.map((chat) => [chat.chatId, chat.level, chat.levelIsDefault])).toEqual(EXPECTED_SUMMARY_AFTER_DEFAULT_HIDDEN);
    expect(handlers.applyDefaultPermission(FAKE_STALE_DEFAULT_APPLY_INPUT)).toEqual(EXPECTED_PERMISSION_CHANGED_RESULT);
  });

  it.each(FAKE_INVALID_DEFAULT_INPUTS)('rejects invalid default-level input %j', (input) => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect([handlers.previewDefaultPermission(input), handlers.applyDefaultPermission(input)])
      .toEqual([expectedInvalidInputResult(null), expectedInvalidInputResult(null)]);
  });

  it.each(FAKE_INVALID_PERMISSION_INPUTS)('rejects invalid %s input %j', (kind, input, cause) => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    const result = kind === PREVIEW_CASE_KIND ? handlers.previewPermission(input) : handlers.applyPermission(input);
    expect(result).toEqual(expectedInvalidInputResult(cause));
  });

  it('reports a missing chat, a missing DB and a failed write by code', () => {
    const { store } = setup();
    expect(createDashboardIpcHandlers(dashboardDeps(store)).applyPermission(FAKE_MISSING_APPLY_INPUT)).toEqual(EXPECTED_CHAT_NOT_FOUND_RESULT);
    expect(createDashboardIpcHandlers(dashboardDeps(FAKE_NO_STORE)).previewPermission({ ...FAKE_MISSING_APPLY_INPUT, level: FAKE_MISSING_PREVIEW_LEVEL }))
      .toEqual(EXPECTED_UNAVAILABLE_RESULT);
    const failing: DashboardStore = { ...store, setLevel: () => { throw FAKE_SET_LEVEL_ERROR; } };
    expect(createDashboardIpcHandlers(dashboardDeps(failing)).applyPermission(FAKE_APPLY_INPUT)).toEqual(EXPECTED_WRITE_FAILED_RESULT);
  });
});

describe('unwrapDashboardResult', () => {
  it('returns the value, or throws with the code and the lower-layer cause', () => {
    expect(unwrapDashboardResult(FAKE_OK_RESULT)).toBe(EXPECTED_OK_VALUE);
    let thrown: unknown = null;
    try {
      unwrapDashboardResult(EXPECTED_WRITE_FAILED_RESULT);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(DashboardIpcError);
    expect([(thrown as DashboardIpcError).code, (thrown as DashboardIpcError).cause]).toEqual(EXPECTED_THROWN_CODE_AND_CAUSE);
  });
});

describe('dashboard-model', () => {
  it('sums unread counts', () => {
    expect(totalUnread(FAKE_DASHBOARD_CHATS)).toBe(EXPECTED_TOTAL_UNREAD);
    expect(totalUnread(FAKE_EMPTY_CHAT_LIST)).toBe(EXPECTED_EMPTY_TOTAL_UNREAD);
  });

  it('replaces only the row with the same chat type and id', () => {
    const [first, second, third] = FAKE_DASHBOARD_CHATS as [DashboardChat, DashboardChat, DashboardChat];
    const updated: DashboardChat = { ...second, level: FAKE_REPLACED_LEVEL };
    expect(replaceChat(FAKE_DASHBOARD_CHATS, updated)).toEqual([first, updated, third]);
    expect(chatKey(FAKE_KEY_GROUP)).not.toBe(chatKey(FAKE_KEY_DIRECT));
  });

  it('filters chats by a case-insensitive part of the name, keeping the order', () => {
    const [first, , third] = FAKE_DASHBOARD_CHATS as [DashboardChat, DashboardChat, DashboardChat];
    expect(['  fake ', 'QUIET', 'nothing', ''].map((query) => filterChatsByName(FAKE_DASHBOARD_CHATS, query)))
      .toEqual([[first, third], [third], [], FAKE_DASHBOARD_CHATS]);
  });

  it('filters chats by kind: all, direct only, everything but direct', () => {
    const [first, second, third] = FAKE_DASHBOARD_CHATS as [DashboardChat, DashboardChat, DashboardChat];
    expect(CHAT_KIND_FILTERS.map((kind) => filterChatsByKind(FAKE_DASHBOARD_CHATS, kind)))
      .toEqual([FAKE_DASHBOARD_CHATS, [second], [first, third]]);
  });
});
