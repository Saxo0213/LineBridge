// mcp-client-config 測試的假資料：管理區塊、合併後的設定、預覽計畫、錯誤結果與路徑。不含任何真實使用者資料。
import { join } from 'node:path';
import { FAKE_BRIDGE_PATH, FAKE_CODEX_CONFIG, FAKE_NODE_COMMAND, FAKE_PORT } from './client-config.ts';
export const FAKE_TEMP_DIR_PREFIX = 'linebridge-client-config-';
/** 暫存資料夾內的設定檔相對位置。 */
export const FAKE_CLAUDE_FILE_NAME = '.claude.json';
export const FAKE_CODEX_DIR_NAME = '.codex';
export const FAKE_CODEX_FILE_NAME = 'config.toml';
/** 不存在的 client 資料夾與其中的設定檔名。 */
export const FAKE_ABSENT_DIR_NAME = 'absent';
export const FAKE_ABSENT_CLAUDE_FILE_NAME = 'x.json';
export const FAKE_ABSENT_CODEX_FILE_NAME = 'c.toml';
/** 被竄改的計畫用的另一個路徑與 server 名稱。 */
export const FAKE_ELSEWHERE_FILE_NAME = 'elsewhere.json';
export const FAKE_ALTERED_SERVER_NAME = 'other';

/** 先前寫入時用的舊 port。 */
export const FAKE_OLD_PORT = 40000;
export const FAKE_CHANGED_PORT = FAKE_PORT + 1;
/** MCP server 停止時 getPort 回 null。 */
export const FAKE_STOPPED_PORT = null;
/** 預覽之後資料夾裡沒有任何檔案。 */
export const EXPECTED_EMPTY_DIR_SNAPSHOT = {};

export const FAKE_MCP_URL = `http://127.0.0.1:${FAKE_PORT}/mcp`;
export const EXPECTED_CODEX_BLOCK = ['# >>> LINEBRIDGE MCP (managed by LineBridge; do not edit)', '[mcp_servers.linebridge]', `url = "${FAKE_MCP_URL}"`,
  '# <<< LINEBRIDGE MCP'].join('\n');

/** 合併後的 Codex 設定：原本的內容後面接管理區塊；設定檔原本不存在時只有管理區塊。 */
export const EXPECTED_MERGED_CODEX_CONFIG = `${FAKE_CODEX_CONFIG}\n${EXPECTED_CODEX_BLOCK}\n`;
export const EXPECTED_NEW_CODEX_CONFIG = `${EXPECTED_CODEX_BLOCK}\n`;

/** previewConnect／applyConnect 選擇的 client。 */
export const CLAUDE_CLIENT = 'claude' as const;
export const CODEX_CLIENT = 'codex' as const;

/** applyConnect 成功結果中不含暫存路徑的部分；新建的設定檔沒有備份。 */
export const EXPECTED_CLAUDE_APPLY_OK = { ok: true, client: CLAUDE_CLIENT } as const;
export const EXPECTED_CODEX_APPLY_OK = { ok: true, client: CODEX_CLIENT } as const;
export const EXPECTED_NO_BACKUP = { backupPath: null } as const;
/** 預覽後檔案被改過時不寫入，也不產生備份檔。 */
export const EXPECTED_BACKUP_FILE_EXISTS = false;

/** Claude 設定裡 linebridge 的項目。 */
export const FAKE_CLAUDE_ENTRY = { command: FAKE_NODE_COMMAND, args: [FAKE_BRIDGE_PATH], env: { LINEBRIDGE_MCP_URL: FAKE_MCP_URL } };
/** 無效 JSON 測試用的空項目。 */
export const FAKE_EMPTY_ENTRY = {};
/** 合併後的 Claude 設定：保留原本的欄位與其他 server。 */
export const EXPECTED_MERGED_CLAUDE_CONFIG = { numStartups: 3, theme: 'dark', mcpServers: {
  'fake-other': { command: 'fake-cmd', args: ['--flag'] }, linebridge: FAKE_CLAUDE_ENTRY } };
/** 預覽之後被改過的 Claude 設定：把 theme 換掉。 */
export const FAKE_CLAUDE_THEME_BEFORE = '"dark"';
export const FAKE_CLAUDE_THEME_AFTER = '"light"';

/** 預覽計畫中不含暫存路徑的部分。 */
export const EXPECTED_CLAUDE_PLAN = { client: 'claude', fileExists: true, action: 'add', port: FAKE_PORT,
  entry: { client: 'claude', serverName: 'linebridge', transport: 'stdio', command: FAKE_NODE_COMMAND, args: [FAKE_BRIDGE_PATH],
    env: { LINEBRIDGE_MCP_URL: FAKE_MCP_URL } } };
export const EXPECTED_CODEX_PLAN = { client: 'codex', fileExists: true, action: 'add',
  entry: { client: 'codex', serverName: 'linebridge', transport: 'http', url: FAKE_MCP_URL } };
export const EXPECTED_NEW_FILE_PLAN = { fileExists: false, backupPath: null, action: 'add' };
export const EXPECTED_REPLACE_ACTION = 'replace';

/** 錯誤代碼。 */
export const CONFLICT_CODE = 'client_config_conflict';
export const INVALID_CODE = 'client_config_invalid';
export const EXPECTED_CONFLICT_RESULT = { ok: false, code: CONFLICT_CODE };
export const EXPECTED_INVALID_RESULT = { ok: false, code: INVALID_CODE };
export const EXPECTED_SERVER_NOT_RUNNING_RESULT = { ok: false, code: 'client_config_server_not_running' };
export const EXPECTED_NOT_INSTALLED_RESULT = { ok: false, code: 'client_config_not_installed' };
export const EXPECTED_READ_FAILED_RESULT = { ok: false, code: 'client_config_read_failed', cause: 'EISDIR' };
export const EXPECTED_CHANGED_SINCE_PREVIEW_RESULT = { ok: false, code: 'client_config_changed_since_preview' };
export const EXPECTED_PLAN_MISMATCH_RESULT = { ok: false, code: 'client_config_plan_mismatch' };
export const EXPECTED_PORT_CHANGED_RESULT = { ok: false, code: 'client_config_port_changed' };

/** clientSetupCommands 的預期：MCP 網址、HTTP 與 stdio 的 mcpServers JSON。 */
export const EXPECTED_SETUP_COMMANDS = {
  url: FAKE_MCP_URL,
  httpJson: JSON.stringify({ mcpServers: { linebridge: { type: 'http', url: FAKE_MCP_URL } } }, null, 2),
  stdioJson: JSON.stringify({ mcpServers: { linebridge: { command: FAKE_NODE_COMMAND, args: [FAKE_BRIDGE_PATH],
    env: { LINEBRIDGE_MCP_URL: FAKE_MCP_URL } } } }, null, 2),
};

/** resolveStdioBridgePath 的輸入與預期：[appPath, isPackaged, 預期路徑]。 */
export const FAKE_BRIDGE_PATH_CASES: [string, boolean, string][] = [
  ['C:\\App\\resources\\app.asar', true, join('C:\\App\\resources\\app.asar.unpacked', 'out', 'main', 'mcp-stdio-bridge.mjs')],
  ['C:\\repo\\main', false, join('C:\\repo\\main', 'out', 'main', 'mcp-stdio-bridge.mjs')],
];
