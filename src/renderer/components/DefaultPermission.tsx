// 預設權限等級（F5〈權限等級〉、F6〈形式〉，2026-12-09 使用者決定）：「權限」頁最上方的固定欄，標題「訊息權限」。
// 沒有個別設定的聊天室都使用這個等級。改變不會直接生效：先向 main 要預覽，確認視窗列出從哪一級改成哪一級、
// 會一起改變的聊天室數與新等級的效果，按「確認」才寫入（F6〈變更確認〉）。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DashboardDefaultPermissionPreview, DashboardPermissionLevel } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import type { DashboardClient } from '../api.js';
import { DashboardIpcError } from '../api.js';
import { PERMISSION_EFFECT_TEXT, PERMISSION_LEVEL_OPTIONS, PERMISSION_LEVEL_TEXT } from './dashboard-model.js';

export interface DefaultPermissionProps {
  /** 目前的預設等級；還沒讀到時為 null（選單停用）。 */
  level: DashboardPermissionLevel | null;
  client: DashboardClient;
  /** 已寫入（回傳 main 讀回的等級）。呼叫者重新讀取聊天室列表。 */
  onChanged(level: DashboardPermissionLevel): void;
  onFailed(code: string): void;
  /** 和預設權限同一行、放在右側的內容（權限頁的聊天室名稱篩選，2026-12-09 使用者要求）。 */
  children?: ReactNode;
  /** 下一行的內容（F9 接聽權限預設值）。 */
  below?: ReactNode;
}

export function DefaultPermission({ level, client, onChanged, onFailed, children, below }: DefaultPermissionProps) {
  const text = useText();
  const [preview, setPreview] = useState<DashboardDefaultPermissionPreview | null>(null);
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

  const request = async (next: DashboardPermissionLevel): Promise<void> => {
    if (next === level || busy) return;
    setBusy(true);
    try {
      setPreview(await client.previewDefaultPermission(next));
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
      onChanged(await client.applyDefaultPermission({ from: preview.from, to: preview.to }));
    } catch (err) {
      onFailed(err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed');
    } finally {
      setBusy(false);
      close();
    }
  };

  const levelLabel = (value: DashboardPermissionLevel): string => text(PERMISSION_LEVEL_TEXT[value]);

  return <section className="panel permissions-default" aria-label={text('dashboard.defaultPermission')}>
    <div className="permissions-default-row">
      <label className="permissions-default-label">
        <strong>{text('dashboard.defaultPermission')}</strong>
        <select ref={selectRef} value={level ?? ''} disabled={busy || level === null}
          onChange={(event) => { void request(event.target.value as DashboardPermissionLevel); }}>
          {level === null && <option value="" />}
          {PERMISSION_LEVEL_OPTIONS.map((value) => <option key={value} value={value}>{levelLabel(value)}</option>)}
        </select>
      </label>
      {children}
    </div>
    {below && <div className="permissions-default-row">{below}</div>}
    {preview && <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="default-permission-confirm"
        onKeyDown={(event) => { if (event.key === 'Escape' && !busy) close(); }}>
        <h2 id="default-permission-confirm">{text('dashboard.defaultPermissionConfirmTitle')}</h2>
        <p>{text('dashboard.defaultPermissionConfirmBody', { arg0: levelLabel(preview.from), arg1: levelLabel(preview.to),
          arg2: String(preview.affected) })}</p>
        <p className="dashboard-permission-effect">{text(PERMISSION_EFFECT_TEXT[preview.to])}</p>
        <div className="button-row dashboard-dialog-buttons">
          <button type="button" onClick={close} disabled={busy}>{text('dashboard.cancel')}</button>
          <button type="button" ref={confirmRef} className="primary" onClick={() => { void apply(); }} disabled={busy}>{text('dashboard.confirm')}</button>
        </div>
      </div>
    </div>}
  </section>;
}
