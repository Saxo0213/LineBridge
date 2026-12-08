// T4.4 確認視窗（F6〈變更確認〉）：列出這次會改變什麼，按「確認」才執行；按「取消」、Esc 或點視窗外面都不做任何變更。
// 樣式沿用照搬的 styles.css 的 modal-scrim／modal（和 PermissionSelect 的確認視窗相同）。
// 焦點：開啟時放在「取消」；Tab／Shift+Tab 只在視窗內循環；關閉後焦點回到開啟前的元素。
// Esc 在 document 層級處理，焦點不在視窗內時也能取消。
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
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

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ConfirmDialog({ title, confirmLabel, busy, onConfirm, onCancel, children }: ConfirmDialogProps) {
  const text = useText();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // document 監聽只註冊一次，用 ref 讀最新的 busy 與 onCancel。
  const busyRef = useRef(busy);
  const onCancelRef = useRef(onCancel);
  busyRef.current = busy;
  onCancelRef.current = onCancel;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // 預設焦點放在「取消」：Enter 不會直接執行。
    cancelRef.current?.focus();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || busyRef.current) return;
      event.preventDefault();
      onCancelRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous && previous.isConnected) previous.focus();
    };
  }, []);

  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      // 執行中按鈕全部停用：焦點留在視窗本身。
      event.preventDefault();
      dialog.focus();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  return <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      ref={dialogRef} onKeyDown={trapTab}>
      <h2 id={titleId}>{title}</h2>
      {children}
      <div className="button-row dashboard-dialog-buttons">
        <button type="button" ref={cancelRef} onClick={onCancel} disabled={busy}>{text('dashboard.cancel')}</button>
        <button type="button" className="primary" onClick={onConfirm} disabled={busy}>{confirmLabel ?? text('dashboard.confirm')}</button>
      </div>
    </div>
  </div>;
}
