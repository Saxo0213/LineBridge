// main ↔ renderer 的 IPC 契約（T4.1、F8〈IPC〉）。renderer 只能透過 preload 暴露的 window.lineBridge 呼叫這裡列出的 channel。
// 檢視器的資料形狀取自 D:\LINEJS\apps\desktop\src\main\service-facade.ts 的 TimelineMessage 與 ConversationSummary，
// 刪除 LineBridge 沒有的欄位：accountId（一台機器一個帳號）、agentJob*（沒有 Agent）、readCount（F2 沒有 message_read_positions）、senderAvatarAvailable／avatarAvailable
// （頭像要等 T7.2 的 lb-attachment protocol）、sticonRanges（表情貼圖圖片同上）、canRetryManually／blockReason／previewKind
// （LineBridge 的附件沒有手動下載）。
import type { ChatType } from './contracts/account.js';
import type { MessageContent, MessageKind } from './contracts/line.js';

export const IPC_CHANNELS = {
  viewerListConversations: 'viewer:listConversations',
  viewerListMessages: 'viewer:listMessages',
} as const;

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
}
