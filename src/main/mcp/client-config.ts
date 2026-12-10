// 照搬自 D:\LINEJS\apps\desktop\src\main\services\mcp-local-clients.ts（F4〈Transport〉：寫入 Codex、Claude 的 MCP 設定），
// 以及 D:\LINEJS\apps\desktop\src\main\connected-facade.ts 的 `resolveMcpLocalClientBridgePath`。
// 修改的部分：
// - Claude 的執行方式改成直接用 `node`（T3.4）：command 是 `nodeCommand`（src/main/index.ts 傳入），env 只有 LINEBRIDGE_MCP_URL，
//   拿掉 ELECTRON_RUN_AS_NODE；LINEJS 的 command 是 Electron 的 execPath。
// - 名稱：設定項目 linejs → linebridge（`MCP_CLIENT_SERVER_NAME`，與 MCP_CONFIG.serverName 相同）；Codex 管理區塊的標記、
//   備份與暫存檔的副檔名 .linejs-backup／.linejs-tmp → .linebridge-backup／.linebridge-tmp；env LINEJS_MCP_URL → LINEBRIDGE_MCP_URL。
// - client 種類 'claude-desktop' → 'claude'：LineBridge 寫入 Claude Code 的設定（T3.4 驗收：Claude Code 用 stdio 連線）。
//   設定檔路徑由 src/main/index.ts 傳入；寫入的格式同 LINEJS（`mcpServers.<name>` = { command, args, env }）。
// - 錯誤代碼（ARCHITECTURE〈錯誤代碼〉）：`LocalMcpConfigError` 的代碼改成 `CLIENT_CONFIG_ERROR_CODES`，message 就是代碼；
//   LINEJS 的 'Local MCP client is not installed.'／'MCP server is not running.' 改成 client_config_not_installed／
//   client_config_server_not_running。對外的 `previewConnect`、`applyConnect` 不拋錯，回傳代碼。
// - F6〈變更確認〉：LINEJS 的 `connect` 拆成兩步。`previewConnect` 只讀檔，回傳要寫入的檔案、加入或取代的項目、備份位置，
//   不寫、不建立、不備份任何檔案；`applyConnect` 用預覽結果重新建立計畫並核對（設定檔內容的 sha256、port、項目），
//   一致才照 LINEJS 的 `writeClientConfig` 備份後寫入。`applyConnect` 成功時回傳寫入的檔案與備份位置（LINEJS 的 connect 回 status()）。
// 刪除的部分（LineBridge 規格沒有）：
// - `disconnect` 與只給它用的 `removeCodexManagedBlock`、`removeClaudeManagedEntry`：F4／F6 只有寫入設定，沒有移除。
// - 舊版帶 LINEJS_MCP_TOKEN／http_headers 項目的相容說明：LineBridge 沒有舊版設定。
import { createHash } from 'node:crypto';
import { copyFile, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type LocalClientKind = 'claude' | 'codex';
export const LOCAL_CLIENT_KINDS: readonly LocalClientKind[] = ['claude', 'codex'];
export interface LocalClientStatus { client: LocalClientKind; installed: boolean; connected: boolean }

/** client 設定元件的錯誤代碼（`<元件>_<原因>`）。 */
export const CLIENT_CONFIG_ERROR_CODES = [
  /** 設定檔已有不是本程式管理的 linebridge 項目，或管理區塊標記不完整（LINEJS LOCAL_MCP_CONFIG_CONFLICT）。 */
  'client_config_conflict',
  /** Claude 設定檔不是有效的 JSON 物件（LINEJS LOCAL_MCP_CONFIG_INVALID）。 */
  'client_config_invalid',
  /** 設定檔所在的資料夾不存在（client 沒有安裝）。 */
  'client_config_not_installed',
  /** MCP server 沒有在執行，拿不到 port。 */
  'client_config_server_not_running',
  /** 預覽之後設定檔內容變了；不寫入，要重新預覽。 */
  'client_config_changed_since_preview',
  /** 預覽之後 MCP server 的 port 變了；不寫入，要重新預覽。 */
  'client_config_port_changed',
  /** 預覽內容與重新建立的計畫不符（client 種類、項目或路徑）。 */
  'client_config_plan_mismatch',
  /** 讀取設定檔失敗（ENOENT 以外）。 */
  'client_config_read_failed',
  /** 備份或寫入設定檔失敗。 */
  'client_config_write_failed',
] as const;
export type ClientConfigErrorCode = typeof CLIENT_CONFIG_ERROR_CODES[number];

export class LocalMcpConfigError extends Error {
  /** lowerCode：下層的代碼（例如 Node 的 `EISDIR`），ARCHITECTURE〈錯誤代碼〉要求保留；沒有時為 undefined。 */
  constructor(public readonly code: ClientConfigErrorCode, public readonly lowerCode?: string) { super(code); this.name = 'LocalMcpConfigError'; }
}

/** 下層錯誤的代碼：只取 Node errno 形式（例如 `EACCES`），不取訊息文字或路徑。 */
export function lowerErrorCode(error: unknown): string | undefined {
  if (error instanceof LocalMcpConfigError) return error.lowerCode;
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : undefined;
}

/** 設定項目的名稱（LINEJS 為 linejs）；與 MCP initialize 的 serverInfo.name 相同。 */
export const MCP_CLIENT_SERVER_NAME = 'linebridge';
export const CODEX_BLOCK_START = '# >>> LINEBRIDGE MCP (managed by LineBridge; do not edit)';
export const CODEX_BLOCK_END = '# <<< LINEBRIDGE MCP';
export const CLIENT_CONFIG_BACKUP_SUFFIX = '.linebridge-backup';
const CLIENT_CONFIG_TEMP_SUFFIX = '.linebridge-tmp';
const STATUS_PROBE_TIMEOUT_MS = 1_500;
/** stdio bridge 的建置產物（electron.vite.config.ts 的 main input `mcp-stdio-bridge`）。 */
export const STDIO_BRIDGE_RELATIVE_PATH = path.join('out', 'main', 'mcp-stdio-bridge.mjs');

/**
 * stdio bridge 的路徑（LINEJS resolveMcpLocalClientBridgePath）。打包後 bridge 在 app.asar.unpacked（electron-builder asarUnpack），
 * 因為 `node` 讀不到 asar 裡的檔案。
 */
export function resolveStdioBridgePath(appPath: string, packaged: boolean): string {
  const root = packaged ? appPath.replace(/app\.asar(?:\\|\/)?$/, 'app.asar.unpacked') : appPath;
  return path.join(root, STDIO_BRIDGE_RELATIVE_PATH);
}

export function mcpEndpointUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`;
}

/** Reads the endpoint of the managed entry. The entry needs no token. */
function configuredEndpoint(client: LocalClientKind, contents: string): string | null {
  if (client === 'codex') {
    const start = contents.indexOf(CODEX_BLOCK_START);
    const end = contents.indexOf(CODEX_BLOCK_END);
    if (start < 0 || end < start) return null;
    return /^url\s*=\s*"([^"]+)"\s*$/m.exec(contents.slice(start, end))?.[1] ?? null;
  }
  const entry = parseClaudeConfig(contents).mcpServers;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const env = (entry as Record<string, unknown>)[MCP_CLIENT_SERVER_NAME];
  if (!env || typeof env !== 'object' || Array.isArray(env)) return null;
  const vars = (env as Record<string, unknown>).env;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return null;
  const url = (vars as Record<string, unknown>).LINEBRIDGE_MCP_URL;
  return typeof url === 'string' ? url : null;
}

async function probeConfiguredEndpoint(endpointUrl: string): Promise<boolean> {
  try {
    const endpoint = new URL(endpointUrl);
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.pathname !== '/mcp') return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), STATUS_PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'local-client-status', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'LineBridge status', version: '1' } } }),
        signal: controller.signal });
      if (!response.ok) return false;
      const body = await response.json() as { jsonrpc?: unknown; id?: unknown; result?: unknown };
      return body.jsonrpc === '2.0' && body.id === 'local-client-status' && !!body.result && typeof body.result === 'object';
    } finally { clearTimeout(timeout); }
  } catch { return false; }
}

/**
 * LineBridge 新增：儀表板「其他 agent 的設定」（F6）。給 Claude、Codex 以外的 MCP client 手動貼上：
 * MCP 網址、HTTP 設定（`mcpServers` JSON）、stdio 設定（只支援 stdio 的 client；同 Claude 寫入的項目，`node` 執行 stdio bridge）。
 */
export interface ClientSetupCommands { url: string; httpJson: string; stdioJson: string }

export function clientSetupCommands(port: number, nodeCommand: string, bridgePath: string): ClientSetupCommands {
  const url = mcpEndpointUrl(port);
  const json = (entry: Record<string, unknown>): string => JSON.stringify({ mcpServers: { [MCP_CLIENT_SERVER_NAME]: entry } }, null, 2);
  return {
    url,
    httpJson: json({ type: 'http', url }),
    stdioJson: json({ command: nodeCommand, args: [bridgePath], env: { LINEBRIDGE_MCP_URL: url } }),
  };
}

function block(port: number): string {
  return `${CODEX_BLOCK_START}\n[mcp_servers.${MCP_CLIENT_SERVER_NAME}]\nurl = "${mcpEndpointUrl(port)}"\n${CODEX_BLOCK_END}`;
}
export function addCodexManagedBlock(contents: string, port: number): string {
  const starts = contents.split(CODEX_BLOCK_START).length - 1;
  const ends = contents.split(CODEX_BLOCK_END).length - 1;
  const start = contents.indexOf(CODEX_BLOCK_START);
  const end = contents.indexOf(CODEX_BLOCK_END);
  if (starts > 1 || ends > 1 || (start >= 0) !== (end >= 0) || (start >= 0 && end < start)) throw new LocalMcpConfigError('client_config_conflict');
  const outside = start >= 0 ? `${contents.slice(0, start)}${contents.slice(end + CODEX_BLOCK_END.length)}` : contents;
  const hasLinebridgeTable = /^\s*\[mcp_servers\.(?:"linebridge"|linebridge)(?:\.[^\]]*)?\]\s*$/m.test(outside);
  let inRootServerTable = false;
  const hasLinebridgeRootKey = outside.split(/\r?\n/).some((line) => {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) { inRootServerTable = header[1] === 'mcp_servers'; return false; }
    return inRootServerTable && /^\s*linebridge\s*=/.test(line);
  });
  if (hasLinebridgeTable || hasLinebridgeRootKey) throw new LocalMcpConfigError('client_config_conflict');
  if (/^\s*\[mcp_servers\.linebridge\]\s*$/m.test(outside)) throw new LocalMcpConfigError('client_config_conflict');
  const next = block(port);
  if (start >= 0) return `${contents.slice(0, start)}${next}${contents.slice(end + CODEX_BLOCK_END.length)}`;
  const separator = contents ? `${contents.endsWith('\n') ? '' : '\n'}\n` : '';
  return `${contents}${separator}${next}\n`;
}

function parseClaudeConfig(contents: string): Record<string, unknown> {
  try {
    const parsed = contents.trim() ? JSON.parse(contents) as unknown : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('root');
    return parsed as Record<string, unknown>;
  } catch {
    throw new LocalMcpConfigError('client_config_invalid');
  }
}
export function updateClaudeManagedEntry(contents: string, entry: Record<string, unknown>): string {
  const config = parseClaudeConfig(contents);
  const servers = config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
    ? config.mcpServers as Record<string, unknown> : {};
  return `${JSON.stringify({ ...config, mcpServers: { ...servers, [MCP_CLIENT_SERVER_NAME]: entry } }, null, 2)}\n`;
}

export async function writeClientConfig(_client: LocalClientKind, filePath: string, contents: string): Promise<void> {
  let existing = false;
  try { await stat(filePath); existing = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (existing) await copyFile(filePath, `${filePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`);
  const temporary = `${filePath}${CLIENT_CONFIG_TEMP_SUFFIX}`;
  await writeFile(temporary, contents, 'utf8');
  await rename(temporary, filePath);
}

/** 設定檔內容；檔案不存在時 exists 為 false、contents 為空字串（LINEJS readClientConfig 回 ''）。 */
async function readClientConfigFile(filePath: string): Promise<{ exists: boolean; contents: string }> {
  try { return { exists: true, contents: await readFile(filePath, 'utf8') }; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, contents: '' };
    throw error;
  }
}

export async function readClientConfig(filePath: string): Promise<string> {
  return (await readClientConfigFile(filePath)).contents;
}

/** 要寫入 client 設定的項目（給確認視窗顯示，F6〈變更確認〉）。 */
export type ClientConfigEntry =
  | { client: 'claude'; serverName: string; transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { client: 'codex'; serverName: string; transport: 'http'; url: string };

/** `previewConnect` 的結果；`applyConnect` 用它核對後才寫入。不含設定檔的內容。 */
export interface ClientConfigPlan {
  client: LocalClientKind;
  /** 要寫入的設定檔。 */
  filePath: string;
  fileExists: boolean;
  /** add：設定檔還沒有 linebridge 項目；replace：取代本程式之前寫入的項目。 */
  action: 'add' | 'replace';
  entry: ClientConfigEntry;
  /** 寫入前備份到這裡；設定檔不存在時不備份（null）。 */
  backupPath: string | null;
  /** 預覽當下的 MCP server port。 */
  port: number;
  /** 預覽當下設定檔內容的 sha256（檔案不存在時是空字串的 sha256）。 */
  contentSha256: string;
}

/** 失敗結果：code 是本元件的代碼，cause 是下層代碼（有時才有）。 */
export interface ClientConfigFailure { ok: false; code: ClientConfigErrorCode; cause?: string }
export type ClientConfigPreviewResult = { ok: true; plan: ClientConfigPlan } | ClientConfigFailure;
export type ClientConfigApplyResult =
  | { ok: true; client: LocalClientKind; filePath: string; backupPath: string | null }
  | ClientConfigFailure;

export interface McpLocalClientsOptions {
  claudeConfigPath: string;
  codexConfigPath: string;
  /** 執行 stdio bridge 的指令（T3.4：`node`）。 */
  nodeCommand: string;
  bridgePath: string;
  /** 執行中 MCP server 的 port（McpHttpServer.status().port）；沒有執行時回 null。 */
  getPort: () => number | null;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function failure(error: unknown, fallback: ClientConfigErrorCode): ClientConfigFailure {
  const code = error instanceof LocalMcpConfigError ? error.code : fallback;
  const cause = lowerErrorCode(error);
  return cause ? { ok: false, code, cause } : { ok: false, code };
}

function hasManagedEntry(client: LocalClientKind, contents: string): boolean {
  if (client === 'codex') return contents.includes(CODEX_BLOCK_START);
  const servers = parseClaudeConfig(contents).mcpServers;
  return !!servers && typeof servers === 'object' && !Array.isArray(servers) && MCP_CLIENT_SERVER_NAME in servers;
}

function sameEntry(a: ClientConfigEntry, b: ClientConfigEntry): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class McpLocalClients {
  private readonly writes = new Map<LocalClientKind, Promise<unknown>>();
  constructor(private readonly options: McpLocalClientsOptions) {}
  private file(client: LocalClientKind): string { return client === 'codex' ? this.options.codexConfigPath : this.options.claudeConfigPath; }
  private serialize<T>(client: LocalClientKind, action: () => Promise<T>): Promise<T> {
    const previous = this.writes.get(client) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(action);
    this.writes.set(client, next);
    void next.finally(() => { if (this.writes.get(client) === next) this.writes.delete(client); }).catch(() => undefined);
    return next;
  }
  private entry(client: LocalClientKind, port: number): ClientConfigEntry {
    const url = mcpEndpointUrl(port);
    return client === 'codex'
      ? { client, serverName: MCP_CLIENT_SERVER_NAME, transport: 'http', url }
      : { client, serverName: MCP_CLIENT_SERVER_NAME, transport: 'stdio', command: this.options.nodeCommand,
        args: [this.options.bridgePath], env: { LINEBRIDGE_MCP_URL: url } };
  }
  private nextContents(entry: ClientConfigEntry, current: string, port: number): string {
    return entry.client === 'codex'
      ? addCodexManagedBlock(current, port)
      : updateClaudeManagedEntry(current, { command: entry.command, args: entry.args, env: entry.env });
  }
  /** 建立計畫並回傳寫入後的內容；只讀檔。失敗時拋 LocalMcpConfigError。 */
  private async plan(client: LocalClientKind): Promise<{ plan: ClientConfigPlan; next: string }> {
    const filePath = this.file(client);
    if (!await stat(path.dirname(filePath)).then(() => true, () => false)) throw new LocalMcpConfigError('client_config_not_installed');
    const port = this.options.getPort();
    if (!port || !Number.isInteger(port) || port < 1 || port > 65535) throw new LocalMcpConfigError('client_config_server_not_running');
    let current: { exists: boolean; contents: string };
    try { current = await readClientConfigFile(filePath); } catch (error) {
      if (error instanceof LocalMcpConfigError) throw error;
      throw new LocalMcpConfigError('client_config_read_failed', lowerErrorCode(error));
    }
    const entry = this.entry(client, port);
    const next = this.nextContents(entry, current.contents, port);
    return { next, plan: { client, filePath, fileExists: current.exists, action: hasManagedEntry(client, current.contents) ? 'replace' : 'add',
      entry, backupPath: current.exists ? `${filePath}${CLIENT_CONFIG_BACKUP_SUFFIX}` : null, port, contentSha256: sha256(current.contents) } };
  }
  async status(): Promise<LocalClientStatus[]> {
    return Promise.all(LOCAL_CLIENT_KINDS.map(async (client) => {
      const file = this.file(client);
      const installed = await stat(path.dirname(file)).then(() => true, () => false);
      let endpoint: string | null = null;
      if (installed) {
        try { endpoint = configuredEndpoint(client, await readClientConfig(file)); } catch { endpoint = null; }
      }
      const activePort = this.options.getPort();
      const endpointMatches = Boolean(endpoint && activePort && endpoint === mcpEndpointUrl(activePort));
      const connected = Boolean(endpoint && endpointMatches && await probeConfiguredEndpoint(endpoint));
      return { client, installed, connected };
    }));
  }
  /** 其他 agent 的設定（不讀寫任何檔案）；MCP server 沒有執行時回 client_config_server_not_running。 */
  setupCommands(): { ok: true; commands: ClientSetupCommands } | ClientConfigFailure {
    const port = this.options.getPort();
    if (!port || !Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, code: 'client_config_server_not_running' };
    return { ok: true, commands: clientSetupCommands(port, this.options.nodeCommand, this.options.bridgePath) };
  }
  /** 第 1 步（F6〈變更確認〉）：回傳要寫入什麼；不寫、不建立、不備份任何檔案。 */
  async previewConnect(client: LocalClientKind): Promise<ClientConfigPreviewResult> {
    try { return { ok: true, plan: (await this.plan(client)).plan }; } catch (error) { return failure(error, 'client_config_read_failed'); }
  }
  /** 第 2 步：使用者確認後才呼叫。重新建立計畫，和預覽一致才備份並寫入；不一致時回代碼，不寫入。 */
  applyConnect(preview: ClientConfigPlan): Promise<ClientConfigApplyResult> {
    if (!LOCAL_CLIENT_KINDS.includes(preview.client)) return Promise.resolve({ ok: false, code: 'client_config_plan_mismatch' });
    return this.serialize(preview.client, async (): Promise<ClientConfigApplyResult> => {
      let rebuilt: { plan: ClientConfigPlan; next: string };
      try { rebuilt = await this.plan(preview.client); } catch (error) { return failure(error, 'client_config_read_failed'); }
      const { plan, next } = rebuilt;
      if (plan.port !== preview.port) return { ok: false, code: 'client_config_port_changed' };
      if (plan.fileExists !== preview.fileExists || plan.contentSha256 !== preview.contentSha256) return { ok: false, code: 'client_config_changed_since_preview' };
      if (plan.filePath !== preview.filePath || plan.backupPath !== preview.backupPath || plan.action !== preview.action
        || !sameEntry(plan.entry, preview.entry)) return { ok: false, code: 'client_config_plan_mismatch' };
      try { await writeClientConfig(plan.client, plan.filePath, next); } catch (error) {
        // 照搬的 writeClientConfig 自己拋的 LocalMcpConfigError（例如 conflict）保留原代碼。
        return failure(error, 'client_config_write_failed');
      }
      return { ok: true, client: plan.client, filePath: plan.filePath, backupPath: plan.backupPath };
    });
  }
}
