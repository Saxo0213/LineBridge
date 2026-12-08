// find_chat_window（F4〈工具〉：依參數傳入的聊天室名稱，在聊天清單中找到聊天室並開啟；同名不只一個時回錯誤並列出候選）。
// LineBridge 新增（F4 表格「來源：新增」）。
// - 工具只把名稱交給注入的找聊天室窗元件（系統用 uia 的 chat-window 組出），不 import uia、db、permissions
//   （ARCHITECTURE〈模組依賴方向〉：bridge、uia、mcp、ipc 互不 import；F4〈分工〉：工具不做權限判斷）。
// - 權限（F5：hidden 不能找聊天室窗）由 dispatcher 在呼叫前判斷；系統把這裡的 `title`（或 chatType + chatId）對應到 DB 的聊天室
//   （src/main/index.ts）。
// - T5.2 補強（F3〈同名聊天室〉）：有傳 `chatType` + `chatId` 時，向注入的 `expectations`（系統用讀取工具的查詢組出）取得
//   DB 的預期內容，交給找聊天室窗元件確認同名聊天室中是哪一個；工具本身不查 DB，也不看預期內容。
// - 成功回傳開啟的位置；失敗回 `{ error: { code, cause?, candidates?, lineVersion? } }`（dispatcher 標成 isError），
//   同名時 candidates 列出全部候選，讓 agent 列給使用者選（F4〈送出規則〉最後一項，skill 規則）。
import { z } from 'zod';
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { McpDomainError, type McpTool } from '../../contracts.js';

/**
 * 工具自己的錯誤代碼：
 * - `find_window_invalid_input`：參數不對（400，INVALID_INPUT）；chatType 與 chatId 要一起傳。
 * - `find_window_target_mismatch`：傳入的聊天室不在名稱完全相同的 DB 聊天室裡（或 DB 無法使用），不操作 LINE。
 * 找聊天室窗的結果代碼由注入的元件提供（chat_window_*）。
 */
export const FIND_CHAT_WINDOW_ERROR_CODES = ['find_window_invalid_input', 'find_window_target_mismatch'] as const;

/** 聊天室名稱上限與 LineUia 一致（MaxNameChars 1000）。 */
const FindChatWindowInputSchema = z.object({
  title: z.string().min(1).max(1000).refine((value) => value.trim().length > 0),
  chatType: ChatTypeSchema.optional(),
  chatId: z.string().min(1).max(200).optional(),
}).strict().refine((value) => (value.chatType === undefined) === (value.chatId === undefined));

export const FIND_CHAT_WINDOW_DEFINITION = {
  name: 'find_chat_window',
  description:
    'Finds one chat in the chat list of the official LINE app on this computer by its exact name, and opens it. Use it before `send_to_target`. Give the name the LINE chat list shows: for a 1:1 chat the friend name, for a group the group name (not the trailing "N人" member count). Use `conversationTitle` from `list_targets`, and pass that row\'s `chatType` and `chatId` too: when several chats share the name, the app then compares their latest messages with the local record to open the right one, and refuses when it cannot be sure. The result has `window` (`main` or `separate`), `alreadyOpen` and `contentVerified`. When more than one chat has this name and no `chatId` is given, the call fails with `chat_window_ambiguous` and `candidates`; list the candidates to the user and do not send. When a `chatId` is given and the messages do not settle it, the call fails with a `chat_window_*` code and no candidates; tell the user and do not send. `chat_window_same_name_open` means another chat with the same name is open in LINE: ask the user to switch LINE to a different chat and try again. LINE comes to the front while this runs.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 1000, description: 'Exact chat name as the LINE chat list shows it.' },
      chatType: { type: 'string', enum: ChatTypeSchema.options, description: 'chatType of the chat from list_targets. Give it together with chatId.' },
      chatId: { type: 'string', minLength: 1, maxLength: 200, description: 'chatId of the chat from list_targets. Give it together with chatType.' },
    },
    required: ['title'],
  },
};

/** 找聊天室窗元件的介面（和 uia/chat-window.ts 的 ChatWindowFinder 同形；mcp 不 import uia）。預期內容對工具是不透明的值。 */
export interface FindChatWindowPort<Expectation = unknown> {
  find(title: string, signal: AbortSignal, expectation?: Expectation):
    Promise<{ ok: true } & Record<string, unknown> | { ok: false; code: string } & Record<string, unknown>>;
}

export interface FindChatWindowDeps<Expectation = unknown> {
  finder: FindChatWindowPort<Expectation>;
  /** 名稱 + 聊天室 → 預期內容；聊天室不在同名的 DB 聊天室裡，或 DB 無法使用時回 null。 */
  expectations: (title: string, target: { chatType: string; chatId: string }) => Expectation | null;
}

export function createFindChatWindowTool<Expectation>(deps: FindChatWindowDeps<Expectation>): McpTool {
  return {
    definition: FIND_CHAT_WINDOW_DEFINITION,
    call: async (args, signal) => {
      const parsed = FindChatWindowInputSchema.safeParse(args);
      if (!parsed.success) throw new McpDomainError('INVALID_INPUT', 'find_window_invalid_input');
      const { title, chatType, chatId } = parsed.data;
      let expectation: Expectation | undefined;
      if (chatType !== undefined && chatId !== undefined) {
        const found = deps.expectations(title, { chatType, chatId });
        if (found === null) return { error: { code: 'find_window_target_mismatch' } };
        expectation = found;
      }
      const { ok, ...rest } = await deps.finder.find(title, signal, expectation);
      return ok ? rest : { error: rest };
    },
  };
}
