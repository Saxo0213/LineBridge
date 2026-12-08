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
  ok: true, value: { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', from: 'read', to: 'confirm' } };

/** 權限執行的輸入與更新後的完整一列。 */
export const FAKE_APPLY_INPUT = { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' };
export const EXPECTED_APPLIED_CHAT: DashboardChat = { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 3,
  latestMessageAt: isoAt(4.8), level: 'auto', levelIsDefault: false };
export const EXPECTED_APPLIED_RESULT = { ok: true, value: EXPECTED_APPLIED_CHAT };
export const EXPECTED_APPLIED_LEVEL = 'auto';
export const EXPECTED_HIDDEN_LEVEL = 'hidden';

/** 預覽之後等級已被改過的聊天室（實際是 hidden）。 */
export const FAKE_STALE_APPLY_INPUT = { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, from: 'read', to: 'auto' };
export const EXPECTED_PERMISSION_CHANGED_RESULT = { ok: false, code: 'dashboard_permission_changed', cause: null };

/** 不合法的輸入：[種類, 輸入, 預期 cause]。 */
export const FAKE_INVALID_PERMISSION_INPUTS = [
  ['preview', { chatType: 'group', chatId: FAKE_GROUP_CHAT, level: 'admin' }, 'permission_invalid_level'],
  ['preview', { chatType: 'square', chatId: FAKE_GROUP_CHAT, level: 'read' }, 'permission_invalid_chat_type'],
  ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'admin' }, null],
  ['apply', { chatType: 'group', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto', extra: 1 }, null],
] as const;
export const INVALID_INPUT_CODE = 'dashboard_invalid_input';
/** 不合法輸入的預期 IPC 結果（cause 取自 FAKE_INVALID_PERMISSION_INPUTS）。 */
export function expectedInvalidInputResult(cause: string | null) {
  return { ok: false, code: INVALID_INPUT_CODE, cause };
}

/** 找不到聊天室、沒有 DB、寫入失敗。 */
export const FAKE_MISSING_APPLY_INPUT = { chatType: 'direct', chatId: FAKE_GROUP_CHAT, from: 'read', to: 'auto' };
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
