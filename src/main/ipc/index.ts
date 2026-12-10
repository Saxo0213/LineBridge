// ipc 模組對外介面（ARCHITECTURE〈模組化介面〉）：main 與 renderer 之間的 handler。
import type { AgentConfigField, AgentConfigPreview, AgentConfigView, AgentQuestionView, AgentRegisterPreview, AgentRegisterResult,
  AgentRegistrationList, AgentRegistrationView, AgentStatusView, AgentTestView, CallAnswerDefaultPreview, CallAnswerKey, CallAnswerList,
  CaptureDeviceList, CaptureDeviceTest, CaptureDeviceView,
  CallAnswerPreview, DashboardChat, DashboardDefaultPermissionPreview, DashboardEvent, DashboardIpcErrorCode, DashboardIpcResult, DashboardPendingSend,
  DashboardPermissionLevel,
  DashboardPermissionPreview, DashboardSendLogEntry, DashboardSyncSnapshot, DataClearPreview, McpClientConfigPlan, McpClientConfigResult,
  McpClientKind, McpClientSetupCommands, UpdateStatus, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult, ViewerMessagePage, ViewerRetryResult,
  ViewerSearchResult } from '../../shared/ipc-contract.js';
import type { DashboardChatRecord, DashboardSendLogRecord, PermissionLevel, SendLogFilter } from '../db/index.js';
import type { ApprovalDecideResult } from '../permissions/index.js';
import type { Locale } from '../../shared/i18n/index.js';

export { VIEWER_IPC_ERROR_CODES, type ViewerIpcErrorCode, type ViewerIpcResult } from '../../shared/ipc-contract.js';
export { DASHBOARD_IPC_ERROR_CODES, type DashboardIpcErrorCode, type DashboardIpcResult } from '../../shared/ipc-contract.js';

/** ipcMain 需要的部分（測試時可直接呼叫 handler）。 */
export interface IpcHandleTarget {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}

export interface ViewerIpcHandlers {
  listConversations(): ViewerIpcResult<ViewerConversation[]>;
  listMessages(input: unknown): ViewerIpcResult<ViewerMessagePage>;
  search(input: unknown): ViewerIpcResult<ViewerSearchResult[]>;
  openAttachment(input: unknown): Promise<ViewerIpcResult<null>>;
  revealAttachment(input: unknown): Promise<ViewerIpcResult<null>>;
  retryAttachment(input: unknown): Promise<ViewerIpcResult<ViewerRetryResult>>;
}

/** 附件的開啟與顯示（T7.2）、重新取得（T7.3）：由 src/main/index.ts 注入（路徑解析用 attachment-protocol.ts 的 resolveAttachmentPath，動作用 Electron shell）。 */
export interface ViewerAttachmentActions {
  /** attachment_id → 存放目錄內的路徑；不能用時回 null。 */
  resolvePath(attachmentId: string): Promise<string | null>;
  /** shell.openPath：成功回空字串，失敗回錯誤訊息（不外傳）。 */
  open(path: string): Promise<string>;
  /** shell.showItemInFolder。 */
  reveal(path: string): void;
  /** T7.3：AttachmentCollector.collectFromOfficialCache（同步還沒啟動、沒有 collector 時回 null）。 */
  retry(attachmentId: string): Promise<ViewerRetryResult>;
}

export interface ViewerIpcOptions {
  /** 失敗時通知組裝點記 log（只記代碼）。 */
  onError?: (code: ViewerIpcErrorCode, cause: string | null) => void;
  /** 沒有提供時（DB 沒有開啟），開啟與顯示都回 viewer_attachment_unavailable。 */
  attachments?: ViewerAttachmentActions;
}

export { createViewerIpcHandlers, registerViewerIpc } from './viewer-ipc.js';
export { ATTACHMENT_SCHEME_PRIVILEGES, createAttachmentProtocolHandler, parseAttachmentUrl, resolveAttachmentPath,
  type AttachmentFileDeps } from './attachment-protocol.js';

/** 儀表板事件的訂閱函式（event bus 的 subscribe，由 src/main/index.ts 傳入）。 */
export type DashboardEventSubscribe = (listener: (event: DashboardEvent) => void) => () => void;
/** 送給 renderer（webContents.send）；沒有視窗或視窗已關閉時直接略過。 */
export type DashboardEventSink = (channel: string, event: DashboardEvent) => void;

/**
 * 儀表板需要的讀寫（db 的 DashboardRepository、PermissionRepository、SettingsRepository 在 src/main/index.ts 組合成這個介面）。
 */
export interface DashboardStore {
  listChats(): DashboardChatRecord[];
  getChat(chatType: string, chatId: string): DashboardChatRecord | null;
  setLevel(chatType: string, chatId: string, level: PermissionLevel): void;
  /** 移除個別設定，改回使用預設等級。 */
  clearLevel(chatType: string, chatId: string): void;
  getDefaultLevel(): PermissionLevel;
  setDefaultLevel(level: PermissionLevel): void;
  /** 最近的 `limit` 筆送出紀錄，新到舊；filter 是紀錄頁的篩選條件。 */
  listSendLog(limit: number, filter?: SendLogFilter): DashboardSendLogRecord[];
  isSendStopped(): boolean;
  setSendStopped(stopped: boolean): void;
}

export interface DashboardIpcDeps {
  /** DB 沒有開啟時為 null：列表回空陣列，權限變更與停送開關回 dashboard_unavailable。 */
  store: DashboardStore | null;
  /** 目前等待核准的送出（approval broker 的 listPending；還沒有 broker 時回空陣列）。 */
  listPending(): DashboardPendingSend[];
  /** 同步狀態的最新值（src/main/index.ts 依事件保存）。 */
  getSyncSnapshot(): DashboardSyncSnapshot;
  /** T4.5 核准或拒絕（approval broker 的 approve／reject）；還沒有 broker 時回 null。 */
  decidePending(id: string, decision: DashboardPendingDecision): ApprovalDecideResult | null;
}

export type DashboardPendingDecision = 'approve' | 'reject';

export interface DashboardIpcOptions {
  /** 失敗時通知組裝點記 log（只記代碼）。 */
  onError?: (code: DashboardIpcErrorCode, cause: string | null) => void;
  /** 權限已寫入時通知組裝點記 log（只記等級與聊天室類型，由組裝點決定記什麼）。 */
  onPermissionChanged?: (change: { chatType: string; chatId: string; from: DashboardPermissionLevel; to: DashboardPermissionLevel }) => void;
  /** 預設權限等級已寫入時通知組裝點記 log。 */
  onDefaultPermissionChanged?: (change: { from: DashboardPermissionLevel; to: DashboardPermissionLevel }) => void;
  /** 全域停送開關已寫入時通知組裝點記 log。 */
  onSendStoppedChanged?: (stopped: boolean) => void;
  /** 待確認送出已核准或拒絕時通知組裝點記 log（只記決定，不記聊天室或內容）。 */
  onPendingDecided?: (decision: DashboardPendingDecision) => void;
}

export interface DashboardIpcHandlers {
  listChats(): DashboardIpcResult<DashboardChat[]>;
  listPending(): DashboardIpcResult<DashboardPendingSend[]>;
  previewPermission(input: unknown): DashboardIpcResult<DashboardPermissionPreview>;
  applyPermission(input: unknown): DashboardIpcResult<DashboardChat>;
  getDefaultPermission(): DashboardIpcResult<DashboardPermissionLevel>;
  previewDefaultPermission(input: unknown): DashboardIpcResult<DashboardDefaultPermissionPreview>;
  applyDefaultPermission(input: unknown): DashboardIpcResult<DashboardPermissionLevel>;
  getSyncSnapshot(): DashboardIpcResult<DashboardSyncSnapshot>;
  listSendLog(input?: unknown): DashboardIpcResult<DashboardSendLogEntry[]>;
  getSendStopped(): DashboardIpcResult<boolean>;
  setSendStopped(input: unknown): DashboardIpcResult<boolean>;
  approvePending(input: unknown): DashboardIpcResult<null>;
  rejectPending(input: unknown): DashboardIpcResult<null>;
}

export { createDashboardIpcHandlers, dashboardEventForRenderer, forwardDashboardEvents, registerDashboardIpc,
  toDashboardChat, toDashboardSendLogEntry } from './dashboard-ipc.js';

/** T4.4：MCP client 設定（src/main/index.ts 把 McpLocalClients 包成這個介面；ipc 不 import mcp）。 */
export interface DataIpcMcpClients {
  preview(client: McpClientKind): Promise<{ ok: true; plan: McpClientConfigPlan } | { ok: false; code: string; cause?: string }>;
  apply(plan: McpClientConfigPlan): Promise<{ ok: true; client: McpClientKind; filePath: string; backupPath: string | null }
    | { ok: false; code: string; cause?: string }>;
  /** 其他 agent 的設定；MCP server 沒有執行時回失敗代碼。 */
  commands(): { ok: true; commands: McpClientSetupCommands } | { ok: false; code: string; cause?: string };
}

export interface DataIpcDeps {
  /** %LOCALAPPDATA%\LineBridge */
  dataDir: string;
  /** 清除時刪除的項目名稱（確認視窗顯示）。 */
  clearItems: readonly string[];
  /** 用檔案總管開啟資料資料夾；成功回空字串（shell.openPath）。 */
  openFolder(): Promise<string>;
  /** 寫入清除請求並安排重新啟動（回傳後才結束程式，IPC 的回覆才送得出去）。 */
  requestClear(): void;
  /** MCP server 的 client 設定；沒有時（建立失敗）為 null。 */
  mcpClients: DataIpcMcpClients | null;
  /** T8.1 寫入介面語言並套用（重新載入畫面、系統匣選單）。寫檔失敗時拋出（帶 errno code）。 */
  setLocale(locale: Locale): void;
}

export interface DataIpcOptions {
  onError?: (code: DashboardIpcErrorCode, cause: string | null) => void;
  /** MCP 設定已寫入時通知組裝點記 log（只記 client 種類）。 */
  onMcpConfigWritten?: (client: McpClientKind) => void;
}

export interface DataIpcHandlers {
  openFolder(): Promise<DashboardIpcResult<null>>;
  previewClear(): DashboardIpcResult<DataClearPreview>;
  applyClear(input: unknown): DashboardIpcResult<null>;
  mcpPreview(input: unknown): Promise<DashboardIpcResult<McpClientConfigPlan>>;
  mcpApply(input: unknown): Promise<DashboardIpcResult<McpClientConfigResult>>;
  mcpCommands(): DashboardIpcResult<McpClientSetupCommands>;
  setLocale(input: unknown): DashboardIpcResult<null>;
}

export { createDataIpcHandlers, registerDataIpc } from './data-ipc.js';

/** T8.3 新版提示：src/main/index.ts 把 update 模組的檢查結果與 shell.openPath 包成這個介面（ipc 不 import update）。 */
export interface UpdateIpcDeps {
  /** 啟動時的檢查結果（失敗時是 none）。 */
  getStatus(): Promise<UpdateStatus>;
  /** 用檔案總管開啟發佈資料夾；成功回空字串（shell.openPath）。 */
  openFolder(): Promise<string>;
}

export interface UpdateIpcOptions {
  onError?: (code: DashboardIpcErrorCode, cause: string | null) => void;
}

export interface UpdateIpcHandlers {
  getStatus(): Promise<DashboardIpcResult<UpdateStatus>>;
  openDownload(): Promise<DashboardIpcResult<null>>;
}

export { createUpdateIpcHandlers, registerUpdateIpc } from './update-ipc.js';

/** F9：src/main/index.ts 把 agent 設定、AgentRunner、PermissionQuestions、CallRepository 包成這個介面（ipc 不 import agent、call）。 */
export interface AgentIpcDeps {
  status(): AgentStatusView;
  /** 格式檢查（AgentConfigSchema）；失敗時 code 是欄位名稱或 agent_* 代碼。 */
  validateConfig(input: unknown): { ok: true; config: AgentConfigView } | { ok: false; code: string };
  /** 寫入 settings 並讓 AgentRunner 換程序。 */
  writeConfig(config: AgentConfigView): void;
  testConfig(config: AgentConfigView): Promise<AgentTestView>;
  listQuestions(): AgentQuestionView[];
  /** 已結束的詢問回 false。 */
  decideQuestion(id: string, decision: 'allow' | 'reject'): boolean;
  /** F9 agent 登記（目前 LINE 帳號的 DB）。 */
  currentAccount(): { folder: string; verified: boolean };
  listRegistrations(): AgentRegistrationView[];
  /** 登記並回傳 token 原文（只存 hash）。 */
  register(name: string, accountFolder: string): AgentRegisterResult;
  /** 刪除後回 true；不存在回 false。 */
  revoke(id: string): boolean;
  /** 有個別接聽權限的聊天室。 */
  listCallAnswer(): CallAnswerKey[];
  /** 聊天室名稱；DB 沒有這個聊天室時回 null。 */
  chatTitle(chatType: string, chatId: string): string | null;
  /** 個別接聽權限；null 用預設。 */
  getCallAnswer(chatType: string, chatId: string): boolean | null;
  setCallAnswer(chatType: string, chatId: string, on: boolean | null): void;
  getDefaultCallAnswer(): boolean;
  setDefaultCallAnswer(on: boolean): void;
  /** 沒有個別接聽權限的聊天室數（預設值改變時一起改變）。 */
  countDefaultCallAnswer(): number;
  /** F9 媒體裝置 A：系統播放裝置清單（讀不到回 null）、目前選的 id、寫入、錄 3 秒的峰值。 */
  listCaptureDevices(): Promise<CaptureDeviceView[] | null>;
  getCaptureDevice(): string | null;
  setCaptureDevice(id: string): void;
  testCaptureDevice(id: string): Promise<CaptureDeviceTest>;
}

export interface AgentIpcOptions {
  onError?: (code: DashboardIpcErrorCode, cause: string | null) => void;
  /** 寫入後通知組裝點記 log（只記欄位名稱）。 */
  onConfigChanged?: (fields: AgentConfigField[]) => void;
  onQuestionDecided?: (decision: 'allow' | 'reject') => void;
  onCallAnswerChanged?: (change: { chatType: string | null; on: boolean | null }) => void;
  /** 登記或取消登記後通知組裝點記 log（只記帳號資料夾，不記名稱或 token）。 */
  onRegistrationChanged?: (change: { action: 'register' | 'revoke'; accountFolder: string }) => void;
  /** 媒體裝置 A 改變後通知組裝點記 log（不記裝置 id 或名稱）。 */
  onCaptureDeviceChanged?: () => void;
}

export interface AgentIpcHandlers {
  getStatus(): DashboardIpcResult<AgentStatusView>;
  previewConfig(input: unknown): DashboardIpcResult<AgentConfigPreview>;
  applyConfig(input: unknown): DashboardIpcResult<AgentStatusView>;
  test(input: unknown): Promise<DashboardIpcResult<AgentTestView>>;
  listQuestions(): DashboardIpcResult<AgentQuestionView[]>;
  decideQuestion(input: unknown): DashboardIpcResult<null>;
  listRegistrations(): DashboardIpcResult<AgentRegistrationList>;
  previewRegister(input: unknown): DashboardIpcResult<AgentRegisterPreview>;
  applyRegister(input: unknown): DashboardIpcResult<AgentRegisterResult>;
  previewRevoke(input: unknown): DashboardIpcResult<AgentRegistrationView>;
  applyRevoke(input: unknown): DashboardIpcResult<AgentRegistrationList>;
  listCallAnswer(): DashboardIpcResult<CallAnswerList>;
  previewCallAnswer(input: unknown): DashboardIpcResult<CallAnswerPreview>;
  applyCallAnswer(input: unknown): DashboardIpcResult<CallAnswerList>;
  previewDefaultCallAnswer(input: unknown): DashboardIpcResult<CallAnswerDefaultPreview>;
  applyDefaultCallAnswer(input: unknown): DashboardIpcResult<CallAnswerList>;
  listCaptureDevices(): Promise<DashboardIpcResult<CaptureDeviceList>>;
  applyCaptureDevice(input: unknown): Promise<DashboardIpcResult<CaptureDeviceList>>;
  testCaptureDevice(input: unknown): Promise<DashboardIpcResult<CaptureDeviceTest>>;
}

export { createAgentIpcHandlers, diffAgentConfig, registerAgentIpc } from './agent-ipc.js';
