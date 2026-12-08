// T4.4 資料管理與 MCP client 設定的假資料：假的資料目錄內容、假的設定計畫。不含任何真實使用者資料或設定。
import type { McpClientConfigPlan, SettingsLocaleInput } from '../../src/shared/ipc-contract.ts';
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
