// 「權限」頁（F6〈形式〉，2026-12-09 從儀表板移出）：最上方固定的預設權限欄，下面是聊天室列表與 F5 權限下拉選單。
// 讀取聊天室的時機同儀表板：有資料變動的一輪結束、或初次匯入完成進入監控時重新讀取；預設權限改變後也重新讀取。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashboardChat, DashboardPermissionLevel } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { agentClient, dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { ChatList } from './ChatList.js';
import { DefaultPermission } from './DefaultPermission.js';
import { chatKey, chatListRefreshKey, filterChatsByName, replaceChat } from './dashboard-model.js';

type PermissionsError = 'dashboard.loadFailed' | 'dashboard.permissionChanged' | 'dashboard.permissionFailed';

export function Permissions() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [chats, setChats] = useState<DashboardChat[]>([]);
  const [defaultLevel, setDefaultLevel] = useState<DashboardPermissionLevel | null>(null);
  const [error, setError] = useState<PermissionsError | null>(null);
  // 名稱篩選（2026-12-09）：只篩畫面，不改資料，所以沒有確認步驟。
  const [query, setQuery] = useState('');
  const visibleChats = useMemo(() => filterChatsByName(chats, query), [chats, query]);

  const loadChats = useCallback(() => {
    client.listChats().then(setChats, () => setError('dashboard.loadFailed'));
  }, [client]);
  const loadDefault = useCallback(() => {
    client.getDefaultPermission().then(setDefaultLevel, () => setError('dashboard.loadFailed'));
  }, [client]);
  // F9「可接聽」欄。
  const agent = useMemo(agentClient, []);
  const [answerKeys, setAnswerKeys] = useState<ReadonlySet<string>>(new Set());
  const [answerError, setAnswerError] = useState<string | null>(null);
  const loadAnswer = useCallback(() => {
    agent.listCallAnswer().then((keys) => setAnswerKeys(new Set(keys.map(chatKey))), () => setError('dashboard.loadFailed'));
  }, [agent]);
  useEffect(loadAnswer, [loadAnswer]);
  const callAnswer = useMemo(() => ({ keys: answerKeys, client: agent,
    onChanged: () => { setAnswerError(null); loadAnswer(); },
    onFailed: (code: string) => { setAnswerError(code); loadAnswer(); } }), [agent, answerKeys, loadAnswer]);
  const syncRefreshKey = chatListRefreshKey(events.sync);
  useEffect(loadChats, [loadChats, events.lastRoundAt, syncRefreshKey]);
  useEffect(loadDefault, [loadDefault]);

  const onFailed = useCallback((code: string) => {
    setError(code === 'dashboard_permission_changed' ? 'dashboard.permissionChanged' : 'dashboard.permissionFailed');
    loadDefault();
    loadChats();
  }, [loadChats, loadDefault]);

  return <section className="dashboard-page permissions-page" aria-label={text('nav.permissions')}>
    <div className="permissions-sticky">
      {error && <div className="error-banner" role="alert">
        {text(error)}
        <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
      </div>}
      {answerError && <div className="error-banner" role="alert">
        {text('call.answerFailed', { arg0: answerError })}
        <button type="button" onClick={() => setAnswerError(null)}>{text('dashboard.close')}</button>
      </div>}
      <DefaultPermission level={defaultLevel} client={client} onFailed={onFailed}
        onChanged={(level) => { setError(null); setDefaultLevel(level); loadChats(); }}>
        <label className="permissions-default-label permissions-filter">{text('dashboard.chatFilter')}
          <input type="search" value={query} maxLength={200} placeholder={text('dashboard.chatFilterPlaceholder')}
            onChange={(event) => setQuery(event.target.value)} /></label>
      </DefaultPermission>
    </div>
    {defaultLevel !== null && <ChatList chats={visibleChats} filtered={query.trim().length > 0} client={client}
      onChanged={(updated) => { setError(null); setChats((current) => replaceChat(current, updated)); }} onFailed={onFailed}
      callAnswer={callAnswer} />}
  </section>;
}
