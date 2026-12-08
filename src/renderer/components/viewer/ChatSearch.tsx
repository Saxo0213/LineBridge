// T7.3 聊天室內搜尋（F8〈畫面〉「上方：在目前聊天室內搜尋文字」）。LINEJS 的訊息搜尋是另一頁（pages/Search.tsx，跨聊天室），
// 時間軸沒有；這是 LineBridge 新增，查詢照搬 LINEJS searchMessages（viewer:search，T7.1）。一次最多 SEARCH_LIMIT 則（LINEJS Search 頁也是 100）。
// 只讀，不改任何資料。按 Enter 或「搜尋訊息」才查詢；點結果跳到那則訊息（由呼叫端載入較舊的訊息）。
import { useEffect, useRef, useState } from 'react';
import type { ChatType } from '../../../shared/contracts/account.js';
import { VIEWER_SEARCH_TEXT_MAX, type ViewerSearchResult } from '../../../shared/ipc-contract.js';
import { useText } from '../../../shared/i18n/useText.js';
import type { ViewerClient } from '../../api.js';
import { formatMessageTime } from './message-format.js';

export const SEARCH_LIMIT = 100;

export function ChatSearch({ api, chatType, chatId, locale, onPick }: {
  api: ViewerClient;
  chatType: ChatType;
  chatId: string;
  locale: string;
  /** 點結果：呼叫端依結果的時間決定往新或往舊載入。 */
  onPick(result: ViewerSearchResult): void;
}) {
  const text = useText();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ViewerSearchResult[] | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  // 換聊天室時清除。
  useEffect(() => {
    request.current += 1;
    setQuery(''); setResults(null); setFailed(false);
  }, [chatType, chatId]);

  function search(): void {
    const value = query.trim();
    const current = ++request.current;
    if (!value) { setResults(null); setFailed(false); return; }
    api.search({ chatType, chatId, text: value, limit: SEARCH_LIMIT })
      .then((found) => { if (current === request.current) { setResults(found); setFailed(false); } })
      .catch(() => { if (current === request.current) { setResults(null); setFailed(true); } });
  }

  function clear(): void {
    request.current += 1;
    setQuery(''); setResults(null); setFailed(false);
  }

  return <div className="chat-search">
    <form className="chat-search-form" role="search" onSubmit={(event) => { event.preventDefault(); search(); }}>
      <label className="search-field"><span className="sr-only">{text('viewer.searchInChat')}</span>
        <input value={query} maxLength={VIEWER_SEARCH_TEXT_MAX} onChange={(event) => setQuery(event.target.value)} placeholder={text('viewer.searchInChat')} /></label>
      <button type="submit">{text('viewer.searchMessages')}</button>
      {(results !== null || failed) && <button type="button" onClick={clear}>{text('viewer.clearSearch')}</button>}
    </form>
    {failed && <p className="chat-search-status" role="status">{text('viewer.searchFailed')}</p>}
    {results !== null && <div className="chat-search-results">
      <p className="chat-search-status" role="status">{results.length > 0 ? text('viewer.searchResultsArg0', { arg0: results.length }) : text('viewer.searchNoResults')}</p>
      {results.length > 0 && <ul>{results.map((item) => <li key={item.messageId}>
        <button type="button" className="chat-search-result" onClick={() => onPick(item)}>
          <span className="chat-search-result-meta"><strong>{item.direction === 'outbound' ? text('viewer.me') : item.senderName ?? text('viewer.otherPerson')}</strong>
            <time dateTime={item.occurredAt}>{new Date(item.occurredAt).toLocaleDateString(locale)} {formatMessageTime(item.occurredAt, locale)}</time></span>
          <span className="chat-search-result-text">{item.text ?? text('viewer.messageContent')}</span>
        </button>
      </li>)}</ul>}
    </div>}
  </div>;
}
