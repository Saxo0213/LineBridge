// T3.1 MCP 測試的假資料：JSON-RPC request、假工具定義。不含任何真實聊天內容。
import type { McpDispatcherConfig, McpTool } from '../../src/main/mcp/index.ts';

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

/** 大於 64 KiB 的 JSON body（ping 加上填充字串）。 */
export function oversizedBody(): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping', params: { pad: 'x'.repeat(64 * 1024) } });
}
