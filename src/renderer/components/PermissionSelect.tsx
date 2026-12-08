// T4.2 權限下拉選單（F5、F6〈變更確認〉）。選了新的等級不會直接生效：
// 先向 main 要預覽，跳出確認視窗列出「從哪一級改成哪一級」與新等級的效果，按「確認」才執行；
// 按「取消」、Esc 或點視窗外面都不變更，選單維持原本的值（選單的值一律取自 main 回傳的等級）。
import { useEffect, useRef, useState } from 'react';
import type { DashboardChat, DashboardPermissionLevel, DashboardPermissionPreview } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import type { DashboardClient } from '../api.js';
import { DashboardIpcError } from '../api.js';
import { PERMISSION_EFFECT_TEXT, PERMISSION_LEVEL_OPTIONS, PERMISSION_LEVEL_TEXT } from './dashboard-model.js';

export interface PermissionSelectProps {
  chat: DashboardChat;
  /** 畫面上顯示的聊天室名稱（沒有名稱時已換成預設名稱）。 */
  title: string;
  client: DashboardClient;
  /** 權限已變更（回傳 main 的那一列）。 */
  onChanged(updated: DashboardChat): void;
  /** 變更失敗：dashboard_permission_changed 時呼叫者重新讀取列表。 */
  onFailed(code: string): void;
}

export function PermissionSelect({ chat, title, client, onChanged, onFailed }: PermissionSelectProps) {
  const text = useText();
  const [preview, setPreview] = useState<DashboardPermissionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (preview) confirmRef.current?.focus();
  }, [preview]);

  const close = (): void => {
    setPreview(null);
    selectRef.current?.focus();
  };

  const request = async (level: DashboardPermissionLevel): Promise<void> => {
    if (level === chat.level || busy) return;
    setBusy(true);
    try {
      setPreview(await client.previewPermission({ chatType: chat.chatType, chatId: chat.chatId, level }));
    } catch (err) {
      onFailed(err instanceof DashboardIpcError ? err.code : 'dashboard_read_failed');
    } finally {
      setBusy(false);
    }
  };

  const apply = async (): Promise<void> => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      onChanged(await client.applyPermission({ chatType: preview.chatType, chatId: preview.chatId, from: preview.from, to: preview.to }));
    } catch (err) {
      onFailed(err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed');
    } finally {
      setBusy(false);
      close();
    }
  };

  const levelLabel = (level: DashboardPermissionLevel): string => text(PERMISSION_LEVEL_TEXT[level]);
  const titleId = `permission-confirm-${chat.chatType}-${chat.chatId}`;

  return <>
    <label className="dashboard-permission">
      <span className="sr-only">{text('dashboard.permissionOf', { arg0: title })}</span>
      <select ref={selectRef} value={chat.level} disabled={busy}
        onChange={(event) => { void request(event.target.value as DashboardPermissionLevel); }}>
        {PERMISSION_LEVEL_OPTIONS.map((level) => <option key={level} value={level}>
          {level === chat.level && chat.levelIsDefault ? text('dashboard.levelDefault', { arg0: levelLabel(level) }) : levelLabel(level)}
        </option>)}
      </select>
    </label>
    {preview && <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}
        onKeyDown={(event) => { if (event.key === 'Escape' && !busy) close(); }}>
        <h2 id={titleId}>{text('dashboard.permissionConfirmTitle')}</h2>
        <p>{text('dashboard.permissionConfirmBody', { arg0: title, arg1: levelLabel(preview.from), arg2: levelLabel(preview.to) })}</p>
        <p className="dashboard-permission-effect">{text(PERMISSION_EFFECT_TEXT[preview.to])}</p>
        <div className="button-row dashboard-dialog-buttons">
          <button type="button" onClick={close} disabled={busy}>{text('dashboard.cancel')}</button>
          <button type="button" ref={confirmRef} className="primary" onClick={() => { void apply(); }} disabled={busy}>{text('dashboard.confirm')}</button>
        </div>
      </div>
    </div>}
  </>;
}
