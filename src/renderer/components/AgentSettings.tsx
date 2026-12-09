// F9〈設定〉「來電與 agent」分頁：agent 的可執行檔、參數、工作資料夾、自動允許類別、閒置與期限、觸發事件、啟用。
// - 「儲存」先向 main 要預覽，確認視窗列出改變的欄位與前後的值，按「確認」才寫入（F6〈變更確認〉）。
// - 「測試」只跑 initialize，不儲存。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AGENT_EVENT_OPTIONS, AGENT_TOOL_KIND_OPTIONS, type AgentConfigPreview, type AgentStatusView } from '../../shared/ipc-contract.js';
import type { TextKey } from '../../shared/i18n/index.js';
import { useText } from '../../shared/i18n/useText.js';
import { agentClient, DashboardIpcError } from '../api.js';
import { configFromForm, EMPTY_AGENT_FORM, fieldValue, formFromConfig, toggleItem, type AgentForm } from './agent-settings-model.js';
import { AgentRegistrations } from './AgentRegistrations.js';
import { ConfirmDialog } from './ConfirmDialog.js';

const FIELD_TEXT = {
  command: 'agent.field.command', args: 'agent.field.args', cwd: 'agent.field.cwd', permissionAllow: 'agent.field.permissionAllow',
  idleMinutes: 'agent.field.idleMinutes', turnTimeoutMinutes: 'agent.field.turnTimeoutMinutes', events: 'agent.field.events',
  enabled: 'agent.field.enabled',
} as const satisfies Record<string, TextKey>;

export function AgentSettings() {
  const text = useText();
  const client = useMemo(agentClient, []);
  const [status, setStatus] = useState<AgentStatusView | null>(null);
  const [form, setForm] = useState<AgentForm>(EMPTY_AGENT_FORM);
  const [preview, setPreview] = useState<AgentConfigPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const failText = (err: unknown): string => {
    if (!(err instanceof DashboardIpcError)) return text('agent.failed', { arg0: 'dashboard_read_failed' });
    if (err.code === 'dashboard_agent_config_invalid') return text('agent.invalid', { arg0: typeof err.cause === 'string' ? err.cause : '' });
    if (err.code === 'dashboard_config_changed') return text('agent.changed');
    return text('agent.failed', { arg0: err.code });
  };
  const load = useCallback(() => {
    client.getStatus().then((value) => { setStatus(value); setForm(formFromConfig(value.config)); },
      (err: unknown) => setMessage({ error: true, text: failText(err) }));
    // failText 只用 text：語言改變時整頁重新載入。
  }, [client]);
  useEffect(load, [load]);

  const run = (task: () => Promise<void>): void => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    task().catch((err: unknown) => setMessage({ error: true, text: failText(err) })).finally(() => setBusy(false));
  };
  const save = (): void => run(async () => { setPreview(await client.previewConfig(configFromForm(form))); });
  const apply = (): void => {
    if (!preview) return;
    const { from, to } = preview;
    setPreview(null);
    run(async () => {
      const next = await client.applyConfig({ from, to });
      setStatus(next);
      setForm(formFromConfig(next.config));
    });
  };
  const test = (): void => run(async () => {
    setMessage({ error: false, text: text('agent.testing') });
    const result = await client.test(configFromForm(form));
    setMessage(result.ok ? { error: false, text: text('agent.testOk', { arg0: result.agentName ?? '—' }) }
      : { error: true, text: text('agent.testFailed', { arg0: result.code }) });
  });

  const show = (value: string | boolean): string => typeof value === 'boolean' ? text(value ? 'agent.on' : 'agent.off') : value;
  const set = <K extends keyof AgentForm>(key: K, value: AgentForm[K]): void => setForm((current) => ({ ...current, [key]: value }));

  return <section className="dashboard-page agent-page" aria-label={text('nav.agent')}>
    <section className="panel">
      <h2>{text('nav.agent')}</h2>
      {status && <p role="status">{text('agent.status', { arg0: text(`agent.state.${status.state}`) })}
        {status.lastErrorCode && <> · {text('agent.lastError', { arg0: status.lastErrorCode })}</>}</p>}
      {message && <div className={message.error ? 'error-banner' : 'dashboard-empty'} role={message.error ? 'alert' : 'status'}>
        {message.text}
        {message.error && <button type="button" onClick={() => setMessage(null)}>{text('dashboard.close')}</button>}
      </div>}
      <div className="agent-form">
        <label>{text(FIELD_TEXT.command)}
          <input type="text" value={form.command} maxLength={4096} spellCheck={false} onChange={(e) => set('command', e.target.value)} /></label>
        <label>{text(FIELD_TEXT.args)}
          <textarea rows={3} value={form.argsText} spellCheck={false} onChange={(e) => set('argsText', e.target.value)} /></label>
        <label>{text(FIELD_TEXT.cwd)}
          <input type="text" value={form.cwd} maxLength={4096} spellCheck={false} onChange={(e) => set('cwd', e.target.value)} /></label>
        <fieldset><legend>{text(FIELD_TEXT.permissionAllow)}</legend>
          {AGENT_TOOL_KIND_OPTIONS.map((kind) => <label key={kind} className="agent-check">
            <input type="checkbox" checked={form.permissionAllow.includes(kind)}
              onChange={() => set('permissionAllow', toggleItem(form.permissionAllow, kind))} />{kind}</label>)}
        </fieldset>
        <label>{text(FIELD_TEXT.idleMinutes)}
          <input type="number" min={1} max={240} value={form.idleMinutes} onChange={(e) => set('idleMinutes', e.target.value)} /></label>
        <label>{text(FIELD_TEXT.turnTimeoutMinutes)}
          <input type="number" min={1} max={120} value={form.turnTimeoutMinutes} onChange={(e) => set('turnTimeoutMinutes', e.target.value)} /></label>
        <fieldset><legend>{text(FIELD_TEXT.events)}</legend>
          {AGENT_EVENT_OPTIONS.map((name) => <label key={name} className="agent-check">
            <input type="checkbox" checked={form.events.includes(name)} onChange={() => set('events', toggleItem(form.events, name))} />
            {text(`agent.event.${name}`)}</label>)}
        </fieldset>
        <label className="agent-check">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />{text(FIELD_TEXT.enabled)}</label>
      </div>
      <div className="button-row">
        <button type="button" onClick={test} disabled={busy}>{text('agent.test')}</button>
        <button type="button" className="primary" onClick={save} disabled={busy}>{text('agent.save')}</button>
      </div>
    </section>
    <AgentRegistrations />
    {preview && <ConfirmDialog title={text('agent.confirmTitle')} busy={busy} onConfirm={apply} onCancel={() => setPreview(null)}>
      {preview.changes.length === 0 ? <p>{text('agent.confirmEmpty')}</p> : <ul>{preview.changes.map((field) => <li key={field}>
        {text(FIELD_TEXT[field])}：{show(fieldValue(preview.from, field))} → {show(fieldValue(preview.to, field))}
      </li>)}</ul>}
    </ConfirmDialog>}
  </section>;
}
