// T3.4 client 設定測試的假資料：假的 Claude 設定（JSON）與 Codex 設定（TOML）、假路徑與 port。不含任何真實使用者設定。

/** 假的 Claude 設定：已有其他 MCP server 與其他欄位，寫入時都要保留。 */
export const FAKE_CLAUDE_CONFIG = `${JSON.stringify({
  numStartups: 3,
  theme: 'dark',
  mcpServers: { 'fake-other': { command: 'fake-cmd', args: ['--flag'] } },
}, null, 2)}\n`;

/** 假的 Codex 設定：已有一般設定與其他 MCP server。 */
export const FAKE_CODEX_CONFIG = [
  'model = "fake-model"',
  '',
  '[mcp_servers.fake-other]',
  'url = "http://127.0.0.1:1111/mcp"',
  '',
].join('\n');

/** 使用者自己寫的 linebridge 項目（不在管理區塊內）：寫入時要回 client_config_conflict。 */
export const FAKE_CODEX_CONFIG_UNMANAGED = [
  'model = "fake-model"',
  '',
  '[mcp_servers.linebridge]',
  'url = "http://127.0.0.1:2222/mcp"',
  '',
].join('\n');

export const FAKE_CLAUDE_INVALID = '{ not json';

export const FAKE_PORT = 38471;
export const FAKE_NODE_COMMAND = 'node';
export const FAKE_BRIDGE_PATH = 'C:\\FakeApp\\resources\\app.asar.unpacked\\out\\main\\mcp-stdio-bridge.mjs';
