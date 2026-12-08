// 「權限」頁（F6〈形式〉，2026-12-09 從儀表板移出）：聊天室列表與 F5 權限下拉選單。
// 讀取與更新的時機同儀表板：有資料變動的一輪結束、或初次匯入完成進入監控時，重新讀取聊天室列表。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashboardChat } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { ChatList } from './ChatList.js';
import { chatListRefreshKey, replaceChat } from './dashboard-model.js';

type PermissionsError = 'dashboard.loadFailed' | 'dashboard.permissionChanged' | 'dashboard.permissionFailed';

export function Permissions() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [chats, setChats] = useState<DashboardChat[]>([]);
  const [error, setError] = useState<PermissionsError | null>(null);

  const loadChats = useCallback(() => {
    client.listChats().then(setChats, () => setError('dashboard.loadFailed'));
  }, [client]);
  const syncRefreshKey = chatListRefreshKey(events.sync);
  useEffect(loadChats, [loadChats, events.lastRoundAt, syncRefreshKey]);

  const onFailed = useCallback((code: string) => {
    setError(code === 'dashboard_permission_changed' ? 'dashboard.permissionChanged' : 'dashboard.permissionFailed');
    loadChats();
  }, [loadChats]);

  return <section className="dashboard-page" aria-label={text('nav.permissions')}>
    {error && <div className="error-banner" role="alert">
      {text(error)}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    <ChatList chats={chats} client={client} onChanged={(updated) => { setError(null); setChats((current) => replaceChat(current, updated)); }}
      onFailed={onFailed} />
  </section>;
}
