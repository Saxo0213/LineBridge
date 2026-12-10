// 操作工具對外的介面（F3 UIA；F4〈工具〉〈系統元件〉；ARCHITECTURE〈模組化介面〉）。
// 一個工具一條組合流程，元件都由介面注入；不查 DB、不做權限檢查（F4〈分工〉）。與讀取工具（../read/）互不 import。
// T5.2 找聊天室窗：依賴注入的找聊天室窗元件。
export { createFindChatWindowTool, FIND_CHAT_WINDOW_DEFINITION, FIND_CHAT_WINDOW_ERROR_CODES } from './find-chat-window.js';
export type { FindChatWindowDeps, FindChatWindowPort } from './find-chat-window.js';
// T5.5／T6.3 send_to_target：佇列、每一項的元件串接、send_log 與 confirm 的核准閘門。
export { createSendApprovalGate, createSendToTargetTool, parseSendToTargetArgs, SEND_ITEM_CODES, SEND_MAX_ITEMS, SEND_TO_TARGET_DEFINITION,
  SEND_TO_TARGET_ERROR_CODES, logError, logTextOf, sendMedia, sendText } from './send-to-target.js';
// F3〈刪除訊息〉delete_message：社群訊息從所有成員端刪除。
export { createDeleteApprovalGate, createDeleteMessageTool, DELETE_MESSAGE_DEFINITION, DELETE_MESSAGE_ERROR_CODES, deleteLogText,
  isChatTabInactive, parseDeleteMessageArgs } from './delete-message.js';
export type { DeleteApprovalDeps, DeleteLookupCode, DeleteMessageDeps, DeleteMessageErrorCode, DeleteMessageInput,
  DeleteTargetInfo } from './delete-message.js';
export type { ItemResult, ParsedSendToTarget, SendApprovalDeps, SendItem, SendLogState, SendMediaPorts, SendTextPorts, SendToTargetDeps,
  SendToTargetInput } from './send-to-target.js';
