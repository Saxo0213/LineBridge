// T4.2 儀表板頁：總覽卡片與聊天室列表。資料由 main 經 IPC 提供；收到事件時重新讀取：
// - syncRoundComplete（訊息或未讀數有變動的一輪結束）→ 重新讀取聊天室列表，未讀數即時更新。
// - pendingSendCreated／pendingSendResolved → 重新讀取待核准清單（視窗開啟前就在等的項目也算進去）。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashboardChat, DashboardPendingSend } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { ChatList } from './ChatList.js';
import { replaceChat, totalUnread } from './dashboard-model.js';
import { Overview } from './Overview.js';

export function Dashboard() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [chats, setChats] = useState<DashboardChat[]>([]);
  const [pending, setPending] = useState<DashboardPendingSend[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadChats = useCallback(() => {
    client.listChats().then(setChats, () => setError('dashboard.loadFailed'));
  }, [client]);

  useEffect(loadChats, [loadChats, events.lastRoundAt]);
  useEffect(() => {
    client.listPending().then(setPending, () => setError('dashboard.loadFailed'));
  }, [client, events.pending]);

  const onFailed = useCallback((code: string) => {
    setError(code === 'dashboard_permission_changed' ? 'dashboard.permissionChanged' : 'dashboard.permissionFailed');
    loadChats();
  }, [loadChats]);

  return <section className="dashboard-page" aria-label={text('nav.dashboard')}>
    {error && <div className="error-banner" role="alert">
      {error === 'dashboard.permissionChanged' ? text('dashboard.permissionChanged')
        : error === 'dashboard.permissionFailed' ? text('dashboard.permissionFailed') : text('dashboard.loadFailed')}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    <Overview unread={totalUnread(chats)} pending={pending.length} />
    <ChatList chats={chats} client={client} onChanged={(updated) => { setError(null); setChats((current) => replaceChat(current, updated)); }}
      onFailed={onFailed} />
  </section>;
}
