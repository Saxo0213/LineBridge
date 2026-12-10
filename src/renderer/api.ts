// renderer 取得 preload 暴露的白名單 API（T4.1）。
import type { AgentApplyConfigInput, AgentConfigPreview, AgentConfigView, AgentQuestionView, AgentRegisterPreview, AgentRegisterResult,
  AgentRegistrationList, AgentRegistrationView, AgentStatusView, AgentTestView, CallAnswerApply, CallAnswerChange,
  CallAnswerDefaultChange, CallAnswerDefaultPreview, CallAnswerList, CallAnswerPreview, CaptureDeviceChange, CaptureDeviceList, CaptureDeviceTest,DashboardApplyDefaultPermissionInput, DashboardApplyPermissionInput, DashboardChat, DashboardDefaultPermissionPreview,
  DashboardIpcErrorCode, DashboardIpcResult, DashboardPendingSend, DashboardPermissionChange, DashboardPermissionLevel, DashboardPermissionPreview, DashboardSendLogEntry, DashboardSendLogFilter, DashboardSyncSnapshot, DataClearInput, DataClearPreview,
  LineBridgeApi, McpClientConfigPlan, McpClientConfigResult, McpClientKind, McpClientSetupCommands, UpdateStatus, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult,
  ViewerListMessagesInput, ViewerMessagePage, ViewerRetryResult, ViewerSearchInput, ViewerSearchResult } from '../shared/ipc-contract.js';
import type { Locale } from '../shared/i18n/index.js';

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
  search(input: ViewerSearchInput): Promise<ViewerSearchResult[]>;
  openAttachment(attachmentId: string): Promise<null>;
  revealAttachment(attachmentId: string): Promise<null>;
  retryAttachment(attachmentId: string): Promise<ViewerRetryResult>;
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
  getDefaultPermission(): Promise<DashboardPermissionLevel>;
  previewDefaultPermission(level: DashboardPermissionLevel): Promise<DashboardDefaultPermissionPreview>;
  applyDefaultPermission(input: DashboardApplyDefaultPermissionInput): Promise<DashboardPermissionLevel>;
  getSyncSnapshot(): Promise<DashboardSyncSnapshot>;
  listSendLog(filter?: DashboardSendLogFilter): Promise<DashboardSendLogEntry[]>;
  getSendStopped(): Promise<boolean>;
  setSendStopped(stopped: boolean): Promise<boolean>;
  approvePending(id: string): Promise<null>;
  rejectPending(id: string): Promise<null>;
}

export function dashboardClient(): DashboardClient {
  const dashboard = lineBridge().dashboard;
  return {
    listChats: () => unwrapDashboard(dashboard.listChats()),
    listPending: () => unwrapDashboard(dashboard.listPending()),
    previewPermission: (input) => unwrapDashboard(dashboard.previewPermission(input)),
    applyPermission: (input) => unwrapDashboard(dashboard.applyPermission(input)),
    getDefaultPermission: () => unwrapDashboard(dashboard.getDefaultPermission()),
    previewDefaultPermission: (level) => unwrapDashboard(dashboard.previewDefaultPermission({ level })),
    applyDefaultPermission: (input) => unwrapDashboard(dashboard.applyDefaultPermission(input)),
    getSyncSnapshot: () => unwrapDashboard(dashboard.getSyncSnapshot()),
    listSendLog: (filter) => unwrapDashboard(dashboard.listSendLog(filter)),
    getSendStopped: () => unwrapDashboard(dashboard.getSendStopped()),
    setSendStopped: (stopped) => unwrapDashboard(dashboard.setSendStopped({ stopped })),
    approvePending: (id) => unwrapDashboard(dashboard.approvePending({ id })),
    rejectPending: (id) => unwrapDashboard(dashboard.rejectPending({ id })),
  };
}

/** T4.4 資料管理與 MCP client 設定。 */
export interface DataClient {
  openFolder(): Promise<null>;
  previewClear(): Promise<DataClearPreview>;
  applyClear(input: DataClearInput): Promise<null>;
  mcpPreview(client: McpClientKind): Promise<McpClientConfigPlan>;
  mcpApply(plan: McpClientConfigPlan): Promise<McpClientConfigResult>;
  mcpCommands(): Promise<McpClientSetupCommands>;
}

export function dataClient(): DataClient {
  const { data, mcpClient } = lineBridge();
  return {
    openFolder: () => unwrapDashboard(data.openFolder()),
    previewClear: () => unwrapDashboard(data.previewClear()),
    applyClear: (input) => unwrapDashboard(data.applyClear(input)),
    mcpPreview: (client) => unwrapDashboard(mcpClient.preview(client)),
    mcpApply: (plan) => unwrapDashboard(mcpClient.apply(plan)),
    mcpCommands: () => unwrapDashboard(mcpClient.commands()),
  };
}

/** T8.1 介面語言（F7）。 */
export interface SettingsClient {
  setLocale(locale: Locale): Promise<null>;
}

export function settingsClient(): SettingsClient {
  const { settings } = lineBridge();
  return { setLocale: (locale) => unwrapDashboard(settings.setLocale({ locale })) };
}

/** T8.3 新版提示（SPEC〈發佈方式〉）。 */
export interface UpdateClient {
  getStatus(): Promise<UpdateStatus>;
  openDownload(): Promise<null>;
}

export function updateClient(): UpdateClient {
  const { update } = lineBridge();
  return { getStatus: () => unwrapDashboard(update.getStatus()), openDownload: () => unwrapDashboard(update.openDownload()) };
}

/** F9「來電與 agent」分頁、工具詢問卡片、「可接聽」開關。 */
export interface AgentClient {
  getStatus(): Promise<AgentStatusView>;
  previewConfig(config: AgentConfigView): Promise<AgentConfigPreview>;
  applyConfig(input: AgentApplyConfigInput): Promise<AgentStatusView>;
  test(config: AgentConfigView): Promise<AgentTestView>;
  listQuestions(): Promise<AgentQuestionView[]>;
  decideQuestion(id: string, decision: 'allow' | 'reject'): Promise<null>;
  listRegistrations(): Promise<AgentRegistrationList>;
  previewRegister(name: string): Promise<AgentRegisterPreview>;
  applyRegister(preview: AgentRegisterPreview): Promise<AgentRegisterResult>;
  previewRevoke(id: string): Promise<AgentRegistrationView>;
  applyRevoke(id: string): Promise<AgentRegistrationList>;
  listCallAnswer(): Promise<CallAnswerList>;
  previewCallAnswer(input: CallAnswerChange): Promise<CallAnswerPreview>;
  applyCallAnswer(input: CallAnswerApply): Promise<CallAnswerList>;
  previewDefaultCallAnswer(on: boolean): Promise<CallAnswerDefaultPreview>;
  applyDefaultCallAnswer(input: CallAnswerDefaultChange): Promise<CallAnswerList>;
  listCaptureDevices(): Promise<CaptureDeviceList>;
  applyCaptureDevice(input: CaptureDeviceChange): Promise<CaptureDeviceList>;
  testCaptureDevice(id: string): Promise<CaptureDeviceTest>;
}

export function agentClient(): AgentClient {
  const { agent } = lineBridge();
  return {
    getStatus: () => unwrapDashboard(agent.getStatus()),
    previewConfig: (config) => unwrapDashboard(agent.previewConfig(config)),
    applyConfig: (input) => unwrapDashboard(agent.applyConfig(input)),
    test: (config) => unwrapDashboard(agent.test(config)),
    listQuestions: () => unwrapDashboard(agent.listQuestions()),
    decideQuestion: (id, decision) => unwrapDashboard(agent.decideQuestion({ id, decision })),
    listRegistrations: () => unwrapDashboard(agent.listRegistrations()),
    previewRegister: (name) => unwrapDashboard(agent.previewRegister({ name })),
    applyRegister: (preview) => unwrapDashboard(agent.applyRegister(preview)),
    previewRevoke: (id) => unwrapDashboard(agent.previewRevoke({ id })),
    applyRevoke: (id) => unwrapDashboard(agent.applyRevoke({ id })),
    listCallAnswer: () => unwrapDashboard(agent.listCallAnswer()),
    previewCallAnswer: (input) => unwrapDashboard(agent.previewCallAnswer(input)),
    applyCallAnswer: (input) => unwrapDashboard(agent.applyCallAnswer(input)),
    previewDefaultCallAnswer: (on) => unwrapDashboard(agent.previewDefaultCallAnswer({ on })),
    applyDefaultCallAnswer: (input) => unwrapDashboard(agent.applyDefaultCallAnswer(input)),
    listCaptureDevices: () => unwrapDashboard(agent.listCaptureDevices()),
    applyCaptureDevice: (input) => unwrapDashboard(agent.applyCaptureDevice(input)),
    testCaptureDevice: (id) => unwrapDashboard(agent.testCaptureDevice({ id })),
  };
}

export function viewerClient(): ViewerClient {
  const viewer = lineBridge().viewer;
  return {
    listConversations: () => unwrap(viewer.listConversations()),
    listMessages: (input) => unwrap(viewer.listMessages(input)),
    search: (input) => unwrap(viewer.search(input)),
    openAttachment: (attachmentId) => unwrap(viewer.openAttachment({ attachmentId })),
    revealAttachment: (attachmentId) => unwrap(viewer.revealAttachment({ attachmentId })),
    retryAttachment: (attachmentId) => unwrap(viewer.retryAttachment({ attachmentId })),
  };
}
