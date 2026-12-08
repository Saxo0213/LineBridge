// T3.1 MCP 測試的假資料：JSON-RPC request、假工具定義。不含任何真實聊天內容。
import { McpDomainError, type McpDispatcherConfig, type McpTool } from '../../src/main/mcp/index.ts';
import { fakeCodedError } from './errors.ts';

export const FAKE_MCP_CONFIG: McpDispatcherConfig = {
  protocolVersion: '2024-11-05',
  serverInfo: { name: 'linebridge-test', version: '0.0.0-test' },
};

export const RPC_INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake-client', version: '1.0.0' } } };
export const RPC_INITIALIZED = { jsonrpc: '2.0', method: 'notifications/initialized' };
export const RPC_PING = { jsonrpc: '2.0', id: 'ping-1', method: 'ping' };
export const RPC_TOOLS_LIST = { jsonrpc: '2.0', id: 2, method: 'tools/list' };
export const RPC_UNKNOWN_METHOD = { jsonrpc: '2.0', id: 3, method: 'resources/list' };
export const RPC_BAD_ENVELOPE = { jsonrpc: '1.0', id: 4, method: 'ping' };

export function rpcToolsCall(name: unknown, args?: unknown, id: number = 5): Record<string, unknown> {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, ...(args === undefined ? {} : { arguments: args }) } };
}

/** 假工具：把收到的參數原樣放進 `echo` 回傳。 */
export const FAKE_ECHO_TOOL: McpTool = {
  definition: {
    name: 'fake_echo',
    description: 'Fake tool for tests.',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
  },
  call: (args) => Promise.resolve({ echo: args }),
};

/** 假工具：回傳帶 `error` 的資料（tools/call 的 isError 為 true）。 */
export const FAKE_REFUSING_TOOL: McpTool = {
  definition: { name: 'fake_refusing', description: 'Fake tool that refuses.', inputSchema: { type: 'object' } },
  call: () => Promise.resolve({ error: 'fake_refused' }),
};

/** 假工具：拋出非 McpDomainError 的錯誤。 */
export const FAKE_THROWING_TOOL: McpTool = {
  definition: { name: 'fake_throwing', description: 'Fake tool that throws.', inputSchema: { type: 'object' } },
  call: () => Promise.reject(new Error('fake failure')),
};

/** 假工具：拋出 McpDomainError（INVALID_INPUT）。 */
export const FAKE_DOMAIN_ERROR_TOOL: McpTool = {
  definition: { name: 'fake_domain_error', description: 'Fake tool that throws a domain error.', inputSchema: { type: 'object' } },
  call: () => Promise.reject(new McpDomainError('INVALID_INPUT', 'fake_code')),
};

/** T8.1 假的 domain error（INVALID_INPUT，message 是 fake_code）。 */
export function fakeInvalidInputError(): McpDomainError {
  return new McpDomainError('INVALID_INPUT', 'fake_code');
}

/** T8.1 dispatcher 交給 describeError 的錯誤代碼（FAKE_DOMAIN_ERROR_TOOL 拋出的那一個）。 */
/** T8.1 假的錯誤說明文字（依介面語言產生的說明由測試替身回傳這段固定文字）。 */
export const FAKE_ERROR_DESCRIPTION = 'Fake description for the error code.';
/** 假的說明表：只有 INVALID_INPUT 有說明，其他代碼沒有。 */
export const FAKE_DESCRIPTIONS_BY_CODE: Readonly<Record<string, string>> = { INVALID_INPUT: FAKE_ERROR_DESCRIPTION };
/** 依假的說明表回傳說明的 describeError 替身；表中沒有的代碼回 null（沒有說明）。 */
export function fakeDescribeError(code: string): string | null {
  return FAKE_DESCRIPTIONS_BY_CODE[code] ?? null;
}

type ExpectedHttpResult = { httpStatus: number; body: Record<string, unknown> };

/** describeError 有回傳說明時，INVALID_INPUT 的預期結果（message 仍是代碼，data 多了 description）。 */
export function expectedDescribedInvalidInput(id: number): ExpectedHttpResult {
  return { httpStatus: 400,
    body: { jsonrpc: '2.0', id, error: { code: -32602, message: 'fake_code', data: { code: 'INVALID_INPUT', description: FAKE_ERROR_DESCRIPTION } } } };
}

/** describeError 沒有說明（回 null、空字串或拋出）時的預期結果：和沒有 describeError 時相同。 */
export function expectedUndescribedInvalidInput(id: number): ExpectedHttpResult {
  return { httpStatus: 400, body: { jsonrpc: '2.0', id, error: { code: -32602, message: 'fake_code', data: { code: 'INVALID_INPUT' } } } };
}

/** 非 McpDomainError 的預期結果：500，不加說明。 */
export function expectedInternalError(id: number): ExpectedHttpResult {
  return { httpStatus: 500, body: { jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal MCP server error.' } } };
}

/** 不產生說明的 describeError：回 null、回空字串、拋出。 */
export const FAKE_SILENT_DESCRIBERS: readonly [string, (code: string) => string | null][] = [
  ['returns null', () => null],
  ['returns an empty text', () => ''],
  ['throws', () => { throw fakeCodedError(); }],
];

/** 大於 64 KiB 的 JSON body（ping 加上填充字串）。 */
export function oversizedBody(): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping', params: { pad: 'x'.repeat(64 * 1024) } });
}
