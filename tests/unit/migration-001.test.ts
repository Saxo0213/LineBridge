import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from '../../src/main/db/sqlite.ts';

const SQL = readFileSync(new URL('../../src/main/db/migrations/001_init.sql', import.meta.url), 'utf8');

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SQL);
  return db;
}

function seedMessage(db: DatabaseSync, content: string | null): void {
  db.exec(`INSERT INTO conversations (chat_type, chat_id) VALUES ('group', 'c1')`);
  db.prepare(`INSERT INTO messages (message_id, event_id, chat_type, chat_id, sender_id, kind, content,
      ingestion_source, occurred_at, raw) VALUES ('m1', 'e1', 'group', 'c1', 'u1', 'text', ?, 'history', 1, '{}')`).run(content);
}

describe('001_init.sql', () => {
  it('建出 F2 的全部資料表，foreign_key_check 沒有錯誤', () => {
    const db = migrated();
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all().map((row) => row.name);
    expect(tables).toEqual([
      'attachments', 'conversation_members', 'conversations', 'external_attachment_sources',
      'external_source_batches', 'external_source_checkpoints', 'external_source_conflicts',
      'external_source_observations', 'line_contacts', 'message_revisions', 'message_source_provenance',
      'messages', 'meta', 'native_source_catalog_records', 'pending_sends', 'permissions', 'send_log', 'settings',
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('沒有任何 account_id 欄位', () => {
    const db = migrated();
    const columns = db.prepare(`SELECT m.name AS tbl, p.name AS col FROM sqlite_master m, pragma_table_info(m.name) p
      WHERE m.type = 'table' AND p.name = 'account_id'`).all();
    expect(columns).toEqual([]);
  });

  it('send_log 可以新增，UPDATE 與 DELETE 被擋下，資料不變', () => {
    const db = migrated();
    db.exec(`INSERT INTO send_log (chat_type, chat_id, text, requested_at, state) VALUES ('group', 'c1', 'x', 1, 'queued')`);
    expect(() => db.exec(`UPDATE send_log SET state = 'sent'`)).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM send_log')).toThrow(/append-only/);
    expect(db.prepare('SELECT state FROM send_log').all()).toEqual([{ state: 'queued' }]);
  });

  it('send_log 不能用 REPLACE 或 UPSERT 覆蓋既有紀錄，原列完整保留', () => {
    const db = migrated();
    db.exec(`INSERT INTO send_log (chat_type, chat_id, text, requested_at, state) VALUES ('group', 'c1', 'original', 1, 'queued')`);
    expect(() => db.exec(`INSERT OR REPLACE INTO send_log (id, chat_type, chat_id, text, requested_at, state)
      VALUES (1, 'group', 'c1', 'replacement', 2, 'sent')`)).toThrow(/append-only/);
    expect(() => db.exec(`REPLACE INTO send_log (id, chat_type, chat_id, text, requested_at, state)
      VALUES (1, 'group', 'c1', 'replacement', 2, 'sent')`)).toThrow(/append-only/);
    expect(() => db.exec(`INSERT INTO send_log (id, chat_type, chat_id, text, requested_at, state)
      VALUES (1, 'group', 'c1', 'replacement', 2, 'sent') ON CONFLICT (id) DO UPDATE SET state = 'sent'`)).toThrow(/append-only/);
    db.exec(`INSERT INTO send_log (chat_type, chat_id, text, requested_at, state) VALUES ('group', 'c1', 'second', 3, 'queued')`);
    expect(db.prepare('SELECT id, text, requested_at, state FROM send_log ORDER BY id').all()).toEqual([
      { id: 1, text: 'original', requested_at: 1, state: 'queued' },
      { id: 2, text: 'second', requested_at: 3, state: 'queued' },
    ]);
  });

  it('send_log 的 id 必須 > 0；一般新增（省略 id 或 id 為 NULL）照常分配編號', () => {
    const db = migrated();
    for (const id of [-1, 0]) {
      expect(() => db.prepare(`INSERT INTO send_log (id, chat_type, chat_id, requested_at, state)
        VALUES (?, 'group', 'c1', 1, 'queued')`).run(id)).toThrow(/CHECK/);
    }
    db.exec(`INSERT INTO send_log (chat_type, chat_id, requested_at, state) VALUES ('group', 'c1', 2, 'queued')`);
    db.exec(`INSERT INTO send_log (id, chat_type, chat_id, requested_at, state) VALUES (NULL, 'group', 'c1', 3, 'queued')`);
    expect(db.prepare('SELECT id, requested_at FROM send_log ORDER BY id').all()).toEqual([
      { id: 1, requested_at: 2 },
      { id: 2, requested_at: 3 },
    ]);
  });

  it('單欄 TEXT 主鍵拒絕 NULL', () => {
    const db = migrated();
    expect(() => db.exec(`INSERT INTO meta (key, value) VALUES (NULL, '1')`)).toThrow(/NOT NULL/);
  });

  it('〔補強〕S4：訊息有附件時不能刪除', () => {
    const db = migrated();
    seedMessage(db, null);
    db.exec(`INSERT INTO attachments (attachment_id, external_attachment_id, chat_type, chat_id, message_id, kind)
      VALUES ('a1', 'x1', 'group', 'c1', 'm1', 'image')`);
    expect(() => db.exec(`DELETE FROM messages WHERE message_id = 'm1'`)).toThrow(/FOREIGN KEY/);
  });

  it('〔補強〕S1：(message_id, digest) 唯一', () => {
    const db = migrated();
    seedMessage(db, null);
    const insert = db.prepare(`INSERT INTO message_revisions (revision_id, message_id, reason, digest) VALUES (?, 'm1', 'edit', 'd1')`);
    insert.run('r1');
    expect(() => insert.run('r2')).toThrow(/UNIQUE/);
  });

  it('recalled_at：變成 unsent 時填入時間，維持 unsent 時保留，離開 unsent 時清空', () => {
    const db = migrated();
    seedMessage(db, '{"type":"text"}');
    const read = () => db.prepare(`SELECT recalled_at FROM messages WHERE message_id = 'm1'`).get()?.recalled_at;

    db.exec(`UPDATE messages SET content = '{"type":"text","v":2}' WHERE message_id = 'm1'`);
    expect(read()).toBeNull();

    db.exec(`UPDATE messages SET content = '{"type":"unsent"}' WHERE message_id = 'm1'`);
    const first = read();
    expect(typeof first).toBe('number');

    db.exec(`UPDATE messages SET content = '{"type":"unsent","x":1}', recalled_at = 5 WHERE message_id = 'm1'`);
    expect(read()).toBe(first);

    db.exec(`UPDATE messages SET content = '{"type":"text"}' WHERE message_id = 'm1'`);
    expect(read()).toBeNull();
  });
});
