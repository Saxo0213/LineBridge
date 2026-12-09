// F9〈權限〉「可接聽」開關（權限頁每一列）。勾選不會直接生效：先向 main 要預覽，確認視窗列出「關 → 開」與效果，按「確認」才寫入。
// 勾選框的值一律取自 main 回傳的清單。
import { useState } from 'react';
import type { CallAnswerPreview } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, type AgentClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export interface CallAnswerSwitchProps {
  chatType: string;
  chatId: string;
  title: string;
  on: boolean;
  client: AgentClient;
  onChanged(): void;
  onFailed(code: string): void;
}

export function CallAnswerSwitch({ chatType, chatId, title, on, client, onChanged, onFailed }: CallAnswerSwitchProps) {
  const text = useText();
  const [preview, setPreview] = useState<CallAnswerPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const codeOf = (err: unknown, fallback: string): string => err instanceof DashboardIpcError ? err.code : fallback;

  const request = (): void => {
    if (busy) return;
    setBusy(true);
    client.previewCallAnswer({ chatType, chatId, on: !on }).then(setPreview, (err: unknown) => onFailed(codeOf(err, 'dashboard_read_failed')))
      .finally(() => setBusy(false));
  };
  const apply = (): void => {
    if (!preview || busy) return;
    setBusy(true);
    client.applyCallAnswer({ chatType, chatId, on: preview.to }).then(() => onChanged(),
      (err: unknown) => onFailed(codeOf(err, 'dashboard_write_failed'))).finally(() => { setBusy(false); setPreview(null); });
  };
  const state = (value: boolean): string => text(value ? 'agent.on' : 'agent.off');

  return <>
    <label className="dashboard-call-answer">
      <span className="sr-only">{text('call.answerOf', { arg0: title })}</span>
      <input type="checkbox" checked={on} disabled={busy} onChange={request} />
    </label>
    {preview && <ConfirmDialog title={text('call.answerConfirmTitle')} busy={busy} onConfirm={apply} onCancel={() => setPreview(null)}>
      <p>{text('call.answerConfirmBody', { arg0: title, arg1: state(preview.from), arg2: state(preview.to) })}</p>
      <p className="dashboard-permission-effect">{text(preview.to ? 'call.answerOnEffect' : 'call.answerOffEffect')}</p>
    </ConfirmDialog>}
  </>;
}
