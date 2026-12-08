// T2.6：inspectMessage 的資料輸入輸出（假資料，記憶體 DB）。
import { describe, expect, it } from 'vitest';
import { migrate, openDatabase } from '../../src/main/db/index.ts';
import { inspectMessage } from '../../src/main/db/repositories/message-inspect.ts';
import {
  EXPECTED_EMPTY_INSPECTION, EXPECTED_INSPECTION, FAKE_INSPECT_ATTACHMENT, FAKE_INSPECT_CHAT, FAKE_INSPECT_MESSAGE, FAKE_INSPECT_REVISION,
  FAKE_INSPECT_SOURCE, UNKNOWN_INSPECT_MESSAGE_ID,
} from '../fixtures/message-inspect-data.ts';

function seeded() {
  const db = openDatabase(':memory:');
  migrate(db);
  const { chatType, chatId } = FAKE_INSPECT_CHAT;
  const m = FAKE_INSPECT_MESSAGE;
  const r = FAKE_INSPECT_REVISION;
  const a = FAKE_INSPECT_ATTACHMENT;
  const s = FAKE_INSPECT_SOURCE;
  db.prepare(`INSERT INTO conversations (chat_type, chat_id) VALUES (?, ?)`).run(chatType, chatId);
  db.prepare(`INSERT INTO messages (message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, ingestion_source,
      occurred_at, raw, recalled_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(m.messageId, m.eventId, chatType, chatId, m.senderId, m.kind, m.textContent, m.ingestionSource, m.occurredAt, m.raw, m.recalledAt,
      m.createdAt);
  db.prepare(`INSERT INTO message_revisions (revision_id, message_id, text_content, reason, digest, revised_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(r.revisionId, m.messageId, r.textContent, r.reason, r.digest, r.revisedAt);
  db.prepare(`INSERT INTO attachments (attachment_id, external_attachment_id, chat_type, chat_id, message_id, kind, status, created_at,
      updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(a.attachmentId, a.externalAttachmentId, chatType, chatId, m.messageId, a.kind, a.status, a.createdAt, a.updatedAt);
  db.prepare(`INSERT INTO external_attachment_sources (attachment_id, source_status, checked_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(a.attachmentId, s.sourceStatus, s.checkedAt, s.createdAt, s.updatedAt);
  return db;
}

describe('inspectMessage', () => {
  it('returns the message, its revisions and attachments', () => {
    expect(inspectMessage(seeded(), FAKE_INSPECT_MESSAGE.messageId)).toEqual(EXPECTED_INSPECTION);
  });

  it('returns null and empty lists for an unknown message', () => {
    expect(inspectMessage(seeded(), UNKNOWN_INSPECT_MESSAGE_ID)).toEqual(EXPECTED_EMPTY_INSPECTION);
  });
});
