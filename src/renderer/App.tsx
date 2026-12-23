import { useEffect, useState } from 'react';
import { useText } from '../shared/i18n/useText.js';
import { AgentSettings } from './components/AgentSettings.js';
import { Dashboard } from './components/Dashboard.js';
import { Permissions } from './components/Permissions.js';
import { Records } from './components/Records.js';
import { Settings } from './components/Settings.js';
import { Conversations } from './components/viewer/Conversations.js';

type Page = 'dashboard' | 'permissions' | 'records' | 'messages' | 'agent' | 'settings';

// 外框 class（app-shell、app-body、sidebar、nav-item、main-region）沿用 LINEJS App.tsx，讓照搬的 styles.css 版面成立。
// 左側六頁：狀態（F6）、權限（F6 聊天室列表，F5 權限下拉選單）、紀錄（F6 送出紀錄）、訊息檢視器（F8）、通訊、設定（F7 介面語言）。
const PAGES = {
  dashboard: Dashboard,
  permissions: Permissions,
  records: Records,
  messages: Conversations,
  agent: AgentSettings,
  settings: Settings,
} as const;
export function App() {
  const text = useText();
  const [page, setPage] = useState<Page>('dashboard');
  useEffect(() => {
    document.title = text('app.name');
  }, [text]);
  const CurrentPage = PAGES[page];
  const nav = (id: Page, label: string) => <button type="button" className={`nav-item${page === id ? ' selected' : ''}`}
    aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><span className="nav-short">{label}</span></button>;
  return <div className="app-shell">
    <div className="app-body">
      <aside className="sidebar" aria-label={text('nav.main')}>
        <nav aria-label={text('nav.main')}>
          {nav('dashboard', text('nav.dashboard'))}
          {nav('permissions', text('nav.permissions'))}
          {nav('records', text('nav.records'))}
          {nav('messages', text('nav.messages'))}
          {nav('agent', text('nav.agent'))}
          {nav('settings', text('nav.settings'))}
        </nav>
      </aside>
      <main className="main-region">
        <CurrentPage />
      </main>
    </div>
  </div>;
}
