// T4.4 資料管理與 MCP client 設定：清除請求（暫存資料夾裡的假資料目錄）、IPC handler（注入假的動作）。只斷言輸入輸出。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clearDataItems, clearDataRelaunchArgs, consumeClearDataRequest,
  writeClearDataRequest } from '../../src/main/data-reset.ts';
import { createDataIpcHandlers, type DataIpcDeps, type DataIpcMcpClients } from '../../src/main/ipc/index.ts';
import { resolveAppPaths, type AppPaths } from '../../src/main/paths.ts';
import type { Locale } from '../../src/shared/i18n/index.ts';
import { FAKE_INITIAL_SETTINGS, EXPECTED_LOCALE_INVALID, EXPECTED_LOCALE_OK, EXPECTED_LOCALE_SET, EXPECTED_LOCALE_WRITE_ERRORS, EXPECTED_LOCALE_WRITE_FAILED,
  FAKE_BAD_LOCALE_INPUTS, FAKE_CLAUDE_PLAN, FAKE_CODEX_PLAN, FAKE_DATA_DIR, FAKE_DATA_FILES, FAKE_LOCALE_INPUT,
  FAKE_LOCALE_WRITE_ERRNO, EXPECTED_CLAUDE_APPLY_RESULT, EXPECTED_CLEAR_CLEARED, EXPECTED_CLEAR_ITEMS, EXPECTED_CLEAR_MISMATCH,
  EXPECTED_CLEAR_NONE, EXPECTED_CLEAR_PREVIEW, EXPECTED_CLEAR_REQUEST_MISSING, EXPECTED_CLEAR_REQUEST_UNREADABLE,
  EXPECTED_CLEAR_TOKEN_MISMATCH, EXPECTED_CLEAR_WRITE_FAILED, EXPECTED_CODEX_PREVIEW_RESULT, EXPECTED_DATA_DIR_AFTER_CLEAR,
  EXPECTED_DISK_CLAUDE_WRITTEN, EXPECTED_DISK_CLEAR_REQUESTED, EXPECTED_DISK_UNCHANGED, EXPECTED_INVALID_INPUT, EXPECTED_MCP_APPLY_FAILED,
  EXPECTED_MCP_ERRORS, EXPECTED_MCP_PREVIEW_FAILED, EXPECTED_NEW_RELAUNCH_ARGS, EXPECTED_OK_NULL, EXPECTED_OPEN_FOLDER_FAILED,
  EXPECTED_UNAVAILABLE, EXPECTED_WRITTEN_CLIENTS, FAKE_ARGV_WITHOUT_CLEAR, FAKE_CLAUDE_CLIENT_INPUT, FAKE_CLEAR_INPUT, FAKE_CLEAR_WRITE_ERRNO,
  FAKE_CODEX_CLIENT_INPUT, FAKE_DB_FILE_NAME, FAKE_EMPTY_RELAUNCH_ARGS, FAKE_EXE_PATH, FAKE_EXTRA_FIELD_CLEAR_INPUT, FAKE_INVALID_MCP_INPUTS,
  FAKE_IPC_CLEAR_ITEMS, FAKE_LOCAL_APP_DATA, FAKE_MCP_APPLY_WRITE_FAILED, FAKE_MCP_PREVIEW_NOT_INSTALLED, FAKE_NEW_TOKEN,
  FAKE_OLD_RELAUNCH_ARGS, FAKE_OPEN_FOLDER_ERROR, FAKE_OPEN_FOLDER_OK, FAKE_OTHER_DIR_CLEAR_INPUT, FAKE_OTHER_TOKEN_ARGV,
  fakeInitialDisk, fakeMcpClients, type FakeDataDisk, EXPECTED_ELECTRON_DIR_AFTER_CLEAR, FAKE_CLEAR_REQUESTED, FAKE_NO_DEP_OVERRIDES,
  FAKE_NO_MCP_CLIENTS_OVERRIDES, FAKE_TEMP_DIR_PREFIX, MCP_PREVIEW_KIND, EXPECTED_CLEAR_REQUEST_FILE_EXISTS,
  EXPECTED_DB_FILE_KEPT, EXPECTED_COMMANDS_NOT_RUNNING, EXPECTED_SETUP_COMMANDS_RESULT,
  FAKE_COMMANDS_NOT_RUNNING } from '../fixtures/data-management.ts';
import { fakeCodedError } from '../fixtures/errors.ts';

let root: string | null = null;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

function setupDataDir(): AppPaths {
  root = mkdtempSync(join(tmpdir(), FAKE_TEMP_DIR_PREFIX));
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
    const argv = [FAKE_EXE_PATH, ...clearDataRelaunchArgs(FAKE_EMPTY_RELAUNCH_ARGS, token)];
    expect(consumeClearDataRequest(paths, argv)).toEqual(EXPECTED_CLEAR_CLEARED);
    expect(readdirSync(paths.dataDir)).toEqual(EXPECTED_DATA_DIR_AFTER_CLEAR);
    expect(readdirSync(paths.electronDir)).toEqual(EXPECTED_ELECTRON_DIR_AFTER_CLEAR);
    expect(existsSync(paths.clearRequestFile)).toBe(EXPECTED_CLEAR_REQUEST_FILE_EXISTS);
    expect(consumeClearDataRequest(paths, argv)).toEqual(EXPECTED_CLEAR_REQUEST_MISSING);
  });

  it('keeps the data when the token does not match, and removes the request', () => {
    const paths = setupDataDir();
    writeClearDataRequest(paths);
    expect(consumeClearDataRequest(paths, FAKE_OTHER_TOKEN_ARGV)).toEqual(EXPECTED_CLEAR_TOKEN_MISMATCH);
    expect(readFileSync(join(paths.dataDir, FAKE_DB_FILE_NAME), 'utf8')).toBe(FAKE_DATA_FILES[FAKE_DB_FILE_NAME]);
    expect(existsSync(paths.clearRequestFile)).toBe(EXPECTED_CLEAR_REQUEST_FILE_EXISTS);
  });

  it('does nothing without the argument, and keeps the data without a request file', () => {
    const paths = setupDataDir();
    expect(consumeClearDataRequest(paths, FAKE_ARGV_WITHOUT_CLEAR)).toEqual(EXPECTED_CLEAR_NONE);
    expect(consumeClearDataRequest(paths, FAKE_OTHER_TOKEN_ARGV)).toEqual(EXPECTED_CLEAR_REQUEST_MISSING);
    expect(existsSync(join(paths.dataDir, FAKE_DB_FILE_NAME))).toBe(EXPECTED_DB_FILE_KEPT);
  });

  it('keeps the data and reports the lower code when the request file cannot be read', () => {
    const paths = setupDataDir();
    mkdirSync(paths.clearRequestFile);
    expect(consumeClearDataRequest(paths, FAKE_OTHER_TOKEN_ARGV)).toEqual(EXPECTED_CLEAR_REQUEST_UNREADABLE);
    expect(existsSync(join(paths.dataDir, FAKE_DB_FILE_NAME))).toBe(EXPECTED_DB_FILE_KEPT);
  });

  it('replaces an old clear argument when relaunching again', () => {
    expect(clearDataRelaunchArgs(FAKE_OLD_RELAUNCH_ARGS, FAKE_NEW_TOKEN)).toEqual(EXPECTED_NEW_RELAUNCH_ARGS);
  });

  it('lists the items under the data folder for the confirm dialog', () => {
    expect(clearDataItems(resolveAppPaths(FAKE_LOCAL_APP_DATA))).toEqual(EXPECTED_CLEAR_ITEMS);
  });
});

interface FakeDeps { deps: DataIpcDeps; disk: FakeDataDisk; settings: { locale: Locale | null } }

function fakeDeps(overrides: Partial<DataIpcDeps> = {}, mcp: Partial<DataIpcMcpClients> = {}): FakeDeps {
  /** 假的磁碟：清除請求與 MCP 設定檔寫入後的內容。 */
  const disk = fakeInitialDisk();
  /** 假的設定儲存體：setLocale 寫入後的設定內容。 */
  const settings: { locale: Locale | null } = { ...FAKE_INITIAL_SETTINGS };
  const mcpClients: DataIpcMcpClients = { ...fakeMcpClients(disk), ...mcp };
  return {
    deps: { dataDir: FAKE_DATA_DIR, clearItems: FAKE_IPC_CLEAR_ITEMS, openFolder: () => Promise.resolve(FAKE_OPEN_FOLDER_OK),
      requestClear: () => { disk.clearRequested = FAKE_CLEAR_REQUESTED; }, mcpClients, setLocale: (locale) => { settings.locale = locale; }, ...overrides },
    disk, settings,
  };
}

describe('data IPC', () => {
  it('opens the data folder, and reports only a code when it fails', async () => {
    expect(await createDataIpcHandlers(fakeDeps().deps).openFolder()).toEqual(EXPECTED_OK_NULL);
    const failing = fakeDeps({ openFolder: () => Promise.resolve(FAKE_OPEN_FOLDER_ERROR) });
    expect(await createDataIpcHandlers(failing.deps).openFolder()).toEqual(EXPECTED_OPEN_FOLDER_FAILED);
  });

  it('previews the clear without clearing, and clears only for the previewed folder', () => {
    const fake = fakeDeps();
    const handlers = createDataIpcHandlers(fake.deps);
    expect(handlers.previewClear()).toEqual(EXPECTED_CLEAR_PREVIEW);
    expect(fake.disk).toEqual(EXPECTED_DISK_UNCHANGED);
    expect(handlers.applyClear(FAKE_OTHER_DIR_CLEAR_INPUT)).toEqual(EXPECTED_CLEAR_MISMATCH);
    expect(handlers.applyClear(FAKE_EXTRA_FIELD_CLEAR_INPUT)).toEqual(EXPECTED_INVALID_INPUT);
    expect(fake.disk).toEqual(EXPECTED_DISK_UNCHANGED);
    expect(handlers.applyClear(FAKE_CLEAR_INPUT)).toEqual(EXPECTED_OK_NULL);
    expect(fake.disk).toEqual(EXPECTED_DISK_CLEAR_REQUESTED);
  });

  it('reports a failed clear request with the lower errno code', () => {
    const fake = fakeDeps({ requestClear: () => { throw fakeCodedError(FAKE_CLEAR_WRITE_ERRNO); } });
    expect(createDataIpcHandlers(fake.deps).applyClear(FAKE_CLEAR_INPUT)).toEqual(EXPECTED_CLEAR_WRITE_FAILED);
  });

  it('returns a preview without writing, and writes only a valid previewed plan', async () => {
    const fake = fakeDeps();
    const written: string[] = [];
    const handlers = createDataIpcHandlers(fake.deps, { onMcpConfigWritten: (client) => written.push(client) });
    expect(await handlers.mcpPreview(FAKE_CODEX_CLIENT_INPUT)).toEqual(EXPECTED_CODEX_PREVIEW_RESULT);
    expect(fake.disk).toEqual(EXPECTED_DISK_UNCHANGED);
    expect(await handlers.mcpApply(FAKE_CLAUDE_PLAN)).toEqual(EXPECTED_CLAUDE_APPLY_RESULT);
    expect(fake.disk).toEqual(EXPECTED_DISK_CLAUDE_WRITTEN);
    expect(written).toEqual(EXPECTED_WRITTEN_CLIENTS);
  });

  it.each(FAKE_INVALID_MCP_INPUTS)('rejects %s without writing', async (_name, kind, input) => {
    const fake = fakeDeps();
    const handlers = createDataIpcHandlers(fake.deps);
    const result = kind === MCP_PREVIEW_KIND ? await handlers.mcpPreview(input) : await handlers.mcpApply(input);
    expect(result).toEqual(EXPECTED_INVALID_INPUT);
    expect(fake.disk).toEqual(EXPECTED_DISK_UNCHANGED);
  });

  it('keeps the client config code and its lower code as the cause', async () => {
    const fake = fakeDeps(FAKE_NO_DEP_OVERRIDES, {
      preview: () => Promise.resolve(FAKE_MCP_PREVIEW_NOT_INSTALLED),
      apply: () => Promise.resolve(FAKE_MCP_APPLY_WRITE_FAILED),
    });
    const errors: unknown[] = [];
    const handlers = createDataIpcHandlers(fake.deps, { onError: (code, cause) => errors.push([code, cause]) });
    expect(await handlers.mcpPreview(FAKE_CLAUDE_CLIENT_INPUT)).toEqual(EXPECTED_MCP_PREVIEW_FAILED);
    expect(await handlers.mcpApply(FAKE_CODEX_PLAN)).toEqual(EXPECTED_MCP_APPLY_FAILED);
    expect(errors).toEqual(EXPECTED_MCP_ERRORS);
  });

  it('reports unavailable without the MCP client config', async () => {
    const handlers = createDataIpcHandlers(fakeDeps(FAKE_NO_MCP_CLIENTS_OVERRIDES).deps);
    expect(await handlers.mcpPreview(FAKE_CLAUDE_CLIENT_INPUT)).toEqual(EXPECTED_UNAVAILABLE);
    expect(await handlers.mcpApply(FAKE_CLAUDE_PLAN)).toEqual(EXPECTED_UNAVAILABLE);
  });

  it('returns the settings for other agents, or the code when the server is not running', () => {
    expect(createDataIpcHandlers(fakeDeps().deps).mcpCommands()).toEqual(EXPECTED_SETUP_COMMANDS_RESULT);
    expect(createDataIpcHandlers(fakeDeps(FAKE_NO_DEP_OVERRIDES, FAKE_COMMANDS_NOT_RUNNING).deps).mcpCommands()).toEqual(EXPECTED_COMMANDS_NOT_RUNNING);
    expect(createDataIpcHandlers(fakeDeps(FAKE_NO_MCP_CLIENTS_OVERRIDES).deps).mcpCommands()).toEqual(EXPECTED_UNAVAILABLE);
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
