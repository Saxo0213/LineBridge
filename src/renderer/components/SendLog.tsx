// T4.3 送出紀錄（F6〈畫面區塊〉）：最近 50 筆 send_log，新到舊。資料由 Dashboard 讀取，收到 sendLogAppended 時重新讀取。
import type { DashboardSendLogEntry } from '../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import { SEND_LOG_STATE_TEXT } from './dashboard-model.js';
import { conversationFallbackTitle } from './viewer/message-format.js';

export function SendLog({ entries }: { entries: readonly DashboardSendLogEntry[] }) {
  const text = useText();
  const locale = rendererLocale();
  return <section className="panel dashboard-send-log" aria-label={text('dashboard.sendLog')}>
    <h2>{text('dashboard.sendLog')}</h2>
    {entries.length === 0 ? <p className="dashboard-empty">{text('dashboard.noSendLog')}</p> : <table className="dashboard-table">
      <thead><tr>
        <th scope="col">{text('dashboard.colTime')}</th>
        <th scope="col">{text('dashboard.colChat')}</th>
        <th scope="col">{text('dashboard.colContent')}</th>
        <th scope="col">{text('dashboard.colState')}</th>
        <th scope="col">{text('dashboard.colError')}</th>
      </tr></thead>
      <tbody>{entries.map((entry) => {
        const stateKey = SEND_LOG_STATE_TEXT[entry.state];
        return <tr key={entry.id}>
          <td><time dateTime={entry.requestedAt}>{new Date(entry.requestedAt).toLocaleString(locale)}</time></td>
          <td className="dashboard-chat-title">{entry.title || conversationFallbackTitle(text, entry.chatType)}</td>
          <td className="dashboard-send-text">{entry.text ?? text('dashboard.contentFile')}</td>
          <td>{stateKey ? text(stateKey) : entry.state}</td>
          <td className="dashboard-code">{entry.error ?? '—'}</td>
        </tr>;
      })}</tbody>
    </table>}
  </section>;
}
