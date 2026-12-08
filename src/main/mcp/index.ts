// mcp 模組對外的介面（ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案）。
// 傳輸（http-server）和 dispatcher 分開（F4〈Transport〉）：傳輸只依賴 McpJsonRpcHandler，dispatcher 實作它。
export { McpHttpServer, DEFAULT_MCP_HTTP_PORT, MAX_MCP_BODY_BYTES, MCP_HTTP_HOST } from './http-server.js';
export type { McpHttpServerOptions, McpJsonRpcHandler, McpJsonRpcResponse } from './http-server.js';
export { McpDispatcher, McpDomainError, MCP_DISPATCHER_ERROR_CODES, createToolRegistry, mapErrorToJsonRpc } from './dispatcher.js';
export type { McpDispatchResult, McpDispatcherConfig, McpDispatcherDeps, McpDispatcherErrorCode, McpErrorCode, McpTool,
  McpToolCallDecision, McpToolCallGuard, McpToolDefinition, McpToolRegistry } from './dispatcher.js';
