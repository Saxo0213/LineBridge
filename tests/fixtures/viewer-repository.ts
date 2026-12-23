// F8 檢視器讀取測試的輸入與預期結果（ViewerRepository、conversationPreview、viewer IPC）。全部是假資料。
import { ZH_TW_PREVIEW_LABELS, type DatabaseSync, type PreviewLabels } from '../../src/main/db/index.ts';
import type { conversationPreview } from '../../src/main/db/repositories/viewer.ts';
import { fakeCodedError } from './errors.ts';
import { at, ATT_QUEUED, ATT_READY, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_FILE_BYTES, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT,
  FAKE_OTHER_SENDER, FAKE_SENDER, isoAt } from './mcp-read.ts';

type ConversationPreviewInput = Parameters<typeof conversationPreview>[0];

/** seedReadFixture 後的聊天室列表：全部聊天室（hidden 也列出），最新訊息在前。 */
export const FAKE_CONVERSATIONS_EXPECTED = [
  { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group', unreadCount: 0, latestMessageAt: isoAt(7), latestMessagePreview: '圖片' },
  { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', unreadCount: 0, latestMessageAt: isoAt(6), latestMessagePreview: '已刪除訊息' },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 0, latestMessageAt: isoAt(4.8), latestMessagePreview: 'Fake Sender joined' },
  { chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, title: 'Fake Community', unreadCount: 0, latestMessageAt: null, latestMessagePreview: null },
];

const PREVIEW_BASE: ConversationPreviewInput = { text: null, kind: 'text', content: null, sourceDeleted: false, postNotificationType: null, attachment: null };

/** 聊天室列表的最新訊息摘要：文字 → 附件名稱與狀態 → content 與 kind 的名稱。 */
export const FAKE_PREVIEW_CASES: Array<{ name: string; input: ConversationPreviewInput; expected: string }> = [
  { name: 'trimmed text without private-use glyphs', input: { ...PREVIEW_BASE, text: ' fake hi \u{F0001}' }, expected: 'fake hi' },
  { name: 'file name with status', input: { ...PREVIEW_BASE, kind: 'file', attachment: { kind: 'file', name: 'fake.pdf', status: 'queued' } }, expected: 'fake.pdf（等待下載）' },
  { name: 'unnamed ready file', input: { ...PREVIEW_BASE, kind: 'file', attachment: { kind: 'file', name: null, status: 'ready' } }, expected: '檔案' },
  { name: 'location without title', input: { ...PREVIEW_BASE, kind: 'location',
    content: { format: 1, type: 'location', title: null, address: null, latitude: null, longitude: null } }, expected: '位置' },
  { name: 'sticker', input: { ...PREVIEW_BASE, kind: 'sticker' }, expected: '貼圖' },
  { name: 'recalled', input: { ...PREVIEW_BASE, text: 'fake', content: { format: 1, type: 'unsent' } }, expected: '已收回訊息' },
  { name: 'call event', input: { ...PREVIEW_BASE, kind: 'event', text: 'Call History : 1 millisecs',
    content: { format: 1, type: 'event', nativeContentType: 6, text: null, call: null } }, expected: '通話' },
];

/** 同一組輸入改用英文的摘要文字（F7：檢視器摘要跟隨介面語言）。 */
export const FAKE_EN_PREVIEW_LABELS: PreviewLabels = {
  ...ZH_TW_PREVIEW_LABELS, file: 'File', queued: 'Waiting to download', sticker: 'Sticker', location: 'Location', unsent: 'Unsent message',
  call: 'Call', withStatus: (name, status) => `${name} (${status})`,
};
export const FAKE_EN_PREVIEW_EXPECTED = ['fake hi', 'fake.pdf (Waiting to download)', 'File', 'Location', 'Sticker', 'Unsent message', 'Call'];

/** 群組時間軸用 cursor 分頁（每頁 3 則）：每頁由舊到新，cursor 是這一頁最舊的那一則。 */
export const FAKE_GROUP_PAGES = [
  { cursor: null, limit: 3, expectedIds: ['m-g4', 'm-g5', 'm-g6'], expectedOlderCursor: 'm-g4' },
  { cursor: 'm-g4', limit: 3, expectedIds: ['m-g1', 'm-g2', 'm-g3'], expectedOlderCursor: null },
] as const;

/** 群組時間軸各則的欄位（toMatchObject）。 */
export const FAKE_GROUP_MESSAGES_EXPECTED: Record<string, object> = {
  'm-g1': { direction: 'inbound', senderId: FAKE_SENDER, senderName: 'Fake Sender', text: 'fake hello group', kind: 'text', content: null,
    deleted: false, deletedAtSource: false, edited: null, replyTo: null, attachments: [], occurredAt: isoAt(1) },
  'm-g2': { direction: 'outbound' },
  'm-g3': { deleted: true, deletedAtSource: false, text: 'fake recalled original', content: { format: 1, type: 'unsent' } },
  'm-g4': { senderId: FAKE_OTHER_SENDER },
  'm-g5': { direction: 'outbound', senderName: 'Fake Other Member' },
  'm-g6': { kind: 'event', content: { format: 1, type: 'event', nativeContentType: 18, text: 'Fake Sender joined' } },
};

/** m-g4 的附件清單（toEqual：欄位完全相同，renderer 拿不到路徑等額外欄位）。 */
export const FAKE_GROUP_ATTACHMENTS_MESSAGE_ID = 'm-g4';
export const FAKE_GROUP_ATTACHMENTS_EXPECTED = [
  { id: ATT_READY, kind: 'image', name: 'fake-image.png', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length, status: 'ready' },
  { id: ATT_QUEUED, kind: 'file', name: '', mimeType: 'application/octet-stream', sizeBytes: 0, status: 'queued' },
];

/** 一對一聊天：m-d1 有一個編輯前的版本，m-d3 回覆 m-d1。 */
const EDIT_REVISED_AT = 5.5;
export function seedEditAndReply(db: DatabaseSync): void {
  db.prepare(`INSERT INTO message_revisions(revision_id, message_id, text_content, reason, digest, revised_at)
    VALUES ('r-1', 'm-d1', 'fake direct hello v1', 'edit', 'fake-digest-1', ?)`).run(at(EDIT_REVISED_AT));
  db.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, reply_to_message_id,
    ingestion_source, occurred_at, raw) VALUES ('m-d3', 'fake-event:m-d3', 'direct', ?, ?, 'text', 'fake answer', 'm-d1', 'history', ?, '{}')`)
    .run(FAKE_DIRECT_CHAT, FAKE_DIRECT_CHAT, at(8));
}

/** seedEditAndReply 後一對一時間軸各則的欄位（toMatchObject）：來源已刪除、編輯前的版本、回覆摘要。 */
export const FAKE_DIRECT_MESSAGES_EXPECTED: Record<string, object> = {
  'm-d2': { deleted: true, deletedAtSource: true, text: 'fake source deleted' },
  'm-d3': { senderName: 'Fake Buddy', replyToMessageId: 'm-d1',
    replyTo: { messageId: 'm-d1', senderId: FAKE_DIRECT_CHAT, senderName: 'Fake Buddy', direction: 'inbound', preview: 'fake direct hello' } },
};

/** m-d1 的 edited（toEqual）：編輯時間與編輯前的版本。 */
export const FAKE_EDITED_MESSAGE_ID = 'm-d1';
export const FAKE_EDITED_EXPECTED = { editedAt: isoAt(EDIT_REVISED_AT), versions: [{ text: 'fake direct hello v1', until: isoAt(EDIT_REVISED_AT) }] };

export const FAKE_GROUP_LIST_INPUT = { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 50 } as const;
export const FAKE_DIRECT_LIST_INPUT = { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, cursor: null, limit: 50 } as const;
/** viewer:listMessages 合法輸入（1 則）與結果。 */
export const FAKE_ONE_MESSAGE_INPUT = { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 1 } as const;
export const FAKE_ONE_MESSAGE_IDS = ['m-g6'];

/** viewer:listMessages 不合法的輸入。 */
export const FAKE_INVALID_LIST_INPUTS: unknown[] = [null, { chatType: 'nope', chatId: 'x', cursor: null, limit: 10 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 0 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 201 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 10, extra: 1 }];

/** 讀取失敗的替身丟出的錯誤與對應的 IPC 結果（有 code 時保留成 cause）。 */
export const FAKE_SQLITE_ERROR_CODE = 'ERR_SQLITE_ERROR';
export const fakeReadErrors = { withCode: (): Error => fakeCodedError(FAKE_SQLITE_ERROR_CODE), withoutCode: (): Error => fakeCodedError() };
export const FAKE_READ_FAILED_WITH_CAUSE = { ok: false, code: 'viewer_read_failed', cause: FAKE_SQLITE_ERROR_CODE } as const;
export const FAKE_READ_FAILED_NO_CAUSE = { ok: false, code: 'viewer_read_failed', cause: null } as const;
export const FAKE_VIEWER_INVALID_INPUT = { ok: false, code: 'viewer_invalid_input', cause: null } as const;
/** onError 收到的 [代碼, cause]：FAKE_INVALID_LIST_INPUTS 每一筆、讀取失敗（有 code）、讀取失敗（沒有 code）。 */
export const FAKE_ON_ERROR_EXPECTED: Array<[string, string | null]> = [
  ...FAKE_INVALID_LIST_INPUTS.map((): [string, string | null] => ['viewer_invalid_input', null]),
  ['viewer_read_failed', FAKE_SQLITE_ERROR_CODE], ['viewer_read_failed', null]];
/** 沒有 DB 時的結果。 */
export const FAKE_EMPTY_CONVERSATIONS = { ok: true, value: [] } as const;
export const FAKE_EMPTY_PAGE = { ok: true, value: { messages: [], olderCursor: null } } as const;
export const FAKE_EMPTY_SEARCH = { ok: true, value: [] } as const;
/** 沒有資料庫時傳給 createViewerIpcHandlers 的 store。 */
export const FAKE_NO_STORE = null;
