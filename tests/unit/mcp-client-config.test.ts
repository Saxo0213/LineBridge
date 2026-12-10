// T3.4 client 設定：在暫存資料夾放假的設定檔，只斷言預覽結果、寫入後的檔案內容、備份內容與錯誤代碼。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addCodexManagedBlock, LocalMcpConfigError, updateClaudeManagedEntry } from '../../src/main/mcp/client-config.ts';
import { CLIENT_CONFIG_BACKUP_SUFFIX, clientSetupCommands, McpLocalClients, resolveStdioBridgePath, type ClientConfigPlan } from '../../src/main/mcp/index.ts';
import { FAKE_BRIDGE_PATH, FAKE_CLAUDE_CONFIG, FAKE_CLAUDE_INVALID, FAKE_CODEX_CONFIG, FAKE_CODEX_CONFIG_UNMANAGED, FAKE_NODE_COMMAND,
  FAKE_PORT } from '../fixtures/client-config.ts';
import {
  CLAUDE_CLIENT, CODEX_CLIENT, CONFLICT_CODE, EXPECTED_CHANGED_SINCE_PREVIEW_RESULT, EXPECTED_CLAUDE_APPLY_OK, EXPECTED_CLAUDE_PLAN,
  EXPECTED_CODEX_APPLY_OK, EXPECTED_CODEX_PLAN, EXPECTED_CONFLICT_RESULT, EXPECTED_INVALID_RESULT, EXPECTED_MERGED_CLAUDE_CONFIG,
  EXPECTED_MERGED_CODEX_CONFIG, EXPECTED_NEW_CODEX_CONFIG, EXPECTED_NEW_FILE_PLAN, EXPECTED_NO_BACKUP, EXPECTED_NOT_INSTALLED_RESULT, EXPECTED_PLAN_MISMATCH_RESULT,
  EXPECTED_PORT_CHANGED_RESULT, EXPECTED_READ_FAILED_RESULT, EXPECTED_REPLACE_ACTION, EXPECTED_SERVER_NOT_RUNNING_RESULT, FAKE_ABSENT_CLAUDE_FILE_NAME,
  FAKE_ABSENT_CODEX_FILE_NAME, FAKE_ABSENT_DIR_NAME, FAKE_ALTERED_SERVER_NAME, FAKE_BRIDGE_PATH_CASES, FAKE_CHANGED_PORT, FAKE_CLAUDE_ENTRY,
  FAKE_CLAUDE_FILE_NAME, FAKE_CLAUDE_THEME_AFTER, FAKE_CLAUDE_THEME_BEFORE, FAKE_CODEX_DIR_NAME, FAKE_CODEX_FILE_NAME, FAKE_ELSEWHERE_FILE_NAME,
  FAKE_EMPTY_ENTRY, FAKE_OLD_PORT, FAKE_TEMP_DIR_PREFIX, INVALID_CODE, EXPECTED_EMPTY_DIR_SNAPSHOT, FAKE_STOPPED_PORT,
  EXPECTED_BACKUP_FILE_EXISTS, EXPECTED_SETUP_COMMANDS,
} from '../fixtures/mcp-client-config-data.ts';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

interface Setup { root: string; claudePath: string; codexPath: string; clients: McpLocalClients; port: { value: number | null } }

/** 暫存資料夾：home/.claude.json 與 home/.codex/config.toml；內容為 undefined 時不建立檔案。 */
async function setup(files: { claude?: string; codex?: string } = {}): Promise<Setup> {
  const root = await mkdtemp(join(tmpdir(), FAKE_TEMP_DIR_PREFIX));
  dirs.push(root);
  const claudePath = join(root, FAKE_CLAUDE_FILE_NAME);
  const codexPath = join(root, FAKE_CODEX_DIR_NAME, FAKE_CODEX_FILE_NAME);
  await mkdir(join(root, FAKE_CODEX_DIR_NAME));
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

describe('merge functions', () => {
  it('appends the managed Codex block and keeps the rest of the file', () => {
    expect(addCodexManagedBlock(FAKE_CODEX_CONFIG, FAKE_PORT)).toBe(EXPECTED_MERGED_CODEX_CONFIG);
  });

  it('replaces an existing managed Codex block with the new port', () => {
    const old = addCodexManagedBlock(FAKE_CODEX_CONFIG, FAKE_OLD_PORT);
    expect(addCodexManagedBlock(old, FAKE_PORT)).toBe(EXPECTED_MERGED_CODEX_CONFIG);
  });

  it('refuses a linebridge table outside the managed block', () => {
    expect(() => addCodexManagedBlock(FAKE_CODEX_CONFIG_UNMANAGED, FAKE_PORT)).toThrow(new LocalMcpConfigError(CONFLICT_CODE));
  });

  it('sets mcpServers.linebridge and keeps the other keys and servers', () => {
    expect(JSON.parse(updateClaudeManagedEntry(FAKE_CLAUDE_CONFIG, FAKE_CLAUDE_ENTRY))).toEqual(EXPECTED_MERGED_CLAUDE_CONFIG);
  });

  it('refuses invalid Claude JSON', () => {
    expect(() => updateClaudeManagedEntry(FAKE_CLAUDE_INVALID, FAKE_EMPTY_ENTRY)).toThrow(new LocalMcpConfigError(INVALID_CODE));
  });
});

describe('previewConnect', () => {
  it('returns the plan and writes, creates or backs up nothing', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG, codex: FAKE_CODEX_CONFIG });
    const before = await snapshot(s.root);
    const claude = await preview(s.clients, CLAUDE_CLIENT);
    const codex = await preview(s.clients, CODEX_CLIENT);
    expect(await snapshot(s.root)).toEqual(before);
    expect(claude).toMatchObject({ ...EXPECTED_CLAUDE_PLAN, filePath: s.claudePath, backupPath: `${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}` });
    expect(codex).toMatchObject({ ...EXPECTED_CODEX_PLAN, filePath: s.codexPath, backupPath: `${s.codexPath}${CLIENT_CONFIG_BACKUP_SUFFIX}` });
  });

  it('plans no backup when the config file does not exist yet, and creates nothing', async () => {
    const s = await setup();
    const plan = await preview(s.clients, CLAUDE_CLIENT);
    expect(plan).toMatchObject(EXPECTED_NEW_FILE_PLAN);
    expect(await snapshot(s.root)).toEqual(EXPECTED_EMPTY_DIR_SNAPSHOT);
  });

  it('returns codes for conflict, invalid JSON, a missing client folder and a stopped server', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_INVALID, codex: FAKE_CODEX_CONFIG_UNMANAGED });
    expect(await s.clients.previewConnect(CODEX_CLIENT)).toEqual(EXPECTED_CONFLICT_RESULT);
    expect(await s.clients.previewConnect(CLAUDE_CLIENT)).toEqual(EXPECTED_INVALID_RESULT);
    s.port.value = FAKE_STOPPED_PORT;
    await writeFile(s.claudePath, FAKE_CLAUDE_CONFIG, 'utf8');
    expect(await s.clients.previewConnect(CLAUDE_CLIENT)).toEqual(EXPECTED_SERVER_NOT_RUNNING_RESULT);
    const missing = new McpLocalClients({ claudeConfigPath: join(s.root, FAKE_ABSENT_DIR_NAME, FAKE_ABSENT_CLAUDE_FILE_NAME),
      codexConfigPath: join(s.root, FAKE_ABSENT_DIR_NAME, FAKE_ABSENT_CODEX_FILE_NAME),
      nodeCommand: FAKE_NODE_COMMAND, bridgePath: FAKE_BRIDGE_PATH, getPort: () => FAKE_PORT });
    expect(await missing.previewConnect(CODEX_CLIENT)).toEqual(EXPECTED_NOT_INSTALLED_RESULT);
  });

  it('keeps the lower error code when the config path cannot be read', async () => {
    const s = await setup({ codex: FAKE_CODEX_CONFIG });
    // 設定檔路徑是資料夾：讀取失敗，下層代碼 EISDIR 要保留在 cause。
    await mkdir(s.claudePath);
    expect(await s.clients.previewConnect(CLAUDE_CLIENT)).toEqual(EXPECTED_READ_FAILED_RESULT);
  });
});

describe('applyConnect', () => {
  it('writes the merged Claude and Codex configs and backs up the originals', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG, codex: FAKE_CODEX_CONFIG });
    const claude = await preview(s.clients, CLAUDE_CLIENT);
    const codex = await preview(s.clients, CODEX_CLIENT);
    expect(await s.clients.applyConnect(claude)).toEqual({ ...EXPECTED_CLAUDE_APPLY_OK, filePath: s.claudePath, backupPath: claude.backupPath });
    expect(await s.clients.applyConnect(codex)).toEqual({ ...EXPECTED_CODEX_APPLY_OK, filePath: s.codexPath, backupPath: codex.backupPath });
    expect(JSON.parse(await readFile(s.claudePath, 'utf8'))).toEqual(EXPECTED_MERGED_CLAUDE_CONFIG);
    expect(await readFile(s.codexPath, 'utf8')).toBe(EXPECTED_MERGED_CODEX_CONFIG);
    expect(await readFile(`${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`, 'utf8')).toBe(FAKE_CLAUDE_CONFIG);
    expect(await readFile(`${s.codexPath}${CLIENT_CONFIG_BACKUP_SUFFIX}`, 'utf8')).toBe(FAKE_CODEX_CONFIG);
  });

  it('creates a missing config file without a backup', async () => {
    const s = await setup();
    const plan = await preview(s.clients, CODEX_CLIENT);
    expect(await s.clients.applyConnect(plan)).toEqual({ ...EXPECTED_CODEX_APPLY_OK, filePath: s.codexPath, ...EXPECTED_NO_BACKUP });
    expect(await snapshot(s.root)).toEqual({ [s.codexPath.slice(s.root.length)]: EXPECTED_NEW_CODEX_CONFIG });
  });

  it('marks a rewrite of its own entry as replace', async () => {
    const s = await setup({ codex: addCodexManagedBlock(FAKE_CODEX_CONFIG, FAKE_OLD_PORT) });
    expect((await preview(s.clients, CODEX_CLIENT)).action).toBe(EXPECTED_REPLACE_ACTION);
  });

  it('writes nothing when the file changed after the preview', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG });
    const plan = await preview(s.clients, CLAUDE_CLIENT);
    const changed = FAKE_CLAUDE_CONFIG.replace(FAKE_CLAUDE_THEME_BEFORE, FAKE_CLAUDE_THEME_AFTER);
    await writeFile(s.claudePath, changed, 'utf8');
    expect(await s.clients.applyConnect(plan)).toEqual(EXPECTED_CHANGED_SINCE_PREVIEW_RESULT);
    expect(await readFile(s.claudePath, 'utf8')).toBe(changed);
    expect(existsSync(`${s.claudePath}${CLIENT_CONFIG_BACKUP_SUFFIX}`)).toBe(EXPECTED_BACKUP_FILE_EXISTS);
  });

  it('writes nothing when a missing file was created after the preview', async () => {
    const s = await setup();
    const plan = await preview(s.clients, CODEX_CLIENT);
    await writeFile(s.codexPath, FAKE_CODEX_CONFIG, 'utf8');
    expect(await s.clients.applyConnect(plan)).toEqual(EXPECTED_CHANGED_SINCE_PREVIEW_RESULT);
    expect(await readFile(s.codexPath, 'utf8')).toBe(FAKE_CODEX_CONFIG);
  });

  it('writes nothing when the server port changed or the plan was altered', async () => {
    const s = await setup({ claude: FAKE_CLAUDE_CONFIG });
    const before = await snapshot(s.root);
    const plan = await preview(s.clients, CLAUDE_CLIENT);
    const altered: ClientConfigPlan = { ...plan, entry: { ...plan.entry, serverName: FAKE_ALTERED_SERVER_NAME } as ClientConfigPlan['entry'] };
    expect(await s.clients.applyConnect(altered)).toEqual(EXPECTED_PLAN_MISMATCH_RESULT);
    expect(await s.clients.applyConnect({ ...plan, filePath: join(s.root, FAKE_ELSEWHERE_FILE_NAME) })).toEqual(EXPECTED_PLAN_MISMATCH_RESULT);
    s.port.value = FAKE_CHANGED_PORT;
    expect(await s.clients.applyConnect(plan)).toEqual(EXPECTED_PORT_CHANGED_RESULT);
    expect(await snapshot(s.root)).toEqual(before);
  });
});

describe('clientSetupCommands', () => {
  it('gives the MCP URL and the HTTP and stdio mcpServers JSON for other agents', () => {
    expect(clientSetupCommands(FAKE_PORT, FAKE_NODE_COMMAND, FAKE_BRIDGE_PATH)).toEqual(EXPECTED_SETUP_COMMANDS);
  });
});

describe('resolveStdioBridgePath', () => {
  it('points at app.asar.unpacked when packaged and at the project out folder in development', () => {
    for (const [appPath, packaged, expected] of FAKE_BRIDGE_PATH_CASES) expect(resolveStdioBridgePath(appPath, packaged)).toBe(expected);
  });
});
