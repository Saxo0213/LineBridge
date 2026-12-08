// ipc 模組對外介面（ARCHITECTURE〈模組化介面〉）：main 與 renderer 之間的 handler。
import type { DashboardEvent, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult, ViewerMessagePage } from '../../shared/ipc-contract.js';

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

/** 儀表板事件的訂閱函式（event bus 的 subscribe，由 src/main/index.ts 傳入）。 */
export type DashboardEventSubscribe = (listener: (event: DashboardEvent) => void) => () => void;
/** 送給 renderer（webContents.send）；沒有視窗或視窗已關閉時直接略過。 */
export type DashboardEventSink = (channel: string, event: DashboardEvent) => void;

export { dashboardEventForRenderer, forwardDashboardEvents } from './dashboard-ipc.js';
