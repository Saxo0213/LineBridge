// uia 模組對外的介面（ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案；實作在 src/main/index.ts 建立）。
// F3〈元件拆分〉：每個元件彼此不互相 import，不碰 db；chat-window 只依賴 uia-client 的介面型別與 chat-content 的純函式。
export { createUiaClient, parseUiaResponseLine, UIA_CLIENT_ERROR_CODES } from './uia-client.js';
export type { UiaClient, UiaClientConfig, UiaClientErrorCode, UiaResponse } from './uia-client.js';
export { CHAT_WINDOW_ERROR_CODES, createChatWindowFinder, decideCandidates, parseCandidates, publicCandidates } from './chat-window.js';
export type { CandidateDecision, ChatWindowCandidate, ChatWindowConfig, ChatWindowErrorCode, ChatWindowFinder,
  ChatWindowResult, ParsedCandidate } from './chat-window.js';
export { collectPlainTexts, decideByContent, expectedMessageNames, formatDateLabel, formatTimeLabel, parsePreview, previewExpectation,
  recentTextMessages, verifyMessages } from './chat-content.js';
export type { ChatContentExpectation, ChatContentFormat, ContentDecision, ExpectedMessage, ParsedPreview, PreviewExpectation, SameNameChat,
  StoredMessage } from './chat-content.js';
// T5.3：狀態檢查、文字輸入＋送出動作、結果檢查（F3〈元件拆分〉），由系統組合。
export { createStateChecker, STATE_CHECK_ERROR_CODES, stateCheckCode } from './state-check.js';
export type { StateChecker, StateCheckErrorCode, StateCheckResult } from './state-check.js';
export { createSendAction, enterMayHaveSent, fillTextCode, pressEnterCode, SEND_ACTION_ERROR_CODES } from './send-action.js';
export type { FillTextResult, MessageListSnapshot, PressEnterResult, SendAction, SendActionConfig, SendActionErrorCode } from './send-action.js';
export { createResultChecker, RESULT_CHECK_ERROR_CODES, SEND_RESULTS } from './result-check.js';
export type { MediaResultCheckConfig, MediaResultCheckResult, ResultChecker, ResultCheckConfig, ResultCheckErrorCode, ResultCheckResult,
  SendResult } from './result-check.js';
// T6.3：送圖片（剪貼簿，clipboard.ts）、送檔案（選檔視窗，file-dialog.ts）。
export { CLIPBOARD_ERROR_CODES, createImagePaster, pasteImageCode } from './clipboard.js';
export type { ClipboardErrorCode, ImagePaster, ImagePasteConfig, PasteImageResult } from './clipboard.js';
export { createFileDialogSender, FILE_DIALOG_ERROR_CODES, fileMayHaveSent, sendFileCode } from './file-dialog.js';
export type { FileDialogConfig, FileDialogErrorCode, FileDialogSender, SendFileResult } from './file-dialog.js';
