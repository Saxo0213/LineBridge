// T4.2 權限下拉選單（F5、F6〈變更確認〉）。選了新的選項不會直接生效：
// 先向 main 要預覽，跳出確認視窗列出「從哪一級改成哪一級」與新等級的效果，按「確認」才執行；
// 按「取消」、Esc 或點視窗外面都不變更，選單維持原本的值（選單的值一律取自 main 回傳的狀態）。
// 第一個選項是「預設等級（預設）」：選它會移除這個聊天室的個別設定，改回跟著預設權限（2026-12-09 使用者決定）；
// 其他四個選項是個別設定，預設權限改變時不受影響。
import { useEffect, useRef, useState } from 'react';
import type { DashboardChat, DashboardPermissionChoice, DashboardPermissionLevel, DashboardPermissionPreview } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import type { DashboardClient } from '../api.js';
import { DashboardIpcError } from '../api.js';
import { PERMISSION_EFFECT_TEXT, PERMISSION_LEVEL_OPTIONS, PERMISSION_LEVEL_TEXT } from './dashboard-model.js';

const DEFAULT_CHOICE = 'default';

export interface PermissionSelectProps {
  chat: DashboardChat;
  /** 畫面上顯示的聊天室名稱（沒有名稱時已換成預設名稱）。 */
  title: string;
  /** 目前的預設權限等級（「預設」選項顯示的等級）。 */
  defaultLevel: DashboardPermissionLevel;
  client: DashboardClient;
  /** 權限已變更（回傳 main 的那一列）。 */
  onChanged(updated: DashboardChat): void;
  /** 變更失敗：dashboard_permission_changed 時呼叫者重新讀取列表。 */
  onFailed(code: string): void;
}

export function PermissionSelect({ chat, title, defaultLevel, client, onChanged, onFailed }: PermissionSelectProps) {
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

  const current: DashboardPermissionChoice = chat.levelIsDefault ? DEFAULT_CHOICE : chat.level;

  const request = async (choice: DashboardPermissionChoice): Promise<void> => {
    if (choice === current || busy) return;
    setBusy(true);
    try {
      setPreview(await client.previewPermission({ chatType: chat.chatType, chatId: chat.chatId, level: choice }));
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
      onChanged(await client.applyPermission({ chatType: preview.chatType, chatId: preview.chatId, from: preview.from,
        fromDefault: preview.fromDefault, to: preview.to, toDefault: preview.toDefault }));
    } catch (err) {
      onFailed(err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed');
    } finally {
      setBusy(false);
      close();
    }
  };

  const levelLabel = (level: DashboardPermissionLevel): string => text(PERMISSION_LEVEL_TEXT[level]);
  const stateLabel = (level: DashboardPermissionLevel, isDefault: boolean): string =>
    isDefault ? text('dashboard.levelDefault', { arg0: levelLabel(level) }) : levelLabel(level);
  const titleId = `permission-confirm-${chat.chatType}-${chat.chatId}`;

  return <>
    <label className="dashboard-permission">
      <span className="sr-only">{text('dashboard.permissionOf', { arg0: title })}</span>
      <select ref={selectRef} value={current} disabled={busy}
        onChange={(event) => { void request(event.target.value as DashboardPermissionChoice); }}>
        <option value={DEFAULT_CHOICE}>{stateLabel(defaultLevel, true)}</option>
        {PERMISSION_LEVEL_OPTIONS.map((level) => <option key={level} value={level}>{levelLabel(level)}</option>)}
      </select>
    </label>
    {preview && <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}
        onKeyDown={(event) => { if (event.key === 'Escape' && !busy) close(); }}>
        <h2 id={titleId}>{text('dashboard.permissionConfirmTitle')}</h2>
        <p>{text('dashboard.permissionConfirmBody', { arg0: title, arg1: stateLabel(preview.from, preview.fromDefault),
          arg2: stateLabel(preview.to, preview.toDefault) })}</p>
        <p className="dashboard-permission-effect">{text(PERMISSION_EFFECT_TEXT[preview.to])}</p>
        <div className="button-row dashboard-dialog-buttons">
          <button type="button" onClick={close} disabled={busy}>{text('dashboard.cancel')}</button>
          <button type="button" ref={confirmRef} className="primary" onClick={() => { void apply(); }} disabled={busy}>{text('dashboard.confirm')}</button>
        </div>
      </div>
    </div>}
  </>;
}
