// mcp-stdio-bridge 測試的假資料：假的 NDJSON 行、假的 URL、預期的 timeout、錯誤行與轉送結果。不含任何真實使用者資料。
import { RPC_INITIALIZED, RPC_PING, rpcToolsCall } from './mcp.ts';

/** 測試用 server 的假速率限制。 */
export const FAKE_BRIDGE_RATE_LIMIT = { limit: 60, windowMs: 60_000 };
/** 測試用 server 綁定隨機 port。 */
export const FAKE_RANDOM_PORT_OPTIONS = { port: 0 };
/** 不帶參數的工具呼叫。 */
export const FAKE_EMPTY_TOOL_ARGS = {};
/** 沒有 LINEBRIDGE_MCP_URL 的環境變數。 */
export const FAKE_EMPTY_ENV = {};

/** send_to_target 的長 timeout，與其他請求的預設 timeout。 */
export const EXPECTED_SEND_TIMEOUT_MS = 610_000;
export const EXPECTED_DEFAULT_TIMEOUT_MS = 10_000;
/** 用長 timeout 的 send_to_target 呼叫。 */
export const FAKE_SEND_TOOL_CALL = rpcToolsCall('send_to_target', {});
/** 用預設 timeout 的工具名稱。 */
export const FAKE_DEFAULT_TIMEOUT_TOOLS = ['list_targets', 'wait_for_admin_reply', 'codex_assist'];
/** 操作 LINE 介面、用長 timeout 的工具名稱。 */
export const FAKE_LONG_UI_TOOLS = ['delete_message', 'find_chat_window', 'get_call_state', 'answer_call', 'decline_call', 'hang_up', 'set_camera'];
/** 不是 tools/call、但 params 帶 send_to_target 名稱的請求。 */
export const FAKE_PING_NAMED_SEND = { ...RPC_PING, params: { name: 'send_to_target' } };

/** [殘缺的行, 預期解析出的 id]。 */
export const FAKE_ID_PREFIX_CASES = [
  ['{"jsonrpc":"2.0","id":42,"method":"ping"', 42],
  ['{"id" : "a\\"b", "x":', 'a"b'],
  ['{"id":null', null],
  ['not json', null],
] as const;

/** JSON-RPC 錯誤行的輸入與預期。 */
export const FAKE_ERROR_LINE_ID = 7;
export const FAKE_ERROR_LINE_MESSAGE = 'HTTP 403';
export const EXPECTED_ERROR_LINE = { jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'HTTP 403' } };

/** endpoint 檢查：缺少 URL 的環境變數與預期錯誤。 */
export const FAKE_ENV_WITH_OLD_NAME = { LINEJS_MCP_URL: 'http://127.0.0.1:1/mcp' };
export const EXPECTED_URL_REQUIRED_ERROR = 'LINEBRIDGE_MCP_URL is required.';
/** 不接受的 URL 與預期錯誤。 */
export const FAKE_REJECTED_URLS = ['http://localhost:1/mcp', 'https://127.0.0.1:1/mcp', 'http://192.0.2.1:1/mcp'];
export const EXPECTED_URL_REJECTED_ERROR = 'MCP bridge only accepts an http URL on 127.0.0.1.';

/** 依序轉送的行：ping、通知、工具呼叫、非 2.0 的請求、無法解析的行。 */
export const FAKE_ECHO_ARGS = { value: 'fake' };
export const FAKE_FORWARD_LINES = [
  JSON.stringify(RPC_PING),
  JSON.stringify(RPC_INITIALIZED),
  JSON.stringify(rpcToolsCall('fake_echo', FAKE_ECHO_ARGS, 9)),
  JSON.stringify({ jsonrpc: '1.0', id: 3, method: 'ping' }),
  '{"jsonrpc":"2.0","id":11,"method":',
];
export const EXPECTED_FORWARD_OUTPUT = [
  { jsonrpc: '2.0', id: 'ping-1', result: {} },
  { jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text: JSON.stringify({ echo: FAKE_ECHO_ARGS }) }],
    isError: false, structuredContent: { echo: FAKE_ECHO_ARGS } } },
  { jsonrpc: '2.0', id: 3, error: { code: -32600, message: 'Invalid JSON-RPC request.' } },
];

/** 超過 64 KiB 的行與預期輸出。 */
export const FAKE_OVERSIZE_LINE = `{"jsonrpc":"2.0","id":5,"method":"ping","params":{"pad":"${'x'.repeat(70 * 1024)}"}}`;
export const EXPECTED_OVERSIZE_OUTPUT = [{ jsonrpc: '2.0', id: 5, error: { code: -32000, message: 'Request line exceeds 64 KiB.' } }];

/** 把 /mcp 換成不存在的路徑，讓 server 回 HTTP 錯誤。 */
export const FAKE_MCP_PATH = '/mcp';
export const FAKE_WRONG_PATH = '/other';
export const EXPECTED_HTTP_ERROR_OUTPUT = [{ jsonrpc: '2.0', id: 'ping-1', error: { code: -32000, message: 'HTTP 404' } }];
