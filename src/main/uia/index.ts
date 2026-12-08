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
