// 來源：D:\LINEJS\apps\desktop\src\renderer\FileAttachmentCard.tsx（FileAttachmentCard）。
// LineBridge 刪除：檔案類型圖示（api.resolveFileTypeIcon）、手動下載按鈕與 externalAttachmentView（LineBridge 沒有手動下載）、
// 開啟按鈕（「開啟」「在資料夾中顯示」在 T7.2 加入，F8〈安全〉只接受 attachment_id）。
import { useText } from '../../../shared/i18n/useText.js';
import type { ViewerAttachment } from '../../../shared/ipc-contract.js';

export function FileAttachmentCard({ attachment, durationMs }: { attachment: ViewerAttachment; durationMs: number | null }) {
  const text = useText();
  const statusLabel: Record<string, string> = { queued: text('viewer.notDownloaded'), downloading: text('viewer.downloading'),
    ready: text('viewer.readyToOpen'), failed: text('viewer.downloadFailed'), expired: text('viewer.downloadRetryPeriodExpired') };
  return <div className="file-attachment-card">
    <span className="file-attachment-icon" aria-hidden="true"><svg className="file-attachment-glyph" viewBox="0 0 24 24" width="28" height="28" focusable="false"><path fill="currentColor" d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7 1.5V9h5.5L13 3.5z" /></svg></span>
    <span className="file-attachment-details">
      <strong title={attachment.name || undefined}>{attachment.kind === 'image' ? text('viewer.image') : attachment.name || text('viewer.unnamedFile')}</strong>
      <small>{statusLabel[attachment.status] ?? text('viewer.processing')}</small>
      {durationMs != null && <small>{Math.floor(durationMs / 60000)}:{String(Math.floor(durationMs / 1000) % 60).padStart(2, '0')}</small>}
    </span>
  </div>;
}
