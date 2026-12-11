// permissions-policy 測試的假資料：權限判斷表、IPC 權限變更的輸入、假 JSON-RPC 呼叫與預期回應。不含任何真實使用者資料。
import type { ChatTarget, PermissionAction, PermissionDecision, PermissionLevel } from '../../src/main/permissions/index.ts';
import { FAKE_COMMUNITY, FAKE_DIRECT, FAKE_GROUP, FAKE_READ_TOOL, FAKE_ROOM, FAKE_SEND_TOOL, FAKE_THREAD,
  FAKE_UNMAPPED_TOOL } from './permissions.ts';

const ALLOW = { outcome: 'allow' } as const;
const deny = <C extends string>(code: C) => ({ outcome: 'deny', code }) as const;

/** 從沒設定過的聊天室：當作 read。 */
export const UNSET_LEVEL_CASES: Array<[PermissionAction, PermissionDecision]> = [
  ['read', ALLOW],
  ['find_window', ALLOW],
  ['send', deny('permission_read_only')],
];

/** F5 權限等級表：等級 × 動作 → 判斷結果。 */
export const LEVEL_TABLE: Array<[PermissionLevel, PermissionAction, PermissionDecision]> = [
  ['hidden', 'read', deny('permission_hidden')],
  ['hidden', 'find_window', deny('permission_hidden')],
  ['hidden', 'send', deny('permission_hidden')],
  ['read', 'read', ALLOW],
  ['read', 'find_window', ALLOW],
  ['read', 'send', deny('permission_read_only')],
  ['confirm', 'read', ALLOW],
  ['confirm', 'find_window', ALLOW],
  ['confirm', 'send', { outcome: 'needs_approval' }],
  ['auto', 'read', ALLOW],
  ['auto', 'find_window', ALLOW],
  ['auto', 'send', ALLOW],
];

/** 停送開關沒打開（decide 的預設值）。 */
export const FAKE_SEND_NOT_STOPPED = false;

/** 沒設定過的聊天室：等級為 null。 */
export const FAKE_UNSET_LEVEL = null;

/** 沒設定過的聊天室（unsetLevel）和 read 等級對同一個動作的判斷相同。 */
export const UNSET_EQUALS_READ_CASE = { unsetLevel: null, readLevel: 'read', action: 'send' } as const;

/** 全域停送開關打開時。 */
export const SEND_STOPPED_CASE = {
  levels: ['read', 'confirm', 'auto'] as PermissionLevel[],
  stopped: true,
  sendAction: 'send' as PermissionAction,
  readAction: 'read' as PermissionAction,
  expectedSend: deny('permission_send_stopped'),
  expectedRead: ALLOW,
};

/** 社群與分社群套用一般權限；額外設定的類型限制仍可拒絕送出。 */
export const UNSENDABLE_CHAT_TYPE_CASE = {
  /** [等級, 動作, 聊天室類型, 預期結果]。 */
  calls: [
    ['auto', 'send', FAKE_COMMUNITY.chatType, ALLOW],
    ['confirm', 'send', FAKE_THREAD.chatType, { outcome: 'needs_approval' }],
    ['auto', 'read', FAKE_THREAD.chatType, ALLOW],
  ] as Array<[PermissionLevel, PermissionAction, ChatTarget['chatType'], PermissionDecision]>,
  emptyPolicyInput: { level: 'auto', action: 'send', chatType: 'community', sendStopped: false } as const,
  emptyPolicy: { unsendableChatTypes: [] },
  expectedWithEmptyPolicy: ALLOW,
  explicitPolicy: { unsendableChatTypes: ['community'] as const },
  expectedWithExplicitPolicy: deny('permission_chat_type_not_sendable'),
};

/** isVisible：各等級 → 是否看得到。 */
export const VISIBILITY_CASE = {
  levels: [null, 'hidden', 'read', 'confirm', 'auto'] as Array<PermissionLevel | null>,
  expected: [true, false, true, true, true],
};

/** filterVisible：已設定的等級與預期留下的聊天室。 */
export const FILTER_VISIBLE_CASE = {
  stored: [
    { ...FAKE_GROUP, level: 'hidden' as PermissionLevel },
    { ...FAKE_ROOM, level: 'auto' as PermissionLevel },
  ],
  expectedChatIds: [FAKE_DIRECT.chatId, FAKE_ROOM.chatId],
};

/** targetFromArguments：輸入與預期結果。 */
export const TARGET_FROM_ARGUMENTS_CASES: Array<[Record<string, unknown>, { chatType: string; chatId: string } | null]> = [
  [{ chatType: 'group', chatId: 'c1', extra: 1 }, { chatType: 'group', chatId: 'c1' }],
  [{ chatId: 'c1' }, null],
  [{ chatType: 'square', chatId: 'c1' }, null],
  [{ chatType: 'group', chatId: '' }, null],
];

/** parsePermissionChange：IPC 輸入與預期結果。 */
export const PERMISSION_CHANGE_CASES: Array<[unknown, unknown]> = [
  [{ chatType: 'direct', chatId: 'u1', level: 'confirm' }, { ok: true, change: { chatType: 'direct', chatId: 'u1', level: 'confirm' } }],
  [{ chatType: 'square', chatId: 'u1', level: 'read' }, { ok: false, code: 'permission_invalid_chat_type' }],
  [{ chatType: 'direct', chatId: 7, level: 'read' }, { ok: false, code: 'permission_invalid_chat_id' }],
  [{ chatType: 'direct', chatId: 'u1', level: 'admin' }, { ok: false, code: 'permission_invalid_level' }],
  [null, { ok: false, code: 'permission_invalid_chat_type' }],
];

/** dispatcher 用的寬鬆限流設定（測試不會碰到上限）。 */
export const LOOSE_RATE_LIMIT = { limit: 1000, windowMs: 60_000 };

/** dispatcher 擋下時的預期回應（rpcToolsCall 的 id 是 5）。 */
export function deniedResponse(code: string) {
  return { httpStatus: 403, body: { jsonrpc: '2.0', id: 5, error: { code: -32003, message: code, data: { code: 'PERMISSION_DENIED' } } } };
}

export const OK_HTTP_STATUS = 200;

/** 沒有聊天室的讀取呼叫參數。 */
export const READ_ARGS_WITHOUT_CHAT = { query: 'x' };
/** 沒有聊天室的送出呼叫參數。 */
export const SEND_ARGS_WITHOUT_CHAT = { text: 'x' };

/** 假工具的回傳：fake_read 帶著 FAKE_DIRECT 呼叫。 */
export const EXPECTED_FAKE_READ_RESULT = { called: 'fake_read', args: FAKE_DIRECT };

/** 依名稱找聊天室視窗的假呼叫、無參數的假送出呼叫。 */
export const FIND_WINDOW_CALL = { toolName: 'fake_find_window', arguments: { title: 'Fake Person A' } };
export const SEND_CALL_WITHOUT_ARGS = { toolName: 'fake_send', arguments: {} };

/** resolveTarget 找不到聊天室：空清單，或無法解析（null）。 */
export const FAKE_NO_RESOLVED_TARGETS: readonly ChatTarget[] = [];
export const FAKE_UNRESOLVABLE_TARGETS = null;

/** guard.check 的預期結果。 */
export const GUARD_ALLOWED = { allowed: true };
export const guardDenied = (code: string) => ({ allowed: false, code });

/** dispatcher 測試呼叫的假工具名稱。 */
export const TOOL_NAMES = {
  read: FAKE_READ_TOOL.definition.name,
  send: FAKE_SEND_TOOL.definition.name,
  unmapped: FAKE_UNMAPPED_TOOL.definition.name,
} as const;

/** 測試中寫入的權限等級與停送開關值。 */
export const LEVELS = { hidden: 'hidden', read: 'read', confirm: 'confirm', auto: 'auto' } as const satisfies Record<string, PermissionLevel>;
export const FAKE_SEND_STOPPED_ON = true;

/** 預期的權限錯誤代碼。 */
export const PERMISSION_CODES = {
  hidden: 'permission_hidden',
  readOnly: 'permission_read_only',
  approvalRequired: 'permission_approval_required',
  sendStopped: 'permission_send_stopped',
  targetRequired: 'permission_target_required',
  toolNotMapped: 'permission_tool_not_mapped',
} as const;
