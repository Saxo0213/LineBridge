// T4.4 確認視窗（F6〈變更確認〉）：列出這次會改變什麼，按「確認」才執行；按「取消」、Esc 或點視窗外面都不做任何變更。
// 樣式沿用照搬的 styles.css 的 modal-scrim／modal（和 PermissionSelect 的確認視窗相同）。
// 焦點（審查第 1、2 輪 P3）：
// - 開啟時放在「取消」（Enter 不會直接執行）。
// - Tab／Shift+Tab 在 document 層級攔截，只在視窗內循環；焦點跑到視窗外（例如按鈕停用後落到 body）時拉回視窗。
// - 執行中按鈕都停用：焦點放在視窗本身；執行結束後回到「取消」。
// - 關閉後焦點回到哪裡由呼叫端決定（開啟前的按鈕可能因為等待預覽而停用，這裡記不到）。
// Esc 也在 document 層級處理，執行中不能取消。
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (busyRef.current) return;
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const inside = active instanceof Node && dialog.contains(active) && active !== dialog;
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // 開啟時、以及執行結束時焦點放在「取消」；執行中按鈕都停用，焦點放在視窗本身（不會落到 body）。
  useEffect(() => {
    if (busy) dialogRef.current?.focus();
    else cancelRef.current?.focus();
  }, [busy]);

  return <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy} tabIndex={-1} ref={dialogRef}>
      <h2 id={titleId}>{title}</h2>
      {children}
      <div className="button-row dashboard-dialog-buttons">
        <button type="button" ref={cancelRef} onClick={onCancel} disabled={busy}>{text('dashboard.cancel')}</button>
        <button type="button" className="primary" onClick={onConfirm} disabled={busy}>{confirmLabel ?? text('dashboard.confirm')}</button>
      </div>
    </div>
  </div>;
}
