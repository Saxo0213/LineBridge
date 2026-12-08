// T4.3 全域停送開關（F5、F6〈畫面區塊〉）：打開後所有聊天室都停止代傳。
// F6〈變更確認〉的例外（使用者決定）：緊急停止要立即生效，按下就寫入，不跳確認視窗。
// 畫面只顯示 main 寫入後讀回的值；寫入失敗時保留原本的值並顯示錯誤。
import { useEffect, useState } from 'react';
import { useText } from '../../shared/i18n/useText.js';
import type { DashboardClient } from '../api.js';

export function SendStopSwitch({ client, onFailed }: { client: DashboardClient; onFailed(): void }) {
  const text = useText();
  const [stopped, setStopped] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    client.getSendStopped().then((value) => { if (active) setStopped(value); }, () => { if (active) onFailed(); });
    return () => { active = false; };
  }, [client, onFailed]);

  const toggle = (): void => {
    if (stopped === null || busy) return;
    setBusy(true);
    client.setSendStopped(!stopped).then(setStopped, onFailed).finally(() => setBusy(false));
  };

  return <section className={`panel dashboard-send-stop${stopped ? ' dashboard-send-stop-on' : ''}`} aria-label={text('dashboard.sendStop')}>
    <div className="dashboard-send-stop-state" role="status">
      <strong>{text('dashboard.sendStop')}</strong>
      <span>{stopped === null ? text('dashboard.syncUnknown') : stopped ? text('dashboard.sendStopOn') : text('dashboard.sendStopOff')}</span>
    </div>
    <button type="button" className={stopped ? 'dashboard-stop-button' : 'dashboard-stop-button dashboard-stop-button-danger'} disabled={stopped === null || busy} aria-pressed={stopped ?? false}
      onClick={toggle}>
      {stopped ? text('dashboard.sendStopTurnOff') : text('dashboard.sendStopTurnOn')}
    </button>
  </section>;
}
