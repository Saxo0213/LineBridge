// F8 檢視器的 IPC handler（T7.1 的一部分）。renderer 傳來的參數一律先驗證；檢視器只讀，不改任何資料。
// 失敗時回錯誤代碼（ARCHITECTURE〈錯誤代碼〉），不把例外或自由文字傳給 renderer。
import { z } from 'zod';
import { ChatTypeSchema } from '../../shared/contracts/account.js';
import { IPC_CHANNELS, VIEWER_PAGE_LIMIT_MAX, VIEWER_SEARCH_LIMIT_MAX, VIEWER_SEARCH_TEXT_MAX, type ViewerConversation,
  type ViewerIpcErrorCode, type ViewerIpcResult, type ViewerMessagePage, type ViewerSearchResult } from '../../shared/ipc-contract.js';
import type { ViewerStore } from '../db/index.js';
import type { IpcHandleTarget, ViewerIpcHandlers, ViewerIpcOptions } from './index.js';

const ListMessagesInputSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(512),
  cursor: z.string().min(1).max(512).nullable(),
  limit: z.number().int().min(1).max(VIEWER_PAGE_LIMIT_MAX),
});

const SearchInputSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(512),
  text: z.string().max(VIEWER_SEARCH_TEXT_MAX),
  limit: z.number().int().min(1).max(VIEWER_SEARCH_LIMIT_MAX),
});

/** 下層錯誤的代碼（Node 的 err.code 等）；沒有時為 null。訊息文字不外傳。 */
function causeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}

/** DB 沒有開啟時（store 為 null）回空結果，畫面顯示「尚無訊息」。 */
export function createViewerIpcHandlers(store: ViewerStore | null, options: ViewerIpcOptions = {}): ViewerIpcHandlers {
  const fail = <T>(code: ViewerIpcErrorCode, cause: string | null): ViewerIpcResult<T> => {
    options.onError?.(code, cause);
    return { ok: false, code, cause };
  };
  const read = <T>(run: () => T): ViewerIpcResult<T> => {
    try {
      return { ok: true, value: run() };
    } catch (err) {
      return fail('viewer_read_failed', causeOf(err));
    }
  };
  return {
    listConversations: () => read((): ViewerConversation[] => store?.listConversations() ?? []),
    listMessages: (input) => {
      const parsed = ListMessagesInputSchema.safeParse(input);
      if (!parsed.success) return fail('viewer_invalid_input', null);
      return read((): ViewerMessagePage => store?.listMessages(parsed.data) ?? { messages: [], olderCursor: null });
    },
    search: (input) => {
      const parsed = SearchInputSchema.safeParse(input);
      if (!parsed.success) return fail('viewer_invalid_input', null);
      return read((): ViewerSearchResult[] => store?.search(parsed.data) ?? []);
    },
  };
}

export function registerViewerIpc(target: IpcHandleTarget, handlers: ViewerIpcHandlers): void {
  target.handle(IPC_CHANNELS.viewerListConversations, () => handlers.listConversations());
  target.handle(IPC_CHANNELS.viewerListMessages, (_event, input) => handlers.listMessages(input));
  target.handle(IPC_CHANNELS.viewerSearch, (_event, input) => handlers.search(input));
}
