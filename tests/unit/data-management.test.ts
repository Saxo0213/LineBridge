// T4.4 資料管理與 MCP client 設定：清除請求（暫存資料夾裡的假資料目錄）、IPC handler（注入假的動作）。只斷言輸入輸出。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLEAR_DATA_ARG_PREFIX, ELECTRON_LOCK_FILE, clearDataItems, clearDataRelaunchArgs, consumeClearDataRequest,
  writeClearDataRequest } from '../../src/main/data-reset.ts';
import { createDataIpcHandlers, type DataIpcDeps, type DataIpcMcpClients } from '../../src/main/ipc/index.ts';
import { resolveAppPaths, type AppPaths } from '../../src/main/paths.ts';
import type { McpClientConfigPlan } from '../../src/shared/ipc-contract.ts';
import type { Locale } from '../../src/shared/i18n/index.ts';
import { FAKE_INITIAL_SETTINGS, EXPECTED_LOCALE_INVALID, EXPECTED_LOCALE_OK, EXPECTED_LOCALE_SET, EXPECTED_LOCALE_WRITE_ERRORS, EXPECTED_LOCALE_WRITE_FAILED,
  FAKE_BAD_LOCALE_INPUTS, FAKE_CLAUDE_PLAN, FAKE_CODEX_PLAN, FAKE_DATA_DIR, FAKE_DATA_FILES, FAKE_LOCALE_INPUT,
  FAKE_LOCALE_WRITE_ERRNO } from '../fixtures/data-management.ts';
import { fakeCodedError } from '../fixtures/errors.ts';

let root: string | null = null;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

function setupDataDir(): AppPaths {
  root = mkdtempSync(join(tmpdir(), 'linebridge-t44-'));
  const paths = resolveAppPaths(root);
  for (const [relative, contents] of Object.entries(FAKE_DATA_FILES)) {
    const file = join(paths.dataDir, ...relative.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents, 'utf8');
  }
  return paths;
}

describe('clear data request', () => {
  it('deletes the data folder contents except the Electron lock file when the relaunch argument carries the token, and uses the request once', () => {
    const paths = setupDataDir();
    const token = writeClearDataRequest(paths);
    const argv = ['C:\\FakeApp\\LineBridge.exe', ...clearDataRelaunchArgs([], token)];
    expect(consumeClearDataRequest(paths, argv)).toEqual({ kind: 'cleared' });
    expect(readdirSync(paths.dataDir)).toEqual(['electron']);
    expect(readdirSync(paths.electronDir)).toEqual([ELECTRON_LOCK_FILE]);
    expect(existsSync(paths.clearRequestFile)).toBe(false);
    expect(consumeClearDataRequest(paths, argv)).toEqual({ kind: 'failed', code: 'data_reset_request_missing', cause: 'ENOENT' });
  });

  it('keeps the data when the token does not match, and removes the request', () => {
    const paths = setupDataDir();
    writeClearDataRequest(paths);
    const argv = [`${CLEAR_DATA_ARG_PREFIX}00000000-0000-4000-8000-000000000000`];
    expect(consumeClearDataRequest(paths, argv)).toEqual({ kind: 'failed', code: 'data_reset_token_mismatch', cause: null });
    expect(readFileSync(join(paths.dataDir, 'linebridge.db'), 'utf8')).toBe(FAKE_DATA_FILES['linebridge.db']);
    expect(existsSync(paths.clearRequestFile)).toBe(false);
  });

  it('does nothing without the argument, and keeps the data without a request file', () => {
    const paths = setupDataDir();
    expect(consumeClearDataRequest(paths, ['C:\\FakeApp\\LineBridge.exe'])).toEqual({ kind: 'none' });
    expect(consumeClearDataRequest(paths, [`${CLEAR_DATA_ARG_PREFIX}00000000-0000-4000-8000-000000000000`]))
      .toEqual({ kind: 'failed', code: 'data_reset_request_missing', cause: 'ENOENT' });
    expect(existsSync(join(paths.dataDir, 'linebridge.db'))).toBe(true);
  });

  it('keeps the data and reports the lower code when the request file cannot be read', () => {
    const paths = setupDataDir();
    mkdirSync(paths.clearRequestFile);
    expect(consumeClearDataRequest(paths, [`${CLEAR_DATA_ARG_PREFIX}00000000-0000-4000-8000-000000000000`]))
      .toEqual({ kind: 'failed', code: 'data_reset_request_unreadable', cause: 'EISDIR' });
    expect(existsSync(join(paths.dataDir, 'linebridge.db'))).toBe(true);
  });

  it('replaces an old clear argument when relaunching again', () => {
    expect(clearDataRelaunchArgs(['--fake-flag', `${CLEAR_DATA_ARG_PREFIX}old`], 'new'))
      .toEqual(['--fake-flag', `${CLEAR_DATA_ARG_PREFIX}new`]);
  });

  it('lists the items under the data folder for the confirm dialog', () => {
    expect(clearDataItems(resolveAppPaths('C:\\FakeLocalAppData')))
      .toEqual(['linebridge.db', 'attachments', 'logs', 'settings.json', 'electron']);
  });
});

interface FakeDeps { deps: DataIpcDeps; cleared: number[]; applied: McpClientConfigPlan[]; settings: { locale: Locale | null }; errors: unknown[] }

function fakeDeps(overrides: Partial<DataIpcDeps> = {}, mcp: Partial<DataIpcMcpClients> = {}): FakeDeps {
  const cleared: number[] = [];
  /** 假的設定儲存體：setLocale 寫入後的設定內容。 */
  const settings: { locale: Locale | null } = { ...FAKE_INITIAL_SETTINGS };
  const applied: McpClientConfigPlan[] = [];
  const mcpClients: DataIpcMcpClients = {
    preview: (client) => Promise.resolve({ ok: true, plan: client === 'claude' ? FAKE_CLAUDE_PLAN : FAKE_CODEX_PLAN }),
    apply: (plan) => { applied.push(plan); return Promise.resolve({ ok: true, client: plan.client, filePath: plan.filePath, backupPath: plan.backupPath }); },
    ...mcp,
  };
  return {
    deps: { dataDir: FAKE_DATA_DIR, clearItems: ['linebridge.db', 'attachments'], openFolder: () => Promise.resolve(''),
      requestClear: () => { cleared.push(1); }, mcpClients, setLocale: (locale) => { settings.locale = locale; }, ...overrides },
    cleared, applied, settings, errors: [],
  };
}

describe('data IPC', () => {
  it('opens the data folder, and reports only a code when it fails', async () => {
    expect(await createDataIpcHandlers(fakeDeps().deps).openFolder()).toEqual({ ok: true, value: null });
    const failing = fakeDeps({ openFolder: () => Promise.resolve('Fake free text error') });
    expect(await createDataIpcHandlers(failing.deps).openFolder()).toEqual({ ok: false, code: 'dashboard_open_folder_failed', cause: null });
  });

  it('previews the clear without clearing, and clears only for the previewed folder', () => {
    const fake = fakeDeps();
    const handlers = createDataIpcHandlers(fake.deps);
    expect(handlers.previewClear()).toEqual({ ok: true, value: { dataDir: FAKE_DATA_DIR, items: ['linebridge.db', 'attachments'] } });
    expect(fake.cleared).toEqual([]);
    expect(handlers.applyClear({ dataDir: 'C:\\Other\\LineBridge' })).toEqual({ ok: false, code: 'dashboard_clear_mismatch', cause: null });
    expect(handlers.applyClear({ dataDir: FAKE_DATA_DIR, extra: 1 })).toEqual({ ok: false, code: 'dashboard_invalid_input', cause: null });
    expect(fake.cleared).toEqual([]);
    expect(handlers.applyClear({ dataDir: FAKE_DATA_DIR })).toEqual({ ok: true, value: null });
    expect(fake.cleared).toEqual([1]);
  });

  it('reports a failed clear request with the lower errno code', () => {
    const fake = fakeDeps({ requestClear: () => { throw Object.assign(new Error('fake'), { code: 'EACCES' }); } });
    expect(createDataIpcHandlers(fake.deps).applyClear({ dataDir: FAKE_DATA_DIR })).toEqual({ ok: false, code: 'dashboard_write_failed', cause: 'EACCES' });
  });

  it('returns a preview without writing, and writes only a valid previewed plan', async () => {
    const fake = fakeDeps();
    const written: string[] = [];
    const handlers = createDataIpcHandlers(fake.deps, { onMcpConfigWritten: (client) => written.push(client) });
    expect(await handlers.mcpPreview('codex')).toEqual({ ok: true, value: FAKE_CODEX_PLAN });
    expect(fake.applied).toEqual([]);
    expect(await handlers.mcpApply(FAKE_CLAUDE_PLAN)).toEqual({ ok: true,
      value: { client: 'claude', filePath: FAKE_CLAUDE_PLAN.filePath, backupPath: FAKE_CLAUDE_PLAN.backupPath } });
    expect(fake.applied).toEqual([FAKE_CLAUDE_PLAN]);
    expect(written).toEqual(['claude']);
  });

  it.each([
    ['an unknown client', 'preview', 'vscode'],
    ['an extra field', 'apply', { ...FAKE_CLAUDE_PLAN, extra: 1 }],
    ['an entry for another client', 'apply', { ...FAKE_CLAUDE_PLAN, client: 'codex' }],
    ['a bad port', 'apply', { ...FAKE_CODEX_PLAN, port: 0 }],
    ['a bad hash', 'apply', { ...FAKE_CODEX_PLAN, contentSha256: 'not-a-hash' }],
  ] as const)('rejects %s without writing', async (_name, kind, input) => {
    const fake = fakeDeps();
    const handlers = createDataIpcHandlers(fake.deps);
    const result = kind === 'preview' ? await handlers.mcpPreview(input) : await handlers.mcpApply(input);
    expect(result).toEqual({ ok: false, code: 'dashboard_invalid_input', cause: null });
    expect(fake.applied).toEqual([]);
  });

  it('keeps the client config code and its lower code as the cause', async () => {
    const fake = fakeDeps({}, {
      preview: () => Promise.resolve({ ok: false, code: 'client_config_not_installed' }),
      apply: () => Promise.resolve({ ok: false, code: 'client_config_write_failed', cause: 'EACCES' }),
    });
    const errors: unknown[] = [];
    const handlers = createDataIpcHandlers(fake.deps, { onError: (code, cause) => errors.push([code, cause]) });
    expect(await handlers.mcpPreview('claude')).toEqual({ ok: false, code: 'dashboard_mcp_config_failed', cause: 'client_config_not_installed' });
    expect(await handlers.mcpApply(FAKE_CODEX_PLAN)).toEqual({ ok: false, code: 'dashboard_mcp_config_failed', cause: 'client_config_write_failed:EACCES' });
    expect(errors).toEqual([['dashboard_mcp_config_failed', 'client_config_not_installed'],
      ['dashboard_mcp_config_failed', 'client_config_write_failed:EACCES']]);
  });

  it('reports unavailable without the MCP client config', async () => {
    const handlers = createDataIpcHandlers(fakeDeps({ mcpClients: null }).deps);
    expect(await handlers.mcpPreview('claude')).toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
    expect(await handlers.mcpApply(FAKE_CLAUDE_PLAN)).toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
  });

  it('sets the interface language', () => {
    const fake = fakeDeps();
    expect(createDataIpcHandlers(fake.deps).setLocale(FAKE_LOCALE_INPUT)).toEqual(EXPECTED_LOCALE_OK);
    expect(fake.settings).toEqual(EXPECTED_LOCALE_SET);
  });

  it.each(FAKE_BAD_LOCALE_INPUTS)('rejects the language input %j without changing it', (input) => {
    const fake = fakeDeps();
    expect(createDataIpcHandlers(fake.deps).setLocale(input)).toEqual(EXPECTED_LOCALE_INVALID);
    expect(fake.settings).toEqual(FAKE_INITIAL_SETTINGS);
  });

  it('reports a failed language write with the lower errno code', () => {
    const fake = fakeDeps({ setLocale: () => { throw fakeCodedError(FAKE_LOCALE_WRITE_ERRNO); } });
    const errors: unknown[] = [];
    const handlers = createDataIpcHandlers(fake.deps, { onError: (code, cause) => errors.push([code, cause]) });
    expect(handlers.setLocale(FAKE_LOCALE_INPUT)).toEqual(EXPECTED_LOCALE_WRITE_FAILED);
    expect(errors).toEqual(EXPECTED_LOCALE_WRITE_ERRORS);
  });
});
