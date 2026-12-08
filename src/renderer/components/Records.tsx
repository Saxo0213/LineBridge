// 「紀錄」頁（F6〈形式〉，2026-12-09 從儀表板移出）：最近 50 筆送出紀錄（send_log）。
// 收到 sendLogAppended 時重新讀取。
import { useEffect, useMemo, useState } from 'react';
import type { DashboardSendLogEntry } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { SendLog } from './SendLog.js';

export function Records() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [sendLog, setSendLog] = useState<DashboardSendLogEntry[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    client.listSendLog().then((value) => { setFailed(false); setSendLog(value); }, () => setFailed(true));
  }, [client, events.sendLogVersion]);

  return <section className="dashboard-page" aria-label={text('nav.records')}>
    {failed && <div className="error-banner" role="alert">
      {text('dashboard.loadFailed')}
      <button type="button" onClick={() => setFailed(false)}>{text('dashboard.close')}</button>
    </div>}
    <SendLog entries={sendLog} />
  </section>;
}
