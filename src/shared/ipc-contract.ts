// main ↔ renderer 的 IPC 契約（T4.1、F6、F8〈IPC〉）。renderer 只能透過 preload 暴露的 window.lineBridge 呼叫這裡列出的 channel。
// 檢視器的資料形狀取自 D:\LINEJS\apps\desktop\src\main\service-facade.ts 的 TimelineMessage 與 ConversationSummary，
// 刪除 LineBridge 沒有的欄位：accountId（一台機器一個帳號）、agentJob*（沒有 Agent）、readCount（F2 沒有 message_read_positions）、senderAvatarAvailable／avatarAvailable
// （頭像要等 T7.2 的 lb-attachment protocol）、sticonRanges（表情貼圖圖片同上）、canRetryManually／blockReason／previewKind
// （LineBridge 的附件沒有手動下載）。
import type { ChatType } from './contracts/account.js';
import type { MessageContent, MessageKind } from './contracts/line.js';

export const IPC_CHANNELS = {
  viewerListConversations: 'viewer:listConversations',
  viewerListMessages: 'viewer:listMessages',
  /** main → renderer：儀表板事件（DashboardEvent），只有 main 送、renderer 收。 */
  dashboardEvent: 'dashboard:event',
  dashboardListChats: 'dashboard:listChats',
  dashboardListPending: 'dashboard:listPending',
  dashboardPreviewPermission: 'dashboard:previewPermission',
  dashboardApplyPermission: 'dashboard:applyPermission',
  dashboardGetSyncSnapshot: 'dashboard:getSyncSnapshot',
  dashboardListSendLog: 'dashboard:listSendLog',
  dashboardGetSendStopped: 'dashboard:getSendStopped',
  dashboardSetSendStopped: 'dashboard:setSendStopped',
} as const;

/** 送出紀錄顯示的筆數（F6〈畫面區塊〉：最近 50 筆 send_log）。 */
export const DASHBOARD_SEND_LOG_LIMIT = 50;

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
  /** 套用預設值後的等級（沒有設定過時是 read，F5〈權限等級〉）。 */
  level: DashboardPermissionLevel;
  /** 沒有設定過、用的是預設等級。 */
  levelIsDefault: boolean;
}

export interface DashboardPermissionChange {
  chatType: ChatType;
  chatId: string;
  level: DashboardPermissionLevel;
}

/** F6〈變更確認〉：權限變更的預覽（確認視窗列出從哪一級改成哪一級）。 */
export interface DashboardPermissionPreview {
  chatType: ChatType;
  chatId: string;
  title: string;
  from: DashboardPermissionLevel;
  to: DashboardPermissionLevel;
}

/** 執行權限變更。from 是預覽時的等級：目前的等級已經不是 from 時不寫入（dashboard_permission_changed）。 */
export interface DashboardApplyPermissionInput {
  chatType: ChatType;
  chatId: string;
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
 */
export const DASHBOARD_IPC_ERROR_CODES = ['dashboard_invalid_input', 'dashboard_chat_not_found', 'dashboard_permission_changed',
  'dashboard_read_failed', 'dashboard_write_failed', 'dashboard_unavailable'] as const;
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
 */
export const DASHBOARD_EVENT_TYPES = ['syncStatus', 'syncRoundComplete', 'syncPolled', 'syncProgress', 'pendingSendCreated',
  'pendingSendResolved', 'sendLogAppended'] as const;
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
  items: unknown;
  /** 毫秒（epoch）。 */
  requestedAt: number;
  expiresAt: number;
}

export type DashboardEvent =
  | { type: 'syncStatus'; seq: number; state: DashboardSyncState; code: string | null; retryInMs: number | null }
  | { type: 'syncRoundComplete'; at: string }
  | { type: 'syncPolled'; seq: number; at: string }
  | ({ type: 'syncProgress'; seq: number } & DashboardSyncProgress)
  | ({ type: 'pendingSendCreated' } & DashboardPendingSend)
  | { type: 'pendingSendResolved'; id: string; state: 'approved' | 'rejected' | 'expired' | 'failed' }
  | { type: 'sendLogAppended'; id: number; state: string };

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
 * viewer IPC 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - viewer_invalid_input：renderer 傳來的參數不符合 schema。
 * - viewer_read_failed：讀 DB 失敗；`cause` 保留下層的代碼（沒有代碼時為 null）。
 * DB 沒有開啟不算錯誤：回空結果，畫面顯示「尚無訊息」。
 */
export const VIEWER_IPC_ERROR_CODES = ['viewer_invalid_input', 'viewer_read_failed'] as const;
export type ViewerIpcErrorCode = (typeof VIEWER_IPC_ERROR_CODES)[number];

export type ViewerIpcResult<T> = { ok: true; value: T } | { ok: false; code: ViewerIpcErrorCode; cause: string | null };

/** preload 暴露在 window.lineBridge 的白名單 API。失敗時回代碼，不回自由文字。 */
export interface LineBridgeApi {
  viewer: {
    listConversations(): Promise<ViewerIpcResult<ViewerConversation[]>>;
    listMessages(input: ViewerListMessagesInput): Promise<ViewerIpcResult<ViewerMessagePage>>;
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
    /** 同步狀態的最新值（視窗開啟時讀一次）。 */
    getSyncSnapshot(): Promise<DashboardIpcResult<DashboardSyncSnapshot>>;
    /** 最近 DASHBOARD_SEND_LOG_LIMIT 筆送出紀錄（新到舊）。DB 沒有開啟時回空陣列。 */
    listSendLog(): Promise<DashboardIpcResult<DashboardSendLogEntry[]>>;
    /** 全域停送開關是否打開。 */
    getSendStopped(): Promise<DashboardIpcResult<boolean>>;
    /** 打開或關閉全域停送開關（立即生效，不跳確認視窗）；回傳寫入後讀回的值。 */
    setSendStopped(input: DashboardSendStoppedInput): Promise<DashboardIpcResult<boolean>>;
  };
}
