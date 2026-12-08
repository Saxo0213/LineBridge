// F8 檢視器讀取測試的輸入與預期結果（ViewerRepository、conversationPreview、viewer IPC）。全部是假資料。
import type { DatabaseSync } from '../../src/main/db/index.ts';
import type { conversationPreview } from '../../src/main/db/repositories/viewer.ts';
import { at, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT } from './mcp-read.ts';

type ConversationPreviewInput = Parameters<typeof conversationPreview>[0];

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

/** 一對一聊天：m-d1 有一個編輯前的版本，m-d3 回覆 m-d1。 */
export const FAKE_EDIT_REVISED_AT = 5.5;
export function seedEditAndReply(db: DatabaseSync): void {
  db.prepare(`INSERT INTO message_revisions(revision_id, message_id, text_content, reason, digest, revised_at)
    VALUES ('r-1', 'm-d1', 'fake direct hello v1', 'edit', 'fake-digest-1', ?)`).run(at(FAKE_EDIT_REVISED_AT));
  db.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, reply_to_message_id,
    ingestion_source, occurred_at, raw) VALUES ('m-d3', 'fake-event:m-d3', 'direct', ?, ?, 'text', 'fake answer', 'm-d1', 'history', ?, '{}')`)
    .run(FAKE_DIRECT_CHAT, FAKE_DIRECT_CHAT, at(8));
}

/** viewer:listMessages 不合法的輸入。 */
export const FAKE_INVALID_LIST_INPUTS: unknown[] = [null, { chatType: 'nope', chatId: 'x', cursor: null, limit: 10 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 0 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 201 },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 10, extra: 1 }];
