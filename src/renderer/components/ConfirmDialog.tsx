// T4.4 確認視窗（F6〈變更確認〉）：列出這次會改變什麼，按「確認」才執行；按「取消」、Esc 或點視窗外面都不做任何變更。
// 樣式沿用照搬的 styles.css 的 modal-scrim／modal（和 PermissionSelect 的確認視窗相同）。
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useText } from '../../shared/i18n/useText.js';

export interface ConfirmDialogProps {
  title: string;
  /** 確認按鈕的文字；沒有時用「確認」。 */
  confirmLabel?: string;
  /** 執行中：按鈕停用，不能關閉。 */
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
  children: ReactNode;
}

export function ConfirmDialog({ title, confirmLabel, busy, onConfirm, onCancel, children }: ConfirmDialogProps) {
  const text = useText();
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  // 預設焦點放在「取消」：Enter 不會直接執行。
  useEffect(() => { cancelRef.current?.focus(); }, []);
  return <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}
      onKeyDown={(event) => { if (event.key === 'Escape' && !busy) onCancel(); }}>
      <h2 id={titleId}>{title}</h2>
      {children}
      <div className="button-row dashboard-dialog-buttons">
        <button type="button" ref={cancelRef} onClick={onCancel} disabled={busy}>{text('dashboard.cancel')}</button>
        <button type="button" className="primary" onClick={onConfirm} disabled={busy}>{confirmLabel ?? text('dashboard.confirm')}</button>
      </div>
    </div>
  </div>;
}
