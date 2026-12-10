// T4.5 待確認送出卡片（F5〈規則〉、F6〈畫面區塊〉）：權限為 confirm 的送出，每筆一張卡片，顯示聊天室、內容、倒數計時，
// 附「核准」與「拒絕」按鈕。F6〈變更確認〉的例外：按鈕本身就是決定，按下立即生效，不跳確認視窗。
// - 卡片來自 Dashboard 讀到的待核准清單（收到 pendingSendCreated／pendingSendResolved 時重新讀取）。
// - 核准、拒絕之後由 main 發出 pendingSendResolved，卡片隨清單更新消失；逾時（600 秒）也一樣。
// - 失敗時（已結束、已逾時、寫入失敗）在區塊上方顯示固定文字或代碼（卡片可能已經消失），不顯示自由文字。
import { useEffect, useState } from 'react';
import type { DashboardChat, DashboardPendingSend } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, type DashboardClient } from '../api.js';
import { chatKey, countdownText, PENDING_ERROR_TEXT, pendingItemsView, remainingSeconds } from './dashboard-model.js';
import { conversationFallbackTitle } from './viewer/message-format.js';

/** 每秒更新一次目前時間（倒數用）；沒有卡片時不跑計時器。 */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export interface PendingSendsProps {
  pending: readonly DashboardPendingSend[];
  chats: readonly DashboardChat[];
  client: DashboardClient;
  /** 核准或拒絕之後（成功或失敗）重新讀取清單。 */
  onDecided(): void;
}

export function PendingSends({ pending, chats, client, onDecided }: PendingSendsProps) {
  const text = useText();
  const now = useNow(pending.length > 0);
  const [error, setError] = useState<string | null>(null);
  const titles = new Map(chats.map((chat) => [chatKey(chat), chat.title]));

  const onFailed = (err: unknown): void => {
    const code = err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed';
    const fixed = PENDING_ERROR_TEXT[code];
    const cause = err instanceof DashboardIpcError && typeof err.cause === 'string' ? err.cause : code;
    setError(fixed ? text(fixed) : text('pending.failed', { arg0: cause }));
  };

  return <section className="panel dashboard-pending" aria-label={text('pending.title')}>
    <h2>{text('pending.title')}</h2>
    {error && <div className="error-banner" role="alert">
      {error}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    {pending.length === 0 ? <p className="dashboard-empty">{text('pending.none')}</p>
      : <ul className="dashboard-pending-list">{pending.map((item) => <li key={item.id}>
        <PendingSendCard pending={item} title={titles.get(chatKey(item)) ?? ''} now={now} client={client}
          onStart={() => setError(null)} onFailed={onFailed} onDecided={onDecided} />
      </li>)}</ul>}
  </section>;
}

interface PendingSendCardProps {
  pending: DashboardPendingSend;
  /** 聊天室名稱；空字串時顯示聊天室類型的預設名稱。 */
  title: string;
  now: number;
  client: DashboardClient;
  onStart(): void;
  onFailed(err: unknown): void;
  onDecided(): void;
}

export function PendingSendCard({ pending, title, now, client, onStart, onFailed, onDecided }: PendingSendCardProps) {
  const text = useText();
  const [busy, setBusy] = useState(false);
  const seconds = remainingSeconds(pending.expiresAt, now);
  const shownTitle = title || conversationFallbackTitle(text, pending.chatType);

  const decide = (decision: 'approve' | 'reject'): void => {
    if (busy) return;
    setBusy(true);
    onStart();
    const call = decision === 'approve' ? client.approvePending(pending.id) : client.rejectPending(pending.id);
    call.then(() => undefined, onFailed).finally(() => {
      setBusy(false);
      onDecided();
    });
  };

  return <article className="dashboard-pending-card" aria-label={shownTitle}>
    <header>
      <strong className="dashboard-chat-title">{shownTitle}</strong>
      <span className="dashboard-pending-countdown" role="timer">
        {seconds > 0 ? text('pending.countdown', { arg0: countdownText(seconds) }) : text('pending.countdownEnded')}
      </span>
    </header>
    <ul className="dashboard-pending-items">{pendingItemsView(pending.items).map((item, index) => <li key={index}>
      {item.kind === 'text' ? <span className="dashboard-send-text">{item.text}</span>
        : item.kind === 'file' ? <code>{text('pending.itemFile', { arg0: item.path })}</code>
          : item.kind === 'delete' ? <span>
            <strong>{item.senderName === null ? text('pending.itemDeleteOwn') : text('pending.itemDelete', { arg0: item.senderName })}</strong>
            {' '}<span className="dashboard-send-text">{item.text}</span>
          </span>
          : <span>{text('pending.itemUnknown')}</span>}
    </li>)}</ul>
    <div className="button-row">
      <button type="button" className="primary" onClick={() => decide('approve')} disabled={busy}>{text('pending.approve')}</button>
      <button type="button" className="dashboard-stop-button-danger" onClick={() => decide('reject')} disabled={busy}>{text('pending.reject')}</button>
    </div>
  </article>;
}
