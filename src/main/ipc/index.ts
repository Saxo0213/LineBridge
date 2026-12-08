// ipc 模組對外介面（ARCHITECTURE〈模組化介面〉）：main 與 renderer 之間的 handler。
import type { ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult, ViewerMessagePage } from '../../shared/ipc-contract.js';

export { VIEWER_IPC_ERROR_CODES, type ViewerIpcErrorCode, type ViewerIpcResult } from '../../shared/ipc-contract.js';

/** ipcMain 需要的部分（測試時可直接呼叫 handler）。 */
export interface IpcHandleTarget {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}

export interface ViewerIpcHandlers {
  listConversations(): ViewerIpcResult<ViewerConversation[]>;
  listMessages(input: unknown): ViewerIpcResult<ViewerMessagePage>;
}

export interface ViewerIpcOptions {
  /** 失敗時通知組裝點記 log（只記代碼）。 */
  onError?: (code: ViewerIpcErrorCode, cause: string | null) => void;
}

export { createViewerIpcHandlers, registerViewerIpc } from './viewer-ipc.js';
