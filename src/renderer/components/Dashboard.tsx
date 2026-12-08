// T4.2～T4.5 儀表板頁：新版提示（T8.3）、全域停送開關、總覽卡片、待確認送出卡片、同步狀態、聊天室列表、送出紀錄、資料管理。資料由 main 經 IPC 提供；收到事件時更新：
// - syncRoundComplete（訊息或未讀數有變動的一輪結束）→ 重新讀取聊天室列表，未讀數即時更新。
//   同步狀態變成 monitoring 或匯入進度到 complete 時也重新讀取（初次匯入完成後沒有資料變動時不會有 syncRoundComplete）。
// - pendingSendCreated／pendingSendResolved → 重新讀取待核准清單（視窗開啟前就在等的項目也算進去）；核准或拒絕之後也重新讀取。
// - syncStatus／syncPolled／syncProgress → 同步狀態（useDashboardEvents 直接更新，不必重新讀取）。
// - sendLogAppended → 重新讀取送出紀錄。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardChat, DashboardPendingSend, DashboardSendLogEntry } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { ChatList } from './ChatList.js';
import { DataManagement } from './DataManagement.js';
import { LanguageSetting } from './LanguageSetting.js';
import { chatListRefreshKey, replaceChat, totalUnread } from './dashboard-model.js';
import { Overview } from './Overview.js';
import { PendingSends } from './PendingSendCard.js';
import { SendLog } from './SendLog.js';
import { SendStopSwitch } from './SendStopSwitch.js';
import { SyncStatus } from './SyncStatus.js';
import { UpdateNotice } from './UpdateNotice.js';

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

  // 有資料變動的一輪結束、或初次匯入完成進入監控時（M4 里程碑審查 P2），重新讀取聊天室列表。
  const syncRefreshKey = chatListRefreshKey(events.sync);
  useEffect(loadChats, [loadChats, events.lastRoundAt, syncRefreshKey]);
  // 待核准清單會連續重新讀取（事件、核准或拒絕之後）：只套用最後一次讀取的結果，較早送出的讀取晚回來時不覆蓋。
  const pendingRequest = useRef(0);
  const loadPending = useCallback(() => {
    const request = ++pendingRequest.current;
    client.listPending().then((value) => { if (request === pendingRequest.current) setPending(value); },
      () => { if (request === pendingRequest.current) setError('dashboard.loadFailed'); });
  }, [client]);
  useEffect(loadPending, [loadPending, events.pending]);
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
    <UpdateNotice />
    <SendStopSwitch client={client} onFailed={onSendStopFailed} />
    <Overview unread={totalUnread(chats)} pending={pending.length} />
    <PendingSends pending={pending} chats={chats} client={client} onDecided={loadPending} />
    <SyncStatus sync={events.sync} />
    <ChatList chats={chats} client={client} onChanged={(updated) => { setError(null); setChats((current) => replaceChat(current, updated)); }}
      onFailed={onFailed} />
    <SendLog entries={sendLog} />
    <DataManagement />
    <LanguageSetting />
  </section>;
}
