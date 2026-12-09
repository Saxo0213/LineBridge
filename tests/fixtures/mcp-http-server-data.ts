// mcp-http-server 測試的假資料：假的 Origin、Host、路徑、壞 JSON，以及預期的 HTTP 狀態碼與 JSON body。不含任何真實使用者資料。
import { FAKE_ECHO_TOOL } from './mcp.ts';

export const FAKE_LISTEN_HOST = '127.0.0.1';
export const FAKE_SERVER_STATUS = { running: true, host: FAKE_LISTEN_HOST };
export const FAKE_ENDPOINT_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/mcp$/;
export const FAKE_RATE_LIMIT = { limit: 60, windowMs: 60_000 };
/** 測試用 server 綁定隨機 port。 */
export const FAKE_RANDOM_PORT_OPTIONS = { port: 0 };
/** 〔補強〕空連線逾時：測試縮短到 200 ms；開滿 32 條空連線，逾時後正常呼叫要能通過。 */
export const FAKE_IDLE_SOCKET_OPTIONS = { port: 0, idleSocketTimeoutMs: 200 };
export const FAKE_IDLE_SOCKET_COUNT = 32;
export const FAKE_IDLE_WAIT_MS = 600;
/** 每條空連線在逾時後的狀態：都被伺服器關掉。 */
export const EXPECTED_IDLE_SOCKETS_CLOSED = Array.from({ length: FAKE_IDLE_SOCKET_COUNT }, () => 'closed');
/** POST 的預設路徑與標頭；不加任何標頭的請求；帶 Content-Length 的標頭。 */
export const FAKE_MCP_PATH = '/mcp';
export const FAKE_POST_METHOD = 'POST';
export const FAKE_JSON_HEADERS = { 'content-type': 'application/json' };
export const FAKE_NO_EXTRA_HEADERS = {};
export const fakeContentLengthHeaders = (body: string) => ({ 'content-length': String(Buffer.byteLength(body)) });
export const FAKE_BODY_LIMIT_BYTES = 64 * 1024;

const rpcError = (status: number, code: number, message: string) =>
  ({ status, body: { jsonrpc: '2.0', id: null, error: { code, message } } });

/** 帶任何 Origin 都要拒絕。 */
export const FAKE_ORIGINS = ['http://127.0.0.1', 'https://example.test', 'null'];
export const EXPECTED_CROSS_ORIGIN_REPLY = rpcError(403, -32600, 'Cross-origin requests are not allowed.');

/** 不是這個 listener 的 Host。 */
export const fakeRejectedHosts = (port: number) => [`evil.test:${port}`, `127.0.0.1:${port + 1}`, '127.0.0.1', `0.0.0.0:${port}`];
export const EXPECTED_BAD_HOST_REPLY = rpcError(403, -32600, 'Host header is not allowed.');

/** 可接受的 Host（不帶 Host 覆寫時用預設的 127.0.0.1:<port>）。 */
export const fakeAcceptedHosts = (port: number) => [`localhost:${port}`, `LOCALHOST:${port}`];
export const EXPECTED_OK_STATUS = 200;

export const EXPECTED_TOO_LARGE_REPLY = rpcError(413, -32600, 'Request payload exceeds 64 KiB limit.');
export const FAKE_CHUNKED_HEADERS = { 'transfer-encoding': 'chunked' };

export const FAKE_OTHER_PATH = '/other';
export const EXPECTED_NOT_FOUND_REPLY = rpcError(404, -32601, 'Not Found. Use POST /mcp.');
export const FAKE_INVALID_JSON = '{not json';
export const EXPECTED_PARSE_ERROR_REPLY = rpcError(400, -32700, 'Parse error: invalid JSON.');

export const EXPECTED_INITIALIZE_REPLY = { status: 200, body: { jsonrpc: '2.0', id: 1, result: {
  protocolVersion: '2024-11-05', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'linebridge-test', version: '0.0.0-test' } } } };
export const EXPECTED_INITIALIZED_REPLY = { status: 202, body: null };
export const EXPECTED_PING_REPLY = { status: 200, body: { jsonrpc: '2.0', id: 'ping-1', result: {} } };
export const EXPECTED_TOOLS_LIST_REPLY = { status: 200, body: { jsonrpc: '2.0', id: 2, result: { tools: [FAKE_ECHO_TOOL.definition] } } };
