// T3.4 client 設定：在暫存資料夾放假的設定檔，只斷言預覽結果、寫入後的檔案內容、備份內容與錯誤代碼。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addCodexManagedBlock, LocalMcpConfigError, updateClaudeManagedEntry } from '../../src/main/mcp/client-config.ts';
import { CLIENT_CONFIG_BACKUP_SUFFIX, McpLocalClients, resolveStdioBridgePath, type ClientConfigPlan } from '../../src/main/mcp/index.ts';
import { FAKE_BRIDGE_PATH, FAKE_CLAUDE_CONFIG, FAKE_CLAUDE_INVALID, FAKE_CODEX_CONFIG, FAKE_CODEX_CONFIG_UNMANAGED, FAKE_NODE_COMMAND,
  FAKE_PORT } from '../fixtures/client-config.ts';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

interface Setup { root: string; claudePath: string; codexPath: string; clients: McpLocalClients; port: { value: number | null } }

/** 暫存資料夾：home/.claude.json 與 home/.codex/config.toml；內容為 undefined 時不建立檔案。 */
async function setup(files: { claude?: string; codex?: string } = {}): Promise<Setup> {
  const root = await mkdtemp(join(tmpdir(), 'linebridge-client-config-'));
  dirs.push(root);
  const claudePath = join(root, '.claude.json');
  const codexPath = join(root, '.codex', 'config.toml');
  await mkdir(join(root, '.codex'));
  if (files.claude !== undefined) await writeFile(claudePath, files.claude, 'utf8');
  if (files.codex !== undefined) await writeFile(codexPath, files.codex, 'utf8');
  const port: { value: number | null } = { value: FAKE_PORT };
  const clients = new McpLocalClients({ claudeConfigPath: claudePath, codexConfigPath: codexPath, nodeCommand: FAKE_NODE_COMMAND,
    bridgePath: FAKE_BRIDGE_PATH, getPort: () => port.value });
  return { root, claudePath, codexPath, clients, port };
}

/** 資料夾內所有檔案的相對路徑與內容。 */
async function snapshot(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    result[full.slice(root.length)] = await readFile(full, 'utf8');
  }
  return result;
}

async function preview(clients: McpLocalClients, client: 'claude' | 'codex'): Promise<ClientConfigPlan> {
  const result = await clients.previewConnect(client);
  if (!result.ok) throw new Error(result.code);
  return result.plan;
}

const URL = `http://127.0.0.1:${FAKE_PORT}/mcp`;
const CODEX_BLOCK = ['# >>> LINEBRIDGE MCP (managed by LineBridge; do not edit)', '[mcp_servers.linebridge]', `url = "${URL}"`,
  '# <<< LINEBRIDGE MCP'].join('\n');

describe('merge functions', () => {
  it('appends the managed Codex block and keeps the rest of the file', () => {
    expect(addCodexManagedBlock(FAKE_CODEX_CONFIG, FAKE_PORT)).toBe(`${FAKE_CODEX_CONFIG}\n${CODEX_BLOCK}\n`);
  });

  it('replaces an existing managed Codex block with the new port', () => {
    const old = addCodexManagedBlock(FAKE_CODEX_CONFIG, 40000);
    expect(addCodexManagedBlock(old, FAKE_PORT)).toBe(`${FAKE_CODEX_CONFIG}\n${CODEX_BLOCK}\n`);
  });

  it('refuses a linebridge table outside the managed block', () => {
    expect(() => addCodexManagedBlock(FAKE_CODEX_CONFIG_UNMANAGED, FAKE_PORT)).toThrow(new LocalMcpConfigError('client_config_conflict'));
  });

  it('sets mcpServers.linebridge and keeps the other keys and servers', () => {
    const entry = { command: 'node', args: [FAKE_BRIDGE_PATH], env: { LINEBRIDGE_MCP_URL: URL } };
    expect(JSON.parse(updateClaudeManagedEntry(FAKE_CLAUDE_CONFIG, entry))).toEqual({
      numStartups: 3, theme: 'dark', mcpServers: { 'fake-other': { command: 'fake-cmd', args: ['--flag'] }, linebridge: entry } });
  });

  it('refuses invalid Claude JSON', () => {
    expect(() => updateClaudeManagedEntry(FAKE_CLAUDE_INVALID, {})).toThrow(new LocalMcpConfigError('client_config_invalid'));
  });
});

describe('previewConnect', () => {
  it('returns the plan and writes, creates or backs up nothing', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG, codex: FAKE_CODEX_CONFIG });
    const before = await snapshot(s.root);
    const claude = await preview(s.clients, 'claude');
    const codex = await preview(s.clients, 'codex');
    expect(await snapshot(s.root)).toEqual(before);
    expect(claude).toMatchObject({ client: 'claude', filePath: s.claudePath, fileExists: true, action: 'add', port: FAKE_PORT,
      backupPath: `${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`,
      entry: { client: 'claude', serverName: 'linebridge', transport: 'stdio', command: 'node', args: [FAKE_BRIDGE_PATH],
        env: { LINEBRIDGE_MCP_URL: URL } } });
    expect(codex).toMatchObject({ client: 'codex', filePath: s.codexPath, fileExists: true, action: 'add',
      backupPath: `${s.codexPath}${CLIENT_CONFIG_BACKUP_SUFFIX}`, entry: { client: 'codex', serverName: 'linebridge', transport: 'http', url: URL } });
  });

  it('plans no backup when the config file does not exist yet, and creates nothing', async () => {
    const s = await setup();
    const plan = await preview(s.clients, 'claude');
    expect(plan).toMatchObject({ fileExists: false, backupPath: null, action: 'add' });
    expect(await snapshot(s.root)).toEqual({});
  });

  it('returns codes for conflict, invalid JSON, a missing client folder and a stopped server', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_INVALID, codex: FAKE_CODEX_CONFIG_UNMANAGED });
    expect(await s.clients.previewConnect('codex')).toEqual({ ok: false, code: 'client_config_conflict' });
    expect(await s.clients.previewConnect('claude')).toEqual({ ok: false, code: 'client_config_invalid' });
    s.port.value = null;
    await writeFile(s.claudePath, FAKE_CLAUDE_CONFIG, 'utf8');
    expect(await s.clients.previewConnect('claude')).toEqual({ ok: false, code: 'client_config_server_not_running' });
    const missing = new McpLocalClients({ claudeConfigPath: join(s.root, 'absent', 'x.json'), codexConfigPath: join(s.root, 'absent', 'c.toml'),
      nodeCommand: 'node', bridgePath: FAKE_BRIDGE_PATH, getPort: () => FAKE_PORT });
    expect(await missing.previewConnect('codex')).toEqual({ ok: false, code: 'client_config_not_installed' });
  });

  it('keeps the lower error code when the config path cannot be read', async () => {
    const s = await setup({ codex: FAKE_CODEX_CONFIG });
    // 設定檔路徑是資料夾：讀取失敗，下層代碼 EISDIR 要保留在 cause。
    await mkdir(s.claudePath);
    expect(await s.clients.previewConnect('claude')).toEqual({ ok: false, code: 'client_config_read_failed', cause: 'EISDIR' });
  });
});

describe('applyConnect', () => {
  it('writes the merged Claude and Codex configs and backs up the originals', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG, codex: FAKE_CODEX_CONFIG });
    const claude = await preview(s.clients, 'claude');
    const codex = await preview(s.clients, 'codex');
    expect(await s.clients.applyConnect(claude)).toEqual({ ok: true, client: 'claude', filePath: s.claudePath, backupPath: claude.backupPath });
    expect(await s.clients.applyConnect(codex)).toEqual({ ok: true, client: 'codex', filePath: s.codexPath, backupPath: codex.backupPath });
    expect(JSON.parse(await readFile(s.claudePath, 'utf8'))).toEqual({ numStartups: 3, theme: 'dark', mcpServers: {
      'fake-other': { command: 'fake-cmd', args: ['--flag'] },
      linebridge: { command: 'node', args: [FAKE_BRIDGE_PATH], env: { LINEBRIDGE_MCP_URL: URL } } } });
    expect(await readFile(s.codexPath, 'utf8')).toBe(`${FAKE_CODEX_CONFIG}\n${CODEX_BLOCK}\n`);
    expect(await readFile(`${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`, 'utf8')).toBe(FAKE_CLAUDE_CONFIG);
    expect(await readFile(`${s.codexPath}${CLIENT_CONFIG_BACKUP_SUFFIX}`, 'utf8')).toBe(FAKE_CODEX_CONFIG);
  });

  it('creates a missing config file without a backup', async () => {
    const s = await setup();
    const plan = await preview(s.clients, 'codex');
    expect(await s.clients.applyConnect(plan)).toEqual({ ok: true, client: 'codex', filePath: s.codexPath, backupPath: null });
    expect(await snapshot(s.root)).toEqual({ [s.codexPath.slice(s.root.length)]: `${CODEX_BLOCK}\n` });
  });

  it('marks a rewrite of its own entry as replace', async () => {
    const s = await setup({ codex: addCodexManagedBlock(FAKE_CODEX_CONFIG, 40000) });
    expect((await preview(s.clients, 'codex')).action).toBe('replace');
  });

  it('writes nothing when the file changed after the preview', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG });
    const plan = await preview(s.clients, 'claude');
    const changed = FAKE_CLAUDE_CONFIG.replace('"dark"', '"light"');
    await writeFile(s.claudePath, changed, 'utf8');
    expect(await s.clients.applyConnect(plan)).toEqual({ ok: false, code: 'client_config_changed_since_preview' });
    expect(await readFile(s.claudePath, 'utf8')).toBe(changed);
    expect(existsSync(`${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`)).toBe(false);
  });

  it('writes nothing when a missing file was created after the preview', async () => {
    const s = await setup();
    const plan = await preview(s.clients, 'codex');
    await writeFile(s.codexPath, FAKE_CODEX_CONFIG, 'utf8');
    expect(await s.clients.applyConnect(plan)).toEqual({ ok: false, code: 'client_config_changed_since_preview' });
    expect(await readFile(s.codexPath, 'utf8')).toBe(FAKE_CODEX_CONFIG);
  });

  it('writes nothing when the server port changed or the plan was altered', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG });
    const before = await snapshot(s.root);
    const plan = await preview(s.clients, 'claude');
    const altered: ClientConfigPlan = { ...plan, entry: { ...plan.entry, serverName: 'other' } as ClientConfigPlan['entry'] };
    expect(await s.clients.applyConnect(altered)).toEqual({ ok: false, code: 'client_config_plan_mismatch' });
    expect(await s.clients.applyConnect({ ...plan, filePath: join(s.root, 'elsewhere.json') })).toEqual({ ok: false, code: 'client_config_plan_mismatch' });
    s.port.value = FAKE_PORT + 1;
    expect(await s.clients.applyConnect(plan)).toEqual({ ok: false, code: 'client_config_port_changed' });
    expect(await snapshot(s.root)).toEqual(before);
  });
});

describe('resolveStdioBridgePath', () => {
  it('points at app.asar.unpacked when packaged and at the project out folder in development', () => {
    expect(resolveStdioBridgePath('C:\\App\\resources\\app.asar', true))
      .toBe(join('C:\\App\\resources\\app.asar.unpacked', 'out', 'main', 'mcp-stdio-bridge.mjs'));
    expect(resolveStdioBridgePath('C:\\repo\\main', false)).toBe(join('C:\\repo\\main', 'out', 'main', 'mcp-stdio-bridge.mjs'));
  });
});
