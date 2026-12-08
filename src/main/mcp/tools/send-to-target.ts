// send_to_target（F4〈工具〉〈送出規則〉、F3〈送出流程〉〈元件拆分〉；T5.5 只接受 text）。LineBridge 改寫（F4 表格「改寫」）。
// 這個檔案是 dispatcher 為送出組合的系統流程（F4〈系統元件〉「一次送出的組合」），所有元件都由 src/main/index.ts 注入介面：
//   參數檢查（precheck，在權限判斷與核准之前）→（dispatcher：速率限制、權限判斷、confirm 時核准）→ 每一項寫 send_log queued →
//   送出佇列 → 每一項：權限再確認 → 找聊天室窗 → 狀態檢查 → 發送工具（文字輸入 → 送出動作 → 結果檢查）→ 寫 send_log 結果。
// - 不 import uia、db、permissions、system（ARCHITECTURE〈模組依賴方向〉）；各元件的型別在這裡用最小的介面描述。
// - 發送工具本身（sendText）只做「填入內容 → 送出 → 回傳結果」，不寫紀錄、不判斷權限。
// - 每一項都重新找聊天室窗：項目之間有 1–5 秒的間隔，使用者可能切換聊天室；有傳 chatId 的同名聊天室用訊息內容確認
//   （F3〈同名聊天室〉）。
// - 一項送出開始後不中斷：MCP 連線中斷只讓還沒開始的項目標成 skipped（送到一半中止會讓結果不明）。
// - 回傳的結果只有狀態與代碼，不含文字、聊天室名稱以外的內容。
import { z } from 'zod';
import { ChatTypeSchema } from '../../../shared/contracts/account.js';
import { McpDomainError, type McpTool } from '../contracts.js';

/**
 * send_to_target 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）：
 * - `send_invalid_input`：參數不對（400，INVALID_INPUT），在權限判斷與核准之前就拒絕。
 * - `send_too_many_items`：一次超過 10 項（400，INVALID_INPUT，F4〈送出規則〉）。
 * - `send_target_mismatch`：`title` 不是 chatType + chatId 那個聊天室的名稱（不在名稱完全相同的 DB 聊天室裡），不操作 LINE。
 *   權限判斷之前檢查（400，INVALID_INPUT）；等待核准期間才變成不符時，工具回傳這個代碼，每一項記 failed。
 * - `send_incomplete`：有項目不是 sent（回傳每一項的狀態與代碼）。
 * - 紀錄元件的 `send_log_write_failed` 原樣回傳：queued 寫不進去時一項都不送；結果寫不進去時附上每一項的實際結果。
 * 每一項的代碼：下層元件的代碼（permission_*、chat_window_*、state_check_*、send_action_*、result_check_*），或
 * `send_queue_skipped`（前一項不是 sent，或連線中斷）、`send_result_failed`、`send_result_unknown`（結果檢查的判斷）。
 */
export const SEND_TO_TARGET_ERROR_CODES = ['send_invalid_input', 'send_too_many_items', 'send_target_mismatch', 'send_incomplete'] as const;
export const SEND_ITEM_CODES = ['send_queue_skipped', 'send_result_failed', 'send_result_unknown'] as const;

/** 一次最多 10 項（F4〈送出規則〉）。 */
export const SEND_MAX_ITEMS = 10;
/** 一則文字的上限與 LineUia 相同（MaxTextChars）。 */
const MAX_TEXT_CHARS = 10_000;

// LineUia 只收一行文字：不含控制字元（C0、DEL、C1；和 C# Char.IsControl 相同）。
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

const TextItemSchema = z.object({
  type: z.literal('text'),
  text: z.string().min(1).max(MAX_TEXT_CHARS).refine((value) => value.trim().length > 0 && !CONTROL_CHARS.test(value)),
}).strict();

const SendToTargetInputSchema = z.object({
  title: z.string().min(1).max(1000).refine((value) => value.trim().length > 0),
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(200),
  items: z.array(TextItemSchema).min(1).max(SEND_MAX_ITEMS),
}).strict();

export type SendToTargetInput = z.infer<typeof SendToTargetInputSchema>;

export type ParsedSendToTarget = { ok: true; value: SendToTargetInput } | { ok: false; code: 'send_invalid_input' | 'send_too_many_items' };

/** 參數檢查（純函式）：超過 10 項回 send_too_many_items，其他不合法回 send_invalid_input。 */
export function parseSendToTargetArgs(args: Record<string, unknown>): ParsedSendToTarget {
  if (Array.isArray(args.items) && args.items.length > SEND_MAX_ITEMS) return { ok: false, code: 'send_too_many_items' };
  const parsed = SendToTargetInputSchema.safeParse(args);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, code: 'send_invalid_input' };
}

export const SEND_TO_TARGET_DEFINITION = {
  name: 'send_to_target',
  description:
    'Sends text messages from the official LINE app on this computer to one chat, as the user. Give `title` (the exact chat name, `conversationTitle` from `list_targets`), and that row\'s `chatType` and `chatId`, and 1 to 10 `items` of `{ "type": "text", "text": "..." }` (one line each, no line breaks). The app checks the chat permission first: `read` chats are refused, `confirm` chats wait until the user approves on the LineBridge dashboard (up to 600 seconds), `auto` chats send at once. Items go out in order with a 1 to 5 second gap; the app opens the chat itself (as `find_chat_window` does) before each item. Each result is `sent`, `failed`, `unknown` or `skipped`; after a `failed` or `unknown` item the rest are `skipped`. Never resend an `unknown` item without asking the user: it may have gone out. LINE comes to the front while this runs.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 1000, description: 'Exact chat name as the LINE chat list shows it.' },
      chatType: { type: 'string', enum: ChatTypeSchema.options, description: 'chatType of the chat from list_targets.' },
      chatId: { type: 'string', minLength: 1, maxLength: 200, description: 'chatId of the chat from list_targets.' },
      items: {
        type: 'array', minItems: 1, maxItems: SEND_MAX_ITEMS,
        items: {
          type: 'object', additionalProperties: false, required: ['type', 'text'],
          properties: { type: { type: 'string', enum: ['text'] }, text: { type: 'string', minLength: 1, maxLength: MAX_TEXT_CHARS } },
        },
      },
    },
    required: ['title', 'chatType', 'chatId', 'items'],
  },
};

type Failure = { ok: false; code: string; cause?: string } & Record<string, unknown>;

/** 各元件的介面（和 uia、system 的實作同形；mcp 不 import 它們）。 */
export interface SendTextPorts {
  fillText(title: string, text: string, signal: AbortSignal): Promise<{ ok: true } | Failure>;
  pressEnter(title: string, text: string, signal: AbortSignal):
    Promise<{ ok: true; before: { count: number; last: string | null } } | (Failure & { mayHaveSent: boolean })>;
  checkResult(title: string, text: string, before: { count: number; last: string | null }, signal: AbortSignal):
    Promise<{ ok: true; result: 'sent' | 'failed' | 'unknown' } | Failure>;
}

export type ItemResult = { state: 'sent' | 'failed' | 'unknown'; code?: string; cause?: string };

function failureOf(state: 'failed' | 'unknown', result: Failure): ItemResult {
  return { state, code: result.code, ...(typeof result.cause === 'string' ? { cause: result.cause } : {}) };
}

/**
 * 發送工具（F3〈元件拆分〉：文字輸入 ＋ 送出動作 ＋ 結果檢查）。假設聊天室已經由找聊天室窗開啟、狀態檢查已通過。
 * 送鍵前就失敗是 failed（沒有送出）；送鍵時 Enter 可能已送出（mayHaveSent）或結果檢查失敗是 unknown。
 */
export async function sendText(ports: SendTextPorts, title: string, text: string, signal: AbortSignal): Promise<ItemResult> {
  const filled = await ports.fillText(title, text, signal);
  if (!filled.ok) return failureOf('failed', filled);
  const entered = await ports.pressEnter(title, text, signal);
  if (!entered.ok) return failureOf(entered.mayHaveSent ? 'unknown' : 'failed', entered);
  const checked = await ports.checkResult(title, text, entered.before, signal);
  if (!checked.ok) return failureOf('unknown', checked);
  if (checked.result === 'sent') return { state: 'sent' };
  return { state: checked.result, code: checked.result === 'failed' ? 'send_result_failed' : 'send_result_unknown' };
}

export type SendLogState = 'queued' | 'sent' | 'failed' | 'unknown' | 'skipped' | 'denied' | 'rejected' | 'expired';

/** send_log.error：代碼，有下層代碼時接在後面（「代碼:下層代碼」），保留下層原因（ARCHITECTURE〈錯誤代碼〉，T5.5 第 1 輪審查 P2）。 */
export function logError(code: string | undefined, cause?: string): string | null {
  if (!code) return null;
  return cause ? `${code}:${cause}` : code;
}

export interface SendToTargetDeps<Expectation = unknown> extends SendTextPorts {
  /** 名稱 + 聊天室 → 找聊天室窗的預期內容；聊天室不在同名的 DB 聊天室裡（或 DB 無法使用）時回 null（同 find_chat_window）。 */
  expectations: (title: string, target: { chatType: string; chatId: string }) => Expectation | null;
  findWindow(title: string, signal: AbortSignal, expectation: Expectation): Promise<{ ok: true } & Record<string, unknown> | Failure>;
  checkState(title: string, signal: AbortSignal): Promise<{ ok: true } & Record<string, unknown> | Failure>;
  /**
   * 每一項送出前再確認權限（等待核准或佇列期間，使用者可能打開全域停送或改了權限）；可以送回 null，否則回權限的代碼。
   * approved＝這一批在 dispatcher 經過核准；沒有核准過的批次遇到 confirm 不送。
   */
  recheck(target: { chatType: string; chatId: string }, approved: boolean): string | null;
  queue: {
    run<T>(items: readonly T[], send: (item: T, index: number) => Promise<'sent' | 'failed' | 'unknown'>, signal?: AbortSignal):
      Promise<('sent' | 'failed' | 'unknown' | 'skipped')[]>;
  };
  log: {
    nextRequestedAt(): number;
    /** 寫入失敗時回紀錄元件的代碼與下層代碼。 */
    record(entry: { chatType: string; chatId: string; text: string | null; requestedAt: number; state: SendLogState; error?: string | null }):
      { ok: boolean; code?: string; cause?: string };
  };
  /**
   * DB 的預期內容是否已經同步到同一批剛送出的那則（uia 的 hasSyncedSent；sinceIso＝那一項開始的時刻）。
   * 同一批的下一項開啟聊天室前，要等它成立再重新取預期內容（T5.5 實機：第 2 則回 chat_window_content_mismatch；
   * 第 3 輪審查 P1：不可以只在舊的快照上加入剛送出的文字，其他同名聊天室的資料也要是最新的）。
   */
  synced(expectation: Expectation, text: string, sinceIso: string): boolean;
  /** 等同步的上限與間隔。等不到時用當時 DB 的資料，比對不到就拒絕（不猜）。 */
  syncWait: { timeoutMs: number; pollMs: number };
  delay?: (ms: number) => Promise<void>;
  now?: () => number;
}

type LogFailure = { code: string; cause?: string };

function logFailureOf(written: { ok: boolean; code?: string; cause?: string }): LogFailure | null {
  if (written.ok) return null;
  return { code: written.code ?? 'send_log_write_failed', ...(written.cause ? { cause: written.cause } : {}) };
}

export function createSendToTargetTool<Expectation>(deps: SendToTargetDeps<Expectation>): McpTool {
  return {
    definition: SEND_TO_TARGET_DEFINITION,
    // 權限判斷與核准之前：參數不對、或 title 不是那個聊天室的名稱，都不建立待核准項目（不讓使用者核准一個不會送出的請求）。
    precheck(args) {
      const parsed = parseSendToTargetArgs(args);
      if (!parsed.ok) throw new McpDomainError('INVALID_INPUT', parsed.code);
      const { title, chatType, chatId } = parsed.value;
      if (deps.expectations(title, { chatType, chatId }) === null) throw new McpDomainError('INVALID_INPUT', 'send_target_mismatch');
    },
    // 權限判斷拒絕（read、hidden、全域停送、community／thread…）：每一項寫一筆 denied（F4〈送出規則〉每一項都寫 send_log）。
    // 參數不合法的呼叫沒有可以記的項目，不寫。
    onDenied(args, code) {
      const parsed = parseSendToTargetArgs(args);
      if (!parsed.ok) return;
      const { chatType, chatId, items } = parsed.value;
      for (const item of items) {
        deps.log.record({ chatType, chatId, text: item.text, requestedAt: deps.log.nextRequestedAt(), state: 'denied', error: code });
      }
    },
    call: async (args, signal, context) => {
      const parsed = parseSendToTargetArgs(args);
      if (!parsed.ok) throw new McpDomainError('INVALID_INPUT', parsed.code);
      const { title, chatType, chatId, items } = parsed.value;
      const target = { chatType, chatId };
      const approved = context?.approved === true;
      const now = deps.now ?? Date.now;
      const entries = items.map((item) => ({ text: item.text, requestedAt: deps.log.nextRequestedAt() }));
      // 第一個寫入失敗（紀錄元件的代碼與下層代碼，T5.5 第 2 輪審查 P2）。
      let logFailure: LogFailure | null = null;
      const record = (entry: { text: string; requestedAt: number }, state: SendLogState, error: string | null = null): boolean => {
        const failure = logFailureOf(deps.log.record({ ...target, text: entry.text, requestedAt: entry.requestedAt, state, error }));
        if (failure && !logFailure) logFailure = failure;
        return failure === null;
      };
      // 紀錄寫不進去時，外層代碼是 send_log_write_failed，cause 是紀錄元件的代碼，附上每一項的實際結果（已送出的不可以重送）。
      const logIncomplete = (results: unknown[]) => {
        const failure = logFailure as LogFailure | null;
        return { error: { code: 'send_log_write_failed', ...(failure?.cause ? { cause: failure.cause } : {}), results } };
      };

      let expectation = deps.expectations(title, target);
      if (expectation === null) {
        // precheck 之後（等待核准期間）DB 的聊天室名稱變了。每一項都寫一筆 send_log（F4〈送出規則〉）：沒有排進佇列，直接記 failed。
        const results = entries.map((entry, index) => {
          record(entry, 'failed', 'send_target_mismatch');
          return { index, state: 'failed' as const, code: 'send_target_mismatch' };
        });
        return logFailure ? logIncomplete(results) : { error: { code: 'send_target_mismatch', results } };
      }

      // queued 寫不進去：一項都不送（沒有紀錄就送出，事後無法對帳；T5.5 第 1 輪審查 P2）。已寫入 queued 的項目補記 failed。
      const queued = entries.map((entry) => record(entry, 'queued'));
      if (queued.some((ok) => !ok)) {
        const results = entries.map((entry, index) => {
          if (queued[index]) record(entry, 'failed', 'send_log_write_failed');
          return { index, state: 'failed' as const, code: 'send_log_write_failed' };
        });
        return logIncomplete(results);
      }
      // 一項開始後用不會中止的 signal 跑完（見檔頭）；連線中斷只影響還沒開始的項目。
      const itemSignal = new AbortController().signal;
      const details: (ItemResult | null)[] = entries.map(() => null);
      // 上一項送出的文字與開始時刻：下一項開始前，等 DB 同步到它再重新取預期內容。
      let lastSent: { text: string; startedAt: string } | null = null;
      const states = await deps.queue.run(entries, async (entry, index) => {
        if (lastSent) {
          expectation = await waitForSynced(deps, title, target, lastSent);
          lastSent = null;
        }
        const startedAt = new Date(now()).toISOString();
        const result: ItemResult = expectation === null
          ? { state: 'failed', code: 'send_target_mismatch' }
          : await sendOne(deps, title, target, entry.text, expectation, approved, itemSignal);
        details[index] = result;
        if (result.state === 'sent') lastSent = { text: entry.text, startedAt };
        return result.state;
      }, signal);

      const results = states.map((state, index) => {
        const detail = details[index];
        const code = state === 'skipped' ? 'send_queue_skipped' : detail?.code;
        const cause = state === 'skipped' ? undefined : detail?.cause;
        const entry = entries[index];
        if (entry) record(entry, state, logError(code, cause));
        return { index, state, ...(code ? { code } : {}), ...(cause ? { cause } : {}) };
      });
      if (logFailure) return logIncomplete(results);
      return results.every((result) => result.state === 'sent') ? { results } : { error: { code: 'send_incomplete', results } };
    },
  };
}

/**
 * 重新取預期內容，直到 DB 同步到上一項送出的文字（最多 timeoutMs，每 pollMs 一次）。等不到時回最後一次取得的資料，
 * 比對不到時找聊天室窗會拒絕；名稱已經對不上時回 null。用次數而不是時鐘決定上限，等待本身由 delay 決定。
 */
async function waitForSynced<Expectation>(deps: SendToTargetDeps<Expectation>, title: string, target: { chatType: string; chatId: string },
  sent: { text: string; startedAt: string }): Promise<Expectation | null> {
  const delay = deps.delay ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const attempts = Math.max(1, Math.ceil(deps.syncWait.timeoutMs / Math.max(1, deps.syncWait.pollMs)) + 1);
  let fresh: Expectation | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await delay(deps.syncWait.pollMs);
    fresh = deps.expectations(title, target);
    if (fresh === null || deps.synced(fresh, sent.text, sent.startedAt)) return fresh;
  }
  return fresh;
}

/** 核准元件、紀錄元件的介面（和 permissions 的 ApprovalBroker、system 的 approvalLogState 同形）。 */
export interface SendApprovalDeps {
  /** 權限判斷要求核准時的代碼（permissions 的 permission_approval_required）。 */
  approvalRequiredCode: string;
  request(request: { chatType: string; chatId: string; items: readonly unknown[] }, signal: AbortSignal):
    Promise<{ outcome: 'approved' } | { outcome: 'rejected' | 'expired' | 'cancelled' | 'error'; code: string }>;
  /** 沒有核准時，每一項要寫的 send_log 狀態與 error（approvalLogState）；null＝不寫。 */
  logState(outcome: 'approved' | 'rejected' | 'expired' | 'cancelled' | 'error', code: string | undefined):
    { state: 'rejected' | 'expired' | 'failed'; error: string } | null;
  log: SendToTargetDeps['log'];
}

/**
 * confirm 等級的核准閘門（dispatcher 的 McpApprovalGate）：建立待核准項目並等待（F5〈規則〉）。
 * - 核准：回 approved，dispatcher 接著呼叫 send_to_target（它寫 queued 與結果）。
 * - 拒絕、逾時、取消、寫入失敗：每一項寫一筆 send_log（rejected、expired、failed），回核准元件的代碼。
 * 只有 send_to_target 會走到這裡；其他工具或參數不合法（precheck 已經擋掉）時不建立待核准項目。
 */
export function createSendApprovalGate(deps: SendApprovalDeps): {
  approvalRequiredCode: string;
  request(call: { toolName: string; arguments: Record<string, unknown> }, signal: AbortSignal): Promise<{ approved: true } | { approved: false; code: string }>;
} {
  return {
    approvalRequiredCode: deps.approvalRequiredCode,
    async request(call, signal) {
      const parsed = parseSendToTargetArgs(call.arguments);
      if (call.toolName !== SEND_TO_TARGET_DEFINITION.name || !parsed.ok) return { approved: false, code: deps.approvalRequiredCode };
      const { chatType, chatId, items } = parsed.value;
      const requestedAt = items.map(() => deps.log.nextRequestedAt());
      const outcome = await deps.request({ chatType, chatId, items }, signal);
      if (outcome.outcome === 'approved') return { approved: true };
      const logged = deps.logState(outcome.outcome, outcome.code);
      if (logged) {
        items.forEach((item, index) => {
          deps.log.record({ chatType, chatId, text: item.text, requestedAt: requestedAt[index] ?? deps.log.nextRequestedAt(), ...logged });
        });
      }
      return { approved: false, code: outcome.code };
    },
  };
}

/** 一項：權限再確認 → 找聊天室窗 → 狀態檢查 → 發送工具。前三步失敗都是 failed（還沒有碰輸入框）。 */
async function sendOne<Expectation>(deps: SendToTargetDeps<Expectation>, title: string, target: { chatType: string; chatId: string },
  text: string, expectation: Expectation, approved: boolean, signal: AbortSignal): Promise<ItemResult> {
  const denied = deps.recheck(target, approved);
  if (denied !== null) return { state: 'failed', code: denied };
  const opened = await deps.findWindow(title, signal, expectation);
  if (!opened.ok) return failureOf('failed', opened);
  const state = await deps.checkState(title, signal);
  if (!state.ok) return failureOf('failed', state);
  return sendText(deps, title, text, signal);
}
