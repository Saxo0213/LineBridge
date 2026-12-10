// F9〈權限〉接聽權限預設值：「權限」頁固定欄「訊息權限」下面一行。沒有個別設定的聊天室都用這個值。
// 改變不會直接生效：先向 main 要預覽，確認視窗列出從哪個改成哪個、會一起改變的聊天室數與效果，按「確認」才寫入。
import { useState } from 'react';
import type { CallAnswerDefaultPreview } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, type AgentClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export interface DefaultCallAnswerProps {
  /** 目前的預設值；還沒讀到時為 null（選單停用）。 */
  on: boolean | null;
  client: AgentClient;
  onChanged(): void;
  onFailed(code: string): void;
}

export function DefaultCallAnswer({ on, client, onChanged, onFailed }: DefaultCallAnswerProps) {
  const text = useText();
  const [preview, setPreview] = useState<CallAnswerDefaultPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const codeOf = (err: unknown, fallback: string): string => err instanceof DashboardIpcError ? err.code : fallback;
  const label = (value: boolean): string => text(value ? 'call.answerAllow' : 'call.answerDeny');

  const request = (next: boolean): void => {
    if (busy || next === on) return;
    setBusy(true);
    client.previewDefaultCallAnswer(next).then(setPreview, (err: unknown) => onFailed(codeOf(err, 'dashboard_read_failed')))
      .finally(() => setBusy(false));
  };
  const apply = (): void => {
    if (!preview || busy) return;
    setBusy(true);
    client.applyDefaultCallAnswer({ from: preview.from, to: preview.to }).then(() => onChanged(),
      (err: unknown) => onFailed(codeOf(err, 'dashboard_write_failed'))).finally(() => { setBusy(false); setPreview(null); });
  };

  return <>
    <label className="permissions-default-label">
      <strong>{text('call.defaultAnswer')}</strong>
      <select value={on === null ? '' : on ? 'on' : 'off'} disabled={busy || on === null} onChange={(event) => request(event.target.value === 'on')}>
        {on === null && <option value="" />}
        <option value="on">{label(true)}</option>
        <option value="off">{label(false)}</option>
      </select>
    </label>
    {preview && <ConfirmDialog title={text('call.defaultAnswerConfirmTitle')} busy={busy} onConfirm={apply} onCancel={() => setPreview(null)}>
      <p>{text('call.defaultAnswerConfirmBody', { arg0: label(preview.from), arg1: label(preview.to), arg2: String(preview.affected) })}</p>
      <p className="dashboard-permission-effect">{text(preview.to ? 'call.answerOnEffect' : 'call.answerOffEffect')}</p>
    </ConfirmDialog>}
  </>;
}
