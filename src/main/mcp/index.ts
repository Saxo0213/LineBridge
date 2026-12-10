// mcp 模組對外的介面（ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案）。
// 傳輸（http-server）和 dispatcher 分開（F4〈Transport〉）：傳輸只依賴 McpJsonRpcHandler，dispatcher 實作它。
export { McpHttpServer, DEFAULT_MCP_HTTP_PORT, MAX_MCP_BODY_BYTES, MCP_HTTP_HOST } from './http-server.js';
export type { McpHttpServerOptions, McpJsonRpcHandler, McpJsonRpcResponse } from './http-server.js';
// 工具與 dispatcher 共用的契約（contracts.ts）：工具只依賴它，不 import dispatcher。
export { McpDomainError } from './contracts.js';
export type { McpCaller, McpErrorCode, McpRequestInfo, McpTool, McpToolCallContext, McpToolDefinition } from './contracts.js';
export { McpDispatcher, MCP_DISPATCHER_ERROR_CODES, createToolRegistry, mapErrorToJsonRpc, type McpErrorDescriber } from './dispatcher.js';
export type { McpApprovalGate, McpDispatchResult, McpDispatcherConfig, McpDispatcherDeps, McpDispatcherErrorCode,
  McpToolCallDecision, McpToolCallGuard, McpToolRegistry } from './dispatcher.js';
// 操作工具（tools/uia/）：T5.5 send_to_target（F4〈工具〉〈送出規則〉）。
export { createSendApprovalGate, createSendToTargetTool, parseSendToTargetArgs, SEND_ITEM_CODES, SEND_MAX_ITEMS, SEND_TO_TARGET_DEFINITION,
  SEND_TO_TARGET_ERROR_CODES, logError, logTextOf, sendMedia, sendText } from './tools/uia/index.js';
export type { ItemResult, ParsedSendToTarget, SendApprovalDeps, SendItem, SendLogState, SendMediaPorts, SendTextPorts, SendToTargetDeps,
  SendToTargetInput } from './tools/uia/index.js';
export { createDeleteApprovalGate, createDeleteMessageTool, DELETE_MESSAGE_DEFINITION, DELETE_MESSAGE_ERROR_CODES, deleteLogText,
  isChatTabInactive, parseDeleteMessageArgs } from './tools/uia/index.js';
export type { DeleteApprovalDeps, DeleteLookupCode, DeleteMessageDeps, DeleteMessageErrorCode, DeleteMessageInput,
  DeleteTargetInfo } from './tools/uia/index.js';
// 讀取工具（tools/read/）：T3.3（F4〈工具〉）。
export { createListActiveChatsTool, createListTargetsTool, createQueryTargetMessagesByTimeTool, createQueryTargetMessagesTool,
  createReadMessageAttachmentTool, createReadTools, READ_TOOL_ERROR_CODES } from './tools/read/index.js';
export type { ChatVisibility, ReadMessageAttachmentDeps, ReadToolDeps, ReadToolErrorCode, ReadToolQueryDeps } from './tools/read/index.js';
// 操作工具（tools/uia/）：T5.2 find_chat_window（F4〈工具〉）。
export { createFindChatWindowTool, FIND_CHAT_WINDOW_DEFINITION, FIND_CHAT_WINDOW_ERROR_CODES } from './tools/uia/index.js';
export type { FindChatWindowDeps, FindChatWindowPort } from './tools/uia/index.js';
// 通話工具（tools/call/）：F9。
export { CALL_TOOL_DEFINITIONS, CALL_TOOL_ERROR_CODES, createCallTools } from './tools/call/call-tools.js';
export type { CallLogEntry, CallStateView, CallToolAction, CallToolsDeps } from './tools/call/call-tools.js';
export { createRegistrationTool, REGISTRATION_TOOL_DEFINITION } from './tools/agent/registration-tool.js';
export type { RegistrationAnswer, RegistrationToolDeps } from './tools/agent/registration-tool.js';
// T3.4 寫入 Claude（stdio）、Codex（HTTP）的 MCP 設定。F6〈變更確認〉：previewConnect 只回傳計畫，使用者確認後才呼叫 applyConnect。
export { CLIENT_CONFIG_BACKUP_SUFFIX, CLIENT_CONFIG_ERROR_CODES, LOCAL_CLIENT_KINDS, MCP_CLIENT_SERVER_NAME, McpLocalClients,
  clientSetupCommands, mcpEndpointUrl, resolveStdioBridgePath } from './client-config.js';
export type { ClientConfigApplyResult, ClientConfigEntry, ClientSetupCommands, ClientConfigErrorCode, ClientConfigPlan, ClientConfigPreviewResult,
  LocalClientKind, LocalClientStatus, McpLocalClientsOptions } from './client-config.js';
