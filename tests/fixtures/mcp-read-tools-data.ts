// mcp-read-tools 測試的假資料：工具呼叫參數、預期的聊天室／訊息／附件輸出與錯誤。DB 內容來自 mcp-read.ts，不含任何真實使用者資料。
import {
  ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_ACCOUNT_MID, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_FILE_BYTES, FAKE_GROUP_CHAT,
  FAKE_HIDDEN_CHAT, FAKE_OTHER_SENDER, FAKE_SENDER, FAKE_SOURCE_DELETED_AT, FAKE_UNICODE_CHAT, isoAt,
} from './mcp-read.ts';

/** 測試呼叫的工具名稱。 */
export const TOOL_LIST_TARGETS = 'list_targets';
export const TOOL_QUERY_MESSAGES = 'query_target_messages';
export const TOOL_QUERY_BY_TIME = 'query_target_messages_by_time';
export const TOOL_ACTIVE_CHATS = 'list_active_chats';
export const TOOL_READ_ATTACHMENT = 'read_message_attachment';
/** F4 的五個讀取工具（註冊順序）。 */
export const EXPECTED_READ_TOOL_NAMES = [TOOL_LIST_TARGETS, TOOL_QUERY_MESSAGES, TOOL_QUERY_BY_TIME, TOOL_ACTIVE_CHATS, TOOL_READ_ATTACHMENT];
/** 不帶任何參數的工具呼叫。 */
export const EMPTY_TOOL_ARGS = {};
/** 有下一頁時 nextCursor 的型別。 */
export const EXPECTED_CURSOR_TYPE = 'string';

/** 不存在的附件 id。 */
export const UNKNOWN_ATTACHMENT_ID = '00000000-0000-4000-8000-0000000000ff';

/** 預設每頁筆數。 */
const DEFAULT_LIMIT = 50;

// ── list_targets ──

const GROUP_TARGET_MEMBERS = [
  { memberId: FAKE_SENDER, displayName: 'Fake Sender' },
  { memberId: FAKE_OTHER_SENDER, displayName: 'Fake Other Member' },
];

export const EXPECTED_LIST_TARGETS = {
  toolName: 'list_targets',
  targets: [
    { no: 1, chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, conversationTitle: 'Fake Community', members: [] },
    { no: 2, chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', members: GROUP_TARGET_MEMBERS },
    // direct 聊天室沒有標題時用對方的暱稱。
    { no: 3, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', members: [] },
  ],
};

/** limit 1：hidden 聊天室是最近更新的一列，仍回傳一個看得到的聊天室。 */
export const LIST_TARGETS_LIMIT_CASE = {
  args: { limit: 1 },
  expectedTargets: [{ no: 1, chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', members: GROUP_TARGET_MEMBERS }],
};

/** list_targets 的篩選參數與預期的 chatId。 */
export const LIST_TARGETS_FILTER_CASES: Array<{ args: Record<string, unknown>; expectedChatIds: string[] }> = [
  { args: { query: 'BUDDY' }, expectedChatIds: [FAKE_DIRECT_CHAT] },
  // 成員名稱符合，但 hidden 聊天室不列出。
  { args: { query: 'Member Name A' }, expectedChatIds: [FAKE_GROUP_CHAT] },
  { args: { chatType: 'group' }, expectedChatIds: [FAKE_GROUP_CHAT] },
];

/** 只放行 direct 聊天室的判斷式下，list_targets 的結果。 */
export const DIRECT_ONLY_TARGETS = [{ no: 1, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', members: [] }];
export const DIRECT_ONLY_MESSAGE_IDS = ['m-d1', 'm-d2'];

// ── query_target_messages ──

const groupMessage = { chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', recalled: false, recalledAt: null,
  attachments: [] as unknown[] };
const directMessage = { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', senderId: FAKE_DIRECT_CHAT,
  senderName: 'Fake Buddy', direction: 'inbound', kind: 'text', recalled: false, recalledAt: null, attachments: [] as unknown[] };

/** m-g4 的附件。 */
export const EXPECTED_G4_ATTACHMENTS = [
  { attachmentId: ATT_READY, kind: 'image', name: 'fake-image.png', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length, status: 'ready' },
  // 沒有檔名時用 LINEJS 的預設名稱。
  { attachmentId: ATT_QUEUED, kind: 'file', name: '檔案', mimeType: null, sizeBytes: null, status: 'queued' },
];

/** 預期的完整訊息紀錄（依 messageId）。 */
export const EXPECTED_MESSAGES = {
  'm-g1': { ...groupMessage, messageId: 'm-g1', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound', kind: 'text',
    text: 'fake hello group', occurredAt: isoAt(1) },
  // 自己的訊息：own_mid 來自 meta；帳號名稱 LineBridge 沒有保存。
  'm-g2': { ...groupMessage, messageId: 'm-g2', senderId: FAKE_ACCOUNT_MID, senderName: null, direction: 'outbound', kind: 'text',
    text: 'fake own reply', occurredAt: isoAt(2) },
  // 收回的訊息保留原文。
  'm-g3': { ...groupMessage, messageId: 'm-g3', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound', kind: 'text',
    text: 'fake recalled original', recalled: true, recalledAt: isoAt(10), occurredAt: isoAt(3) },
  'm-g4': { ...groupMessage, messageId: 'm-g4', senderId: FAKE_OTHER_SENDER, senderName: 'Fake Other Member', direction: 'inbound',
    kind: 'image', text: null, occurredAt: isoAt(4), attachments: EXPECTED_G4_ATTACHMENTS },
  // 官方社群列 _status = 2。
  'm-g5': { ...groupMessage, messageId: 'm-g5', senderId: FAKE_OTHER_SENDER, senderName: 'Fake Other Member', direction: 'outbound',
    kind: 'text', text: 'fake native own', occurredAt: isoAt(4.5) },
  // 事件列的文字來自 content.text。
  'm-g6': { ...groupMessage, messageId: 'm-g6', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound', kind: 'event',
    text: 'Fake Sender joined', occurredAt: isoAt(4.8) },
  'm-d1': { ...directMessage, messageId: 'm-d1', text: 'fake direct hello', occurredAt: isoAt(5) },
  // 來源刪除：recalledAt 為偵測時間。
  'm-d2': { ...directMessage, messageId: 'm-d2', text: 'fake source deleted', recalled: true, recalledAt: FAKE_SOURCE_DELETED_AT,
    occurredAt: isoAt(6) },
};

export const GROUP_QUERY_ARGS = { chatId: FAKE_GROUP_CHAT };
export const GROUP_MESSAGE_IDS_NEWEST_FIRST = ['m-g6', 'm-g5', 'm-g4', 'm-g3', 'm-g2', 'm-g1'];
export const EXPECTED_GROUP_PAGE = { returned: 6, limit: DEFAULT_LIMIT, hasMore: false, nextCursor: null };

export const DIRECT_BY_TARGET_ARGS = { target: 'Fake Buddy' };
export const DIRECT_MESSAGE_IDS_NEWEST_FIRST = ['m-d2', 'm-d1'];
export const RECALLED_TEXT_CASE = { args: { chatId: FAKE_GROUP_CHAT, text: 'RECALLED' }, expectedIds: ['m-g3'] };
/** 收回的群組訊息與來源刪除的 1:1 訊息的 id（預期內容在 EXPECTED_MESSAGES）。 */
export const RECALLED_GROUP_MESSAGE_ID = 'm-g3';
export const SOURCE_DELETED_DIRECT_MESSAGE_ID = 'm-d2';

/** 分頁：第一頁 4 筆、第二頁剩 2 筆。 */
export const PAGING_CASE = {
  args: { chatId: FAKE_GROUP_CHAT, limit: 4 },
  firstIds: ['m-g6', 'm-g5', 'm-g4', 'm-g3'],
  firstPageWithoutCursor: { returned: 4, limit: 4, hasMore: true },
  secondIds: ['m-g2', 'm-g1'],
  secondHasMore: false,
  otherChatArgs: { chatId: FAKE_DIRECT_CHAT },
};

/** 跨聊天室的選擇條件：hidden 聊天室不列出。 */
export const CROSS_CHAT_CASE = {
  bySenderArgs: { senderId: FAKE_SENDER },
  bySenderIds: ['m-g6', 'm-g3', 'm-g1'],
  byTitleArgs: { conversationTitle: 'fake' },
  /** 依標題查到的訊息中屬於 hidden 聊天室的 id：沒有。 */
  expectedHiddenIdsByTitle: [] as string[],
  hiddenChatArgs: { chatId: FAKE_HIDDEN_CHAT },
  expectedHiddenChatOutput: {
    toolName: 'query_target_messages', messages: [], hasMore: false, nextCursor: null,
    page: { returned: 0, limit: DEFAULT_LIMIT, hasMore: false, nextCursor: null },
  },
};

// ── query_target_messages_by_time ──

/** 台灣時間 2026-01-01 起。 */
export const FROM_TAIWAN_DAY = '2026-01-01';
export const FROM_TAIWAN_DAY_UTC = '2025-12-31T16:00:00.000Z';

export const BY_TIME_CASE = {
  windowArgs: { from: isoAt(2), to: '2026-01-01T08:05:00+08:00' },
  windowIds: ['m-g2', 'm-g3', 'm-g4', 'm-g5', 'm-g6', 'm-d1'],
  expectedWindowRange: { from: isoAt(2), to: isoAt(5) },
  outboundArgs: { from: FROM_TAIWAN_DAY, direction: 'outbound' },
  outboundIds: ['m-g2', 'm-g5'],
  excludeArgs: { from: FROM_TAIWAN_DAY, excludeKinds: ['event', 'image'], excludeChatIds: [FAKE_DIRECT_CHAT] },
  excludeIds: ['m-g1', 'm-g2', 'm-g3', 'm-g5'],
  invalidDateArgs: { from: '2026-02-30' },
};

/** 逐頁讀取的上限輪數（比訊息數多，避免無窮迴圈）。 */
export const MAX_PAGE_ROUNDS = 20;
/** 逐頁讀取時每頁 1 筆的參數（cursor 由測試補上）。 */
export const BY_TIME_ONE_PER_PAGE_ARGS = { from: FROM_TAIWAN_DAY, limit: 1 };

// ── list_active_chats ──

const ACTIVE_DIRECT = { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', messageCount: 2, senderCount: 1,
  lastMessageAt: isoAt(6) };

export const EXPECTED_ACTIVE_CHATS = {
  toolName: 'list_active_chats', from: FROM_TAIWAN_DAY_UTC, to: null, truncated: false,
  chats: [
    ACTIVE_DIRECT,
    { chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', messageCount: 6, senderCount: 3, lastMessageAt: isoAt(4.8) },
  ],
};

/** hidden 聊天室的最新訊息最新（第 7 分鐘），limit 1 仍回傳看得到的聊天室並標示 truncated。 */
export const ACTIVE_CHATS_LIMIT_CASE = {
  args: { from: FROM_TAIWAN_DAY, limit: 1 },
  expected: { toolName: 'list_active_chats', from: FROM_TAIWAN_DAY_UTC, to: null, truncated: true, chats: [ACTIVE_DIRECT] },
};

export const ACTIVE_CHATS_INBOUND_CASE = {
  args: { from: FROM_TAIWAN_DAY, to: isoAt(5), direction: 'inbound' },
  expectedChats: [
    { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', messageCount: 1, senderCount: 1, lastMessageAt: isoAt(5) },
    { chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', messageCount: 4, senderCount: 2, lastMessageAt: isoAt(4.8) },
  ],
};

// ── read_message_attachment ──

/** ready 附件的輸出（absolutePath 依暫存目錄而定，由測試補上）。 */
export const EXPECTED_READY_ATTACHMENT_WITHOUT_PATH = {
  attachmentId: ATT_READY, name: 'fake-image.png', kind: 'image', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length,
  status: 'ready', available: true, relativePath: ATT_READY_RELATIVE, reason: null,
};

export const EXPECTED_QUEUED_ATTACHMENT = {
  attachmentId: ATT_QUEUED, name: '檔案', kind: 'file', mimeType: null, sizeBytes: null, status: 'queued', available: false,
  relativePath: null, absolutePath: null, reason: 'read_attachment_queued',
};

/** 檔案內容或大小和 DB 不符。 */
export const EXPECTED_INTEGRITY_FAILED_ATTACHMENT = {
  attachmentId: ATT_READY, name: 'fake-image.png', kind: 'image', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length,
  status: 'ready', available: false, relativePath: null, absolutePath: null, reason: 'read_attachment_integrity_failed',
};

/** DB 記錄的大小：和檔案相同，以及比檔案多 1 byte（內容正確但大小不符）與其預期輸出。 */
export const FAKE_STORED_SIZE_BYTES = FAKE_FILE_BYTES.length;
export const FAKE_MISMATCHED_SIZE_BYTES = FAKE_FILE_BYTES.length + 1;
export const EXPECTED_SIZE_MISMATCH_ATTACHMENT = { ...EXPECTED_INTEGRITY_FAILED_ATTACHMENT, sizeBytes: FAKE_MISMATCHED_SIZE_BYTES };

/** 只放行這一種聊天室的判斷式（工具的結果完全跟著判斷式走）。 */
export const VISIBLE_ONLY_CHAT_TYPE = 'direct';

/** 附加在檔案尾端、讓檔案比記錄長的假位元組。 */
export const FAKE_EXTRA_BYTES = Buffer.from('x');

// ── Unicode 大小寫 ──

export const UNICODE_CASE = {
  targetsArgs: { query: 'école' },
  expectedChatIds: [FAKE_UNICODE_CHAT],
  byTitleArgs: { conversationTitle: 'école fake' },
  byTargetArgs: { target: 'école' },
  byTextArgs: { from: FROM_TAIWAN_DAY, text: 'AT THE école' },
  expectedIds: ['m-u1'],
};

// ── 錯誤 ──

export const EXPECTED_READ_ERRORS = {
  cursorMismatch: { code: 'INVALID_INPUT', message: 'read_cursor_mismatch' },
  invalidInput: { code: 'INVALID_INPUT', message: 'read_invalid_input' },
  attachmentUnavailable: { code: 'SCOPE_DENIED', message: 'read_attachment_unavailable' },
};
