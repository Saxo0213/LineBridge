// F8 檢視器的 IPC handler（T7.1 的一部分）。renderer 傳來的參數一律先驗證；檢視器只讀，不改任何資料。
import { z } from 'zod';
import { ChatTypeSchema } from '../../shared/contracts/account.js';
import { IPC_CHANNELS, type ViewerConversation, type ViewerMessagePage } from '../../shared/ipc-contract.js';
import { VIEWER_PAGE_LIMIT_MAX, type ViewerStore } from '../db/index.js';

const ListMessagesInputSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(512),
  cursor: z.string().min(1).max(512).nullable(),
  limit: z.number().int().min(1).max(VIEWER_PAGE_LIMIT_MAX),
});

/** ipcMain 需要的部分（測試時可直接呼叫 handler）。 */
export interface IpcHandleTarget {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}

export interface ViewerIpcHandlers {
  listConversations(): ViewerConversation[];
  listMessages(input: unknown): ViewerMessagePage;
}

/** DB 沒有開啟時（store 為 null）回空結果，畫面顯示「尚無訊息」。 */
export function createViewerIpcHandlers(store: ViewerStore | null): ViewerIpcHandlers {
  return {
    listConversations: () => store?.listConversations() ?? [],
    listMessages: (input) => {
      const parsed = ListMessagesInputSchema.parse(input);
      return store?.listMessages(parsed) ?? { messages: [], olderCursor: null };
    },
  };
}

export function registerViewerIpc(target: IpcHandleTarget, handlers: ViewerIpcHandlers): void {
  target.handle(IPC_CHANNELS.viewerListConversations, () => handlers.listConversations());
  target.handle(IPC_CHANNELS.viewerListMessages, (_event, input) => handlers.listMessages(input));
}
