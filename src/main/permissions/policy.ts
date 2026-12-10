// F5 權限判斷元件（F4〈系統元件〉「權限判斷」）。LineBridge 新寫，不參考 LINEJS（F5 開頭）。
// 輸入聊天室的權限等級、動作、聊天室類型與全域停送開關，回傳允許、拒絕或需要核准。不等待、不寫紀錄（F5〈分工〉）。
// - 等級（F5〈權限等級〉）：hidden 什麼都不行；read 可讀、可找聊天室窗，不能送；confirm 送出要核准；auto 直接送。
// - 沒有個別設定的聊天室用預設權限等級（儀表板可改，沒有設定時是 read）；組合 PermissionStore 時已套用，這裡的 null 只是保底。
// - 全域停送開關打開時，所有聊天室都不能送出（F5〈規則〉）。
// - 不能送出的聊天室類型（community、thread，F4〈送出規則〉）由設定傳入，不寫死。
// 核准的等待、核准、拒絕、逾時屬於核准元件（approval-broker，M5），不在這裡。
import { ChatTypeSchema, type ChatType } from '../../shared/contracts/account.js';
import { isPermissionLevel, type PermissionLevel } from '../db/index.js';

/** 權限元件的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。 */
export const PERMISSION_ERROR_CODES = [
  /** 聊天室是 hidden：所有動作都拒絕。 */
  'permission_hidden',
  /** 聊天室是 read：不能送出（F5 表格的 PERMISSION_DENIED）。 */
  'permission_read_only',
  /** 全域停送開關打開。 */
  'permission_send_stopped',
  /** 聊天室類型不能送出（community、thread）。 */
  'permission_chat_type_not_sendable',
  /** 聊天室類型不能刪除訊息（只有 community 可以，F5）。 */
  'permission_chat_type_not_deletable',
  /** confirm 等級需要核准；guard 只回傳判斷，不等待核准。 */
  'permission_approval_required',
  /** 找聊天室窗、送出需要明確的聊天室，但呼叫解析不出聊天室。 */
  'permission_target_required',
  /** 工具沒有對應的動作（沒有列在設定的 toolActions）；一律拒絕。 */
  'permission_tool_not_mapped',
  /** IPC 修改權限的輸入檢查。 */
  'permission_invalid_chat_type',
  'permission_invalid_chat_id',
  'permission_invalid_level',
] as const;
export type PermissionErrorCode = typeof PERMISSION_ERROR_CODES[number];

/** 新聊天室的預設等級（F5〈權限等級〉）。 */
export const DEFAULT_PERMISSION_LEVEL: PermissionLevel = 'read';

/** 權限判斷的動作：讀取訊息、找聊天室窗（find_chat_window）、送出（send_to_target）、刪除訊息（delete_message）。 */
export const PERMISSION_ACTIONS = ['read', 'find_window', 'send', 'delete'] as const;
export type PermissionAction = typeof PERMISSION_ACTIONS[number];

export interface ChatTarget {
  chatType: ChatType;
  chatId: string;
}

export type PermissionDecision =
  | { outcome: 'allow' }
  | { outcome: 'deny'; code: PermissionErrorCode }
  | { outcome: 'needs_approval' };

export interface PermissionPolicyConfig {
  /** 一律拒絕送出的聊天室類型（F4〈送出規則〉：community、thread）。 */
  unsendableChatTypes: readonly ChatType[];
  /** 可以刪除訊息的聊天室類型（F5：community）；沒有設定時都不能刪除。 */
  deletableChatTypes?: readonly ChatType[];
}

export interface PermissionInput {
  /** 設定過的等級；null 表示沒有設定過，套用預設 read。 */
  level: PermissionLevel | null;
  action: PermissionAction;
  chatType: ChatType;
  /** 全域停送開關是否打開。 */
  sendStopped: boolean;
}

/** 套用預設值後的等級。defaultLevel 是設定的預設權限等級（沒有傳時是 read）。 */
export function effectiveLevel(level: PermissionLevel | null, defaultLevel: PermissionLevel = DEFAULT_PERMISSION_LEVEL): PermissionLevel {
  return level ?? defaultLevel;
}

/** 讀取工具看得到這個聊天室嗎（hidden 以外都看得到）。 */
export function isVisible(level: PermissionLevel | null): boolean {
  return effectiveLevel(level) !== 'hidden';
}

/** 純函式：F5〈權限等級〉〈規則〉與 F4〈送出規則〉的聊天室類型拒絕。 */
export function decidePermission(input: PermissionInput, config: PermissionPolicyConfig): PermissionDecision {
  const level = effectiveLevel(input.level);
  if (level === 'hidden') return { outcome: 'deny', code: 'permission_hidden' };
  if (input.action === 'read' || input.action === 'find_window') return { outcome: 'allow' };
  if (input.sendStopped) return { outcome: 'deny', code: 'permission_send_stopped' };
  if (input.action === 'delete') {
    if (!(config.deletableChatTypes ?? []).includes(input.chatType)) return { outcome: 'deny', code: 'permission_chat_type_not_deletable' };
  } else if (config.unsendableChatTypes.includes(input.chatType)) {
    return { outcome: 'deny', code: 'permission_chat_type_not_sendable' };
  }
  if (level === 'read') return { outcome: 'deny', code: 'permission_read_only' };
  if (level === 'confirm') return { outcome: 'needs_approval' };
  return { outcome: 'allow' };
}

/**
 * 讀取結果的過濾：拿掉 hidden 的聊天室（F5：hidden 的聊天室所有讀取工具都查不到，list_targets 也不列出）。
 * `levelOf` 回傳該聊天室設定過的等級（沒有設定過回傳 null）。
 */
export function filterVisible<T extends { chatType: string; chatId: string }>(
  items: readonly T[],
  levelOf: (chatType: string, chatId: string) => PermissionLevel | null,
): T[] {
  return items.filter((item) => isVisible(levelOf(item.chatType, item.chatId)));
}

/** 從工具參數取出 `chatType` + `chatId`；兩者都合法才回傳，否則回 null。 */
export function targetFromArguments(args: Record<string, unknown>): ChatTarget | null {
  const chatType = ChatTypeSchema.safeParse(args.chatType);
  const chatId = args.chatId;
  if (!chatType.success || typeof chatId !== 'string' || chatId.length === 0) return null;
  return { chatType: chatType.data, chatId };
}

/** 聊天室權限的選擇：一個等級，或 default（不個別設定，使用預設等級）。 */
export type PermissionChoice = PermissionLevel | 'default';

export type PermissionChangeResult =
  | { ok: true; change: ChatTarget & { level: PermissionChoice } }
  | { ok: false; code: PermissionErrorCode };

/** IPC 修改權限的輸入檢查（F5〈規則〉：權限只能在儀表板設定）。level 可以是 default（移除個別設定）。 */
export function parsePermissionChange(input: unknown): PermissionChangeResult {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const chatType = ChatTypeSchema.safeParse(value.chatType);
  if (!chatType.success) return { ok: false, code: 'permission_invalid_chat_type' };
  if (typeof value.chatId !== 'string' || value.chatId.length === 0) return { ok: false, code: 'permission_invalid_chat_id' };
  if (value.level !== 'default' && !isPermissionLevel(value.level)) return { ok: false, code: 'permission_invalid_level' };
  return { ok: true, change: { chatType: chatType.data, chatId: value.chatId, level: value.level } };
}

/** 權限判斷需要讀取的資料（db 的 PermissionRepository、SettingsRepository 在 src/main/index.ts 組合成這個介面）。 */
export interface PermissionStore {
  getLevel(chatType: string, chatId: string): PermissionLevel | null;
  isSendStopped(): boolean;
}

export interface PermissionGuardConfig extends PermissionPolicyConfig {
  /** 工具名稱 → 動作。沒有列出的工具一律拒絕（permission_tool_not_mapped）。 */
  toolActions: Readonly<Record<string, PermissionAction>>;
}

export interface PermissionToolCall {
  toolName: string;
  arguments: Record<string, unknown>;
}

export interface PermissionGuardDeps {
  store: PermissionStore;
  config: PermissionGuardConfig;
  /**
   * 從工具呼叫解析出聊天室。沒有傳入時用 `targetFromArguments`（參數帶 chatType + chatId）。
   * 送出時聊天室類型由系統從讀取工具取得後傳入（F4〈送出規則〉），M5 由 src/main/index.ts 換成那個查詢。
   * 可以回傳多個聊天室（T5.2：find_chat_window 用名稱，同名的聊天室都要檢查）；每一個都允許才允許，空陣列等於解析不到。
   */
  resolveTarget?: (call: PermissionToolCall, signal: AbortSignal) => ResolvedTargets | Promise<ResolvedTargets>;
}

export type ResolvedTargets = ChatTarget | readonly ChatTarget[] | null;

export type PermissionGuardDecision = { allowed: true } | { allowed: false; code: PermissionErrorCode };

/** 和 mcp/index.ts 的 McpToolCallGuard 同形（結構相容）；permissions 不 import mcp，依賴方向維持 mcp → permissions。 */
export interface PermissionToolCallGuard {
  check(call: PermissionToolCall, signal: AbortSignal): Promise<PermissionGuardDecision>;
}

/**
 * 給 dispatcher 用的權限判斷 hook。
 * - 讀取：解析得到聊天室時檢查 hidden；解析不到（例如 list_targets、關鍵字查詢）就允許，hidden 由讀取結果過濾（filterVisible）。
 * - 找聊天室窗、送出：一定要解析得到聊天室，否則拒絕。
 * - 解析出多個聊天室時逐一判斷：有一個拒絕就拒絕（第一個拒絕的代碼）；有一個需要核准就回 permission_approval_required。
 * - confirm 等級回 permission_approval_required；核准由 dispatcher 組合核准元件（M5）。
 */
export function createPermissionGuard(deps: PermissionGuardDeps): PermissionToolCallGuard {
  const resolveTarget = deps.resolveTarget ?? ((call: PermissionToolCall) => targetFromArguments(call.arguments));
  return {
    async check(call, signal) {
      const action = Object.hasOwn(deps.config.toolActions, call.toolName) ? deps.config.toolActions[call.toolName] : undefined;
      if (!action) return { allowed: false, code: 'permission_tool_not_mapped' };
      const resolved = await resolveTarget(call, signal);
      const targets: readonly ChatTarget[] = resolved === null ? [] : isTargetList(resolved) ? resolved : [resolved];
      if (targets.length === 0) return action === 'read' ? { allowed: true } : { allowed: false, code: 'permission_target_required' };
      const sendStopped = deps.store.isSendStopped();
      let needsApproval = false;
      for (const target of targets) {
        const decision = decidePermission({
          level: deps.store.getLevel(target.chatType, target.chatId),
          action,
          chatType: target.chatType,
          sendStopped,
        }, deps.config);
        if (decision.outcome === 'deny') return { allowed: false, code: decision.code };
        if (decision.outcome === 'needs_approval') needsApproval = true;
      }
      return needsApproval ? { allowed: false, code: 'permission_approval_required' } : { allowed: true };
    },
  };
}

/**
 * 送出前的權限再確認（T5.5；送出佇列的每一項開始前呼叫）。等待核准或排隊期間，使用者可能打開全域停送、改成 read／hidden／confirm：
 * - 拒絕：那一項不送，回拒絕的代碼。
 * - 需要核准（confirm）：這一批經過核准（approved）才允許；沒有核准過（開始時是 auto，排隊期間改成 confirm）回
 *   permission_approval_required，不送（T5.5 第 1 輪審查 P1）。
 * 可以送回 null。
 */
export function createSendRecheck(store: PermissionStore, config: PermissionPolicyConfig, action: 'send' | 'delete' = 'send'):
  (target: { chatType: string; chatId: string }, approved: boolean) => PermissionErrorCode | null {
  return (target, approved) => {
    const parsed = targetFromArguments(target);
    if (!parsed) return 'permission_target_required';
    const decision = decidePermission({ level: store.getLevel(parsed.chatType, parsed.chatId), action, chatType: parsed.chatType,
      sendStopped: store.isSendStopped() }, config);
    if (decision.outcome === 'deny') return decision.code;
    if (decision.outcome === 'needs_approval' && !approved) return 'permission_approval_required';
    return null;
  };
}

function isTargetList(value: ChatTarget | readonly ChatTarget[]): value is readonly ChatTarget[] {
  return Array.isArray(value);
}
