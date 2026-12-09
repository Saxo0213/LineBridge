// F9〈agent 登記〉（「通訊」分頁上方）：外部 agent 登記後才能接聽、開鏡頭、取得通話串流。
// 上面先列 agent 的詢問卡片（含 MCP 的登記要求），在這一頁也能直接確認。
// - 登記跟著目前的 LINE 帳號；token 只對那個帳號有效，畫面與 token 說明都標明帳號資料夾（例如 a1）。
// - 登記、取消登記都先預覽，按「確認」才寫入（F6〈變更確認〉）。token 原文只在登記完成的視窗顯示一次。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AgentRegisterPreview, AgentRegisterResult, AgentRegistrationList, AgentRegistrationView } from '../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import { agentClient, DashboardIpcError } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { AgentQuestions } from './AgentQuestions.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { chatListRefreshKey } from './dashboard-model.js';

export function AgentRegistrations() {
  const text = useText();
  const client = useMemo(agentClient, []);
  const [list, setList] = useState<AgentRegistrationList | null>(null);
  const [name, setName] = useState('');
  const [registerPreview, setRegisterPreview] = useState<AgentRegisterPreview | null>(null);
  const [revokePreview, setRevokePreview] = useState<AgentRegistrationView | null>(null);
  const [issued, setIssued] = useState<AgentRegisterResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const failText = useCallback((err: unknown): string => {
    const code = err instanceof DashboardIpcError ? err.code : 'dashboard_write_failed';
    if (code === 'dashboard_account_unverified') return text('agent.reg.unverified');
    if (code === 'dashboard_config_changed') return text('agent.reg.accountChanged');
    return text('agent.failed', { arg0: code });
  }, [text]);
  const load = useCallback(() => {
    client.listRegistrations().then(setList, (err: unknown) => setError(failText(err)));
  }, [client, failText]);
  // 帳號確認發生在同步進入監看時：同步狀態改變就重新讀取，不必切換頁面。
  // MCP 的登記（request_agent_registration）確認後也發 agentQuestionsChanged：一起重新讀取。
  const events = useDashboardEvents();
  const syncRefreshKey = chatListRefreshKey(events.sync);
  useEffect(load, [load, syncRefreshKey, events.agentQuestionsVersion]);

  const run = (task: () => Promise<void>): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    task().catch((err: unknown) => setError(failText(err))).finally(() => setBusy(false));
  };
  const time = (ms: number | null): string => ms === null ? '—' : new Date(ms).toLocaleString(rendererLocale());
  const folder = list?.account.folder ?? '';

  return <>
    <AgentQuestions version={events.agentQuestionsVersion} />
    <section className="panel" aria-label={text('agent.reg.title', { arg0: folder })}>
    <h2>{text('agent.reg.title', { arg0: folder })}</h2>
    <p>{text('agent.reg.note', { arg0: folder })}</p>
    {error && <div className="error-banner" role="alert">
      {error}
      <button type="button" onClick={() => setError(null)}>{text('dashboard.close')}</button>
    </div>}
    {list && !list.account.verified && <p className="dashboard-empty">{text('agent.reg.unverified')}</p>}
    <label className="agent-reg-label" htmlFor="agent-reg-name">{text('agent.reg.name')}</label>
    <div className="agent-reg-row">
      <input id="agent-reg-name" type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      <button type="button" className="primary" disabled={busy || !list?.account.verified || name.trim().length === 0}
        onClick={() => run(async () => { setRegisterPreview(await client.previewRegister(name)); })}>{text('agent.reg.register')}</button>
    </div>
    {list && (list.items.length === 0 ? <p className="dashboard-empty">{text('agent.reg.none')}</p>
      : <table className="dashboard-table">
        <thead><tr>
          <th scope="col">{text('agent.reg.name')}</th>
          <th scope="col">{text('agent.reg.account')}</th>
          <th scope="col">{text('agent.reg.created')}</th>
          <th scope="col">{text('agent.reg.lastUsed')}</th>
          <th scope="col"><span className="sr-only">{text('agent.reg.revoke')}</span></th>
        </tr></thead>
        <tbody>{list.items.map((item) => <tr key={item.id}>
          <td>{item.name}</td>
          <td>{item.accountFolder}</td>
          <td>{time(item.createdAt)}</td>
          <td>{time(item.lastUsedAt)}</td>
          <td><button type="button" className="dashboard-stop-button-danger" disabled={busy}
            onClick={() => run(async () => { setRevokePreview(await client.previewRevoke(item.id)); })}>{text('agent.reg.revoke')}</button></td>
        </tr>)}</tbody>
      </table>)}
    {registerPreview && <ConfirmDialog title={text('agent.reg.confirmTitle')} busy={busy} onCancel={() => setRegisterPreview(null)}
      onConfirm={() => {
        const preview = registerPreview;
        setRegisterPreview(null);
        run(async () => { setIssued(await client.applyRegister(preview)); setName(''); load(); });
      }}>
      <p>{text('agent.reg.confirmBody', { arg0: registerPreview.name, arg1: registerPreview.accountFolder })}</p>
    </ConfirmDialog>}
    {revokePreview && <ConfirmDialog title={text('agent.reg.revokeTitle')} busy={busy} onCancel={() => setRevokePreview(null)}
      onConfirm={() => {
        const target = revokePreview;
        setRevokePreview(null);
        run(async () => { setList(await client.applyRevoke(target.id)); });
      }}>
      <p>{text('agent.reg.revokeBody', { arg0: revokePreview.name, arg1: revokePreview.accountFolder })}</p>
    </ConfirmDialog>}
    {issued && <div className="modal-scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-label={text('agent.reg.issuedTitle')}>
        <h2>{text('agent.reg.issuedTitle')}</h2>
        <p>{text('agent.reg.issuedBody', { arg0: issued.name, arg1: issued.accountFolder })}</p>
        <code className="agent-token">{issued.token}</code>
        <p>{text('agent.reg.howTo')}</p>
        <div className="button-row dashboard-dialog-buttons">
          <button type="button" onClick={() => { void navigator.clipboard.writeText(issued.token); }}>{text('agent.reg.copy')}</button>
          <button type="button" className="primary" onClick={() => setIssued(null)}>{text('dashboard.close')}</button>
        </div>
      </div>
    </div>}
  </section>
  </>;
}
