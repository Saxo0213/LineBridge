// T7.3 附件顯示的純函式。
// - formatAttachmentSize：照搬 D:\LINEJS\apps\desktop\src\renderer\pages\AgentRoom.tsx formatAttachmentSize（第 51–56 行）。
// - attachmentActions、retryResultTextKey：LineBridge 新增（F8〈訊息呈現〉〈附件狀態〉）。LINEJS 的手動下載判斷
//   （FileAttachmentCard.tsx externalAttachmentView）依 download bridge 的狀態，LineBridge 沒有 bridge；
//   改成 F1〈附件〉複製時機 3：不是 ready 的附件都可以從官方 LINE 本機快取重新取得（collector 接受 queued、failed、expired）。
import type { ViewerAttachment, ViewerRetryResult } from '../../../shared/ipc-contract.js';
import type { TextKey } from '../../../shared/i18n/index.js';

export function formatAttachmentSize(bytes: number, locale: string): string {
  const number = (value: number, fraction = 0): string =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: fraction, maximumFractionDigits: fraction }).format(value);
  if (bytes < 1024) return `${number(bytes)} B`;
  if (bytes < 1024 * 1024) return `${number(bytes / 1024, 1)} KB`;
  return `${number(bytes / (1024 * 1024), 1)} MB`;
}

/**
 * 檔案卡片顯示的大小（LineBridge 新增，F8「檔名與大小」）。ready 的附件大小已知，0 位元組也顯示 `0 B`；
 * 還沒取得的附件 size_bytes 是 0（未知），不顯示（M7 里程碑審查 P3）。
 */
export function attachmentSizeLabel(attachment: Pick<ViewerAttachment, 'status' | 'sizeBytes'>, locale: string): string | null {
  if (attachment.status !== 'ready' && attachment.sizeBytes <= 0) return null;
  return formatAttachmentSize(attachment.sizeBytes, locale);
}

export interface AttachmentActions {
  /** 圖片直接顯示在訊息裡（lb-attachment://），點擊放大。 */
  inlineImage: boolean;
  /** 「開啟」「在資料夾中顯示」。 */
  canOpen: boolean;
  /** 「下載」：從官方 LINE 本機快取重新取得。 */
  canRetry: boolean;
}

export function attachmentActions(attachment: Pick<ViewerAttachment, 'kind' | 'status'>): AttachmentActions {
  const ready = attachment.status === 'ready';
  return {
    inlineImage: ready && attachment.kind === 'image',
    canOpen: ready,
    canRetry: attachment.status === 'queued' || attachment.status === 'failed' || attachment.status === 'expired',
  };
}

export type RetryTextKey = Extract<TextKey, 'viewer.retryPreviewOnly' | 'viewer.retryNotCached' | 'viewer.retryCacheUnreadable'
  | 'viewer.unableToDownloadAttachmentTryAgainLater'>;

/** 重新取得的結果要顯示的說明；取得原始檔案時不顯示（下一次重讀就會變成 ready）。 */
export function retryResultTextKey(result: ViewerRetryResult): RetryTextKey | null {
  switch (result) {
    case 'LOCAL_CACHE_READY': return null;
    case 'LOCAL_CACHE_THUMB_READY': return 'viewer.retryPreviewOnly';
    case 'LOCAL_CACHE_NOT_CACHED': return 'viewer.retryNotCached';
    case 'LOCAL_CACHE_HMAC_FAILED':
    case 'LOCAL_CACHE_KEY_MISSING':
    case 'LOCAL_CACHE_FORMAT_INVALID': return 'viewer.retryCacheUnreadable';
    case null: return 'viewer.unableToDownloadAttachmentTryAgainLater';
  }
}
