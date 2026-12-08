import { useEffect } from 'react';
import { useText } from '../shared/i18n/useText.js';
import { Conversations } from './components/viewer/Conversations.js';

// 外框 class（app-shell、main-region）沿用 LINEJS App.tsx，讓照搬的 styles.css 版面成立。
export function App() {
  const text = useText();
  useEffect(() => {
    document.title = text('app.name');
  }, [text]);
  return <div className="app-shell">
    <main className="main-region">
      <Conversations />
    </main>
  </div>;
}
