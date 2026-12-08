// bridge-normalize 測試的假資料：ImportRow 的覆寫值、mention metadata、cursor 與 JSON 比較案例、預期結果與錯誤訊息。不含任何真實使用者資料。
import { FAKE_BASE_TIME, FAKE_GROUP_CHAT, FAKE_SENDER, fakeMessageId } from './external-monitor.ts';

export const FAKE_ROW_INDEX = 1;
export const FAKE_ROW_TEXT = 'fake text one';
export const FAKE_SHORT_TEXT = 'x';
/** text 為 null 的列（圖片等沒有文字的訊息）。 */
export const FAKE_NULL_TEXT = null;

/** 基本列（不含 nativePayload，nativePayload 由測試取自同一列）的預期 observation。 */
export const EXPECTED_BASIC_OBSERVATION = {
  observationId: `official-line-db:${fakeMessageId(1)}`, canonicalMessageId: null, nativeConversationKind: 'group',
  nativeConversationId: FAKE_GROUP_CHAT, nativeMessageId: fakeMessageId(1), chatType: 'group', chatId: FAKE_GROUP_CHAT,
  conversationTitle: null, nativeMetadata: { midType: null, parentChatId: null, communityId: null }, nativeContentType: 0,
  senderId: FAKE_SENDER, kind: 'text', occurredAt: new Date(FAKE_BASE_TIME + 1000).toISOString(), text: FAKE_ROW_TEXT,
} as const;

export const NUL_TEXT = { input: 'a\0b', expected: 'a�b' } as const;
export const FAKE_SENDER_NAME = 'Fake Name';
export const DROPPED_SENDER_NAMES = ['', 'a\0b', 'n'.repeat(257)] as const;

export const FAKE_MENTION_RANGES = [{ start: 0, end: 2, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' }];
export const MENTION_FULL_TEXT = '@x @all';
export const MENTION_SHORT_TEXT = '@x';
export const EMPTY_MENTION_RANGES = [{ start: 2, end: 2, userId: 'u' }];

export const GOOD_NATIVE_ATTACHMENT = {
  id: 'fake-attachment-1', kind: 'image' as const, name: null, mimeType: 'image/jpeg', sizeBytes: 10, expiresAt: null,
};
export const BAD_NATIVE_ATTACHMENT = { ...GOOD_NATIVE_ATTACHMENT, kind: 'sticker' } as unknown as typeof GOOD_NATIVE_ATTACHMENT;
/** 圖片列的覆寫值：全部合法的附件、混入一筆不合法的附件；以及保留下來的預期附件。 */
export const GOOD_ATTACHMENT_ROW_OVERRIDES = { kind: 'image' as const, nativeAttachments: [GOOD_NATIVE_ATTACHMENT] };
export const MIXED_ATTACHMENT_ROW_OVERRIDES = { kind: 'image' as const, nativeAttachments: [GOOD_NATIVE_ATTACHMENT, BAD_NATIVE_ATTACHMENT] };
export const EXPECTED_KEPT_ATTACHMENTS = [GOOD_NATIVE_ATTACHMENT];

/** 會被拒絕的覆寫值與預期錯誤訊息。 */
export const REJECTED_ROWS = [
  { overrides: { chatType: 'unsupported' as const }, error: 'Official LINE row has no safe archive classification' },
  { overrides: { createdTime: '01' }, error: 'Invalid LINE message timestamp' },
  { overrides: { createdTime: '9223372036854775808' }, error: 'LINE message timestamp is outside int64' },
  { overrides: { createdTime: '9007199254740993' }, error: 'LINE message timestamp is outside supported date range' },
];

export const MENTION_DEDUP_CASE = {
  text: '@x @all @x',
  mentionees: [{ S: '0', E: '2', M: 'ufake-target' }, { S: '3', E: '7', A: '1' }, { S: '8', E: '10', M: 'ufake-target' }, { S: 3, E: 7, A: true }],
  expected: {
    mentionIds: ['ufake-target', '@all'],
    mentionRanges: [{ start: 0, end: 2, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' },
      { start: 8, end: 10, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' }],
  },
};

export const MENTION_SKIP_CASE = {
  text: '@x',
  mentionees: [{ S: '2', E: '1', M: 'ufake-a' }, { S: '0', E: '9', M: 'ufake-b' }, { S: '0', E: '1' }, { S: '0', E: '2', M: 'ufake-c' }],
  expected: { mentionIds: ['ufake-c'], mentionRanges: [{ start: 0, end: 2, userId: 'ufake-c' }] },
};

export const EMPTY_MENTIONS = { mentionIds: [], mentionRanges: [] };
export const NULL_TEXT_MENTIONEES = [{ S: '0', E: '1', M: 'u' }];
/** 沒有 MENTION、JSON 不合法、MENTIONEES 不是陣列的 metadata，都回傳空結果。 */
export const EMPTY_MENTION_METADATA: Record<string, string>[] = [
  {}, { MENTION: '{bad json' }, { MENTION: JSON.stringify({ MENTIONEES: 'x' }) },
];

export const CURSOR_WITH_EXTRA = { input: { createdTime: '1', id: '2', extra: true }, expected: { createdTime: '1', id: '2' } };
/** 空物件 cursor：importCursor 回 null。 */
export const EMPTY_CURSOR = {};
export const INVALID_CURSOR ={ createdTime: 1, id: '2' };
export const INVALID_CURSOR_ERROR = 'Persisted LINE import cursor is invalid';

/** sameJsonValue 的 [a, b, 預期] 案例。 */
export const SAME_JSON_CASES: [unknown, unknown, boolean][] = [
  [{ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }, true],
  [{ c: [1, 2] }, { c: [2, 1] }, false],
  [null, {}, false],
  [{ a: 1 }, { a: 1, b: undefined }, false],
];
