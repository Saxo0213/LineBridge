// 讀取工具對外的介面（F4〈工具〉的 5 個讀取工具；ARCHITECTURE〈模組化介面〉）。
// 每個工具只查 F1 DB（透過注入的 MessageQueryStore），不做權限檢查（權限由 dispatcher 先問 policy，F4〈分工〉），
// 不 import permissions；結果只用注入的判斷式 isVisible 過濾（系統用 F5 的 hidden 組出它）。工具彼此不互相呼叫。
import type { McpTool } from '../contracts.js';
import { createListActiveChatsTool } from './list-active-chats.js';
import { createListTargetsTool } from './list-targets.js';
import { createQueryTargetMessagesTool } from './query-target-messages.js';
import { createQueryTargetMessagesByTimeTool } from './query-target-messages-by-time.js';
import { createReadMessageAttachmentTool, type ReadMessageAttachmentDeps } from './read-message-attachment.js';

export { createListTargetsTool, LIST_TARGETS_DEFINITION } from './list-targets.js';
export { createQueryTargetMessagesTool, QUERY_TARGET_MESSAGES_DEFINITION } from './query-target-messages.js';
export { createQueryTargetMessagesByTimeTool, QUERY_TARGET_MESSAGES_BY_TIME_DEFINITION } from './query-target-messages-by-time.js';
export { createListActiveChatsTool, LIST_ACTIVE_CHATS_DEFINITION } from './list-active-chats.js';
export { createReadMessageAttachmentTool, READ_MESSAGE_ATTACHMENT_DEFINITION } from './read-message-attachment.js';
export type { ReadMessageAttachmentDeps } from './read-message-attachment.js';
export { READ_TOOL_ERROR_CODES } from './shared.js';
// T5.2 操作工具（F3 UIA）：不查 DB，依賴注入的找聊天室窗元件。
export { createFindChatWindowTool, FIND_CHAT_WINDOW_DEFINITION, FIND_CHAT_WINDOW_ERROR_CODES } from './find-chat-window.js';
export type { FindChatWindowDeps, FindChatWindowPort } from './find-chat-window.js';
export { createSendApprovalGate, createSendToTargetTool, parseSendToTargetArgs, SEND_ITEM_CODES, SEND_MAX_ITEMS, SEND_TO_TARGET_DEFINITION,
  SEND_TO_TARGET_ERROR_CODES, logError, logTextOf, sendMedia, sendText } from './send-to-target.js';
export type { ItemResult, ParsedSendToTarget, SendApprovalDeps, SendItem, SendLogState, SendMediaPorts, SendTextPorts, SendToTargetDeps,
  SendToTargetInput } from './send-to-target.js';
export type { ChatVisibility, ReadToolErrorCode, ReadToolQueryDeps } from './shared.js';

/** 5 個讀取工具需要的依賴（src/main/index.ts 建立後傳入）。 */
export type ReadToolDeps = ReadMessageAttachmentDeps;

/** 建立 5 個讀取工具（順序同 F4〈工具〉表格）。 */
export function createReadTools(deps: ReadToolDeps): McpTool[] {
  return [
    createListTargetsTool(deps),
    createQueryTargetMessagesTool(deps),
    createQueryTargetMessagesByTimeTool(deps),
    createListActiveChatsTool(deps),
    createReadMessageAttachmentTool(deps),
  ];
}
