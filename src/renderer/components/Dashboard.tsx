// T4.2、T4.3 儀表板頁：全域停送開關、總覽卡片、同步狀態、聊天室列表、送出紀錄。資料由 main 經 IPC 提供；收到事件時更新：
// - syncRoundComplete（訊息或未讀數有變動的一輪結束）→ 重新讀取聊天室列表，未讀數即時更新。
// - pendingSendCreated／pendingSendResolved → 重新讀取待核准清單（視窗開啟前就在等的項目也算進去）。
// - syncStatus／syncPolled／syncProgress → 同步狀態（useDashboardEvents 直接更新，不必重新讀取）。
// - sendLogAppended → 重新讀取送出紀錄。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashboardChat, DashboardPendingSend, DashboardSendLogEntry } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { ChatList } from './ChatList.js';
import { DataManagement } from './DataManagement.js';
import { replaceChat, totalUnread } from './dashboard-model.js';
import { Overview } from './Overview.js';
import { SendLog } from './SendLog.js';
import { SendStopSwitch } from './SendStopSwitch.js';
import { SyncStatus } from './SyncStatus.js';

type DashboardError = 'dashboard.loadFailed' | 'dashboard.permissionChanged' | 'dashboard.permissionFailed' | 'dashboard.sendStopFailed';

export function Dashboard() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [chats, setChats] = useState<DashboardChat[]>([]);
  const [pending, setPending] = useState<DashboardPendingSend[]>([]);
  const [sendLog, setSendLog] = useState<DashboardSendLogEntry[]>([]);
  const [error, setError] = useState<DashboardError | null>(null);

  const loadChats = useCallback(() => {
    client.listChats().then(setChats, () => setError('dashboard.loadFailed'));
  }, [client]);

  useEffect(loadChats, [loadChats, events.lastRoundAt]);
  useEffect(() => {
    client.listPending().then(setPending, () => setError('dashboard.loadFailed'));
  }, [client, events.pending]);
  useEffect(() => {
    client.listSendLog().then(setSendLog, () => setError('dashboard.loadFailed'));
  }, [client, events.sendLogVersion]);

  const onFailed = useCallback((code: string) => {
    setError(code === 'dashboard_permission_changed' ? 'dashboard.permissionChanged' : 'dashboard.permissionFailed');
    loadChats();
  }, [loadChats]);
  const onSendStopFailed = useCallback(() => setError('dashboard.sendStopFailed'), []);

  return <section className="dashboard-page" aria-label={text('nav.dashboard')}>
    {error && <div className="error-banner" role="alert">
      {text(error)}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    <SendStopSwitch client={client} onFailed={onSendStopFailed} />
    <Overview unread={totalUnread(chats)} pending={pending.length} />
    <SyncStatus sync={events.sync} />
    <ChatList chats={chats} client={client} onChanged={(updated) => { setError(null); setChats((current) => replaceChat(current, updated)); }}
      onFailed={onFailed} />
    <SendLog entries={sendLog} />
    <DataManagement />
  </section>;
}
