// main ↔ renderer 的 IPC 契約（T4.1、F6、F8〈IPC〉）。renderer 只能透過 preload 暴露的 window.lineBridge 呼叫這裡列出的 channel。
// 檢視器的資料形狀取自 D:\LINEJS\apps\desktop\src\main\service-facade.ts 的 TimelineMessage 與 ConversationSummary，
// 刪除 LineBridge 沒有的欄位：accountId（一台機器一個帳號）、agentJob*（沒有 Agent）、readCount（F2 沒有 message_read_positions）、senderAvatarAvailable／avatarAvailable
// （頭像要等 T7.2 的 lb-attachment protocol）、sticonRanges（表情貼圖圖片同上）、canRetryManually／blockReason／previewKind
// （LineBridge 的附件沒有手動下載）。
import type { ChatType } from './contracts/account.js';
import type { MessageContent, MessageKind } from './contracts/line.js';
import type { Locale } from './i18n/index.js';

export const IPC_CHANNELS = {
  viewerListConversations: 'viewer:listConversations',
  viewerListMessages: 'viewer:listMessages',
  viewerSearch: 'viewer:search',
  viewerOpenAttachment: 'viewer:openAttachment',
  viewerRevealAttachment: 'viewer:revealAttachment',
  viewerRetryAttachment: 'viewer:retryAttachment',
  /** main → renderer：儀表板事件（DashboardEvent），只有 main 送、renderer 收。 */
  dashboardEvent: 'dashboard:event',
  dashboardListChats: 'dashboard:listChats',
  dashboardListPending: 'dashboard:listPending',
  dashboardPreviewPermission: 'dashboard:previewPermission',
  dashboardApplyPermission: 'dashboard:applyPermission',
  dashboardGetDefaultPermission: 'dashboard:getDefaultPermission',
  dashboardPreviewDefaultPermission: 'dashboard:previewDefaultPermission',
  dashboardApplyDefaultPermission: 'dashboard:applyDefaultPermission',
  dashboardGetSyncSnapshot: 'dashboard:getSyncSnapshot',
  dashboardListSendLog: 'dashboard:listSendLog',
  dashboardGetSendStopped: 'dashboard:getSendStopped',
  dashboardSetSendStopped: 'dashboard:setSendStopped',
  dashboardApprovePending: 'dashboard:approvePending',
  dashboardRejectPending: 'dashboard:rejectPending',
  dataOpenFolder: 'data:openFolder',
  dataPreviewClear: 'data:previewClear',
  dataApplyClear: 'data:applyClear',
  mcpClientPreview: 'mcpClient:preview',
  mcpClientApply: 'mcpClient:apply',
  mcpClientCommands: 'mcpClient:commands',
  settingsSetLocale: 'settings:setLocale',
  updateGetStatus: 'update:getStatus',
  updateOpenDownload: 'update:openDownload',
  agentGetStatus: 'agent:getStatus',
  agentPreviewConfig: 'agent:previewConfig',
  agentApplyConfig: 'agent:applyConfig',
  agentTest: 'agent:test',
  agentListQuestions: 'agent:listQuestions',
  agentDecideQuestion: 'agent:decideQuestion',
  agentListRegistrations: 'agent:listRegistrations',
  agentPreviewRegister: 'agent:previewRegister',
  agentApplyRegister: 'agent:applyRegister',
  agentPreviewRevoke: 'agent:previewRevoke',
  agentApplyRevoke: 'agent:applyRevoke',
  callListAnswer: 'call:listAnswer',
  callPreviewAnswer: 'call:previewAnswer',
  callApplyAnswer: 'call:applyAnswer',
  callPreviewDefaultAnswer: 'call:previewDefaultAnswer',
  callApplyDefaultAnswer: 'call:applyDefaultAnswer',
  callListCaptureDevices: 'call:listCaptureDevices',
  callApplyCaptureDevice: 'call:applyCaptureDevice',
  callTestCaptureDevice: 'call:testCaptureDevice',
} as const;

/** F9〈設定〉agent 欄位（和 src/main/agent/agent-config.ts 相同；shared 不能 import main）。 */
export const AGENT_TOOL_KIND_OPTIONS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other'] as const;
export const AGENT_EVENT_OPTIONS = ['call_incoming', 'message_received'] as const;

export interface AgentConfigView {
  command: string;
  args: string[];
  cwd: string;
  permissionAllow: (typeof AGENT_TOOL_KIND_OPTIONS)[number][];
  idleMinutes: number;
  events: (typeof AGENT_EVENT_OPTIONS)[number][];
  enabled: boolean;
}
export const AGENT_CONFIG_FIELDS = ['command', 'args', 'cwd', 'permissionAllow', 'idleMinutes', 'events', 'enabled'] as const satisfies readonly (keyof AgentConfigView)[];
export type AgentConfigField = (typeof AGENT_CONFIG_FIELDS)[number];

export interface AgentStatusView {
  /** 存起來的設定；沒有或格式不對時為 null。 */
  config: AgentConfigView | null;
  state: 'stopped' | 'idle' | 'running' | 'error';
  lastErrorCode: string | null;
  queued: number;
}

/** 「將變更：…」：改變的欄位與前後的值（from 是 null 表示還沒有設定）。 */
export interface AgentConfigPreview {
  from: AgentConfigView | null;
  to: AgentConfigView;
  changes: AgentConfigField[];
}

export interface AgentApplyConfigInput {
  from: AgentConfigView | null;
  to: AgentConfigView;
}

export type AgentTestView = { ok: true; agentName: string | null } | { ok: false; code: string };

/**
 * agent 的詢問卡片（只有標題與類別）。kind 是 'registration' 時是外部 agent 的登記要求：
 * title 是 agent 名稱，accountFolder 是 token 會屬於的 LINE 帳號；「允許」就是確認登記。
 */
export interface AgentQuestionView {
  id: string;
  title: string;
  kind: string;
  accountFolder?: string;
  expiresAt: number;
}

export interface AgentDecideQuestionInput {
  id: string;
  decision: 'allow' | 'reject';
}

/**
 * F9〈agent 登記〉：外部 agent 登記後才能接聽、開鏡頭、取得通話串流。登記綁定一個 LINE 帳號（帳號資料夾，例如 a1），
 * token 只對那個帳號有效；換了 LINE 帳號要在那個帳號重新登記。
 */
export interface AgentRegistrationView {
  id: string;
  name: string;
  accountFolder: string;
  /** 毫秒（epoch）。 */
  createdAt: number;
  lastUsedAt: number | null;
}

export interface AgentRegistrationList {
  /** 目前的 LINE 帳號資料夾；帳號還沒確認時 verified 是 false，不能登記。 */
  account: { folder: string; verified: boolean };
  items: AgentRegistrationView[];
}

export interface AgentRegisterInput {
  name: string;
}

/** 「將登記：…」：名稱與綁定的帳號。 */
export interface AgentRegisterPreview {
  name: string;
  accountFolder: string;
}

/** 登記完成：token 原文只在這裡出現一次。 */
export interface AgentRegisterResult {
  id: string;
  name: string;
  accountFolder: string;
  token: string;
}

export interface AgentRevokeInput {
  id: string;
}

/** F9〈權限〉接聽權限：個別設定（有設定的聊天室）。 */
export interface CallAnswerKey {
  chatType: string;
  chatId: string;
  on: boolean;
}

/** 接聽權限預設值與個別設定；沒有個別設定的聊天室用 defaultOn。 */
export interface CallAnswerList {
  defaultOn: boolean;
  items: CallAnswerKey[];
}

/** 個別設定的變更；on 是 null 表示改回用預設。 */
export interface CallAnswerChange {
  chatType: string;
  chatId: string;
  on: boolean | null;
}

/** 執行個別設定的變更：目前不是 from 時不寫入（dashboard_config_changed）。 */
export interface CallAnswerApply {
  chatType: string;
  chatId: string;
  from: boolean | null;
  to: boolean | null;
}

export interface CallAnswerPreview {
  chatType: string;
  chatId: string;
  title: string;
  from: boolean | null;
  to: boolean | null;
  defaultOn: boolean;
}

/** 接聽權限預設值的變更；affected 是目前用預設、會一起改變的聊天室數。 */
export interface CallAnswerDefaultPreview {
  from: boolean;
  to: boolean;
  affected: number;
}

export interface CallAnswerDefaultChange {
  from: boolean;
  to: boolean;
}

/** F9〈媒體裝置〉裝置 A：系統的播放裝置。 */
export interface CaptureDeviceView {
  id: string;
  name: string;
  isDefault: boolean;
}

/** 裝置 A 選「系統預設喇叭」時存的 id（錄開始錄音時的預設播放裝置；會錄到電腦上所有聲音）。 */
export const SYSTEM_DEFAULT_CAPTURE_DEVICE = 'default';

/** 裝置清單與目前選的裝置 id（沒選過是 null；選的裝置可能已經不在清單裡）。 */
export interface CaptureDeviceList {
  selected: string | null;
  devices: CaptureDeviceView[];
}

export interface CaptureDeviceChange {
  from: string | null;
  to: string;
}

/** 「測試」：從裝置錄 3 秒的峰值（0～1）。 */
export type CaptureDeviceTest = { ok: true; peak: number } | { ok: false; code: string };

/**
 * T8.3 新版提示（SPEC〈發佈方式〉）。沒有新版本、或檢查失敗時都是 none（畫面不顯示任何提示）。
 * available 帶新版本號、目前版本與 zip 檔名；發佈資料夾路徑不傳給 renderer（開啟由 main 決定路徑）。
 */
export type UpdateStatus = { state: 'none' } | { state: 'available'; currentVersion: string; latestVersion: string; file: string };

/** T8.1 變更介面語言（F7〈實作〉：存在 settings，之後的畫面、系統匣、通知、MCP 錯誤說明都用新的語言）。 */
export interface SettingsLocaleInput {
  locale: Locale;
}

/** T4.4「清除所有資料」的預覽（F6〈變更確認〉：確認視窗列出要刪除什麼）。 */
export interface DataClearPreview {
  /** 要刪除的資料夾（%LOCALAPPDATA%\LineBridge）。 */
  dataDir: string;
  /** 資料夾裡會刪除的項目名稱（DB、附件、log、設定、Electron 快取）。 */
  items: string[];
}

/** 執行清除：dataDir 要和預覽相同。成功後程式會結束並重新啟動。 */
export interface DataClearInput {
  dataDir: string;
}

/** MCP client 種類（和 src/main/mcp/client-config.ts 的 LocalClientKind 相同）。 */
export const MCP_CLIENT_KINDS = ['claude', 'codex'] as const;
export type McpClientKind = (typeof MCP_CLIENT_KINDS)[number];

/** 要寫入 client 設定的項目（和 client-config.ts 的 ClientConfigEntry 相同）。 */
export type McpClientConfigEntry =
  | { client: 'claude'; serverName: string; transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { client: 'codex'; serverName: string; transport: 'http'; url: string };

/** 寫入 MCP 設定的預覽（和 client-config.ts 的 ClientConfigPlan 相同）；執行時原樣傳回，main 重新建立計畫並核對。 */
export interface McpClientConfigPlan {
  client: McpClientKind;
  filePath: string;
  fileExists: boolean;
  /** add：設定檔還沒有 linebridge 項目；replace：取代本程式之前寫入的項目。 */
  action: 'add' | 'replace';
  entry: McpClientConfigEntry;
  /** 寫入前備份到這裡；設定檔不存在時不備份（null）。 */
  backupPath: string | null;
  port: number;
  contentSha256: string;
}

/** 其他 agent 的設定（和 client-config.ts 的 ClientSetupCommands 相同）：MCP 網址、HTTP 與 stdio 的 mcpServers JSON。 */
export interface McpClientSetupCommands {
  url: string;
  httpJson: string;
  stdioJson: string;
}

export interface McpClientConfigResult {
  client: McpClientKind;
  filePath: string;
  backupPath: string | null;
}

/** 送出紀錄顯示的筆數（F6〈畫面區塊〉：最近 50 筆 send_log）。 */
export const DASHBOARD_SEND_LOG_LIMIT = 50;
/** 有篩選條件時最多顯示的筆數（紀錄頁篩選欄，2026-12-09）。 */
export const DASHBOARD_SEND_LOG_FILTERED_LIMIT = 200;

/** 紀錄頁篩選欄：時間範圍（ISO，含 from、不含 to）、內容與聊天室名稱的部分字串（最多 200 字）。都省略時是最近 50 筆。 */
export interface DashboardSendLogFilter {
  from?: string;
  to?: string;
  text?: string;
  chat?: string;
}

/** 送出紀錄的一列（send_log 的一列加上聊天室名稱）。 */
export interface DashboardSendLogEntry {
  id: number;
  chatType: string;
  chatId: string;
  /** 空字串表示 LINE 沒有提供名稱，或 DB 裡已沒有這個聊天室。 */
  title: string;
  /** 要送出的文字；檔案或圖片為 null。 */
  text: string | null;
  /** 這一項的請求時間（ISO）。 */
  requestedAt: string;
  state: string;
  /** 失敗原因的代碼。 */
  error: string | null;
}

/** 全域停送開關（F5、F6）。不跳確認視窗（F6〈變更確認〉的例外：緊急停止要立即生效）。 */
export interface DashboardSendStoppedInput {
  stopped: boolean;
}

/** F5 的權限等級（和 src/main/db 的 PERMISSION_LEVELS 相同；shared 不能 import main）。 */
export const DASHBOARD_PERMISSION_LEVELS = ['hidden', 'read', 'confirm', 'auto'] as const;
export type DashboardPermissionLevel = (typeof DASHBOARD_PERMISSION_LEVELS)[number];

/** 儀表板聊天室列表的一列（F6〈畫面區塊〉：依未讀數排序；標題、未讀數、最後一則訊息時間、權限）。 */
export interface DashboardChat {
  chatType: ChatType;
  chatId: string;
  /** 空字串表示 LINE 沒有提供名稱，畫面改顯示聊天室類型的預設名稱。 */
  title: string;
  unreadCount: number;
  latestMessageAt: string | null;
  /** 套用預設值後的等級（沒有個別設定時是預設權限等級，F5〈權限等級〉）。 */
  level: DashboardPermissionLevel;
  /** 沒有個別設定、用的是預設等級。 */
  levelIsDefault: boolean;
}

/** 聊天室權限選單的選項：四個等級，或 default（不個別設定，使用預設等級）。 */
export type DashboardPermissionChoice = DashboardPermissionLevel | 'default';

export interface DashboardPermissionChange {
  chatType: ChatType;
  chatId: string;
  level: DashboardPermissionChoice;
}

/** F6〈變更確認〉：權限變更的預覽（確認視窗列出從哪一級改成哪一級）。from／to 是套用預設值後的等級。 */
export interface DashboardPermissionPreview {
  chatType: ChatType;
  chatId: string;
  title: string;
  from: DashboardPermissionLevel;
  /** 變更前使用預設等級。 */
  fromDefault: boolean;
  to: DashboardPermissionLevel;
  /** 變更後使用預設等級（移除個別設定）。 */
  toDefault: boolean;
}

/** 執行權限變更。from／fromDefault 是預覽時的狀態：目前狀態已經不同時不寫入（dashboard_permission_changed）。 */
export interface DashboardApplyPermissionInput {
  chatType: ChatType;
  chatId: string;
  from: DashboardPermissionLevel;
  fromDefault: boolean;
  to: DashboardPermissionLevel;
  toDefault: boolean;
}

/** F6〈變更確認〉：預設權限等級變更的預覽。affected＝目前使用預設等級的聊天室數（會跟著改變）。 */
export interface DashboardDefaultPermissionPreview {
  from: DashboardPermissionLevel;
  to: DashboardPermissionLevel;
  affected: number;
}

/** 執行預設權限等級變更。目前的預設已經不是 from 時不寫入（dashboard_permission_changed）。 */
export interface DashboardApplyDefaultPermissionInput {
  from: DashboardPermissionLevel;
  to: DashboardPermissionLevel;
}

/**
 * dashboard IPC 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - dashboard_invalid_input：renderer 傳來的參數不符合 schema（`cause` 是 permissions 的輸入檢查代碼，例如 permission_invalid_level）。
 * - dashboard_chat_not_found：DB 裡沒有這個聊天室。
 * - dashboard_permission_changed：預覽之後權限已經被改過，沒有寫入（畫面重新讀取後再改）。
 * - dashboard_read_failed、dashboard_write_failed：讀寫 DB 失敗；`cause` 保留下層代碼（沒有時為 null）。
 * - dashboard_unavailable：DB 沒有開啟，無法變更權限或讀寫停送開關（停送開關無法讀取時，MCP 端一律當成打開）。
 * - dashboard_open_folder_failed：無法開啟資料資料夾（T4.4）。
 * - dashboard_clear_mismatch：執行清除時的資料夾和預覽不同，沒有清除（T4.4）。
 * - dashboard_mcp_config_failed：讀取或寫入 MCP client 設定失敗（T4.4）；`cause` 是 client_config_* 代碼，
 *   有下層代碼時接在冒號後面（例如 client_config_write_failed:EACCES）。
 * - dashboard_pending_not_found：核准／拒絕的那一筆已經結束等待（已決定、逾時或取消），或不存在（T4.5）；`cause` 是 approval_not_pending。
 * - dashboard_pending_expired：按「核准」時已超過期限，改成逾時，不送出（T4.5）；`cause` 是 approval_expired。
 * - 核准／拒絕寫入 pending_sends 失敗：dashboard_write_failed，`cause` 是 approval_store_failed，有下層代碼時接在冒號後面。
 * - dashboard_update_unavailable：沒有新版本可開啟下載位置（T8.3）。
 * - dashboard_agent_config_invalid：agent 設定格式不對（F9）；`cause` 是欄位名稱或 agent_* 代碼。
 * - dashboard_config_changed：預覽之後 agent 設定或「可接聽」開關被改過，沒有寫入（F9）。
 * - dashboard_question_not_found：agent 的工具詢問已經結束（回答、到期或取消）（F9）。
 * - dashboard_account_unverified：LINE 帳號還沒確認，不能登記 agent（F9）。
 * - dashboard_registration_not_found：要取消的 agent 登記不存在（F9）。
 * - 預覽之後 LINE 帳號改變：dashboard_config_changed（F9 登記）。
 * - 開啟發佈資料夾失敗：dashboard_open_folder_failed（T8.3）；拋出帶 errno 的例外時 `cause` 是 errno 代碼，shell 回傳自由文字時為 null。
 */
export const DASHBOARD_IPC_ERROR_CODES = ['dashboard_invalid_input', 'dashboard_chat_not_found', 'dashboard_permission_changed',
  'dashboard_read_failed', 'dashboard_write_failed', 'dashboard_unavailable', 'dashboard_open_folder_failed', 'dashboard_clear_mismatch',
  'dashboard_mcp_config_failed', 'dashboard_pending_not_found', 'dashboard_pending_expired', 'dashboard_update_unavailable',
  'dashboard_agent_config_invalid', 'dashboard_config_changed', 'dashboard_question_not_found', 'dashboard_account_unverified',
  'dashboard_registration_not_found'] as const;
export type DashboardIpcErrorCode = (typeof DASHBOARD_IPC_ERROR_CODES)[number];

export type DashboardIpcResult<T> = { ok: true; value: T } | { ok: false; code: DashboardIpcErrorCode; cause: string | null };

/**
 * 儀表板事件（T4.1；ARCHITECTURE〈模組依賴方向〉「main 裡的單一 event bus」）。
 * - syncStatus：同步狀態（bridge supervisor 的 SyncStatus；code 是下層代碼，沒有時為 null）。
 * - syncStatus、syncPolled、syncProgress 的 seq：main 依發出順序給的遞增序號（從 1 開始），用來判斷新舊（DashboardSyncSnapshot.versions）。
 * - syncRoundComplete：一輪監控結束而且有資料變動（儀表板收到後重新讀取聊天室列表）。
 * - syncPolled：一輪監控結束，不管有沒有資料變動（F6「最後一次 poll 的時間」）。
 * - syncProgress：匯入或監控的進度（F6「初次匯入進度」）；只有階段與數字，沒有訊息內容。
 * - pendingSendCreated：建立待核准送出（F5、T4.5 的卡片）。items 是要送出的項目，只給本機的儀表板顯示，不寫 log。
 * - pendingSendResolved：待核准送出結束等待（核准、拒絕、逾時，或寫入失敗）。
 * - sendLogAppended：send_log 新增一列（id 與狀態；儀表板收到後重新讀取送出紀錄）。
 * - agentQuestionsChanged：agent 的工具詢問增加或結束（儀表板重新讀取卡片）。
 */
export const DASHBOARD_EVENT_TYPES = ['syncStatus', 'syncRoundComplete', 'syncPolled', 'syncProgress', 'pendingSendCreated',
  'pendingSendResolved', 'sendLogAppended', 'agentQuestionsChanged'] as const;
export type DashboardEventType = (typeof DASHBOARD_EVENT_TYPES)[number];

/** 和 src/main/bridge/supervisor.ts 的 SyncState 相同（shared 不能 import main）。 */
export type DashboardSyncState = 'starting' | 'importing' | 'monitoring' | 'waiting_for_line' | 'retrying' | 'schema_changed' | 'stopped';

/** 和 src/main/bridge/monitor.ts 的 ExternalImportProgress.stage 相同。 */
export const DASHBOARD_SYNC_STAGES = ['checking_source', 'closing_line_window', 'copying_snapshot', 'counting_rows', 'importing_history',
  'syncing', 'monitoring', 'complete', 'failed'] as const;
export type DashboardSyncStage = (typeof DASHBOARD_SYNC_STAGES)[number];

/** 匯入進度（ExternalImportProgress 去掉 message）。數字是十進位字串（可能超過 Number 的安全範圍）；沒有時為 null。 */
export interface DashboardSyncProgress {
  stage: DashboardSyncStage;
  copiedBytes: string | null;
  totalBytes: string | null;
  committedRows: string;
  eligibleRows: string | null;
}

/**
 * 同步狀態區塊的資料：main 依事件保存最新值，視窗開啟時讀一次，之後由事件更新。
 * versions 是各欄位最後一次更新所用事件的 seq（沒有更新過為 0）：快照與事件到達的順序不固定，一律取 seq 較大的值。
 */
export interface DashboardSyncSnapshot {
  status: { state: DashboardSyncState; code: string | null; retryInMs: number | null } | null;
  /** 最後一次 poll 結束的時間（ISO）。 */
  lastPollAt: string | null;
  progress: DashboardSyncProgress | null;
  versions: { status: number; lastPollAt: number; progress: number };
}

export interface DashboardPendingSend {
  id: string;
  chatType: string;
  chatId: string;
  /** 要送出的項目（send_to_target 的 items：`{ type: 'text', text }` 或 `{ type: 'file', path }`）。 */
  items: unknown;
  /** 毫秒（epoch）。 */
  requestedAt: number;
  expiresAt: number;
}

/** T4.5 核准或拒絕一筆待確認送出（F6〈變更確認〉的例外：按下立即生效）。 */
export interface DashboardPendingDecisionInput {
  id: string;
}

export type DashboardEvent =
  | { type: 'syncStatus'; seq: number; state: DashboardSyncState; code: string | null; retryInMs: number | null }
  | { type: 'syncRoundComplete'; at: string }
  | { type: 'syncPolled'; seq: number; at: string }
  | ({ type: 'syncProgress'; seq: number } & DashboardSyncProgress)
  | ({ type: 'pendingSendCreated' } & DashboardPendingSend)
  | { type: 'pendingSendResolved'; id: string; state: 'approved' | 'rejected' | 'expired' | 'failed' }
  | { type: 'sendLogAppended'; id: number; state: string }
  | { type: 'agentQuestionsChanged' };

/** 檢視器左欄的一列（LINEJS ConversationSummary 的子集）。 */
export interface ViewerConversation {
  chatType: ChatType;
  chatId: string;
  /** 空字串表示 LINE 沒有提供名稱，畫面改顯示聊天室類型的預設名稱。 */
  title: string;
  unreadCount: number;
  latestMessageAt: string | null;
  /** 最新一則訊息的摘要文字；沒有訊息時為 null。 */
  latestMessagePreview: string | null;
}

export type ViewerReactionKind = 'NICE' | 'LOVE' | 'FUN' | 'AMAZING' | 'SAD' | 'OMG' | 'PAID';

export interface ViewerAttachment {
  id: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number;
  status: 'queued' | 'downloading' | 'ready' | 'failed' | 'expired';
}

/** 時間軸的一則訊息（LINEJS TimelineMessage 的子集）。 */
export interface ViewerMessage {
  chatType: ChatType;
  chatId: string;
  messageId: string;
  senderId: string;
  /** 找不到名稱時等於 senderId，畫面改顯示「對方」。 */
  senderName: string;
  text: string | null;
  occurredAt: string;
  direction: 'inbound' | 'outbound';
  mentionRanges: Array<{ start: number; end: number; userId: string }>;
  kind: MessageKind;
  content: MessageContent | null;
  postNotificationType: 'note' | 'album' | null;
  sticker: { stickerId: string; animated: boolean; altText: string | null } | null;
  replyToMessageId: string | null;
  replyTo: { messageId: string; senderId: string; senderName: string; direction: 'inbound' | 'outbound'; preview: string } | null;
  /** 已收回或來源已刪除。 */
  deleted: boolean;
  deletedAtSource: boolean;
  reactions?: Array<{ kind: ViewerReactionKind; productId?: string; emojiId?: string; count: number; reactorNames: string[]; own?: boolean }>;
  /** 收回前的原文（只用來顯示）。 */
  recalledContent: MessageContent | null;
  recalledKind: MessageKind | null;
  edited: { editedAt: string | null; versions: Array<{ text: string; until: string }> } | null;
  attachments: ViewerAttachment[];
  /**
   * 〔補強〕自己的訊息的已讀人數（官方 `_message._readCount`，2026-12-09）。對方的訊息、讀不到、0 人都是 null。
   * 同步只重讀最近的訊息，所以較舊訊息的數字可能停在當時的值。
   */
  readCount?: number | null;
}

export interface ViewerMessagePage {
  /** 由舊到新。 */
  messages: ViewerMessage[];
  /** 再往前一頁的 cursor；沒有更舊的訊息時為 null。 */
  olderCursor: string | null;
}

export interface ViewerListMessagesInput {
  chatType: ChatType;
  chatId: string;
  cursor: string | null;
  limit: number;
}

/** 一次讀取的訊息數上限（IPC 驗證、repository、renderer 共用）。 */
export const VIEWER_PAGE_LIMIT_MAX = 200;

/**
 * 聊天室內的文字搜尋（LINEJS searchMessages，範圍固定為一個聊天室）。
 * text 不分大小寫比對訊息文字、寄件者名稱、聊天室名稱；空字串時列出最新的訊息（LINEJS 相同）。沒有 cursor：一次回最新的 limit 則。
 */
export interface ViewerSearchInput {
  chatType: ChatType;
  chatId: string;
  text: string;
  limit: number;
}

/** LINEJS contracts ipc.ts searchMessages 的 limit 上限。 */
export const VIEWER_SEARCH_LIMIT_MAX = 500;
/** 搜尋文字的長度上限（LineBridge 新增：IPC 輸入一律有上限）。 */
export const VIEWER_SEARCH_TEXT_MAX = 1000;

/** 搜尋結果的一則（LINEJS MessageSearchResult 去掉 accountId、lineage；isOwn 改成 direction，和 ViewerMessage 相同）。新到舊。 */
export interface ViewerSearchResult {
  chatType: ChatType;
  chatId: string;
  messageId: string;
  senderId: string;
  senderName: string | null;
  direction: 'inbound' | 'outbound';
  conversationTitle: string | null;
  text: string | null;
  occurredAt: string;
}

/**
 * T7.2 圖片附件的自訂 protocol（F8〈安全〉）：lb-attachment://<attachment_id>。main 用 attachment_id 查出檔案，renderer 拿不到路徑。
 * 只提供 kind 為 image 的附件（LINEJS line-media 的 attachment 路由相同）；影片、語音、檔案用 openAttachment 交給系統程式。
 */
export const ATTACHMENT_SCHEME = 'lb-attachment';
export function attachmentUrl(attachmentId: string): string {
  return `${ATTACHMENT_SCHEME}://${encodeURIComponent(attachmentId)}`;
}

/** 開啟附件、在資料夾中顯示：只傳 attachment_id（F8〈安全〉）。 */
export interface ViewerAttachmentInput {
  attachmentId: string;
}

/**
 * T7.3 重新取得附件（F1〈附件〉複製時機 3「使用者手動點擊時」）：從官方 LINE 本機快取再複製一次。
 * 結果是 AttachmentCollector.collectFromOfficialCache 的結果代碼（bridge/local-cache 的 LocalCacheResultCode）；
 * null 表示沒有執行（附件已是 ready、不存在、不是外部來源，或找不到官方快取資料夾、存放失敗）。
 */
export const VIEWER_RETRY_RESULTS = ['LOCAL_CACHE_READY', 'LOCAL_CACHE_NOT_CACHED', 'LOCAL_CACHE_HMAC_FAILED', 'LOCAL_CACHE_KEY_MISSING',
  'LOCAL_CACHE_FORMAT_INVALID', 'LOCAL_CACHE_THUMB_READY'] as const;
export type ViewerRetryResult = (typeof VIEWER_RETRY_RESULTS)[number] | null;

/**
 * viewer IPC 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - viewer_invalid_input：renderer 傳來的參數不符合 schema。
 * - viewer_read_failed：讀 DB 失敗；`cause` 保留下層的代碼（沒有代碼時為 null）。
 * - viewer_attachment_unavailable：附件不存在、不是 ready，或檔案不在附件存放目錄內（不區分，和 read_message_attachment 相同）。
 * - viewer_open_failed：系統程式開啟失敗（shell.openPath 回傳的訊息是自由文字，不外傳，cause 為 null）。
 * - viewer_retry_failed：重新取得附件時發生未預期的例外；`cause` 保留下層的代碼。
 * DB 沒有開啟不算錯誤：回空結果，畫面顯示「尚無訊息」。
 */
export const VIEWER_IPC_ERROR_CODES = ['viewer_invalid_input', 'viewer_read_failed', 'viewer_attachment_unavailable', 'viewer_open_failed',
  'viewer_retry_failed'] as const;
export type ViewerIpcErrorCode = (typeof VIEWER_IPC_ERROR_CODES)[number];

export type ViewerIpcResult<T> = { ok: true; value: T } | { ok: false; code: ViewerIpcErrorCode; cause: string | null };

/** preload 暴露在 window.lineBridge 的白名單 API。失敗時回代碼，不回自由文字。 */
export interface LineBridgeApi {
  viewer: {
    listConversations(): Promise<ViewerIpcResult<ViewerConversation[]>>;
    listMessages(input: ViewerListMessagesInput): Promise<ViewerIpcResult<ViewerMessagePage>>;
    search(input: ViewerSearchInput): Promise<ViewerIpcResult<ViewerSearchResult[]>>;
    /** 用系統預設程式開啟附件（shell.openPath）。 */
    openAttachment(input: ViewerAttachmentInput): Promise<ViewerIpcResult<null>>;
    /** 在檔案總管中顯示附件（shell.showItemInFolder）。 */
    revealAttachment(input: ViewerAttachmentInput): Promise<ViewerIpcResult<null>>;
    /** 從官方 LINE 本機快取重新取得附件（不是 ready 的附件）。 */
    retryAttachment(input: ViewerAttachmentInput): Promise<ViewerIpcResult<ViewerRetryResult>>;
  };
  dashboard: {
    /** 訂閱 main 推送的儀表板事件；回傳取消訂閱的函式。 */
    onEvent(listener: (event: DashboardEvent) => void): () => void;
    /** 聊天室列表（未讀數多的在前）。DB 沒有開啟時回空陣列。 */
    listChats(): Promise<DashboardIpcResult<DashboardChat[]>>;
    /** 目前等待核准的送出（舊到新）。 */
    listPending(): Promise<DashboardIpcResult<DashboardPendingSend[]>>;
    /** 預覽權限變更（不寫入）。 */
    previewPermission(input: DashboardPermissionChange): Promise<DashboardIpcResult<DashboardPermissionPreview>>;
    /** 執行權限變更（使用者在確認視窗按「確認」後才呼叫）。 */
    applyPermission(input: DashboardApplyPermissionInput): Promise<DashboardIpcResult<DashboardChat>>;
    /** 預設權限等級（沒有個別設定的聊天室用這個等級）。 */
    getDefaultPermission(): Promise<DashboardIpcResult<DashboardPermissionLevel>>;
    /** 預覽預設權限等級變更（不寫入）。 */
    previewDefaultPermission(input: { level: DashboardPermissionLevel }): Promise<DashboardIpcResult<DashboardDefaultPermissionPreview>>;
    /** 執行預設權限等級變更（使用者確認後才呼叫）；回傳寫入後讀回的等級。 */
    applyDefaultPermission(input: DashboardApplyDefaultPermissionInput): Promise<DashboardIpcResult<DashboardPermissionLevel>>;
    /** 同步狀態的最新值（視窗開啟時讀一次）。 */
    getSyncSnapshot(): Promise<DashboardIpcResult<DashboardSyncSnapshot>>;
    /** 最近 DASHBOARD_SEND_LOG_LIMIT 筆送出紀錄（新到舊）。DB 沒有開啟時回空陣列。 */
    listSendLog(filter?: DashboardSendLogFilter): Promise<DashboardIpcResult<DashboardSendLogEntry[]>>;
    /** 全域停送開關是否打開。 */
    getSendStopped(): Promise<DashboardIpcResult<boolean>>;
    /** 打開或關閉全域停送開關（立即生效，不跳確認視窗）；回傳寫入後讀回的值。 */
    setSendStopped(input: DashboardSendStoppedInput): Promise<DashboardIpcResult<boolean>>;
    /** T4.5 核准待確認送出（立即生效，不跳確認視窗）：MCP 那邊接著送出。 */
    approvePending(input: DashboardPendingDecisionInput): Promise<DashboardIpcResult<null>>;
    /** T4.5 拒絕待確認送出（立即生效，不跳確認視窗）：不送出，send_log 記 rejected。 */
    rejectPending(input: DashboardPendingDecisionInput): Promise<DashboardIpcResult<null>>;
  };
  /** T4.4 資料管理（F6、SPEC §4）。 */
  data: {
    /** 用檔案總管開啟資料資料夾（不改變任何東西，不需確認）。 */
    openFolder(): Promise<DashboardIpcResult<null>>;
    /** 預覽「清除所有資料」（不刪除）。 */
    previewClear(): Promise<DashboardIpcResult<DataClearPreview>>;
    /** 執行清除（使用者確認後才呼叫）：程式先停止同步與 MCP、關閉 DB 並結束，重新啟動時刪除資料資料夾，再重新做初次匯入。 */
    applyClear(input: DataClearInput): Promise<DashboardIpcResult<null>>;
  };
  /** T4.4 MCP client 設定（F4、F6〈變更確認〉）。 */
  mcpClient: {
    /** 預覽要寫入的設定（不寫入）。 */
    preview(client: McpClientKind): Promise<DashboardIpcResult<McpClientConfigPlan>>;
    /** 寫入設定（使用者確認後才呼叫；先備份原本的設定檔）。 */
    apply(plan: McpClientConfigPlan): Promise<DashboardIpcResult<McpClientConfigResult>>;
    /** 其他 agent 的設定（只讀，不改變任何東西）。 */
    commands(): Promise<DashboardIpcResult<McpClientSetupCommands>>;
  };
  /** T8.1 介面語言（F7）。 */
  settings: {
    /** 變更介面語言（使用者確認後才呼叫）：存檔後重新載入畫面、更新系統匣選單。 */
    setLocale(input: SettingsLocaleInput): Promise<DashboardIpcResult<null>>;
  };
  /** T8.3 新版提示（SPEC〈發佈方式〉）。 */
  update: {
    /** 啟動時的版本檢查結果（檢查還沒結束時等它結束）。 */
    getStatus(): Promise<DashboardIpcResult<UpdateStatus>>;
    /** 用檔案總管開啟發佈資料夾（不改變任何東西，不需確認）；沒有新版本時回 dashboard_update_unavailable。 */
    openDownload(): Promise<DashboardIpcResult<null>>;
  };
  /** F9「來電與 agent」分頁、工具詢問卡片、「可接聽」開關。儲存都分成預覽與執行（F6〈變更確認〉）。 */
  agent: {
    getStatus(): Promise<DashboardIpcResult<AgentStatusView>>;
    previewConfig(input: AgentConfigView): Promise<DashboardIpcResult<AgentConfigPreview>>;
    applyConfig(input: AgentApplyConfigInput): Promise<DashboardIpcResult<AgentStatusView>>;
    /** 只跑 initialize（不儲存設定）。 */
    test(input: AgentConfigView): Promise<DashboardIpcResult<AgentTestView>>;
    listQuestions(): Promise<DashboardIpcResult<AgentQuestionView[]>>;
    /** 卡片的按鈕本身就是決定（同待確認送出）。 */
    decideQuestion(input: AgentDecideQuestionInput): Promise<DashboardIpcResult<null>>;
    listRegistrations(): Promise<DashboardIpcResult<AgentRegistrationList>>;
    previewRegister(input: AgentRegisterInput): Promise<DashboardIpcResult<AgentRegisterPreview>>;
    applyRegister(input: AgentRegisterPreview): Promise<DashboardIpcResult<AgentRegisterResult>>;
    previewRevoke(input: AgentRevokeInput): Promise<DashboardIpcResult<AgentRegistrationView>>;
    applyRevoke(input: AgentRevokeInput): Promise<DashboardIpcResult<AgentRegistrationList>>;
    listCallAnswer(): Promise<DashboardIpcResult<CallAnswerList>>;
    previewCallAnswer(input: CallAnswerChange): Promise<DashboardIpcResult<CallAnswerPreview>>;
    applyCallAnswer(input: CallAnswerApply): Promise<DashboardIpcResult<CallAnswerList>>;
    previewDefaultCallAnswer(input: { on: boolean }): Promise<DashboardIpcResult<CallAnswerDefaultPreview>>;
    applyDefaultCallAnswer(input: CallAnswerDefaultChange): Promise<DashboardIpcResult<CallAnswerList>>;
    /** 媒體裝置 A：清單、儲存（確認視窗由清單列出前後的名稱；執行時目前值不是 from 就不寫入）、測試。 */
    listCaptureDevices(): Promise<DashboardIpcResult<CaptureDeviceList>>;
    applyCaptureDevice(input: CaptureDeviceChange): Promise<DashboardIpcResult<CaptureDeviceList>>;
    testCaptureDevice(input: { id: string }): Promise<DashboardIpcResult<CaptureDeviceTest>>;
  };
}
