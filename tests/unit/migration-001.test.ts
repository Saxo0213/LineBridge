import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from '../../src/main/db/sqlite.ts';
import {
  EXPECTED_MIGRATION_ERRORS, EXPECTED_TABLES, FAKE_MIGRATION_ATTACHMENT, FAKE_MIGRATION_CHAT, FAKE_MIGRATION_MESSAGE, FAKE_MIGRATION_REVISION,
  EXPECTED_NO_ROWS, EXPECTED_RECALLED_AT_TYPE, FAKE_NO_CONTENT, NULL_KEY_META_VALUE, RECALLED_AT_CASE, SEND_LOG_APPEND_ONLY_CASE, SEND_LOG_ID_CASE, SEND_LOG_OVERWRITE_CASE, type FakeSendLogRow,
} from '../fixtures/migration-001-data.ts';

const SQL = readFileSync(new URL('../../src/main/db/migrations/001_init.sql', import.meta.url), 'utf8');

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SQL);
  return db;
}

function seedMessage(db: DatabaseSync, content: string | null): void {
  const chat = FAKE_MIGRATION_CHAT;
  const message = FAKE_MIGRATION_MESSAGE;
  db.prepare('INSERT INTO conversations (chat_type, chat_id) VALUES (?, ?)').run(chat.chatType, chat.chatId);
  db.prepare(`INSERT INTO messages (message_id, event_id, chat_type, chat_id, sender_id, kind, content,
      ingestion_source, occurred_at, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(message.messageId, message.eventId, chat.chatType,
    chat.chatId, message.senderId, message.kind, content, message.ingestionSource, message.occurredAt, message.raw);
}

/** 寫一筆 send_log；row 沒有 id／text 時 SQL 也省略該欄位。prefix／suffix 用來組 REPLACE 與 UPSERT。 */
function writeSendLog(db: DatabaseSync, row: FakeSendLogRow, prefix = 'INSERT INTO', suffix = ''): void {
  const columns: string[] = [];
  const values: Array<string | number | null> = [];
  if ('id' in row) {
    columns.push('id');
    values.push(row.id ?? null);
  }
  columns.push('chat_type', 'chat_id');
  values.push(FAKE_MIGRATION_CHAT.chatType, FAKE_MIGRATION_CHAT.chatId);
  if (row.text !== undefined) {
    columns.push('text');
    values.push(row.text);
  }
  columns.push('requested_at', 'state');
  values.push(row.requestedAt, row.state);
  db.prepare(`${prefix} send_log (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ${suffix}`).run(...values);
}

describe('001_init.sql', () => {
  it('建出 F2 的全部資料表，foreign_key_check 沒有錯誤', () => {
    const db = migrated();
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all().map((row) => row.name);
    expect(tables).toEqual(EXPECTED_TABLES);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual(EXPECTED_NO_ROWS);
  });

  it('沒有任何 account_id 欄位', () => {
    const db = migrated();
    const columns = db.prepare(`SELECT m.name AS tbl, p.name AS col FROM sqlite_master m, pragma_table_info(m.name) p
      WHERE m.type = 'table' AND p.name = 'account_id'`).all();
    expect(columns).toEqual(EXPECTED_NO_ROWS);
  });

  it('send_log 可以新增，UPDATE 與 DELETE 被擋下，資料不變', () => {
    const db = migrated();
    writeSendLog(db, SEND_LOG_APPEND_ONLY_CASE.row);
    expect(() => db.prepare('UPDATE send_log SET state = ?').run(SEND_LOG_APPEND_ONLY_CASE.blockedState))
      .toThrow(EXPECTED_MIGRATION_ERRORS.appendOnly);
    expect(() => db.exec('DELETE FROM send_log')).toThrow(EXPECTED_MIGRATION_ERRORS.appendOnly);
    expect(db.prepare('SELECT state FROM send_log').all()).toEqual(SEND_LOG_APPEND_ONLY_CASE.expectedStates);
  });

  it('send_log 不能用 REPLACE 或 UPSERT 覆蓋既有紀錄，原列完整保留', () => {
    const db = migrated();
    const { original, replacement, second } = SEND_LOG_OVERWRITE_CASE;
    writeSendLog(db, original);
    expect(() => writeSendLog(db, replacement, 'INSERT OR REPLACE INTO')).toThrow(EXPECTED_MIGRATION_ERRORS.appendOnly);
    expect(() => writeSendLog(db, replacement, 'REPLACE INTO')).toThrow(EXPECTED_MIGRATION_ERRORS.appendOnly);
    expect(() => writeSendLog(db, replacement, 'INSERT INTO', `ON CONFLICT (id) DO UPDATE SET state = excluded.state`))
      .toThrow(EXPECTED_MIGRATION_ERRORS.appendOnly);
    writeSendLog(db, second);
    expect(db.prepare('SELECT id, text, requested_at, state FROM send_log ORDER BY id').all()).toEqual(SEND_LOG_OVERWRITE_CASE.expectedRows);
  });

  it('send_log 的 id 必須 > 0；一般新增（省略 id 或 id 為 NULL）照常分配編號', () => {
    const db = migrated();
    for (const id of SEND_LOG_ID_CASE.invalidIds) {
      expect(() => writeSendLog(db, { ...SEND_LOG_ID_CASE.invalidRow, id })).toThrow(EXPECTED_MIGRATION_ERRORS.check);
    }
    writeSendLog(db, SEND_LOG_ID_CASE.omittedId);
    writeSendLog(db, SEND_LOG_ID_CASE.nullId);
    expect(db.prepare('SELECT id, requested_at FROM send_log ORDER BY id').all()).toEqual(SEND_LOG_ID_CASE.expectedRows);
  });

  it('單欄 TEXT 主鍵拒絕 NULL', () => {
    const db = migrated();
    expect(() => db.prepare('INSERT INTO meta (key, value) VALUES (NULL, ?)').run(NULL_KEY_META_VALUE))
      .toThrow(EXPECTED_MIGRATION_ERRORS.notNull);
  });

  it('〔補強〕S4：訊息有附件時不能刪除', () => {
    const db = migrated();
    seedMessage(db, FAKE_NO_CONTENT);
    const attachment = FAKE_MIGRATION_ATTACHMENT;
    db.prepare(`INSERT INTO attachments (attachment_id, external_attachment_id, chat_type, chat_id, message_id, kind)
      VALUES (?, ?, ?, ?, ?, ?)`).run(attachment.attachmentId, attachment.externalAttachmentId, FAKE_MIGRATION_CHAT.chatType,
      FAKE_MIGRATION_CHAT.chatId, FAKE_MIGRATION_MESSAGE.messageId, attachment.kind);
    expect(() => db.prepare('DELETE FROM messages WHERE message_id = ?').run(FAKE_MIGRATION_MESSAGE.messageId))
      .toThrow(EXPECTED_MIGRATION_ERRORS.foreignKey);
  });

  it('〔補強〕S1：(message_id, digest) 唯一', () => {
    const db = migrated();
    seedMessage(db, FAKE_NO_CONTENT);
    const [firstRevision, secondRevision] = FAKE_MIGRATION_REVISION.revisionIds;
    const insert = db.prepare('INSERT INTO message_revisions (revision_id, message_id, reason, digest) VALUES (?, ?, ?, ?)');
    const write = (revisionId: string) =>
      insert.run(revisionId, FAKE_MIGRATION_MESSAGE.messageId, FAKE_MIGRATION_REVISION.reason, FAKE_MIGRATION_REVISION.digest);
    write(firstRevision);
    expect(() => write(secondRevision)).toThrow(EXPECTED_MIGRATION_ERRORS.unique);
  });

  it('recalled_at：變成 unsent 時填入時間，維持 unsent 時保留，離開 unsent 時清空', () => {
    const db = migrated();
    const messageId = FAKE_MIGRATION_MESSAGE.messageId;
    seedMessage(db, RECALLED_AT_CASE.initial);
    const read = () => db.prepare('SELECT recalled_at FROM messages WHERE message_id = ?').get(messageId)?.recalled_at;
    const setContent = (content: string) => db.prepare('UPDATE messages SET content = ? WHERE message_id = ?').run(content, messageId);

    setContent(RECALLED_AT_CASE.editedText);
    expect(read()).toBeNull();

    setContent(RECALLED_AT_CASE.unsent);
    const first = read();
    expect(typeof first).toBe(EXPECTED_RECALLED_AT_TYPE);

    db.prepare('UPDATE messages SET content = ?, recalled_at = ? WHERE message_id = ?')
      .run(RECALLED_AT_CASE.stillUnsent, RECALLED_AT_CASE.attemptedRecalledAt, messageId);
    expect(read()).toBe(first);

    setContent(RECALLED_AT_CASE.backToText);
    expect(read()).toBeNull();
  });
});
