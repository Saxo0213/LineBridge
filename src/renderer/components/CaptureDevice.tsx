// F9〈設定〉媒體裝置 A：從系統播放裝置清單選一個，確認視窗列出前後的名稱，按「確認」才寫入；「測試」錄 3 秒顯示峰值。
// 錄到的聲音只在 LineMedia.exe 的記憶體裡算峰值，不傳到畫面、不存。
import { useCallback, useEffect, useState } from 'react';
import { SYSTEM_DEFAULT_CAPTURE_DEVICE, type CaptureDeviceList } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, type AgentClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export function CaptureDevice({ client }: { client: AgentClient }) {
  const text = useText();
  const [list, setList] = useState<CaptureDeviceList | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const codeOf = (err: unknown, fallback: string): string => err instanceof DashboardIpcError ? (typeof err.cause === 'string' ? err.cause : err.code) : fallback;

  const load = useCallback(() => {
    client.listCaptureDevices().then(setList, (err: unknown) => setMessage({ error: true, text: text('agent.failed', { arg0: codeOf(err, 'dashboard_read_failed') }) }));
  }, [client, text]);
  useEffect(load, [load]);

  const nameOf = (id: string | null): string => {
    if (id === null) return text('media.none');
    if (id === SYSTEM_DEFAULT_CAPTURE_DEVICE) return text('media.systemDefault');
    const device = list?.devices.find((item) => item.id === id);
    return device ? device.name : text('media.missing');
  };
  const apply = (): void => {
    if (!list || pending === null || busy) return;
    setBusy(true);
    setMessage(null);
    client.applyCaptureDevice({ from: list.selected, to: pending }).then(setList,
      (err: unknown) => setMessage({ error: true, text: text('agent.failed', { arg0: codeOf(err, 'dashboard_write_failed') }) }))
      .finally(() => { setBusy(false); setPending(null); });
  };
  const test = (): void => {
    if (!list?.selected || busy) return;
    setBusy(true);
    setMessage({ error: false, text: text('media.testing') });
    client.testCaptureDevice(list.selected).then((result) => {
      if (!result.ok) setMessage({ error: true, text: text('agent.testFailed', { arg0: result.code }) });
      else if (result.peak === 0) setMessage({ error: true, text: text('media.testSilent') });
      else setMessage({ error: false, text: text('media.testOk', { arg0: String(Math.round(result.peak * 100)) }) });
    }, (err: unknown) => setMessage({ error: true, text: text('agent.testFailed', { arg0: codeOf(err, 'media_failed') }) }))
      .finally(() => setBusy(false));
  };

  const selectedMissing = list?.selected && list.selected !== SYSTEM_DEFAULT_CAPTURE_DEVICE
    && !list.devices.some((device) => device.id === list.selected);
  return <section className="panel">
    <h2>{text('media.title')}</h2>
    <p className="dashboard-empty">{text('media.hint')}</p>
    {message && <div className={message.error ? 'error-banner' : 'dashboard-empty'} role={message.error ? 'alert' : 'status'}>{message.text}</div>}
    <div className="agent-form">
      <label>{text('media.device')}
        <select value={list?.selected ?? ''} disabled={!list || busy} onChange={(event) => {
          if (event.target.value !== '' && event.target.value !== list?.selected) setPending(event.target.value);
        }}>
          {(!list?.selected || selectedMissing) && <option value={list?.selected ?? ''}>{nameOf(list?.selected ?? null)}</option>}
          {list && <option value={SYSTEM_DEFAULT_CAPTURE_DEVICE}>{text('media.systemDefault')}</option>}
          {list?.devices.map((device) => <option key={device.id} value={device.id}>
            {device.name}{device.isDefault ? ` ${text('media.isDefault')}` : ''}</option>)}
        </select>
      </label>
    </div>
    <div className="button-row">
      <button type="button" onClick={test} disabled={!list?.selected || busy}>{text('media.test')}</button>
    </div>
    {pending !== null && list && <ConfirmDialog title={text('media.confirmTitle')} busy={busy} onConfirm={apply} onCancel={() => setPending(null)}>
      <p>{text('media.confirmBody', { arg0: nameOf(list.selected), arg1: nameOf(pending) })}</p>
      {pending === SYSTEM_DEFAULT_CAPTURE_DEVICE && <p className="dashboard-permission-effect">{text('media.systemDefaultEffect')}</p>}
    </ConfirmDialog>}
  </section>;
}
