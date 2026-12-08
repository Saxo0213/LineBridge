// T4.2 總覽卡片（F6〈畫面區塊〉）：未讀總數、待確認送出數。
import { useText } from '../../shared/i18n/useText.js';

export function Overview({ unread, pending }: { unread: number; pending: number }) {
  const text = useText();
  return <section className="panel dashboard-overview" aria-label={text('dashboard.overview')}>
    <div className="dashboard-metric">
      <span className="dashboard-metric-label">{text('dashboard.totalUnread')}</span>
      <strong className="dashboard-metric-value">{unread}</strong>
    </div>
    <div className="dashboard-metric">
      <span className="dashboard-metric-label">{text('dashboard.pendingSends')}</span>
      <strong className="dashboard-metric-value">{pending}</strong>
    </div>
  </section>;
}
