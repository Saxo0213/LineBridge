// renderer 取得 preload 暴露的白名單 API（T4.1）。
import type { DashboardApplyPermissionInput, DashboardChat, DashboardIpcErrorCode, DashboardIpcResult, DashboardPendingSend,
  DashboardPermissionChange, DashboardPermissionPreview, LineBridgeApi, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult,
  ViewerListMessagesInput, ViewerMessagePage } from '../shared/ipc-contract.js';

declare global {
  interface Window {
    lineBridge: LineBridgeApi;
  }
}

export const lineBridge = (): LineBridgeApi => window.lineBridge;

/** IPC 回傳失敗代碼時丟出，畫面只依代碼顯示固定文字。 */
export class ViewerIpcError extends Error {
  constructor(readonly code: ViewerIpcErrorCode) {
    super(code);
  }
}

async function unwrap<T>(result: Promise<ViewerIpcResult<T>>): Promise<T> {
  const settled = await result;
  if (!settled.ok) throw new ViewerIpcError(settled.code);
  return settled.value;
}

export interface ViewerClient {
  listConversations(): Promise<ViewerConversation[]>;
  listMessages(input: ViewerListMessagesInput): Promise<ViewerMessagePage>;
}

/** dashboard IPC 回傳失敗代碼時丟出，畫面只依代碼顯示固定文字。 */
export class DashboardIpcError extends Error {
  constructor(readonly code: DashboardIpcErrorCode) {
    super(code);
  }
}

async function unwrapDashboard<T>(result: Promise<DashboardIpcResult<T>>): Promise<T> {
  const settled = await result;
  if (!settled.ok) throw new DashboardIpcError(settled.code);
  return settled.value;
}

export interface DashboardClient {
  listChats(): Promise<DashboardChat[]>;
  listPending(): Promise<DashboardPendingSend[]>;
  previewPermission(input: DashboardPermissionChange): Promise<DashboardPermissionPreview>;
  applyPermission(input: DashboardApplyPermissionInput): Promise<DashboardChat>;
}

export function dashboardClient(): DashboardClient {
  const dashboard = lineBridge().dashboard;
  return {
    listChats: () => unwrapDashboard(dashboard.listChats()),
    listPending: () => unwrapDashboard(dashboard.listPending()),
    previewPermission: (input) => unwrapDashboard(dashboard.previewPermission(input)),
    applyPermission: (input) => unwrapDashboard(dashboard.applyPermission(input)),
  };
}

export function viewerClient(): ViewerClient {
  const viewer = lineBridge().viewer;
  return {
    listConversations: () => unwrap(viewer.listConversations()),
    listMessages: (input) => unwrap(viewer.listMessages(input)),
  };
}
