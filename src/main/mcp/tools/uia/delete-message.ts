// delete_message（F4〈工具〉〈系統元件〉、F3〈刪除訊息〉）：社群的一則文字訊息從所有成員端刪除。LineBridge 新寫。
// dispatcher 為刪除組合的系統流程，元件都由 src/main/index.ts 注入介面：
//   參數檢查與讀取（precheck：目標訊息、預期 Name）→（dispatcher：速率限制、權限判斷、confirm 時核准）→ 寫 send_log queued →
//   送出佇列 → 權限再確認 → 找聊天室窗 → 刪除工具 → 寫 send_log 結果。
// - 不 import uia、db、permissions、system（ARCHITECTURE〈模組依賴方向〉）。
// - 和送出共用佇列與 send_log：text 欄記 `delete:<messageId>`（不記訊息原文），已刪除記 sent。
// - 回傳只有狀態與代碼，不含訊息內容。
import { z } from 'zod';
import { McpDomainError, type McpTool } from '../../contracts.js';
import { logError, type SendLogState, type SendToTargetDeps } from './send-to-target.js';

/**
 * delete_message 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）：
 * - `delete_invalid_input`：參數不對（400，INVALID_INPUT）。
 * - `delete_chat_type_unsupported`：聊天室不是 community（只有社群的「全員」刪除會從所有成員端刪除；400）。
 * - `delete_target_mismatch`：`title` 不是那個聊天室的名稱（400）。
 * - `delete_message_not_found`：DB 在這個聊天室找不到 messageId（400）。
 * - `delete_message_not_text`：不是沒收回的文字訊息，或組不出預期 Name（例如對方沒有名稱）（400）。
 * - `delete_failed`、`delete_unknown`：執行結果（cause 是下層代碼）。
 */
export const DELETE_MESSAGE_ERROR_CODES = ['delete_invalid_input', 'delete_chat_type_unsupported', 'delete_target_mismatch',
  'delete_message_not_found', 'delete_message_not_text', 'delete_failed', 'delete_unknown'] as const;
export type DeleteMessageErrorCode = typeof DELETE_MESSAGE_ERROR_CODES[number];

export type DeleteLookupCode = 'delete_target_mismatch' | 'delete_message_not_found' | 'delete_message_not_text';

const DeleteMessageInputSchema = z.object({
  title: z.string().min(1).max(1000).refine((value) => value.trim().length > 0),
  chatType: z.string().min(1).max(20),
  chatId: z.string().min(1).max(200),
  messageId: z.string().min(1).max(200),
}).strict();

export type DeleteMessageInput = z.infer<typeof DeleteMessageInputSchema>;

/** 參數檢查（純函式）。 */
export function parseDeleteMessageArgs(args: Record<string, unknown>):
  { ok: true; value: DeleteMessageInput } | { ok: false; code: 'delete_invalid_input' | 'delete_chat_type_unsupported' } {
  const parsed = DeleteMessageInputSchema.safeParse(args);
  if (!parsed.success) return { ok: false, code: 'delete_invalid_input' };
  if (parsed.data.chatType !== 'community') return { ok: false, code: 'delete_chat_type_unsupported' };
  return { ok: true, value: parsed.data };
}

/** send_log.text：不記訊息原文，只記 messageId（F4〈送出規則〉）。 */
export function deleteLogText(messageId: string): string {
  return `delete:${messageId}`;
}

export const DELETE_MESSAGE_DEFINITION = {
  name: 'delete_message',
  description:
    'Deletes one text message from a LINE community (OpenChat) for all members, using the official LINE app on this computer as the user (the user must be allowed to delete it, for example as an admin). Give `title` (the exact chat name, `conversationTitle` from `list_targets`), that row\'s `chatType` (only `community`) and `chatId`, and the `messageId` from `query_target_messages`. Only text messages that are not recalled can be deleted. The chat permission applies as for sending: `read` chats are refused, `confirm` chats wait until the user approves on the LineBridge dashboard (up to 600 seconds), `auto` chats delete at once. The deletion is a one-shot action: `deleted` means the deletion was confirmed in LINE; the result is not checked afterwards, and `query_target_messages` may still list the message. Do not call it again for the same message. Finding the message by chat search can take up to a minute; allow the call at least 120 seconds before treating it as timed out. Works only when the LINE app is set to Traditional Chinese; in other LINE interface languages it fails before touching LINE with `delete_failed` and cause `language_unsupported:<language>`. Errors: `delete_failed` (nothing was deleted) or `delete_unknown` (pressing the final confirm failed; it may have been deleted). This cannot be undone.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 1000, description: 'Exact chat name as the LINE chat list shows it.' },
      chatType: { type: 'string', enum: ['community'], description: 'chatType of the chat from list_targets; only community.' },
      chatId: { type: 'string', minLength: 1, maxLength: 200, description: 'chatId of the chat from list_targets.' },
      messageId: { type: 'string', minLength: 1, maxLength: 200, description: 'messageId from query_target_messages.' },
    },
    required: ['title', 'chatType', 'chatId', 'messageId'],
  },
};

/** 系統從 DB 取得的目標訊息：找聊天室窗的預期內容、LineUia 比對用的預期 Name、核准卡片顯示的發話者與原文。 */
export interface DeleteTargetInfo<Expectation> {
  expectation: Expectation;
  names: readonly string[];
  /** 上下相鄰訊息的預期 Name（prev 較舊、next 較新）；null 表示那一側不比對。 */
  neighbors: { prev: readonly string[] | null; next: readonly string[] | null };
  own: boolean;
  senderName: string | null;
  text: string;
}

type Failure = { ok: false; code: string; cause?: string };

export interface DeleteMessageDeps<Expectation = unknown> {
  lookup(input: DeleteMessageInput): DeleteTargetInfo<Expectation> | DeleteLookupCode;
  findWindow(title: string, signal: AbortSignal, expectation: Expectation): Promise<{ ok: true } & Record<string, unknown> | Failure>;
  deleteMessage(title: string, chatType: string, names: readonly string[], neighbors: DeleteTargetInfo<unknown>['neighbors'], own: boolean,
    text: string, signal: AbortSignal):
    Promise<{ ok: true } | { ok: false; code: 'delete_action_failed' | 'delete_action_unknown'; cause: string }>;
  recheck: SendToTargetDeps['recheck'];
  queue: SendToTargetDeps['queue'];
  log: SendToTargetDeps['log'];
}

type Outcome = { state: 'sent' | 'failed' | 'unknown'; code?: string; cause?: string };

export function createDeleteMessageTool<Expectation>(deps: DeleteMessageDeps<Expectation>): McpTool {
  const parse = (args: Record<string, unknown>): DeleteMessageInput => {
    const parsed = parseDeleteMessageArgs(args);
    if (!parsed.ok) throw new McpDomainError('INVALID_INPUT', parsed.code);
    return parsed.value;
  };
  const record = (input: DeleteMessageInput, requestedAt: number, state: SendLogState, error: string | null = null) =>
    deps.log.record({ chatType: input.chatType, chatId: input.chatId, text: deleteLogText(input.messageId), requestedAt, state, error });

  return {
    definition: DELETE_MESSAGE_DEFINITION,
    // 權限判斷與核准之前：參數不對、聊天室或訊息對不上，都不建立待核准項目。
    precheck(args) {
      const looked = deps.lookup(parse(args));
      if (typeof looked === 'string') throw new McpDomainError('INVALID_INPUT', looked);
    },
    onDenied(args, code) {
      const parsed = parseDeleteMessageArgs(args);
      if (parsed.ok) record(parsed.value, deps.log.nextRequestedAt(), 'denied', code);
    },
    call: async (args, signal, context) => {
      const input = parse(args);
      const target = { chatType: input.chatType, chatId: input.chatId };
      const approved = context?.approved === true;
      const requestedAt = deps.log.nextRequestedAt();
      const queued = record(input, requestedAt, 'queued');
      if (!queued.ok) {
        return { error: { code: 'send_log_write_failed', ...(queued.cause ? { cause: queued.cause } : {}), state: 'failed' } };
      }
      let outcome: Outcome = { state: 'failed', code: 'send_queue_skipped' };
      // 開始後用不會中止的 signal 跑完：按到一半中止會讓結果不明。
      const itemSignal = new AbortController().signal;
      const states = await deps.queue.run([input], async () => {
        outcome = await deleteOne(deps, input, target, approved, itemSignal);
        return outcome.state;
      }, signal);
      if (states[0] === 'skipped') outcome = { state: 'failed', code: 'send_queue_skipped' };
      const written = record(input, requestedAt, states[0] === 'skipped' ? 'skipped' : outcome.state, logError(outcome.code, outcome.cause));
      const result = outcome.state === 'sent' ? { result: 'deleted' as const }
        : { error: { code: outcome.state === 'unknown' ? 'delete_unknown' : 'delete_failed', state: outcome.state,
          ...(outcome.code ? { cause: outcome.cause ? `${outcome.code}:${outcome.cause}` : outcome.code } : {}) } };
      if (!written.ok) return { error: { code: 'send_log_write_failed', ...(written.cause ? { cause: written.cause } : {}), result } };
      return result;
    },
  };
}

/** 權限再確認 → 重新讀取目標 → 找聊天室窗 → 刪除工具。刪除工具之前失敗都是 failed。 */
async function deleteOne<Expectation>(deps: DeleteMessageDeps<Expectation>, input: DeleteMessageInput,
  target: { chatType: string; chatId: string }, approved: boolean, signal: AbortSignal): Promise<Outcome> {
  const denied = deps.recheck(target, approved);
  if (denied !== null) return { state: 'failed', code: denied };
  // 排隊或等待核准期間 DB 可能已更新（例如訊息已被收回）。
  const looked = deps.lookup(input);
  if (typeof looked === 'string') return { state: 'failed', code: looked };
  const opened = await deps.findWindow(input.title, signal, looked.expectation);
  // 主視窗左側不在「聊天」分頁時找聊天室窗會失敗，但右側聊天室可能還開著：交給刪除工具確認標題與目標訊息 Name。
  if (!opened.ok && !isChatTabInactive(opened)) {
    return { state: 'failed', code: opened.code, ...(opened.cause ? { cause: opened.cause } : {}) };
  }
  const deleted = await deps.deleteMessage(input.title, input.chatType, looked.names, looked.neighbors, looked.own, looked.text, signal);
  if (deleted.ok) return { state: 'sent' };
  return { state: deleted.code === 'delete_action_unknown' ? 'unknown' : 'failed', code: deleted.code, cause: deleted.cause };
}

/** 純函式：找聊天室窗失敗的原因是主視窗不在「聊天」分頁（下層代碼在 code 或 cause）。 */
export function isChatTabInactive(failure: { code: string; cause?: string }): boolean {
  return failure.code === 'uia_chat_tab_not_active' || failure.cause === 'uia_chat_tab_not_active';
}

/** 核准元件的介面（和 permissions 的 ApprovalBroker、system 的 approvalLogState 同形）。 */
export interface DeleteApprovalDeps<Expectation> {
  approvalRequiredCode: string;
  lookup: DeleteMessageDeps<Expectation>['lookup'];
  request(request: { chatType: string; chatId: string; items: readonly unknown[] }, signal: AbortSignal):
    Promise<{ outcome: 'approved' } | { outcome: 'rejected' | 'expired' | 'cancelled' | 'error'; code: string; cause?: string }>;
  logState(outcome: 'approved' | 'rejected' | 'expired' | 'cancelled' | 'error', code: string | undefined):
    { state: 'rejected' | 'expired' | 'failed'; error: string } | null;
  log: SendToTargetDeps['log'];
}

/**
 * delete_message 的 confirm 核准：待核准卡片的項目是 `{ type: 'delete', messageId, senderName, text }`（F5：顯示「刪除」、發話者與原文）。
 * 沒有核准時寫一筆 send_log（rejected、expired、failed），回核准元件的代碼。
 */
export function createDeleteApprovalGate<Expectation>(deps: DeleteApprovalDeps<Expectation>): {
  request(call: { toolName: string; arguments: Record<string, unknown> }, signal: AbortSignal):
    Promise<{ approved: true } | { approved: false; code: string; cause?: string }>;
} {
  return {
    async request(call, signal) {
      const parsed = parseDeleteMessageArgs(call.arguments);
      if (call.toolName !== DELETE_MESSAGE_DEFINITION.name || !parsed.ok) return { approved: false, code: deps.approvalRequiredCode };
      const input = parsed.value;
      const looked = deps.lookup(input);
      if (typeof looked === 'string') return { approved: false, code: looked };
      const requestedAt = deps.log.nextRequestedAt();
      const outcome = await deps.request({ chatType: input.chatType, chatId: input.chatId,
        items: [{ type: 'delete', messageId: input.messageId, senderName: looked.own ? null : looked.senderName, text: looked.text }] }, signal);
      if (outcome.outcome === 'approved') return { approved: true };
      const cause = typeof outcome.cause === 'string' ? outcome.cause : undefined;
      const logged = deps.logState(outcome.outcome, outcome.code);
      if (logged) {
        const written = deps.log.record({ chatType: input.chatType, chatId: input.chatId, text: deleteLogText(input.messageId), requestedAt,
          state: logged.state, error: logError(logged.error, cause) });
        if (!written.ok) return { approved: false, code: 'send_log_write_failed', ...(written.cause ? { cause: written.cause } : {}) };
      }
      return { approved: false, code: outcome.code, ...(cause ? { cause } : {}) };
    },
  };
}
