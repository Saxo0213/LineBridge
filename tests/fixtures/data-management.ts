// T4.4 資料管理與 MCP client 設定的假資料：假的資料目錄內容、假的設定計畫。不含任何真實使用者資料或設定。
import { CLEAR_DATA_ARG_PREFIX, ELECTRON_LOCK_FILE } from '../../src/main/data-reset.ts';
import type { DataIpcMcpClients } from '../../src/main/ipc/index.ts';
import type { McpClientConfigPlan, McpClientKind, SettingsLocaleInput } from '../../src/shared/ipc-contract.ts';
import type { Locale } from '../../src/shared/i18n/index.ts';
import { FAKE_BRIDGE_PATH, FAKE_NODE_COMMAND, FAKE_PORT } from './client-config.ts';

/** 假的資料目錄內容（相對路徑 → 內容）。 */
export const FAKE_DATA_FILES: Record<string, string> = {
  'linebridge.db': 'fake-db-bytes',
  'settings.json': '{"mcpPort":38471}',
  'attachments/fake-chat/fake-image.png': 'fake-image-bytes',
  'logs/linebridge-2026-12-08.log': '{"level":"info"}',
  'electron/Cache/fake-cache': 'fake-cache-bytes',
  'electron/lockfile': '',
};

export const FAKE_DATA_DIR = 'C:\\FakeLocalAppData\\LineBridge';

export const FAKE_CLAUDE_PLAN: McpClientConfigPlan = {
  client: 'claude',
  filePath: 'C:\\FakeUser\\.claude.json',
  fileExists: true,
  action: 'add',
  entry: { client: 'claude', serverName: 'linebridge', transport: 'stdio', command: FAKE_NODE_COMMAND, args: [FAKE_BRIDGE_PATH],
    env: { LINEBRIDGE_MCP_URL: `http://127.0.0.1:${FAKE_PORT}/mcp` } },
  backupPath: 'C:\\FakeUser\\.claude.json.linebridge-backup',
  port: FAKE_PORT,
  contentSha256: 'a'.repeat(64),
};

/** T8.1 變更介面語言的輸入。 */
export const FAKE_LOCALE_INPUT: SettingsLocaleInput = { locale: 'ja' };
/** 不合法的語言輸入：不支援的語言、多餘欄位、缺少欄位、不是物件。 */
export const FAKE_BAD_LOCALE_INPUTS: readonly unknown[] = [
  { locale: 'fr' },
  { locale: 'en', extra: 1 },
  {},
  'en',
];

/** setLocale 的預期結果與 onError 紀錄。 */
export const EXPECTED_LOCALE_OK = { ok: true, value: null } as const;
/** 假的設定儲存體的初始內容（語言還沒決定）與寫入後的預期內容。 */
export const FAKE_INITIAL_SETTINGS: { readonly locale: Locale | null } = { locale: null };
export const EXPECTED_LOCALE_SET: { readonly locale: Locale | null } = { locale: FAKE_LOCALE_INPUT.locale };
export const EXPECTED_LOCALE_INVALID = { ok: false, code: 'dashboard_invalid_input', cause: null } as const;
/** 寫入 settings 失敗時假錯誤帶的 errno 代碼，以及預期結果。 */
export const FAKE_LOCALE_WRITE_ERRNO = 'EACCES';
export const EXPECTED_LOCALE_WRITE_FAILED = { ok: false, code: 'dashboard_write_failed', cause: FAKE_LOCALE_WRITE_ERRNO } as const;
export const EXPECTED_LOCALE_WRITE_ERRORS: readonly unknown[] = [['dashboard_write_failed', FAKE_LOCALE_WRITE_ERRNO]];

export const FAKE_CODEX_PLAN: McpClientConfigPlan = {
  client: 'codex',
  filePath: 'C:\\FakeUser\\.codex\\config.toml',
  fileExists: false,
  action: 'add',
  entry: { client: 'codex', serverName: 'linebridge', transport: 'http', url: `http://127.0.0.1:${FAKE_PORT}/mcp` },
  backupPath: null,
  port: FAKE_PORT,
  contentSha256: 'b'.repeat(64),
};

// ---- 清除請求（consumeClearDataRequest、clearDataRelaunchArgs、clearDataItems）----

/** 假的執行檔路徑（argv[0]）與資料庫檔名。 */
export const FAKE_EXE_PATH = 'C:\\FakeApp\\LineBridge.exe';
export const FAKE_DB_FILE_NAME = 'linebridge.db';
/** 重新啟動前原本沒有其他參數。 */
export const FAKE_EMPTY_RELAUNCH_ARGS: readonly string[] = [];
/** 和寫入的請求不同的 token，以及帶這個 token 的 argv。 */
export const FAKE_OTHER_TOKEN = '00000000-0000-4000-8000-000000000000';
export const FAKE_OTHER_TOKEN_ARGV = [`${CLEAR_DATA_ARG_PREFIX}${FAKE_OTHER_TOKEN}`];
/** 不帶清除參數的 argv。 */
export const FAKE_ARGV_WITHOUT_CLEAR = [FAKE_EXE_PATH];

export const EXPECTED_CLEAR_CLEARED = { kind: 'cleared' };
export const EXPECTED_CLEAR_NONE = { kind: 'none' };
export const EXPECTED_CLEAR_REQUEST_MISSING = { kind: 'failed', code: 'data_reset_request_missing', cause: 'ENOENT' };
export const EXPECTED_CLEAR_TOKEN_MISMATCH = { kind: 'failed', code: 'data_reset_token_mismatch', cause: null };
export const EXPECTED_CLEAR_REQUEST_UNREADABLE = { kind: 'failed', code: 'data_reset_request_unreadable', cause: 'EISDIR' };
/** 清除後資料夾只剩 electron 資料夾。 */
export const EXPECTED_DATA_DIR_AFTER_CLEAR = ['electron'];

/** 再次重新啟動：舊的清除參數換成新的 token，其他參數保留。 */
export const FAKE_OLD_RELAUNCH_ARGS = ['--fake-flag', `${CLEAR_DATA_ARG_PREFIX}old`];
export const FAKE_NEW_TOKEN = 'new';
export const EXPECTED_NEW_RELAUNCH_ARGS = ['--fake-flag', `${CLEAR_DATA_ARG_PREFIX}new`];

/** 假的 %LOCALAPPDATA% 與確認視窗列出的項目。 */
export const FAKE_LOCAL_APP_DATA = 'C:\\FakeLocalAppData';
export const EXPECTED_CLEAR_ITEMS = ['accounts', 'logs', 'settings.json', 'electron'];

// ---- 資料管理 IPC（createDataIpcHandlers）----

/** 注入的清除項目、開啟資料夾的成功結果（空字串）與失敗文字。 */
export const FAKE_IPC_CLEAR_ITEMS = ['linebridge.db', 'attachments'];
export const FAKE_OPEN_FOLDER_OK = '';
export const FAKE_OPEN_FOLDER_ERROR = 'Fake free text error';

/** 假的磁碟狀態：清除請求是否寫入、寫入的 MCP 設定檔（路徑 → 內容雜湊）。 */
export interface FakeDataDisk { clearRequested: boolean; mcpConfigFiles: Record<string, string> }
export function fakeInitialDisk(): FakeDataDisk {
  return { clearRequested: false, mcpConfigFiles: {} };
}
export const EXPECTED_DISK_UNCHANGED: FakeDataDisk = fakeInitialDisk();
/** requestClear 替身寫入假磁碟的值。 */
export const FAKE_CLEAR_REQUESTED = true;
export const EXPECTED_DISK_CLEAR_REQUESTED: FakeDataDisk = { clearRequested: true, mcpConfigFiles: {} };
export const EXPECTED_DISK_CLAUDE_WRITTEN: FakeDataDisk = {
  clearRequested: false, mcpConfigFiles: { [FAKE_CLAUDE_PLAN.filePath]: FAKE_CLAUDE_PLAN.contentSha256 } };

/** 假的 MCP client 設定：預覽回該 client 的計畫；寫入時把計畫寫進假磁碟，並回傳由計畫產生的成功結果。 */
export function fakeMcpClients(disk: FakeDataDisk): DataIpcMcpClients {
  return {
    preview: (client) => Promise.resolve({ ok: true, plan: client === 'claude' ? FAKE_CLAUDE_PLAN : FAKE_CODEX_PLAN }),
    apply: (plan) => {
      disk.mcpConfigFiles[plan.filePath] = plan.contentSha256;
      return Promise.resolve({ ok: true, client: plan.client, filePath: plan.filePath, backupPath: plan.backupPath });
    },
    commands: () => ({ ok: true, commands: FAKE_SETUP_COMMANDS }),
  };
}

/** 假的其他 agent 設定；server 沒有執行時的失敗結果。 */
export const FAKE_SETUP_COMMANDS = { url: 'http://127.0.0.1:1/mcp', httpJson: '{}', stdioJson: '{}' };
export const EXPECTED_SETUP_COMMANDS_RESULT = { ok: true, value: FAKE_SETUP_COMMANDS };
export const FAKE_COMMANDS_NOT_RUNNING = { commands: () => ({ ok: false as const, code: 'client_config_server_not_running' }) };
export const EXPECTED_COMMANDS_NOT_RUNNING = { ok: false, code: 'dashboard_mcp_config_failed', cause: 'client_config_server_not_running' };

/** 一般結果。 */
export const EXPECTED_OK_NULL = { ok: true, value: null };
export const EXPECTED_INVALID_INPUT = { ok: false, code: 'dashboard_invalid_input', cause: null };
export const EXPECTED_UNAVAILABLE = { ok: false, code: 'dashboard_unavailable', cause: null };
export const EXPECTED_OPEN_FOLDER_FAILED = { ok: false, code: 'dashboard_open_folder_failed', cause: null };

/** 清除的預覽與執行。 */
export const EXPECTED_CLEAR_PREVIEW = { ok: true, value: { dataDir: FAKE_DATA_DIR, items: FAKE_IPC_CLEAR_ITEMS } };
export const FAKE_CLEAR_INPUT = { dataDir: FAKE_DATA_DIR };
export const FAKE_OTHER_DIR_CLEAR_INPUT = { dataDir: 'C:\\Other\\LineBridge' };
export const FAKE_EXTRA_FIELD_CLEAR_INPUT = { dataDir: FAKE_DATA_DIR, extra: 1 };
export const EXPECTED_CLEAR_MISMATCH = { ok: false, code: 'dashboard_clear_mismatch', cause: null };
/** 寫入清除請求失敗時假錯誤帶的 errno 代碼與預期結果。 */
export const FAKE_CLEAR_WRITE_ERRNO = 'EACCES';
export const EXPECTED_CLEAR_WRITE_FAILED = { ok: false, code: 'dashboard_write_failed', cause: FAKE_CLEAR_WRITE_ERRNO };

/** MCP 設定的預覽與寫入。 */
export const FAKE_CODEX_CLIENT_INPUT = 'codex';
export const FAKE_CLAUDE_CLIENT_INPUT = 'claude';
export const EXPECTED_CODEX_PREVIEW_RESULT = { ok: true, value: FAKE_CODEX_PLAN };
export const EXPECTED_CLAUDE_APPLY_RESULT = { ok: true,
  value: { client: 'claude', filePath: FAKE_CLAUDE_PLAN.filePath, backupPath: FAKE_CLAUDE_PLAN.backupPath } };
/** onMcpConfigWritten 收到的 client。 */
export const EXPECTED_WRITTEN_CLIENTS: McpClientKind[] = ['claude'];

/** 不合法的 MCP 輸入：[名稱, 種類, 輸入]。 */
export const FAKE_INVALID_MCP_INPUTS = [
  ['an unknown client', 'preview', 'vscode'],
  ['an extra field', 'apply', { ...FAKE_CLAUDE_PLAN, extra: 1 }],
  ['an entry for another client', 'apply', { ...FAKE_CLAUDE_PLAN, client: 'codex' }],
  ['a bad port', 'apply', { ...FAKE_CODEX_PLAN, port: 0 }],
  ['a bad hash', 'apply', { ...FAKE_CODEX_PLAN, contentSha256: 'not-a-hash' }],
] as const;
/** FAKE_INVALID_MCP_INPUTS 中走 mcpPreview 的種類。 */
export const MCP_PREVIEW_KIND = 'preview';

/** fakeDeps 不覆寫任何 IPC 依賴；沒有 MCP client 設定。 */
export const FAKE_NO_DEP_OVERRIDES = {};
export const FAKE_NO_MCP_CLIENTS_OVERRIDES = { mcpClients: null };
/** 清除後 Electron 資料夾只剩 lock 檔。 */
export const EXPECTED_ELECTRON_DIR_AFTER_CLEAR = [ELECTRON_LOCK_FILE];
/** 暫存資料目錄的前綴。 */
export const FAKE_TEMP_DIR_PREFIX = 'linebridge-t44-';

/** MCP client 設定回傳失敗：預覽沒安裝、寫入失敗（帶下層代碼），以及 IPC 的預期結果與 onError 紀錄。 */
export const FAKE_MCP_PREVIEW_NOT_INSTALLED = { ok: false, code: 'client_config_not_installed' } as const;
export const FAKE_MCP_APPLY_WRITE_FAILED = { ok: false, code: 'client_config_write_failed', cause: 'EACCES' } as const;
export const EXPECTED_MCP_PREVIEW_FAILED = { ok: false, code: 'dashboard_mcp_config_failed', cause: 'client_config_not_installed' };
export const EXPECTED_MCP_APPLY_FAILED = { ok: false, code: 'dashboard_mcp_config_failed', cause: 'client_config_write_failed:EACCES' };
export const EXPECTED_MCP_ERRORS: readonly unknown[] = [['dashboard_mcp_config_failed', 'client_config_not_installed'],
  ['dashboard_mcp_config_failed', 'client_config_write_failed:EACCES']];
/** 清除要求用過或被拒後，要求檔不存在。 */
export const EXPECTED_CLEAR_REQUEST_FILE_EXISTS = false;
/** 沒有清除時，資料庫檔仍在。 */
export const EXPECTED_DB_FILE_KEPT = true;
