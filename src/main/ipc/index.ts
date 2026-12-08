// ipc 模組對外介面（ARCHITECTURE〈模組化介面〉）：main 與 renderer 之間的 handler。
import type { DashboardChat, DashboardEvent, DashboardIpcErrorCode, DashboardIpcResult, DashboardPendingSend, DashboardPermissionLevel,
  DashboardPermissionPreview, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult, ViewerMessagePage } from '../../shared/ipc-contract.js';
import type { DashboardChatRecord, PermissionLevel } from '../db/index.js';

export { VIEWER_IPC_ERROR_CODES, type ViewerIpcErrorCode, type ViewerIpcResult } from '../../shared/ipc-contract.js';
export { DASHBOARD_IPC_ERROR_CODES, type DashboardIpcErrorCode, type DashboardIpcResult } from '../../shared/ipc-contract.js';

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

/** 儀表板需要的讀寫（db 的 DashboardRepository、PermissionRepository 在 src/main/index.ts 組合成這個介面）。 */
export interface DashboardStore {
  listChats(): DashboardChatRecord[];
  getChat(chatType: string, chatId: string): DashboardChatRecord | null;
  setLevel(chatType: string, chatId: string, level: PermissionLevel): void;
}

export interface DashboardIpcDeps {
  /** DB 沒有開啟時為 null：列表回空陣列，權限變更回 dashboard_unavailable。 */
  store: DashboardStore | null;
  /** 目前等待核准的送出（approval broker 的 listPending；還沒有 broker 時回空陣列）。 */
  listPending(): DashboardPendingSend[];
}

export interface DashboardIpcOptions {
  /** 失敗時通知組裝點記 log（只記代碼）。 */
  onError?: (code: DashboardIpcErrorCode, cause: string | null) => void;
  /** 權限已寫入時通知組裝點記 log（只記等級與聊天室類型，由組裝點決定記什麼）。 */
  onPermissionChanged?: (change: { chatType: string; chatId: string; from: DashboardPermissionLevel; to: DashboardPermissionLevel }) => void;
}

export interface DashboardIpcHandlers {
  listChats(): DashboardIpcResult<DashboardChat[]>;
  listPending(): DashboardIpcResult<DashboardPendingSend[]>;
  previewPermission(input: unknown): DashboardIpcResult<DashboardPermissionPreview>;
  applyPermission(input: unknown): DashboardIpcResult<DashboardChat>;
}

export { createDashboardIpcHandlers, dashboardEventForRenderer, forwardDashboardEvents, registerDashboardIpc,
  toDashboardChat } from './dashboard-ipc.js';
