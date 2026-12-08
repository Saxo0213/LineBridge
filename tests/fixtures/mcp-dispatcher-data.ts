// mcp-dispatcher 測試的假資料：限流設定、JSON-RPC 輸入、假 guard、預期的 HTTP 狀態與 JSON-RPC 回應、錯誤對應表。不含任何真實聊天內容。
import { isDeepStrictEqual } from 'node:util';
import { McpDomainError, type McpToolCallGuard } from '../../src/main/mcp/index.ts';
import { FAKE_DOMAIN_ERROR_TOOL, FAKE_ECHO_TOOL, FAKE_REFUSING_TOOL, FAKE_THROWING_TOOL, RPC_INITIALIZE, RPC_INITIALIZED, RPC_PING,
  RPC_TOOLS_LIST, rpcToolsCall } from './mcp.ts';

/** 沒有註冊任何工具的 registry。 */
export const FAKE_NO_TOOLS: never[] = [];

/** 限流設定：一般（測試不會碰到上限）、上限 3 次、上限 1 次。 */
export const FAKE_DEFAULT_RATE_LIMIT = { limit: 60, windowMs: 60_000 };
export const FAKE_RATE_LIMIT_THREE = { limit: 3, windowMs: 60_000 };
export const FAKE_RATE_LIMIT_ONE = { limit: 1, windowMs: 60_000 };

/** 假工具的名稱。 */
export const TOOL_NAMES = {
  echo: FAKE_ECHO_TOOL.definition.name,
  refusing: FAKE_REFUSING_TOOL.definition.name,
  throwing: FAKE_THROWING_TOOL.definition.name,
  domainError: FAKE_DOMAIN_ERROR_TOOL.definition.name,
} as const;

/** 空的工具參數。 */
export const FAKE_EMPTY_ARGS = {};

/** initialize、notifications/initialized、ping、tools/list 的預期回應。 */
export const EXPECTED_INITIALIZE_RESPONSE = { httpStatus: 200, body: { jsonrpc: '2.0', id: 1, result: {
  protocolVersion: '2024-11-05',
  capabilities: { tools: { listChanged: false } },
  serverInfo: { name: 'linebridge-test', version: '0.0.0-test' },
} } };
export const EXPECTED_INITIALIZED_RESPONSE = { httpStatus: 202, body: null };
export const EXPECTED_PING_RESPONSE = { httpStatus: 200, body: { jsonrpc: '2.0', id: 'ping-1', result: {} } };
export const EXPECTED_EMPTY_TOOLS_LIST_RESPONSE = { httpStatus: 200, body: { jsonrpc: '2.0', id: 2, result: { tools: [] } } };
/** 註冊 echo 與 refusing 兩個工具時。 */
export const FAKE_LISTED_TOOLS = [FAKE_ECHO_TOOL, FAKE_REFUSING_TOOL];
export const EXPECTED_TWO_TOOLS_LIST_RESPONSE = {
  httpStatus: 200, body: { jsonrpc: '2.0', id: 2, result: { tools: [FAKE_ECHO_TOOL.definition, FAKE_REFUSING_TOOL.definition] } } };

/** echo 工具的呼叫參數與預期回應。 */
export const FAKE_ECHO_ARGS = { value: 'v1' };
export const EXPECTED_ECHO_RESPONSE = { httpStatus: 200, body: { jsonrpc: '2.0', id: 5, result: {
  content: [{ type: 'text', text: '{"echo":{"value":"v1"}}' }], structuredContent: { echo: { value: 'v1' } }, isError: false } } };

/** 缺少或不是物件的 arguments：工具收到空物件。 */
export const FAKE_NON_OBJECT_ARGS: readonly unknown[] = [undefined, null, ['a'], 'text'];
export const EXPECTED_EMPTY_ECHO = { echo: {} };

/** refusing 工具的預期 result（帶 error，isError 為 true）。 */
export const EXPECTED_REFUSING_RESULT = { content: [{ type: 'text', text: '{"error":"fake_refused"}' }],
  structuredContent: { error: 'fake_refused' }, isError: true };

/** 不是 JSON 物件的 body 與預期回應。 */
export const FAKE_NON_OBJECT_BODIES: readonly unknown[] = [null, [], 'ping', 1];
export const EXPECTED_INVALID_REQUEST_RESPONSE = { httpStatus: 400,
  body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'mcp_invalid_request' } } };

/** 不合法的 envelope（RPC_BAD_ENVELOPE、沒有 method）與預期回應。 */
export const EXPECTED_BAD_ENVELOPE_RESPONSE = { httpStatus: 400,
  body: { jsonrpc: '2.0', id: 4, error: { code: -32600, message: 'mcp_invalid_envelope' } } };
export const RPC_NO_METHOD = { jsonrpc: '2.0', id: 7 };
export const EXPECTED_NO_METHOD_RESPONSE = { httpStatus: 400,
  body: { jsonrpc: '2.0', id: 7, error: { code: -32600, message: 'mcp_invalid_envelope' } } };

/** 不支援的 method 的預期回應。 */
export const EXPECTED_METHOD_NOT_FOUND_RESPONSE = { httpStatus: 404,
  body: { jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'mcp_method_not_found' } } };

/** 不存在的工具名稱（含非字串、缺少）與預期回應（不回傳要求的名稱）。 */
export const FAKE_UNKNOWN_TOOL_NAMES: readonly unknown[] = ['no_such_tool', 42, undefined];
export const EXPECTED_UNKNOWN_TOOL_RESPONSE = { httpStatus: 400,
  body: { jsonrpc: '2.0', id: 5, error: { code: -32602, message: 'mcp_unknown_tool' } } };

/** 工具拋錯時的預期回應與診斷代碼。 */
export const EXPECTED_THROWING_RESPONSE = { httpStatus: 500,
  body: { jsonrpc: '2.0', id: 5, error: { code: -32603, message: 'Internal MCP server error.' } } };
export const EXPECTED_THROWING_DIAGNOSTICS = ['mcp_internal_error'];

/** 一律拒絕的假 guard 與預期的 403 回應。 */
export const FAKE_DENIED_CODE = 'permission_fake_denied';
export const FAKE_DENYING_GUARD: McpToolCallGuard = { check: () => Promise.resolve({ allowed: false, code: FAKE_DENIED_CODE }) };
export const EXPECTED_GUARD_DENIED_RESPONSE = { httpStatus: 403, body: { jsonrpc: '2.0', id: 5,
  error: { code: -32003, message: FAKE_DENIED_CODE, data: { code: 'PERMISSION_DENIED' } } } };

/** 只允許預期呼叫（工具名稱與參數完全相同）的假 guard；其他呼叫回 FAKE_GUARD_MISMATCH_CODE。 */
export const FAKE_GUARDED_ARGS = { value: 'v2' };
export const FAKE_GUARD_EXPECTED_CALL = { toolName: TOOL_NAMES.echo, arguments: FAKE_GUARDED_ARGS };
export const FAKE_GUARD_MISMATCH_CODE = 'permission_fake_unexpected_call';
export const FAKE_EXACT_CALL_GUARD: McpToolCallGuard = {
  check: (call) => Promise.resolve(isDeepStrictEqual(call, FAKE_GUARD_EXPECTED_CALL)
    ? { allowed: true } : { allowed: false, code: FAKE_GUARD_MISMATCH_CODE }),
};
/** guard 允許後，echo 工具的預期回應。 */
export const EXPECTED_GUARDED_ECHO_RESPONSE = { httpStatus: 200, body: { jsonrpc: '2.0', id: 5, result: {
  content: [{ type: 'text', text: '{"echo":{"value":"v2"}}' }], structuredContent: { echo: { value: 'v2' } }, isError: false } } };

/** 上限 3 次時依序送出的請求，以及各自的預期 HTTP 狀態。 */
export const FAKE_RATE_LIMIT_SEQUENCE: readonly unknown[] = [RPC_INITIALIZE, RPC_PING, rpcToolsCall(TOOL_NAMES.echo, FAKE_EMPTY_ARGS),
  RPC_TOOLS_LIST, RPC_INITIALIZED];
export const EXPECTED_RATE_LIMIT_STATUSES = [200, 200, 200, 429, 429];
export const EXPECTED_RATE_LIMITED_PING_RESPONSE = { httpStatus: 429, body: { jsonrpc: '2.0', id: 'ping-1',
  error: { code: -32005, message: 'rate_limit_exceeded', data: { code: 'RATE_LIMITED' } } } };

/** mapErrorToJsonRpc 的 LINEJS 對應表：[domain code, HTTP 狀態, JSON-RPC code]。 */
export const FAKE_DOMAIN_ERROR_CASES: [McpDomainError['code'], number, number][] = [
  ['AUTH_INVALID', 401, -32001], ['REVOKED', 401, -32001], ['EXPIRED', 401, -32001],
  ['SCOPE_DENIED', 403, -32003], ['PERMISSION_DENIED', 403, -32003], ['APPROVAL_REQUIRED', 403, -32003],
  ['RATE_LIMITED', 429, -32005], ['INVALID_INPUT', 400, -32602], ['MCP_INVALID_ACCOUNT_SCOPE', 400, -32602],
];
/** 對應表測試用的 request id 與 domain error 的 message。 */
export const FAKE_MAPPED_REQUEST_ID = 8;
export const FAKE_DOMAIN_ERROR_MESSAGE = 'fake_code';
export function fakeDomainError(code: McpDomainError['code']): McpDomainError {
  return new McpDomainError(code, FAKE_DOMAIN_ERROR_MESSAGE);
}
export function expectedDomainErrorResponse(code: McpDomainError['code'], httpStatus: number, rpcCode: number) {
  return { httpStatus,
    body: { jsonrpc: '2.0', id: FAKE_MAPPED_REQUEST_ID, error: { code: rpcCode, message: FAKE_DOMAIN_ERROR_MESSAGE, data: { code } } } };
}

/** CONTROL_CHANGED：id 為 null，message 換成 LINEJS 的固定文字。 */
export function fakeControlChangedError(): McpDomainError {
  return new McpDomainError('CONTROL_CHANGED', 'x');
}
export const FAKE_NULL_REQUEST_ID = null;
export const EXPECTED_CONTROL_CHANGED_RESPONSE = { httpStatus: 409, body: { jsonrpc: '2.0', id: null,
  error: { code: -32009, message: 'Account control changed during the request; the client may retry.', data: { code: 'CONTROL_CHANGED' } } } };

/** 其他錯誤：帶著不能外流的文字，回應只有固定的 internal error。 */
export const FAKE_INTERNAL_REQUEST_ID = 1;
export function fakeSecretError(): Error {
  return new Error('secret detail');
}

/** T8.1 錯誤說明測試用的 request id。 */
export const FAKE_DESCRIBED_REQUEST_ID = 7;
