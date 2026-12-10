// F9〈權限〉每個聊天室的接聽權限（權限頁每一列）：預設／可接聽／不可接聽。選了不會直接生效：先向 main 要預覽，
// 確認視窗列出「從哪個改成哪個」與效果，按「確認」才寫入。選單的值一律取自 main 回傳的清單。
import { useState } from 'react';
import type { CallAnswerPreview } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, type AgentClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export interface CallAnswerSwitchProps {
  chatType: string;
  chatId: string;
  title: string;
  /** 個別設定；null 用預設。 */
  setting: boolean | null;
  defaultOn: boolean;
  client: AgentClient;
  onChanged(): void;
  onFailed(code: string): void;
}

type Choice = 'default' | 'on' | 'off';
const choiceOf = (value: boolean | null): Choice => (value === null ? 'default' : value ? 'on' : 'off');
const valueOf = (choice: Choice): boolean | null => (choice === 'default' ? null : choice === 'on');

export function CallAnswerSwitch({ chatType, chatId, title, setting, defaultOn, client, onChanged, onFailed }: CallAnswerSwitchProps) {
  const text = useText();
  const [preview, setPreview] = useState<CallAnswerPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const codeOf = (err: unknown, fallback: string): string => err instanceof DashboardIpcError ? err.code : fallback;
  const answerLabel = (on: boolean): string => text(on ? 'call.answerAllow' : 'call.answerDeny');
  const stateLabel = (value: boolean | null, defaultValue: boolean): string =>
    value === null ? text('dashboard.levelDefault', { arg0: answerLabel(defaultValue) }) : answerLabel(value);

  const request = (choice: Choice): void => {
    const on = valueOf(choice);
    if (busy || on === setting) return;
    setBusy(true);
    client.previewCallAnswer({ chatType, chatId, on }).then(setPreview, (err: unknown) => onFailed(codeOf(err, 'dashboard_read_failed')))
      .finally(() => setBusy(false));
  };
  const apply = (): void => {
    if (!preview || busy) return;
    setBusy(true);
    client.applyCallAnswer({ chatType, chatId, from: preview.from, to: preview.to }).then(() => onChanged(),
      (err: unknown) => onFailed(codeOf(err, 'dashboard_write_failed'))).finally(() => { setBusy(false); setPreview(null); });
  };
  const effectiveTo = preview ? preview.to ?? preview.defaultOn : false;

  return <>
    <label className="dashboard-call-answer">
      <span className="sr-only">{text('call.answerOf', { arg0: title })}</span>
      <select value={choiceOf(setting)} disabled={busy} onChange={(event) => request(event.target.value as Choice)}>
        <option value="default">{stateLabel(null, defaultOn)}</option>
        <option value="on">{answerLabel(true)}</option>
        <option value="off">{answerLabel(false)}</option>
      </select>
    </label>
    {preview && <ConfirmDialog title={text('call.answerConfirmTitle')} busy={busy} onConfirm={apply} onCancel={() => setPreview(null)}>
      <p>{text('call.answerConfirmBody', { arg0: title, arg1: stateLabel(preview.from, preview.defaultOn),
        arg2: stateLabel(preview.to, preview.defaultOn) })}</p>
      <p className="dashboard-permission-effect">{text(effectiveTo ? 'call.answerOnEffect' : 'call.answerOffEffect')}</p>
    </ConfirmDialog>}
  </>;
}
