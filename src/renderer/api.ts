// renderer 取得 preload 暴露的白名單 API（T4.1）。
import type { DashboardApplyPermissionInput, DashboardChat, DashboardIpcErrorCode, DashboardIpcResult, DashboardPendingSend,
  DashboardPermissionChange, DashboardPermissionPreview, DashboardSendLogEntry, DashboardSyncSnapshot, LineBridgeApi, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult,
  ViewerListMessagesInput, ViewerMessagePage } from '../shared/ipc-contract.js';

declare global {
  interface Window {
    lineBridge: LineBridgeApi;
  }
}

export const lineBridge = (): LineBridgeApi => window.lineBridge;

/** IPC 回傳失敗代碼時丟出，畫面只依代碼顯示固定文字；下層代碼保留在 cause。 */
export class ViewerIpcError extends Error {
  constructor(readonly code: ViewerIpcErrorCode, cause: string | null = null) {
    super(code, cause === null ? undefined : { cause });
  }
}

async function unwrap<T>(result: Promise<ViewerIpcResult<T>>): Promise<T> {
  const settled = await result;
  if (!settled.ok) throw new ViewerIpcError(settled.code, settled.cause);
  return settled.value;
}

export interface ViewerClient {
  listConversations(): Promise<ViewerConversation[]>;
  listMessages(input: ViewerListMessagesInput): Promise<ViewerMessagePage>;
}

/** dashboard IPC 回傳失敗代碼時丟出，畫面只依代碼顯示固定文字；下層代碼保留在 cause。 */
export class DashboardIpcError extends Error {
  constructor(readonly code: DashboardIpcErrorCode, cause: string | null = null) {
    super(code, cause === null ? undefined : { cause });
  }
}

/** 純函式：IPC 結果 → 值；失敗時丟出帶 code 與 cause 的 DashboardIpcError。 */
export function unwrapDashboardResult<T>(settled: DashboardIpcResult<T>): T {
  if (!settled.ok) throw new DashboardIpcError(settled.code, settled.cause);
  return settled.value;
}

async function unwrapDashboard<T>(result: Promise<DashboardIpcResult<T>>): Promise<T> {
  return unwrapDashboardResult(await result);
}

export interface DashboardClient {
  listChats(): Promise<DashboardChat[]>;
  listPending(): Promise<DashboardPendingSend[]>;
  previewPermission(input: DashboardPermissionChange): Promise<DashboardPermissionPreview>;
  applyPermission(input: DashboardApplyPermissionInput): Promise<DashboardChat>;
  getSyncSnapshot(): Promise<DashboardSyncSnapshot>;
  listSendLog(): Promise<DashboardSendLogEntry[]>;
  getSendStopped(): Promise<boolean>;
  setSendStopped(stopped: boolean): Promise<boolean>;
}

export function dashboardClient(): DashboardClient {
  const dashboard = lineBridge().dashboard;
  return {
    listChats: () => unwrapDashboard(dashboard.listChats()),
    listPending: () => unwrapDashboard(dashboard.listPending()),
    previewPermission: (input) => unwrapDashboard(dashboard.previewPermission(input)),
    applyPermission: (input) => unwrapDashboard(dashboard.applyPermission(input)),
    getSyncSnapshot: () => unwrapDashboard(dashboard.getSyncSnapshot()),
    listSendLog: () => unwrapDashboard(dashboard.listSendLog()),
    getSendStopped: () => unwrapDashboard(dashboard.getSendStopped()),
    setSendStopped: (stopped) => unwrapDashboard(dashboard.setSendStopped({ stopped })),
  };
}

export function viewerClient(): ViewerClient {
  const viewer = lineBridge().viewer;
  return {
    listConversations: () => unwrap(viewer.listConversations()),
    listMessages: (input) => unwrap(viewer.listMessages(input)),
  };
}
