// T4.4 資料管理與 MCP client 設定（F6〈畫面區塊〉〈變更確認〉、SPEC §4、F4）。
// - 開啟資料資料夾：直接開啟（不改變任何東西）。
// - 清除所有資料：先預覽，確認視窗列出要刪除的資料夾與項目、會重新啟動並重新做初次匯入；確認才執行。
// - 設定 Claude／Codex MCP：先預覽，確認視窗列出設定檔、加入或取代的項目、備份位置；確認才寫入。
// - 其他 agent 的設定：顯示 MCP 網址、HTTP 與 stdio 的 mcpServers JSON，各附「複製」（只寫剪貼簿，不改變狀態）。
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { MCP_CLIENT_KINDS, type DataClearPreview, type McpClientConfigPlan, type McpClientKind,
  type McpClientSetupCommands } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { DashboardIpcError, dataClient } from '../api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

const CLIENT_TEXT = { claude: 'mcp.clientClaude', codex: 'mcp.clientCodex' } as const;

type Notice = { kind: 'error'; text: string } | { kind: 'info'; text: string };

function failureCode(err: unknown): string {
  if (!(err instanceof DashboardIpcError)) return 'dashboard_read_failed';
  return typeof err.cause === 'string' ? err.cause : err.code;
}

export function DataManagement() {
  const text = useText();
  const client = useMemo(dataClient, []);
  const [clearPreview, setClearPreview] = useState<DataClearPreview | null>(null);
  const [mcpPreview, setMcpPreview] = useState<McpClientConfigPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // 審查第 2 輪 P3：按下時記住按鈕（等待預覽時按鈕會停用，焦點落到 body）。確認視窗關閉、按鈕恢復可用之後，焦點回到它。
  const returnFocus = useRef<HTMLElement | null>(null);
  const dialogOpen = clearPreview !== null || mcpPreview !== null;
  useEffect(() => {
    if (dialogOpen || busy || !returnFocus.current) return;
    if (returnFocus.current.isConnected) returnFocus.current.focus();
    returnFocus.current = null;
  }, [dialogOpen, busy]);
  const remember = (event: MouseEvent<HTMLElement>): void => { returnFocus.current = event.currentTarget; };
  // 其他 agent 的設定：只讀；複製不改變任何東西，不需確認。
  const [commands, setCommands] = useState<McpClientSetupCommands | null>(null);
  useEffect(() => { client.mcpCommands().then(setCommands, () => setCommands(null)); }, [client]);
  const copy = (value: string): Promise<void> => navigator.clipboard.writeText(value)
    .then(() => setNotice({ kind: 'info', text: text('mcp.copied') }), () => setNotice({ kind: 'error', text: text('mcp.copyFailed') }));

  const run = async (task: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const openFolder = (): Promise<void> => run(async () => {
    await client.openFolder().then(() => setNotice(null), () => setNotice({ kind: 'error', text: text('data.openFailed') }));
  });

  const startClear = (): Promise<void> => run(async () => {
    await client.previewClear().then((preview) => { setNotice(null); setClearPreview(preview); },
      () => setNotice({ kind: 'error', text: text('data.clearFailed') }));
  });

  const applyClear = (): Promise<void> => run(async () => {
    if (!clearPreview) return;
    try {
      await client.applyClear({ dataDir: clearPreview.dataDir });
      setClearing(true);
    } catch {
      setNotice({ kind: 'error', text: text('data.clearFailed') });
      setClearPreview(null);
    }
  });

  const startMcp = (kind: McpClientKind): Promise<void> => run(async () => {
    await client.mcpPreview(kind).then((plan) => { setNotice(null); setMcpPreview(plan); },
      (err: unknown) => setNotice({ kind: 'error', text: text('mcp.failed', { arg0: failureCode(err) }) }));
  });

  const applyMcp = (): Promise<void> => run(async () => {
    if (!mcpPreview) return;
    try {
      const result = await client.mcpApply(mcpPreview);
      setNotice({ kind: 'info', text: text('mcp.written', { arg0: text(CLIENT_TEXT[result.client]) }) });
    } catch (err) {
      setNotice({ kind: 'error', text: text('mcp.failed', { arg0: failureCode(err) }) });
    } finally {
      setMcpPreview(null);
    }
  });

  return <>
    {notice && <div className={notice.kind === 'error' ? 'error-banner' : 'dashboard-notice'} role={notice.kind === 'error' ? 'alert' : 'status'}>
      {notice.text}
      <button type="button" onClick={() => setNotice(null)}>{text('dashboard.close')}</button>
    </div>}
    <section className="panel dashboard-data" aria-label={text('data.title')}>
      <h2>{text('data.title')}</h2>
      <div className="button-row">
        <button type="button" onClick={(event) => { remember(event); void openFolder(); }} disabled={busy || clearing}>{text('data.openFolder')}</button>
        <button type="button" className="dashboard-stop-button-danger" onClick={(event) => { remember(event); void startClear(); }} disabled={busy || clearing}>
          {clearing ? text('data.clearing') : text('data.clear')}
        </button>
      </div>
    </section>
    <section className="panel dashboard-mcp" aria-label={text('mcp.title')}>
      <h2>{text('mcp.title')}</h2>
      <ul className="dashboard-mcp-list">{MCP_CLIENT_KINDS.map((kind) => <li key={kind}>
        <span>{text(CLIENT_TEXT[kind])}</span>
        <button type="button" onClick={(event) => { remember(event); void startMcp(kind); }} disabled={busy || clearing}>
          {text('mcp.configure', { arg0: text(CLIENT_TEXT[kind]) })}
        </button>
      </li>)}</ul>
      <h3>{text('mcp.otherTitle')}</h3>
      <p className="dashboard-mcp-hint">{text('mcp.otherHint')}</p>
      {commands ? <dl className="dashboard-mcp-commands">
        {([['mcp.otherUrl', commands.url], ['mcp.otherHttp', commands.httpJson], ['mcp.otherStdio', commands.stdioJson]] as const).map(([key, value]) => <div key={key}>
          <dt>{text(key)}<button type="button" onClick={() => { void copy(value); }}>{text('mcp.copy')}</button></dt>
          <dd><pre>{value}</pre></dd>
        </div>)}
      </dl> : <p className="dashboard-mcp-hint">{text('mcp.otherUnavailable')}</p>}
    </section>
    {clearPreview && !clearing && <ConfirmDialog title={text('data.clearConfirmTitle')} confirmLabel={text('data.clearConfirm')} busy={busy}
      onConfirm={() => { void applyClear(); }} onCancel={() => setClearPreview(null)}>
      <p>{text('data.clearConfirmBody', { arg0: clearPreview.dataDir })}</p>
      <ul className="dashboard-confirm-list">{clearPreview.items.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
      <p className="dashboard-permission-effect">{text('data.clearConfirmRestart')}</p>
    </ConfirmDialog>}
    {mcpPreview && <ConfirmDialog title={text('mcp.confirmTitle', { arg0: text(CLIENT_TEXT[mcpPreview.client]) })} busy={busy}
      onConfirm={() => { void applyMcp(); }} onCancel={() => setMcpPreview(null)}>
      <ul className="dashboard-confirm-list">
        <li>{text('mcp.confirmFile', { arg0: mcpPreview.filePath })}</li>
        <li>{mcpPreview.action === 'add' ? text('mcp.confirmAdd', { arg0: mcpPreview.entry.serverName })
          : text('mcp.confirmReplace', { arg0: mcpPreview.entry.serverName })}</li>
        {mcpPreview.entry.transport === 'stdio' ? <>
          <li><code>{text('mcp.confirmStdio', { arg0: mcpPreview.entry.command, arg1: mcpPreview.entry.args.join(' ') })}</code></li>
          <li><code>{text('mcp.confirmEnv', { arg0: Object.entries(mcpPreview.entry.env).map(([key, value]) => `${key}=${value}`).join(' ') })}</code></li>
        </> : <li><code>{text('mcp.confirmUrl', { arg0: mcpPreview.entry.url })}</code></li>}
        <li>{mcpPreview.backupPath ? text('mcp.confirmBackup', { arg0: mcpPreview.backupPath }) : text('mcp.confirmNoBackup')}</li>
      </ul>
    </ConfirmDialog>}
  </>;
}
