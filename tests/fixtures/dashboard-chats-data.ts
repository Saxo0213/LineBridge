// dashboard-chats 測試的假資料：聊天室列表的預期結果、權限預覽／執行的輸入與預期結果、假錯誤。不含任何真實使用者資料。
import type { DashboardChatRecord } from '../../src/main/db/index.ts';
import type { DashboardChat } from '../../src/shared/ipc-contract.ts';
import { FAKE_PENDING_A } from './dashboard.ts';
import { at, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT, isoAt } from './mcp-read.ts';

/** DashboardRepository.listChats 的預期結果：未讀多的在前，同數時最新訊息在前。 */
export const EXPECTED_REPOSITORY_CHATS: DashboardChatRecord[] = [
  { chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, title: 'Fake Community', unreadCount: 5, latestMessageAt: null, level: null },
  { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', unreadCount: 3, latestMessageAt: at(6), level: null },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 3, latestMessageAt: at(4.8), level: null },
  { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group', unreadCount: 0, latestMessageAt: at(7), level: 'hidden' },
];

/** getChat 的輸入：已隱藏的聊天室、類型不符（不在 DB）的聊天室。 */
export const FAKE_HIDDEN_TARGET = { chatType: 'group', chatId: FAKE_HIDDEN_CHAT } as const;
export const FAKE_MISMATCHED_TARGET = { chatType: 'direct', chatId: FAKE_GROUP_CHAT } as const;
export const FAKE_GROUP_TARGET = { chatType: 'group', chatId: FAKE_GROUP_CHAT } as const;

/** IPC listChats 的預期：[chatId, level, levelIsDefault, latestMessageAt]。 */
export const EXPECTED_IPC_CHAT_SUMMARY = [
  [FAKE_COMMUNITY_CHAT, 'read', true, null],
  [FAKE_DIRECT_CHAT, 'read', true, isoAt(6)],
  [FAKE_GROUP_CHAT, 'read', true, isoAt(4.8)],
  [FAKE_HIDDEN_CHAT, 'hidden', false, isoAt(7)],
];
export const EXPECTED_EMPTY_LIST_RESULT = { ok: true, value: [] };
/** 核准元件給的待確認清單（FAKE_PENDING_A 一筆）與 IPC listPending 的預期結果。 */
export const FAKE_BROKER_PENDING_LIST = [FAKE_PENDING_A];
export const EXPECTED_PENDING_LIST_RESULT = { ok: true, value: FAKE_BROKER_PENDING_LIST };

/** 權限預覽的輸入與結果。 */
export const FAKE_PREVIEW_INPUT = { chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'confirm' };
export const EXPECTED_PREVIEW_RESULT = {
  ok: true, value: { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', from: 'read', fromDefault: true, to: 'confirm',
    toDefault: false } };

/** 權限執行的輸入與更新後的完整一列。 */
export const FAKE_APPLY_INPUT = { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', fromDefault: true, to: 'auto', toDefault: false };
export const EXPECTED_APPLIED_CHAT: DashboardChat = { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 3,
  latestMessageAt: isoAt(4.8), level: 'auto', levelIsDefault: false };
export const EXPECTED_APPLIED_RESULT = { ok: true, value: EXPECTED_APPLIED_CHAT };
export const EXPECTED_APPLIED_LEVEL = 'auto';
export const EXPECTED_HIDDEN_LEVEL = 'hidden';

/** 預覽之後等級已被改過的聊天室（實際是 hidden）。 */
export const FAKE_STALE_APPLY_INPUT = { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, from: 'read', fromDefault: true, to: 'auto',
  toDefault: false };
export const EXPECTED_PERMISSION_CHANGED_RESULT = { ok: false, code: 'dashboard_permission_changed', cause: null };

/**
 * 選「預設」：已隱藏（個別設定 hidden）的聊天室改回使用預設等級。
 * 預覽、執行的輸入、執行後的一列與 DB 裡的 level（null＝沒有個別設定）。
 */
export const FAKE_PREVIEW_TO_DEFAULT_INPUT = { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, level: 'default' };
export const EXPECTED_PREVIEW_TO_DEFAULT_RESULT = {
  ok: true, value: { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group', from: 'hidden', fromDefault: false, to: 'read',
    toDefault: true } };
export const FAKE_APPLY_TO_DEFAULT_INPUT = { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, from: 'hidden', fromDefault: false, to: 'read',
  toDefault: true };
export const EXPECTED_APPLY_TO_DEFAULT_RESULT = { ok: true, value: { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group',
  unreadCount: 0, latestMessageAt: isoAt(7), level: 'read', levelIsDefault: true } };
export const EXPECTED_CLEARED_LEVEL = null;
/** 預覽時預設是 read，執行前預設被改成 confirm：to 已經不是預設等級，不寫入。 */
export const FAKE_DEFAULT_CHANGED_BEFORE_APPLY = 'confirm';

/** 預設權限等級：初始值、預覽（group 已個別設成 auto，使用預設的剩 community 與 direct 2 個）、執行、之後的列表。 */
export const EXPECTED_INITIAL_DEFAULT_RESULT = { ok: true, value: 'read' };
export const FAKE_DEFAULT_PREVIEW_INPUT = { level: 'hidden' };
export const EXPECTED_DEFAULT_PREVIEW_RESULT = { ok: true, value: { from: 'read', to: 'hidden', affected: 2 } };
export const FAKE_DEFAULT_APPLY_INPUT = { from: 'read', to: 'hidden' };
export const EXPECTED_DEFAULT_APPLY_RESULT = { ok: true, value: 'hidden' };
/** 預設改成 hidden 之後的 [chatId, level, levelIsDefault]：個別設定的聊天室不變。 */
export const EXPECTED_SUMMARY_AFTER_DEFAULT_HIDDEN = [
  [FAKE_COMMUNITY_CHAT, 'hidden', true],
  [FAKE_DIRECT_CHAT, 'hidden', true],
  [FAKE_GROUP_CHAT, 'auto', false],
  [FAKE_HIDDEN_CHAT, 'hidden', false],
];
/** 預覽之後預設已被改過（目前不是 from）。 */
export const FAKE_STALE_DEFAULT_APPLY_INPUT = { from: 'confirm', to: 'auto' };
export const FAKE_INVALID_DEFAULT_INPUTS: unknown[] = [{ level: 'default' }, { level: 'admin' }, { from: 'read', to: 'auto', extra: 1 }, null];

/** 不合法的輸入：[種類, 輸入, 預期 cause]。 */
export const FAKE_INVALID_PERMISSION_INPUTS = [
  ['preview', { chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'admin' }, 'permission_invalid_level'],
  ['preview', { chatType: 'square', chatId: FAKE_GROUP_CHAT, level: 'read' }, 'permission_invalid_chat_type'],
  ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', fromDefault: true, to: 'admin', toDefault: false }, null],
  ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', fromDefault: true, to: 'auto', toDefault: false, extra: 1 }, null],
  ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' }, null],
] as const;
export const INVALID_INPUT_CODE = 'dashboard_invalid_input';
/** 不合法輸入的預期 IPC 結果（cause 取自 FAKE_INVALID_PERMISSION_INPUTS）。 */
export function expectedInvalidInputResult(cause: string | null) {
  return { ok: false, code: INVALID_INPUT_CODE, cause };
}

/** 找不到聊天室、沒有 DB、寫入失敗。 */
export const FAKE_MISSING_APPLY_INPUT = { chatType: 'direct', chatId: FAKE_GROUP_CHAT, from: 'read', fromDefault: true, to: 'auto',
  toDefault: false };
export const FAKE_MISSING_PREVIEW_LEVEL = 'read';
export const EXPECTED_CHAT_NOT_FOUND_RESULT = { ok: false, code: 'dashboard_chat_not_found', cause: null };
export const EXPECTED_UNAVAILABLE_RESULT = { ok: false, code: 'dashboard_unavailable', cause: null };
export const FAKE_SET_LEVEL_ERROR = Object.assign(new Error('fake'), { code: 'ERR_SQLITE_ERROR' });
export const EXPECTED_WRITE_FAILED_RESULT = { ok: false, code: 'dashboard_write_failed', cause: 'ERR_SQLITE_ERROR' } as const;

/** unwrapDashboardResult 的輸入與結果。 */
export const FAKE_OK_RESULT = { ok: true, value: 3 } as const;
export const EXPECTED_OK_VALUE = 3;
export const EXPECTED_THROWN_CODE_AND_CAUSE = ['dashboard_write_failed', 'ERR_SQLITE_ERROR'];

/** dashboard-model 純函式的預期。 */
export const EXPECTED_TOTAL_UNREAD = 6;
/** 空列表的未讀總數。 */
export const FAKE_EMPTY_CHAT_LIST: readonly [] = [];
export const EXPECTED_EMPTY_TOTAL_UNREAD = 0;
/** 沒有 DB 時傳給 dashboardDeps 的 store。 */
export const FAKE_NO_STORE = null;
/** FAKE_INVALID_PERMISSION_INPUTS 中走 previewPermission 的案例種類。 */
export const PREVIEW_CASE_KIND = 'preview';
export const FAKE_REPLACED_LEVEL = 'auto' as const;
export const FAKE_KEY_GROUP = { chatType: 'group', chatId: 'a' };
export const FAKE_KEY_DIRECT = { chatType: 'direct', chatId: 'a' };
