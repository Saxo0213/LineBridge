// T7.3 圖片放大檢視（F8〈訊息呈現〉「縮圖，點擊後放大檢視」）。LINEJS 的時間軸沒有放大檢視，這是 LineBridge 新增。
// 圖片一樣從 lb-attachment://<attachment_id> 讀（T7.2），renderer 拿不到檔案路徑。
// 只是檢視、不改任何資料，所以不跳確認視窗。Esc、「關閉」、點圖片外面都會關閉；焦點只在視窗內（只有「開啟」「關閉」兩個按鈕），
// 關閉後回到開啟前的元素由呼叫端處理（和 ConfirmDialog 相同）。
import { useEffect, useId, useRef } from 'react';
import { attachmentUrl } from '../../../shared/ipc-contract.js';
import { useText } from '../../../shared/i18n/useText.js';

export interface ImageLightboxProps {
  attachmentId: string;
  alt: string;
  onOpenExternally(): void;
  onClose(): void;
}

export function ImageLightbox({ attachmentId, alt, onOpenExternally, onClose }: ImageLightboxProps) {
  const text = useText();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); return; }
      if (event.key !== 'Tab') return;
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button') ?? []);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = active instanceof Node && !!dialogRef.current?.contains(active);
      if (event.shiftKey && (!inside || active === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (!inside || active === last)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return <div className="modal-scrim image-lightbox-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef}>
      <h2 id={titleId} className="sr-only">{text('viewer.imageViewer')}</h2>
      <img className="image-lightbox-image" src={attachmentUrl(attachmentId)} alt={alt} />
      <div className="button-row image-lightbox-buttons">
        <button type="button" onClick={onOpenExternally}>{text('viewer.open')}</button>
        <button type="button" className="primary" ref={closeRef} onClick={onClose}>{text('viewer.close')}</button>
      </div>
    </div>
  </div>;
}
