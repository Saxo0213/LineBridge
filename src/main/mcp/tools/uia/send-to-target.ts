// send_to_target（F4〈工具〉〈送出規則〉、F3〈送出流程〉〈元件拆分〉；T5.5 text，T6.3 加 file：圖片走剪貼簿、其他走選檔視窗）。LineBridge 改寫（F4 表格「改寫」）。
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
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { McpDomainError, type McpTool } from '../../contracts.js';
import { planMentions, type MentionCandidate, type MentionPlan } from './agent-mentions.js';

/**
 * send_to_target 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）：
 * - `send_invalid_input`：參數不對（400，INVALID_INPUT），在權限判斷與核准之前就拒絕。
 * - `send_too_many_items`：一次超過 10 項（400，INVALID_INPUT，F4〈送出規則〉）。
 * - `send_target_mismatch`：`title` 不是 chatType + chatId 那個聊天室的名稱（不在名稱完全相同的 DB 聊天室裡），不操作 LINE。
 *   權限判斷之前檢查（400，INVALID_INPUT）；等待核准期間才變成不符時，工具回傳這個代碼，每一項記 failed。
 * - `send_incomplete`：有項目不是 sent（回傳每一項的狀態與代碼）。
 * - 紀錄元件的 `send_log_write_failed` 原樣回傳：queued 寫不進去時一項都不送；結果寫不進去時附上每一項的實際結果。
 * 每一項的代碼：下層元件的代碼（permission_*、send_file_*（檔案檢查）、chat_window_*、state_check_*、send_action_*、clipboard_*、
 * file_dialog_*、result_check_*），或
 * `send_queue_skipped`（前一項不是 sent，或連線中斷）、`send_result_failed`、`send_result_unknown`（結果檢查的判斷）、
 * `send_same_name_single_item`（有同名聊天室時一次只送一項：前面那一項已經送出，這一項沒有送，要再呼叫一次）。
 */
export const SEND_TO_TARGET_ERROR_CODES = ['send_invalid_input', 'send_too_many_items', 'send_target_mismatch', 'send_incomplete'] as const;
export const SEND_ITEM_CODES = ['send_queue_skipped', 'send_result_failed', 'send_result_unknown', 'send_same_name_single_item'] as const;

/** 一次最多 10 項（F4〈送出規則〉）。 */
export const SEND_MAX_ITEMS = 10;
/** 一則文字的上限與 LineUia 相同（MaxTextChars）。 */
const MAX_TEXT_CHARS = 10_000;

// LineUia 只收一行文字：不含控制字元（C0、DEL、C1；和 C# Char.IsControl 相同）。
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

/** 檔案路徑的長度上限（LINEJS McpSendItemSchema 的 file.path、LineUia MaxPathChars）。 */
const MAX_PATH_CHARS = 1024;

const TextItemSchema = z.object({
  type: z.literal('text'),
  text: z.string().min(1).max(MAX_TEXT_CHARS).refine((value) => value.trim().length > 0 && !CONTROL_CHARS.test(value)),
}).strict();

// T6.3：本機檔案（圖片也走 file，F4〈工具〉）。形狀照搬 LINEJS McpSendItemSchema；本機絕對路徑、檔案存在、大小、副檔名在佇列送出
// 那一項之前檢查（F3〈已決定〉），不通過的那一項 failed。這裡只擋形狀（含控制字元）。
const FileItemSchema = z.object({
  type: z.literal('file'),
  path: z.string().min(1).max(MAX_PATH_CHARS).refine((value) => value.trim().length > 0 && !CONTROL_CHARS.test(value)),
}).strict();

const SendToTargetInputSchema = z.object({
  title: z.string().min(1).max(1000).refine((value) => value.trim().length > 0),
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(200),
  items: z.array(z.discriminatedUnion('type', [TextItemSchema, FileItemSchema])).min(1).max(SEND_MAX_ITEMS),
}).strict();

export type SendItem = z.infer<typeof TextItemSchema> | z.infer<typeof FileItemSchema>;

/** send_log.text：文字項目是文字本身，檔案項目是 agent 給的路徑（F2 send_log 沒有種類欄位）。 */
export function logTextOf(item: SendItem): string {
  return item.type === 'text' ? item.text : item.path;
}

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
    'Sends text messages, images and files from the official LINE app on this computer to one chat, as the user. Give `title` (the exact chat name, `conversationTitle` from `list_targets`), and that row\'s `chatType` and `chatId`, and 1 to 10 `items`: `{ "type": "text", "text": "..." }` (one line each, no line breaks) or `{ "type": "file", "path": "C:\\\\full\\\\path\\\\name.ext" }` (a local absolute path; .jpg, .jpeg, .png and .gif go as images up to 20 MB, other files up to 100 MB; program files such as .exe, .bat, .js are refused). A file item that fails these checks is `failed` with code `send_file_invalid`, `send_file_too_large` or `send_file_blocked`. The app checks the chat permission first: `read` chats are refused, `confirm` chats wait until the user approves on the LineBridge dashboard (up to 600 seconds), `auto` chats send at once. Items go out in order with a 1 to 5 second gap; the app opens the chat itself (as `find_chat_window` does) before each item. Each result is `sent`, `failed`, `unknown` or `skipped`; after a `failed` or `unknown` item the rest are `skipped`. When other chats have the same name, only one item goes out per call: the rest are `skipped` with code `send_same_name_single_item`; call again for them. Never resend an `unknown` item without asking the user: it may have gone out. In a group or community chat, `@name` in a text item (the member name as the chat history shows it, case-insensitive) becomes a LINE mention when exactly one member has that name; other `@` text stays plain. LINE offers members only after a space or at the start, so a space is added before a mention that follows other text. Mentioning everyone (`@All`) is not supported. When LINE does not offer the member, the item is `failed` with code `send_action_mention_failed` and nothing is sent. LINE comes to the front while this runs.',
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
          oneOf: [
            {
              type: 'object', additionalProperties: false, required: ['type', 'text'],
              properties: { type: { type: 'string', const: 'text' }, text: { type: 'string', minLength: 1, maxLength: MAX_TEXT_CHARS } },
            },
            {
              type: 'object', additionalProperties: false, required: ['type', 'path'],
              properties: { type: { type: 'string', const: 'file' },
                path: { type: 'string', minLength: 1, maxLength: MAX_PATH_CHARS, description: 'Local absolute path of the file or image.' } },
            },
          ],
        },
      },
    },
    required: ['title', 'chatType', 'chatId', 'items'],
  },
};

type Failure = { ok: false; code: string; cause?: string } & Record<string, unknown>;

/** 不打擾使用者：填字（貼圖）時的最後輸入 tick 與游標位置；舊版 LineUia 沒有回傳時為 null。 */
type InputGate = { inputTick: number; inputCursorX?: number; inputCursorY?: number };
type Gate = InputGate | null;

/** 各元件的介面（和 uia、system 的實作同形；mcp 不 import 它們）。 */
export interface SendTextPorts {
  /** mentions：F3〈標註〉，有標註時才傳。 */
  fillText(title: string, text: string, signal: AbortSignal, mentions?: MentionPlan['mentions'], chatType?: string): Promise<{ ok: true; gate?: Gate } | Failure>;
  /** text：送鍵前輸入框應有的 Value（標註是 U+FFFC）。 */
  pressEnter(title: string, text: string, signal: AbortSignal, gate?: InputGate, chatType?: string):
    Promise<{ ok: true; before: { count: number; last: string | null } } | (Failure & { mayHaveSent: boolean })>;
  /** text：訊息清單上預期的文字；inputText：送鍵前輸入框的 Value（沒有標註時不傳）。 */
  checkResult(title: string, text: string, before: { count: number; last: string | null }, signal: AbortSignal, inputText?: string, chatType?: string):
    Promise<{ ok: true; result: 'sent' | 'failed' | 'unknown' } | Failure>;
}

type Before = { count: number; last: string | null; tail: string[] };

/** T6.3 送圖片、送檔案的元件介面（uia clipboard、file-dialog、send-action、result-check 與 system send-file-check 同形）。 */
export interface SendMediaPorts {
  /** 送出那一項之前的檔案檢查（不碰 LINE）：圖片或一般檔案，以及要交給 LineUia 的完整路徑。 */
  inspectFile(path: string): { ok: true; media: 'image' | 'file'; path: string } | Failure;
  pasteImage(title: string, path: string, signal: AbortSignal, chatType?: string): Promise<{ ok: true; gate?: Gate } | Failure>;
  pressImageEnter(title: string, signal: AbortSignal, gate?: InputGate, chatType?: string): Promise<{ ok: true; before: Before } | (Failure & { mayHaveSent: boolean })>;
  sendFile(title: string, path: string, signal: AbortSignal, chatType?: string): Promise<{ ok: true; before: Before } | (Failure & { mayHaveSent: boolean })>;
  checkMedia(title: string, media: 'image' | 'file', before: Before, signal: AbortSignal, chatType?: string):
    Promise<{ ok: true; result: 'sent' | 'failed' | 'unknown' } | Failure>;
}

/**
 * 不打擾使用者（F3〈待補研究〉R8）：開聊天室之前記下前景視窗（開聊天室就會把 LINE 拉到前景，2026-12-09 測試電腦實測），
 * 這一項的結果確定之後才還原（Enter 是 PostMessage，太早切走前景 LINE 可能丟掉按鍵）。兩者失敗都不影響送出結果。
 */
export interface ForegroundPorts {
  /** 目前的前景視窗 hwnd；讀不到回 null（不還原）。 */
  captureForeground(signal: AbortSignal): Promise<number | null>;
  restoreForeground(prevForeground: number, signal: AbortSignal): Promise<void>;
}

async function safely<T>(action: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await action();
  } catch {
    return fallback;
  }
}

/** sameName：開啟時用訊息內容確認過（有同名聊天室），同一批之後的項目不送。不會出現在回傳給 agent 的結果。 */
export type ItemResult = { state: 'sent' | 'failed' | 'unknown'; code?: string; cause?: string; sameName?: boolean };

function failureOf(state: 'failed' | 'unknown', result: Failure): ItemResult {
  return { state, code: result.code, ...(typeof result.cause === 'string' ? { cause: result.cause } : {}) };
}

/**
 * 發送工具（F3〈元件拆分〉：文字輸入 ＋ 送出動作 ＋ 結果檢查）。假設聊天室已經由找聊天室窗開啟、狀態檢查已通過。
 * 送鍵前就失敗是 failed（沒有送出）；送鍵時 Enter 可能已送出（mayHaveSent）或結果檢查失敗是 unknown。
 */
export async function sendText(ports: SendTextPorts, title: string, text: string, signal: AbortSignal, plan?: MentionPlan,
  chatType?: string): Promise<ItemResult> {
  const mentioned = plan !== undefined && plan.mentions.length > 0;
  const filled = mentioned ? await ports.fillText(title, plan.text, signal, plan.mentions, chatType)
    : await ports.fillText(title, text, signal, undefined, chatType);
  if (!filled.ok) return failureOf('failed', filled);
  const entered = await ports.pressEnter(title, mentioned ? plan.inputText : text, signal, filled.gate ?? undefined, chatType);
  if (!entered.ok) return failureOf(entered.mayHaveSent ? 'unknown' : 'failed', entered);
  const checked = mentioned ? await ports.checkResult(title, plan.messageText, entered.before, signal, plan.inputText, chatType)
    : await ports.checkResult(title, text, entered.before, signal, undefined, chatType);
  if (!checked.ok) return failureOf('unknown', checked);
  if (checked.result === 'sent') return { state: 'sent' };
  return { state: checked.result, code: checked.result === 'failed' ? 'send_result_failed' : 'send_result_unknown' };
}

/**
 * T6.3 發送工具的圖片、檔案版本（F3〈送檔案〉）。假設聊天室已經開啟、狀態檢查已通過、檔案已檢查過。
 * - 圖片：貼上（剪貼簿）→ 送出 Enter → 結果檢查。貼上失敗是 failed（貼上不會送出）。
 * - 檔案：選檔視窗按「開啟」（LINE 立刻送出）→ 結果檢查。按下前就失敗是 failed，可能已送出（mayHaveSent）是 unknown。
 */
export async function sendMedia(ports: SendMediaPorts, title: string, media: 'image' | 'file', path: string, signal: AbortSignal,
  chatType?: string): Promise<ItemResult> {
  let before: Before;
  if (media === 'image') {
    const pasted = await ports.pasteImage(title, path, signal, chatType);
    if (!pasted.ok) return failureOf('failed', pasted);
    const entered = await ports.pressImageEnter(title, signal, pasted.gate ?? undefined, chatType);
    if (!entered.ok) return failureOf(entered.mayHaveSent ? 'unknown' : 'failed', entered);
    before = entered.before;
  } else {
    const opened = await ports.sendFile(title, path, signal, chatType);
    if (!opened.ok) return failureOf(opened.mayHaveSent ? 'unknown' : 'failed', opened);
    before = opened.before;
  }
  const checked = await ports.checkMedia(title, media, before, signal, chatType);
  if (!checked.ok) return failureOf('unknown', checked);
  if (checked.result === 'sent') return { state: 'sent' };
  return { state: checked.result, code: checked.result === 'failed' ? 'send_result_failed' : 'send_result_unknown' };
}

export type SendLogState ='queued' | 'sent' | 'failed' | 'unknown' | 'skipped' | 'denied' | 'rejected' | 'expired';

/** send_log.error：代碼，有下層代碼時接在後面（「代碼:下層代碼」），保留下層原因（ARCHITECTURE〈錯誤代碼〉，T5.5 第 1 輪審查 P2）。 */
export function logError(code: string | undefined, cause?: string): string | null {
  if (!code) return null;
  return cause ? `${code}:${cause}` : code;
}

export interface SendToTargetDeps<Expectation = unknown> extends SendTextPorts, SendMediaPorts, ForegroundPorts {
  /** 名稱 + 聊天室 → 找聊天室窗的預期內容；聊天室不在同名的 DB 聊天室裡（或 DB 無法使用）時回 null（同 find_chat_window）。 */
  expectations: (title: string, target: { chatType: string; chatId: string }) => Expectation | null;
  findWindow(title: string, signal: AbortSignal, expectation: Expectation): Promise<{ ok: true } & Record<string, unknown> | Failure>;
  checkState(title: string, signal: AbortSignal, chatType?: string): Promise<{ ok: true } & Record<string, unknown> | Failure>;
  /**
   * 每一項送出前再確認權限（等待核准或佇列期間，使用者可能打開全域停送或改了權限）；可以送回 null，否則回權限的代碼。
   * approved＝這一批在 dispatcher 經過核准；沒有核准過的批次遇到 confirm 不送。
   */
  recheck(target: { chatType: string; chatId: string }, approved: boolean): string | null;
  /** F3〈標註〉：聊天室成員（名稱同聊天紀錄）與自己的 MID；讀不到時回空清單（不標註）。 */
  mentionCandidates(target: { chatType: string; chatId: string }): { members: readonly MentionCandidate[]; selfMid: string | null };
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
    // 權限判斷拒絕（read、hidden、全域停送等）：每一項寫一筆 denied（F4〈送出規則〉每一項都寫 send_log）。
    // 參數不合法的呼叫沒有可以記的項目，不寫。
    onDenied(args, code) {
      const parsed = parseSendToTargetArgs(args);
      if (!parsed.ok) return;
      const { chatType, chatId, items } = parsed.value;
      for (const item of items) {
        deps.log.record({ chatType, chatId, text: logTextOf(item), requestedAt: deps.log.nextRequestedAt(), state: 'denied', error: code });
      }
    },
    call: async (args, signal, context) => {
      const parsed = parseSendToTargetArgs(args);
      if (!parsed.ok) throw new McpDomainError('INVALID_INPUT', parsed.code);
      const { title, chatType, chatId, items } = parsed.value;
      const target = { chatType, chatId };
      const approved = context?.approved === true;
      const entries = items.map((item) => ({ item, text: logTextOf(item), requestedAt: deps.log.nextRequestedAt() }));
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

      if (deps.expectations(title, target) === null) {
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
      // 同名聊天室一次只送一項（F3〈同名聊天室〉第 0 項，2026-12-08 使用者決定）：某一項開啟時用訊息內容確認過
      // （有同名聊天室），同一批之後的項目都不送。DB 會比 LINE 畫面晚，剛送出的那則讓下一項的確認不可靠（T5.5 第 3、4 輪審查）。
      // 用佇列的 signal 停下後面的項目；MCP 連線中斷也一樣停下。
      const stop = new AbortController();
      const onAbort = (): void => { stop.abort(); };
      if (signal.aborted) stop.abort(); else signal.addEventListener('abort', onAbort, { once: true });
      const sameName: { after: number | null } = { after: null };
      const states = await deps.queue.run(entries, async (entry, index) => {
        // 每一項（包含第一項）都用開始送那一刻的 DB 資料：排隊等其他批次時 DB 可能已更新（M5 里程碑審查 P2）。
        const current = deps.expectations(title, target);
        const result: ItemResult = current === null
          ? { state: 'failed', code: 'send_target_mismatch' }
          : await sendOne(deps, title, target, entry.item, current, approved, itemSignal);
        details[index] = result;
        if (result.sameName) { sameName.after = index; stop.abort(); }
        return result.state;
      }, stop.signal).finally(() => { signal.removeEventListener('abort', onAbort); });

      const results = states.map((state, index) => {
        const detail = details[index];
        // 同名的那一項是 sent 才用這個代碼；它不是 sent 時，照一般規則（前一項不是 sent）記 send_queue_skipped。
        const stoppedBySameName = sameName.after !== null && index > sameName.after && details[sameName.after]?.state === 'sent';
        const skippedCode = stoppedBySameName ? 'send_same_name_single_item' : 'send_queue_skipped';
        const code = state === 'skipped' ? skippedCode : detail?.code;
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

/** 核准元件、紀錄元件的介面（和 permissions 的 ApprovalBroker、system 的 approvalLogState 同形）。 */
export interface SendApprovalDeps {
  /** 權限判斷要求核准時的代碼（permissions 的 permission_approval_required）。 */
  approvalRequiredCode: string;
  request(request: { chatType: string; chatId: string; items: readonly unknown[] }, signal: AbortSignal):
    Promise<{ outcome: 'approved' } | { outcome: 'rejected' | 'expired' | 'cancelled' | 'error'; code: string; cause?: string }>;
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
  request(call: { toolName: string; arguments: Record<string, unknown> }, signal: AbortSignal):
    Promise<{ approved: true } | { approved: false; code: string; cause?: string }>;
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
      // 下層代碼（例如核准元件寫入失敗的 ERR_SQLITE_ERROR）保留在 send_log 與回應（M5 里程碑審查 P2）。
      const cause = typeof outcome.cause === 'string' ? outcome.cause : undefined;
      const logged = deps.logState(outcome.outcome, outcome.code);
      let logFailure: LogFailure | null = null;
      if (logged) {
        items.forEach((item, index) => {
          const failure = logFailureOf(deps.log.record({ chatType, chatId, text: logTextOf(item),
            requestedAt: requestedAt[index] ?? deps.log.nextRequestedAt(), state: logged.state, error: logError(logged.error, cause) }));
          if (failure && !logFailure) logFailure = failure;
        });
      }
      // 紀錄寫不進去：外層代碼是 send_log_write_failed（F4〈送出規則〉，M5 里程碑審查第 2 輪 P2）；一樣沒有送出。
      const unlogged = logFailure as LogFailure | null;
      if (unlogged) return { approved: false, code: 'send_log_write_failed', ...(unlogged.cause ? { cause: unlogged.cause } : {}) };
      return { approved: false, code: outcome.code, ...(cause ? { cause } : {}) };
    },
  };
}

/** F3〈標註〉：文字裡沒有「@」就不讀成員。 */
function textPlan<Expectation>(deps: SendToTargetDeps<Expectation>, target: { chatType: string; chatId: string }, text: string): MentionPlan | undefined {
  if (!text.includes('@')) return undefined;
  const { members, selfMid } = deps.mentionCandidates(target);
  return planMentions(text, members, selfMid, target.chatType);
}

/**
 * 一項：權限再確認 →（檔案）檔案檢查 → 找聊天室窗 → 狀態檢查 → 發送工具。發送工具之前失敗都是 failed（還沒有碰輸入框）。
 * 檔案檢查不通過不碰 LINE（F3〈已決定〉T6.3）。
 */
async function sendOne<Expectation>(deps: SendToTargetDeps<Expectation>, title: string, target: { chatType: string; chatId: string },
  item: SendItem, expectation: Expectation, approved: boolean, signal: AbortSignal): Promise<ItemResult> {
  const denied = deps.recheck(target, approved);
  if (denied !== null) return { state: 'failed', code: denied };
  let file: { media: 'image' | 'file'; path: string } | null = null;
  if (item.type === 'file') {
    const inspected = deps.inspectFile(item.path);
    if (!inspected.ok) return failureOf('failed', inspected);
    file = { media: inspected.media, path: inspected.path };
  }
  const prevForeground = await safely(() => deps.captureForeground(signal), null);
  try {
    const opened = await deps.findWindow(title, signal, expectation);
    if (!opened.ok) return failureOf('failed', opened);
    // 找聊天室窗用訊息內容確認過＝有同名聊天室（LINE 清單上有多個候選，或 DB 有其他同名聊天室）。
    const sameName = opened.contentVerified === true;
    const state = await deps.checkState(title, signal, target.chatType);
    if (!state.ok) return { ...failureOf('failed', state), sameName };
    const result = item.type === 'text' ? await sendText(deps, title, item.text, signal, textPlan(deps, target, item.text), target.chatType)
      : file ? await sendMedia(deps, title, file.media, file.path, signal, target.chatType) : { state: 'failed' as const, code: 'send_file_invalid' };
    return { ...result, sameName };
  } finally {
    if (prevForeground !== null) await safely(() => deps.restoreForeground(prevForeground, signal), undefined);
  }
}
