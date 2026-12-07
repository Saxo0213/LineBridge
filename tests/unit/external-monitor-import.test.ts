import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import { upsertLineContacts } from '../../src/main/db/repositories/contacts.ts';
import { ExternalMonitorRepository } from '../../src/main/db/repositories/external-monitor.ts';
import { FAKE_BASE_TIME, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SOURCE_ID, fakeMessageId, nativeObservation, plainEnvelope } from '../fixtures/external-monitor.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, repo: new ExternalMonitorRepository(db) };
}
type Row = Record<string, unknown>;
const count = (db: DatabaseSync, table: string): number =>
  Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as Row).n);
const cursor = (n: number) => ({ createdTime: String(FAKE_BASE_TIME + n * 1000), id: fakeMessageId(n) });
const SNAPSHOT = 'a'.repeat(64);

describe('初次匯入', () => {
  function begin(repo: ExternalMonitorRepository, eligibleCount: string | null = '2') {
    repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, snapshotDigest: SNAPSHOT, schemaVersion: 'fake-schema-v1',
      highWater: cursor(2), eligibleCount });
  }
  const page = (repo: ExternalMonitorRepository, batchId: string, expected: Record<string, unknown>, next: Record<string, unknown>, ns: number[]) =>
    repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: expected, batchId, cursor: next, initialImport: true,
      observations: ns.map((n) => nativeObservation({ n, text: `fake text ${n}` })) });

  it('逐頁匯入、replay 不重複計數，列數吻合才可完成', () => {
    const { db, repo } = setup();
    begin(repo);
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toEqual({ sourceId: FAKE_SOURCE_ID, generation: 1,
      initialImportComplete: false, committedCount: '0', highWater: cursor(2), eligibleCount: '2', snapshotDigest: SNAPSHOT,
      schemaVersion: 'fake-schema-v1', cursor: {} });

    expect(page(repo, 'import-1', {}, cursor(1), [1])).toMatchObject({ projected: 1, conflicts: 0, replayed: false });
    expect(page(repo, 'import-1', {}, cursor(1), [1])).toMatchObject({ projected: 1, replayed: true });
    expect(() => repo.completeInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1),
      finalCursor: cursor(1), highWater: cursor(2) })).toThrow('External initial import row count mismatch');

    page(repo, 'import-2', cursor(1), cursor(2), [2]);
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toMatchObject({ committedCount: '2', cursor: cursor(2) });
    expect(() => repo.completeInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1),
      finalCursor: cursor(2), highWater: cursor(2) })).toThrow('External initial import checkpoint is stale');
    repo.completeInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(2), finalCursor: cursor(2), highWater: cursor(2) });
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toMatchObject({ initialImportComplete: true });
    expect([count(db, 'messages'), count(db, 'message_source_provenance')]).toEqual([2, 2]);
    expect(db.prepare('SELECT DISTINCT status FROM external_source_observations').all()).toEqual([{ status: 'PROJECTED' }]);
    expect(() => page(repo, 'import-3', cursor(2), cursor(3), [3])).toThrow('External initial import is no longer active');
  });

  it('沒有 checkpoint 時不能開始匯入頁；不同 generation 的 checkpoint 拒絕 beginInitialImport', () => {
    const { repo } = setup();
    expect(() => page(repo, 'import-1', {}, cursor(1), [1])).toThrow('External predecessor checkpoint mismatch');
    begin(repo);
    begin(repo);
    expect(() => repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 2, snapshotDigest: SNAPSHOT, schemaVersion: 'fake-schema-v1',
      highWater: null, eligibleCount: null })).toThrow('External source generation is stale');
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: 2 })).toBeNull();
  });

  it('同頁出現重複 observation 或缺 canonical id 時整頁拒絕', () => {
    const { repo } = setup();
    begin(repo);
    const one = nativeObservation({ n: 1, text: 'fake text 1' });
    expect(() => repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: {}, batchId: 'dup',
      cursor: cursor(1), initialImport: true, observations: [one, one] })).toThrow('External initial import page contains a duplicate observation');
    expect(() => repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: {}, batchId: 'null-id',
      cursor: cursor(1), initialImport: true, observations: [{ ...one, canonicalMessageId: null, nativeMessageId: null }] }))
      .toThrow('External initial import page contains a row without a canonical message ID');
  });

  it('resetUnfinishedInitialImport 清掉來源紀錄、保留訊息，checkpoint 回到起點', () => {
    const { db, repo } = setup();
    begin(repo);
    page(repo, 'import-1', {}, cursor(1), [1]);
    expect(() => repo.resetUnfinishedInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: {},
      snapshotDigest: 'b'.repeat(64), schemaVersion: 'fake-schema-v1', highWater: null, eligibleCount: '5' }))
      .toThrow('Completed or changed imports cannot be reset');
    repo.resetUnfinishedInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1),
      snapshotDigest: 'b'.repeat(64), schemaVersion: 'fake-schema-v1', highWater: null, eligibleCount: '5' });
    expect([count(db, 'external_source_observations'), count(db, 'external_source_batches'), count(db, 'message_source_provenance'),
      count(db, 'messages')]).toEqual([0, 0, 0, 1]);
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toMatchObject({ committedCount: '0', cursor: {},
      snapshotDigest: 'b'.repeat(64), eligibleCount: '5', highWater: null });
    expect(page(repo, 'import-1', {}, cursor(1), [1])).toMatchObject({ projected: 1, replayed: false });
  });
});

describe('storeNativeCatalogPage', () => {
  const record = (key: string, name: string) => ({ tableName: '_contact' as const, recordKey: key,
    nativePayload: plainEnvelope({ m_id: key, m_displayName: name }, '_message') });
  const catalogRecord = (key: string, name: string) => {
    const base = record(key, name);
    return { ...base, nativePayload: { ...base.nativePayload, table: '_contact' as const } };
  };

  it('寫入目錄列，replay 不重複，只有 digest 變動的列才計入 changed', () => {
    const { db, repo } = setup();
    repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 1, snapshotDigest: SNAPSHOT, schemaVersion: 'fake-schema-v1',
      highWater: null, eligibleCount: null });
    const input = { sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: {}, snapshotDigest: SNAPSHOT };
    const records = [catalogRecord('fake-contact-1', 'Fake One'), catalogRecord('fake-contact-2', 'Fake Two')];
    expect(repo.storeNativeCatalogPage({ ...input, batchId: 'catalog:1', records })).toEqual({ stored: 2, changed: 2, replayed: false });
    expect(repo.storeNativeCatalogPage({ ...input, batchId: 'catalog:1', records })).toEqual({ stored: 2, changed: 2, replayed: true });
    expect(repo.storeNativeCatalogPage({ ...input, batchId: 'catalog:2',
      records: [catalogRecord('fake-contact-1', 'Fake One'), catalogRecord('fake-contact-2', 'Fake Two Renamed')] }))
      .toEqual({ stored: 2, changed: 1, replayed: false });
    expect(count(db, 'native_source_catalog_records')).toBe(2);
    // 聯絡人由 directory page 更新（F1〈同步規則〉），catalog 只存原始列。
    expect(count(db, 'line_contacts')).toBe(0);
    expect(() => repo.storeNativeCatalogPage({ ...input, snapshotDigest: 'c'.repeat(64), batchId: 'catalog:3', records }))
      .toThrow('External predecessor checkpoint mismatch');
    expect(() => repo.storeNativeCatalogPage({ ...input, batchId: 'catalog:4', records: [record('fake-contact-3', 'x')] })).toThrow('Catalog envelope table must match tableName');
  });
});

describe('storeNativeDirectoryPage 與 upsertLineContacts', () => {
  it('寫入聯絡人與聊天室；direct 聊天室的圖片取自聯絡人；空標題不覆蓋既有標題', () => {
    const { db, repo } = setup();
    const result = repo.storeNativeDirectoryPage({ sourceId: FAKE_SOURCE_ID, generation: 1, rows: [
      { kind: 'contact', mid: FAKE_DIRECT_CHAT, displayName: 'Fake Friend', nickname: null, type: 0, status: 1, picturePath: '/fake/picture' },
      { kind: 'conversation', chatId: FAKE_DIRECT_CHAT, chatType: 'direct', title: 'Fake Friend', picturePath: null,
        nativeMetadata: { midType: 0, parentChatId: null, communityId: null } },
      { kind: 'conversation', chatId: FAKE_GROUP_CHAT, chatType: 'group', title: 'Fake Group',
        nativeMetadata: { midType: 2, parentChatId: null, communityId: null } },
    ] });
    expect(result).toEqual({ contacts: 1, contactsChanged: 1, conversationsChanged: 2 });
    expect(db.prepare('SELECT mid, display_name FROM line_contacts').all()).toEqual([{ mid: FAKE_DIRECT_CHAT, display_name: 'Fake Friend' }]);
    expect(db.prepare('SELECT chat_id, title, picture_path FROM conversations ORDER BY chat_id').all()).toEqual([
      { chat_id: FAKE_GROUP_CHAT, title: 'Fake Group', picture_path: null },
      { chat_id: FAKE_DIRECT_CHAT, title: 'Fake Friend', picture_path: 'https://profile.line-scdn.net/fake/picture' },
    ]);

    const again = repo.storeNativeDirectoryPage({ sourceId: FAKE_SOURCE_ID, generation: 1, rows: [
      { kind: 'conversation', chatId: FAKE_GROUP_CHAT, chatType: 'group', title: null,
        nativeMetadata: { midType: 2, parentChatId: null, communityId: null } },
    ] });
    expect(again).toEqual({ contacts: 0, contactsChanged: 0, conversationsChanged: 0 });
    expect((db.prepare('SELECT title FROM conversations WHERE chat_id = ?').get(FAKE_GROUP_CHAT) as Row).title).toBe('Fake Group');
  });

  it('checkpoint 的 generation 不同時拒絕', () => {
    const { repo } = setup();
    repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, generation: 2, snapshotDigest: SNAPSHOT, schemaVersion: 'fake-schema-v1',
      highWater: null, eligibleCount: null });
    expect(() => repo.storeNativeDirectoryPage({ sourceId: FAKE_SOURCE_ID, generation: 1, rows: [] })).toThrow('External source generation is stale');
  });

  it('upsertLineContacts：已知名稱不被空值蓋掉；nickname 只在來源明確給 null 時清除', () => {
    const { db } = setup();
    expect(upsertLineContacts(db, [{ mid: 'ufake-contact-1', displayName: 'Fake Name', nickname: 'Fake Nick', nativeType: 1 }])).toBe(1);
    expect(upsertLineContacts(db, [{ mid: 'ufake-contact-1', displayName: null }])).toBe(0);
    expect(db.prepare('SELECT display_name, nickname, native_type FROM line_contacts').get())
      .toEqual({ display_name: 'Fake Name', nickname: 'Fake Nick', native_type: 1n });
    expect(upsertLineContacts(db, [{ mid: 'ufake-contact-1', displayName: null, nickname: null }])).toBe(1);
    expect(db.prepare('SELECT display_name, nickname FROM line_contacts').get()).toEqual({ display_name: 'Fake Name', nickname: null });
    expect(upsertLineContacts(db, [{ mid: '', displayName: 'x' }, { mid: 'bad\0mid', displayName: 'x' }])).toBe(0);
    expect(upsertLineContacts(db, [{ mid: 'ufake-contact-2', displayName: 'y'.repeat(300) }])).toBe(1);
    expect((db.prepare('SELECT display_name FROM line_contacts WHERE mid = ?').get('ufake-contact-2') as Row).display_name).toBe('y'.repeat(256));
  });
});
