// T4.3 同步狀態（F6〈畫面區塊〉）：bridge 狀態、最後一次 poll 的時間、初次匯入進度。資料來自 useDashboardEvents 的 sync。
import type { DashboardSyncSnapshot } from '../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import { progressPercent, SYNC_STAGE_TEXT, SYNC_STATE_TEXT } from './dashboard-model.js';

export function SyncStatus({ sync }: { sync: DashboardSyncSnapshot }) {
  const text = useText();
  const locale = rendererLocale();
  const { status, lastPollAt, progress } = sync;
  const percent = progress ? progressPercent(progress) : null;
  return <section className="panel dashboard-sync" aria-label={text('dashboard.sync')}>
    <h2>{text('dashboard.sync')}</h2>
    <dl className="dashboard-sync-list">
      <dt>{text('dashboard.syncBridge')}</dt>
      <dd>
        {status ? text(SYNC_STATE_TEXT[status.state]) : text('dashboard.syncUnknown')}
        {status?.retryInMs != null && <span className="dashboard-sync-detail">{text('dashboard.syncRetryIn', { arg0: Math.ceil(status.retryInMs / 1000) })}</span>}
        {status?.code && <span className="dashboard-sync-detail">{text('dashboard.syncCode', { arg0: status.code })}</span>}
      </dd>
      <dt>{text('dashboard.syncLastPoll')}</dt>
      <dd>{lastPollAt ? <time dateTime={lastPollAt}>{new Date(lastPollAt).toLocaleString(locale)}</time> : text('dashboard.syncUnknown')}</dd>
      <dt>{text('dashboard.syncProgress')}</dt>
      <dd>
        {progress ? text(SYNC_STAGE_TEXT[progress.stage]) : text('dashboard.syncUnknown')}
        {progress && progress.stage !== 'monitoring' && progress.stage !== 'complete' && <span className="dashboard-sync-detail">
          {progress.eligibleRows !== null ? text('dashboard.progressRows', { arg0: progress.committedRows, arg1: progress.eligibleRows })
            : text('dashboard.progressRowsOnly', { arg0: progress.committedRows })}
        </span>}
        {percent !== null && <>
          <span className="dashboard-sync-detail">{text('dashboard.progressPercent', { arg0: percent })}</span>
          <progress className="dashboard-progress" max={100} value={percent} aria-label={text('dashboard.syncProgress')} />
        </>}
      </dd>
    </dl>
  </section>;
}
