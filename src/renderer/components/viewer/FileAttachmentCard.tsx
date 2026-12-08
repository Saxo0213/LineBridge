// 來源：D:\LINEJS\apps\desktop\src\renderer\FileAttachmentCard.tsx（FileAttachmentCard）。
// LineBridge 刪除：檔案類型圖示（api.resolveFileTypeIcon）、externalAttachmentView 與 blockReason（依 download bridge 的狀態，LineBridge 沒有 bridge）、
//   開啟按鈕（LINEJS 時間軸也用 showOpenAction={false}，「開啟」放在訊息旁邊的 message-actions）。
// 改寫（T7.3）：「下載」按鈕（LINEJS canRetryManually）改由 attachmentActions 判斷：不是 ready 的附件都可以從官方 LINE 本機快取重新取得
//   （F1〈附件〉複製時機 3）；執行中停用。
// LineBridge 新增：檔案大小（F8〈訊息呈現〉「檔名與大小」）。
import { useText } from '../../../shared/i18n/useText.js';
import type { ViewerAttachment } from '../../../shared/ipc-contract.js';
import { attachmentActions, formatAttachmentSize } from './attachment-view.js';

export function FileAttachmentCard({ attachment, durationMs, locale, retrying, onRetry }: {
  attachment: ViewerAttachment;
  durationMs: number | null;
  locale: string;
  retrying: boolean;
  onRetry(): void;
}) {
  const text = useText();
  const statusLabel: Record<string, string> = { queued: text('viewer.notDownloaded'), downloading: text('viewer.downloading'),
    ready: text('viewer.readyToOpen'), failed: text('viewer.downloadFailed'), expired: text('viewer.downloadRetryPeriodExpired') };
  const { canRetry } = attachmentActions(attachment);
  return <div className="file-attachment-card">
    <span className="file-attachment-icon" aria-hidden="true"><svg className="file-attachment-glyph" viewBox="0 0 24 24" width="28" height="28" focusable="false"><path fill="currentColor" d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7 1.5V9h5.5L13 3.5z" /></svg></span>
    <span className="file-attachment-details">
      <strong title={attachment.name || undefined}>{attachment.kind === 'image' ? text('viewer.image') : attachment.name || text('viewer.unnamedFile')}</strong>
      <small>{statusLabel[attachment.status] ?? text('viewer.processing')}{attachment.sizeBytes > 0 ? ` · ${formatAttachmentSize(attachment.sizeBytes, locale)}` : ''}</small>
      {durationMs != null && <small>{Math.floor(durationMs / 60000)}:{String(Math.floor(durationMs / 1000) % 60).padStart(2, '0')}</small>}
    </span>
    {canRetry && <button type="button" disabled={retrying} aria-busy={retrying} onClick={onRetry}>{text('viewer.download')}</button>}
  </div>;
}
