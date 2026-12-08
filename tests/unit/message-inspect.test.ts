// T2.6：inspectMessage 的資料輸入輸出（假資料，記憶體 DB）。
import { describe, expect, it } from 'vitest';
import { migrate, openDatabase } from '../../src/main/db/index.ts';
import { inspectMessage } from '../../src/main/db/repositories/message-inspect.ts';

function seeded() {
  const db = openDatabase(':memory:');
  migrate(db);
  db.exec(`INSERT INTO conversations (chat_type, chat_id) VALUES ('group', 'cfake-group')`);
  db.prepare(`INSERT INTO messages (message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, ingestion_source,
      occurred_at, raw, recalled_at) VALUES ('mfake-1', 'efake-1', 'group', 'cfake-group', 'ufake-1', 'text', '原文', 'live', 1000, '{}', 5000)`).run();
  db.prepare(`INSERT INTO message_revisions (revision_id, message_id, text_content, reason, digest, revised_at)
      VALUES ('rfake-1', 'mfake-1', '編輯前', 'edit', 'dfake-1', 3000)`).run();
  db.prepare(`INSERT INTO attachments (attachment_id, external_attachment_id, chat_type, chat_id, message_id, kind, status)
      VALUES ('afake-1', 'xfake-1', 'group', 'cfake-group', 'mfake-1', 'image', 'queued')`).run();
  db.prepare(`INSERT INTO external_attachment_sources (attachment_id, source_status) VALUES ('afake-1', 'not_cached')`).run();
  return db;
}

describe('inspectMessage', () => {
  it('returns the message, its revisions and attachments', () => {
    const result = inspectMessage(seeded(), 'mfake-1');
    expect(result.message).toMatchObject({ message_id: 'mfake-1', text_content: '原文', recalled_at: new Date(5000).toISOString(),
      occurred_at: new Date(1000).toISOString() });
    expect(result.revisions).toEqual([expect.objectContaining({ revision_id: 'rfake-1', reason: 'edit', text_content: '編輯前',
      revised_at: new Date(3000).toISOString() })]);
    expect(result.attachments).toEqual([expect.objectContaining({ attachment_id: 'afake-1', status: 'queued', size_bytes: null })]);
    expect(result.attachmentSources).toEqual([expect.objectContaining({ attachment_id: 'afake-1', source_status: 'not_cached' })]);
  });

  it('returns null and empty lists for an unknown message', () => {
    expect(inspectMessage(seeded(), 'mfake-none')).toEqual({ message: null, revisions: [], attachments: [], attachmentSources: [] });
  });
});
