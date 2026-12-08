// T3.3 讀取工具測試的假資料：假聊天室、假聯絡人、假訊息、假附件，直接寫入 in-memory DB。不含任何真實聊天內容。
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from '../../src/main/db/index.ts';
import { FAKE_ACCOUNT_MID } from './attachments.ts';
import { FAKE_BASE_TIME, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, FAKE_SENDER, plainEnvelope } from './external-monitor.ts';

export { FAKE_ACCOUNT_MID, FAKE_BASE_TIME, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, FAKE_SENDER };

/** 權限設為 hidden 的假群組。 */
export const FAKE_HIDDEN_CHAT = 'cfake00000000000000000000000000009';
/** 社群（community）假聊天室：沒有訊息。 */
export const FAKE_COMMUNITY_CHAT = 'mfake00000000000000000000000000003';

const MINUTE = 60_000;
export const at = (minutes: number): number => FAKE_BASE_TIME + minutes * MINUTE;
export const isoAt = (minutes: number): string => new Date(at(minutes)).toISOString();

export const FAKE_SOURCE_DELETED_AT = '2026-01-01T01:00:00.000Z';

/** 附件 id（UUID 形狀，和 external-monitor 的 randomUUID 一樣）。 */
export const ATT_READY = '00000000-0000-4000-8000-0000000000a1';
export const ATT_QUEUED = '00000000-0000-4000-8000-0000000000a2';
export const ATT_HIDDEN = '00000000-0000-4000-8000-0000000000a3';
export const ATT_READY_RELATIVE = 'fake-chat/fake-image-0001.png';
export const FAKE_FILE_BYTES = Buffer.from('fake-attachment-bytes-0001', 'utf8');
/** DB 記錄的 SHA-256（大寫，確認比對不分大小寫）。 */
export const FAKE_FILE_SHA256 = createHash('sha256').update(FAKE_FILE_BYTES).digest('hex').toUpperCase();
/** 和 FAKE_FILE_BYTES 長度相同、內容不同（被改過的檔案）。 */
export const FAKE_TAMPERED_BYTES = Buffer.from('fake-attachment-bytes-9999', 'utf8');

/** Unicode 大小寫搜尋用的假聊天室：標題與訊息文字是大寫的非 ASCII 字母。 */
export const FAKE_UNICODE_CHAT = 'cfake0000000000000000000000000000e';

/** 另外寫入一個標題、訊息都含「ÉCOLE」的群組（只有 Unicode 搜尋的測試使用，不影響其他測試的資料）。 */
export function seedUnicodeChat(db: DatabaseSync): void {
  db.prepare('INSERT INTO conversations(chat_type, chat_id, title, updated_at) VALUES (?, ?, ?, ?)')
    .run('group', FAKE_UNICODE_CHAT, 'ÉCOLE Fake Club', at(50));
  db.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, ingestion_source, occurred_at, raw)
    VALUES ('m-u1', 'fake-event:m-u1', 'group', ?, ?, 'text', 'Fake meeting at the ÉCOLE', 'history', ?, '{}')`)
    .run(FAKE_UNICODE_CHAT, FAKE_SENDER, at(8));
}

export interface FakeMessage {
  id: string;
  chatType: 'direct' | 'group' | 'community';
  chatId: string;
  senderId: string;
  kind: string;
  text: string | null;
  minutes: number;
  content?: Record<string, unknown> | null;
  raw?: Record<string, unknown>;
  recalledAtMinutes?: number;
}

/** 訊息（時間由舊到新）。m-h* 屬於 hidden 聊天室。 */
export const FAKE_MESSAGES: FakeMessage[] = [
  { id: 'm-g1', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_SENDER, kind: 'text', text: 'fake hello group', minutes: 1 },
  { id: 'm-g2', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_ACCOUNT_MID, kind: 'text', text: 'fake own reply', minutes: 2 },
  { id: 'm-h1', chatType: 'group', chatId: FAKE_HIDDEN_CHAT, senderId: FAKE_SENDER, kind: 'text', text: 'fake hidden hello', minutes: 2.5 },
  // 收回：content 變成 unsent，text_content 保留原文（external-monitor writeMessage）。
  { id: 'm-g3', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_SENDER, kind: 'text', text: 'fake recalled original', minutes: 3,
    content: { format: 1, type: 'unsent' }, recalledAtMinutes: 10 },
  { id: 'm-g4', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_OTHER_SENDER, kind: 'image', text: null, minutes: 4 },
  // 官方社群列：sender_id 不是自己，但 raw.native 的 _status 為 2 → outbound。
  { id: 'm-g5', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_OTHER_SENDER, kind: 'text', text: 'fake native own', minutes: 4.5,
    raw: { native: plainEnvelope({ _id: 'm-g5', _status: 2 }) } },
  // 成員事件：text_content 空白，文字在 content.text。
  { id: 'm-g6', chatType: 'group', chatId: FAKE_GROUP_CHAT, senderId: FAKE_SENDER, kind: 'event', text: '', minutes: 4.8,
    content: { format: 1, type: 'event', nativeContentType: 18, text: 'Fake Sender joined' } },
  { id: 'm-d1', chatType: 'direct', chatId: FAKE_DIRECT_CHAT, senderId: FAKE_DIRECT_CHAT, kind: 'text', text: 'fake direct hello', minutes: 5 },
  // 來源刪除：raw.sourceDeleted → recalled: true，recalledAt 為偵測時間。
  { id: 'm-d2', chatType: 'direct', chatId: FAKE_DIRECT_CHAT, senderId: FAKE_DIRECT_CHAT, kind: 'text', text: 'fake source deleted', minutes: 6,
    raw: { sourceDeleted: { detectedAt: FAKE_SOURCE_DELETED_AT } } },
  { id: 'm-h2', chatType: 'group', chatId: FAKE_HIDDEN_CHAT, senderId: FAKE_SENDER, kind: 'image', text: null, minutes: 7 },
];

export const HIDDEN_MESSAGE_IDS = ['m-h1', 'm-h2'];
export const VISIBLE_MESSAGE_IDS = FAKE_MESSAGES.map((row) => row.id).filter((id) => !HIDDEN_MESSAGE_IDS.includes(id));

/** 寫入假資料並建立附件存放目錄（暫存資料夾）。回傳附件存放目錄。 */
export function seedReadFixture(db: DatabaseSync): { attachmentsRoot: string } {
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run('external_source', JSON.stringify({
    ownMid: FAKE_ACCOUNT_MID, sourceId: 'fake-source-0001', generation: 1, sourceIdentityDigest: 'a'.repeat(64) }));
  const conversation = db.prepare('INSERT INTO conversations(chat_type, chat_id, title, updated_at) VALUES (?, ?, ?, ?)');
  conversation.run('group', FAKE_GROUP_CHAT, 'Fake Group', at(30));
  conversation.run('direct', FAKE_DIRECT_CHAT, '', at(20));
  conversation.run('community', FAKE_COMMUNITY_CHAT, 'Fake Community', at(10));
  // hidden 聊天室最近更新，排在最前面：用來確認過濾後仍補足筆數。
  conversation.run('group', FAKE_HIDDEN_CHAT, 'Fake Hidden Group', at(40));

  const contact = db.prepare('INSERT INTO line_contacts(mid, display_name, nickname) VALUES (?, ?, ?)');
  contact.run(FAKE_SENDER, 'Fake Sender', null);
  contact.run(FAKE_DIRECT_CHAT, 'Fake Friend', 'Fake Buddy');

  const member = db.prepare('INSERT INTO conversation_members(chat_type, chat_id, member_id, display_name) VALUES (?, ?, ?, ?)');
  member.run('group', FAKE_GROUP_CHAT, FAKE_SENDER, 'Member Name A');
  member.run('group', FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, 'Fake Other Member');
  member.run('group', FAKE_HIDDEN_CHAT, FAKE_SENDER, 'Member Name A');

  const message = db.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, content,
    ingestion_source, occurred_at, raw, recalled_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'history', ?, ?, ?)`);
  for (const row of FAKE_MESSAGES) {
    message.run(row.id, `fake-event:${row.id}`, row.chatType, row.chatId, row.senderId, row.kind, row.text,
      row.content ? JSON.stringify(row.content) : null, at(row.minutes), JSON.stringify(row.raw ?? {}),
      row.recalledAtMinutes === undefined ? null : at(row.recalledAtMinutes));
  }

  const attachment = db.prepare(`INSERT INTO attachments(attachment_id, external_attachment_id, chat_type, chat_id, message_id, kind, name,
    mime_type, size_bytes, status, relative_path, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  attachment.run(ATT_READY, 'fake-ext-1', 'group', FAKE_GROUP_CHAT, 'm-g4', 'image', 'fake-image.png', 'image/png', FAKE_FILE_BYTES.length,
    'ready', ATT_READY_RELATIVE, FAKE_FILE_SHA256, at(4));
  attachment.run(ATT_QUEUED, 'fake-ext-2', 'group', FAKE_GROUP_CHAT, 'm-g4', 'file', null, null, null, 'queued', null, null, at(5));
  attachment.run(ATT_HIDDEN, 'fake-ext-3', 'group', FAKE_HIDDEN_CHAT, 'm-h2', 'image', 'fake-hidden.png', 'image/png', 10, 'queued', null, null, at(7));

  db.prepare("INSERT INTO permissions(chat_type, chat_id, level) VALUES ('group', ?, 'hidden')").run(FAKE_HIDDEN_CHAT);

  const attachmentsRoot = mkdtempSync(join(tmpdir(), 'linebridge-t33-'));
  mkdirSync(join(attachmentsRoot, 'fake-chat'), { recursive: true });
  writeFileSync(join(attachmentsRoot, ...ATT_READY_RELATIVE.split('/')), FAKE_FILE_BYTES);
  return { attachmentsRoot };
}
