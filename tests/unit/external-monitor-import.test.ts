import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import { upsertLineContacts } from '../../src/main/db/repositories/contacts.ts';
import { ExternalMonitorRepository, compactObservationPayload } from '../../src/main/db/repositories/external-monitor.ts';
import { FAKE_SOURCE_ID } from '../fixtures/external-monitor.ts';
import {
  IMPORT_CURSOR_1, IMPORT_CURSOR_2, IMPORT_CURSOR_3, IMPORT_ELIGIBLE_COUNT, IMPORT_ERRORS, IMPORT_GENERATION, IMPORT_HIGH_WATER,
  IMPORT_SCHEMA_VERSION, IMPORT_SNAPSHOT, IMPORT_START_CHECKPOINT, IMPORT_INITIAL_IMPORT_FLAG, IMPORT_NO_ELIGIBLE_COUNT, IMPORT_NO_HIGH_WATER,
  catalogCase, compactionCase, directImportBegin, directImportCase, directImportEmptyCase, directoryCase, directoryStaleGenerationCase, importBadPageCase, importNoCheckpointCase, importPageObservation,
  importPagesCase, importResetCase, upsertContactsCase,
} from '../fixtures/external-monitor-import-data.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, repo: new ExternalMonitorRepository(db) };
}
type Row = Record<string, unknown>;
const count = (db: DatabaseSync, table: string): number =>
  Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as Row).n);
const source = { sourceId: FAKE_SOURCE_ID, generation: IMPORT_GENERATION };

describe('初次匯入', () => {
  function begin(repo: ExternalMonitorRepository, eligibleCount: string | null = IMPORT_ELIGIBLE_COUNT) {
    repo.beginInitialImport({ ...source, snapshotDigest: IMPORT_SNAPSHOT, schemaVersion: IMPORT_SCHEMA_VERSION,
      highWater: IMPORT_HIGH_WATER, eligibleCount });
  }
  const page = (repo: ExternalMonitorRepository, batchId: string, expected: Record<string, unknown>, next: Record<string, unknown>, ns: number[]) =>
    repo.stageAndProjectBatch({ ...source, expectedCheckpoint: expected, batchId, cursor: next, initialImport: IMPORT_INITIAL_IMPORT_FLAG,
      observations: ns.map(importPageObservation) });

  it('逐頁匯入、replay 不重複計數，列數吻合才可完成', () => {
    const { db, repo } = setup();
    const c = importPagesCase;
    begin(repo);
    expect(repo.getInitialImportState(source)).toEqual(c.initialState);

    expect(page(repo, c.page1.batchId, IMPORT_START_CHECKPOINT, IMPORT_CURSOR_1, c.page1.pages)).toMatchObject(c.page1Result);
    expect(page(repo, c.page1.batchId, IMPORT_START_CHECKPOINT, IMPORT_CURSOR_1, c.page1.pages)).toMatchObject(c.page1Replay);
    expect(() => repo.completeInitialImport({ ...source, expectedCheckpoint: IMPORT_CURSOR_1,
      finalCursor: IMPORT_CURSOR_1, highWater: IMPORT_HIGH_WATER })).toThrow(IMPORT_ERRORS.rowCountMismatch);

    page(repo, c.page2.batchId, IMPORT_CURSOR_1, IMPORT_CURSOR_2, c.page2.pages);
    expect(repo.getInitialImportState(source)).toMatchObject(c.stateAfterPage2);
    expect(() => repo.completeInitialImport({ ...source, expectedCheckpoint: IMPORT_CURSOR_1,
      finalCursor: IMPORT_CURSOR_2, highWater: IMPORT_HIGH_WATER })).toThrow(IMPORT_ERRORS.checkpointStale);
    repo.completeInitialImport({ ...source, expectedCheckpoint: IMPORT_CURSOR_2, finalCursor: IMPORT_CURSOR_2, highWater: IMPORT_HIGH_WATER });
    expect(repo.getInitialImportState(source)).toMatchObject(c.completedState);
    expect([count(db, 'messages'), count(db, 'message_source_provenance')]).toEqual(c.counts);
    expect(db.prepare('SELECT DISTINCT status FROM external_source_observations').all()).toEqual(c.statuses);
    expect(() => page(repo, c.page3.batchId, IMPORT_CURSOR_2, IMPORT_CURSOR_3, c.page3.pages)).toThrow(IMPORT_ERRORS.noLongerActive);
  });

  it('沒有 checkpoint 時不能開始匯入頁；不同 generation 的 checkpoint 拒絕 beginInitialImport', () => {
    const { repo } = setup();
    const c = importNoCheckpointCase;
    expect(() => page(repo, c.page.batchId, IMPORT_START_CHECKPOINT, IMPORT_CURSOR_1, c.page.pages)).toThrow(IMPORT_ERRORS.checkpointMismatch);
    begin(repo);
    begin(repo);
    expect(() => repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, ...c.otherGeneration })).toThrow(IMPORT_ERRORS.generationStale);
    expect(repo.getInitialImportState({ sourceId: FAKE_SOURCE_ID, generation: c.otherGeneration.generation })).toBeNull();
  });

  it('同頁出現重複 observation 或缺 canonical id 時整頁拒絕', () => {
    const { repo } = setup();
    const c = importBadPageCase;
    begin(repo);
    expect(() => repo.stageAndProjectBatch({ ...source, expectedCheckpoint: IMPORT_START_CHECKPOINT, batchId: c.duplicate.batchId,
      cursor: IMPORT_CURSOR_1, initialImport: IMPORT_INITIAL_IMPORT_FLAG, observations: c.duplicate.observations })).toThrow(IMPORT_ERRORS.duplicateObservation);
    expect(() => repo.stageAndProjectBatch({ ...source, expectedCheckpoint: IMPORT_START_CHECKPOINT, batchId: c.missingId.batchId,
      cursor: IMPORT_CURSOR_1, initialImport: IMPORT_INITIAL_IMPORT_FLAG, observations: c.missingId.observations }))
      .toThrow(IMPORT_ERRORS.missingCanonicalId);
  });

  it('resetUnfinishedInitialImport 清掉來源紀錄、保留訊息，checkpoint 回到起點', () => {
    const { db, repo } = setup();
    const c = importResetCase;
    begin(repo);
    page(repo, c.page.batchId, IMPORT_START_CHECKPOINT, IMPORT_CURSOR_1, c.page.pages);
    expect(() => repo.resetUnfinishedInitialImport({ ...source, expectedCheckpoint: IMPORT_START_CHECKPOINT, ...c.reset }))
      .toThrow(IMPORT_ERRORS.resetRefused);
    repo.resetUnfinishedInitialImport({ ...source, expectedCheckpoint: IMPORT_CURSOR_1, ...c.reset });
    expect([count(db, 'external_source_observations'), count(db, 'external_source_batches'), count(db, 'message_source_provenance'),
      count(db, 'messages')]).toEqual(c.counts);
    expect(repo.getInitialImportState(source)).toMatchObject(c.stateAfterReset);
    expect(page(repo, c.page.batchId, IMPORT_START_CHECKPOINT, IMPORT_CURSOR_1, c.page.pages)).toMatchObject(c.replayAfterReset);
  });
});

describe('初次匯入直接讀', () => {
  const beginDirect = (repo: ExternalMonitorRepository) => repo.beginInitialImport({ ...source, ...directImportBegin });
  const poll = (repo: ExternalMonitorRepository, batchId: string, expected: Record<string, unknown>, next: Record<string, unknown>, ns: number[]) =>
    repo.commitDirectPoll({ ...source, expectedCheckpoint: expected, batchId, cursor: next,
      forwardObservations: ns.map(importPageObservation), tailObservations: [] });

  it('中斷後從 checkpoint 接著讀，replay 不重複計數，讀到最後一頁標記完成', () => {
    const { db, repo } = setup();
    const c = directImportCase;
    beginDirect(repo);
    poll(repo, c.page1.batchId, IMPORT_START_CHECKPOINT, c.page1.next, c.page1.pages);
    // 中斷後重新開始：beginInitialImport 不動既有 checkpoint。
    beginDirect(repo);
    expect(repo.getInitialImportState(source)).toMatchObject(c.stateAfterPage1);
    poll(repo, c.page1.batchId, IMPORT_START_CHECKPOINT, c.page1.next, c.page1.pages);
    expect(repo.getInitialImportState(source)).toMatchObject(c.stateAfterReplay);
    expect(() => repo.completeDirectInitialImport({ ...source, expectedCheckpoint: IMPORT_START_CHECKPOINT })).toThrow(IMPORT_ERRORS.checkpointStale);

    poll(repo, c.page2.batchId, c.page1.next, c.page2.next, c.page2.pages);
    expect(repo.getInitialImportState(source)).toMatchObject(c.stateAfterPage2);
    expect(repo.completeDirectInitialImport({ ...source, expectedCheckpoint: c.page2.next })).toBe(c.completedFirst);
    expect(repo.completeDirectInitialImport({ ...source, expectedCheckpoint: c.page2.next })).toBe(c.completedAgain);
    expect(repo.getInitialImportState(source)).toMatchObject(c.completedState);
    expect(count(db, 'messages')).toBe(c.messageCount);
  });

  it('空的資料庫：第一頁就是最後一頁，直接標記完成', () => {
    const { repo } = setup();
    const c = directImportEmptyCase;
    beginDirect(repo);
    poll(repo, c.page.batchId, IMPORT_START_CHECKPOINT, c.page.next, c.page.pages);
    expect(repo.completeDirectInitialImport({ ...source, expectedCheckpoint: c.page.next })).toBe(c.completed);
    expect(repo.getInitialImportState(source)).toMatchObject(c.completedState);
  });
});

describe('〔補強〕觀察列不重複存原始資料', () => {
  const shape = (db: DatabaseSync) => db.prepare(`SELECT json_type(normalized_payload,'$.nativePayload') AS full,
    json_type(normalized_payload,'$.nativePayloadRef') AS ref FROM external_source_observations ORDER BY observation_id`).all();
  const messages = (db: DatabaseSync) => db.prepare('SELECT message_id,text_content,content,raw FROM messages ORDER BY message_id').all();
  const write = (repo: ExternalMonitorRepository) => {
    repo.beginInitialImport({ ...source, ...directImportBegin });
    const c = compactionCase;
    repo.commitDirectPoll({ ...source, expectedCheckpoint: IMPORT_START_CHECKPOINT, batchId: c.page.batchId, cursor: c.page.next,
      forwardObservations: c.page.pages.map(importPageObservation), tailObservations: [] });
  };

  it('寫入後只留 ref；同一頁換 batch 重送，結果與訊息都不變', () => {
    const { db, repo } = setup();
    const c = compactionCase;
    write(repo);
    expect(shape(db)).toEqual(c.storedShape);
    const before = messages(db);
    expect(repo.commitDirectPoll({ ...source, expectedCheckpoint: c.page.next, batchId: c.replay.batchId, cursor: c.page.next,
      forwardObservations: c.page.pages.map(importPageObservation), tailObservations: [] })).toMatchObject(c.replayResult);
    expect(messages(db)).toEqual(before);
    expect(shape(db)).toEqual(c.storedShape);
  });

  it('舊資料由背景分批整理，整理完刪除進度', () => {
    const { db, repo } = setup();
    const c = compactionCase;
    write(repo);
    db.exec(`UPDATE external_source_observations SET normalized_payload = json_set(json_remove(normalized_payload,'$.nativePayloadRef'),
      '$.nativePayload', (SELECT json_extract(m.raw,'$.native') FROM messages m WHERE m.message_id = canonical_message_id))`);
    db.exec(`INSERT INTO meta(key,value) VALUES ('observation_payload_compaction','{"afterRowId":0}')
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
    expect(shape(db)).toEqual(c.oldShape);
    expect(c.backgroundPages.map(() => repo.compactNextObservationPage({ limit: 1 }))).toEqual(c.backgroundPages);
    expect(shape(db)).toEqual(c.storedShape);
    expect(db.prepare(`SELECT value FROM meta WHERE key='observation_payload_compaction'`).all()).toEqual(c.progressAfterDone);
  });

  it('不是 PROJECTED、訊息的 native 不同、沒有 nativePayload 時不拿掉', () => {
    const c = compactionCase;
    const native = { sourceDigest: 'a'.repeat(64), encoding: 'plain' };
    const payload = JSON.stringify({ nativePayload: native });
    expect(compactObservationPayload(payload, 'STAGED', JSON.stringify({ native }))).toBe(c.notCompacted);
    expect(compactObservationPayload(payload, 'PROJECTED', JSON.stringify({ native: { ...native, encoding: 'dpapi' } }))).toBe(c.notCompacted);
    expect(compactObservationPayload(JSON.stringify({}), 'PROJECTED', JSON.stringify({ native }))).toBe(c.notCompacted);
  });
});

describe('storeNativeCatalogPage', () => {
  it('寫入目錄列，replay 不重複，只有 digest 變動的列才計入 changed', () => {
    const { db, repo } = setup();
    const c = catalogCase;
    repo.beginInitialImport({ ...source, snapshotDigest: IMPORT_SNAPSHOT, schemaVersion: IMPORT_SCHEMA_VERSION,
      highWater: IMPORT_NO_HIGH_WATER, eligibleCount: IMPORT_NO_ELIGIBLE_COUNT });
    expect(repo.storeNativeCatalogPage({ ...c.input, ...c.first })).toEqual(c.firstResult);
    expect(repo.storeNativeCatalogPage({ ...c.input, ...c.first })).toEqual(c.replayResult);
    expect(repo.storeNativeCatalogPage({ ...c.input, ...c.renamed })).toEqual(c.renamedResult);
    expect(count(db, 'native_source_catalog_records')).toBe(c.recordCount);
    // 聯絡人由 directory page 更新（F1〈同步規則〉），catalog 只存原始列。
    expect(count(db, 'line_contacts')).toBe(c.contactCount);
    expect(() => repo.storeNativeCatalogPage({ ...c.input, ...c.otherSnapshot })).toThrow(IMPORT_ERRORS.checkpointMismatch);
    expect(() => repo.storeNativeCatalogPage({ ...c.input, ...c.mismatched })).toThrow(IMPORT_ERRORS.catalogTableMismatch);
  });
});

describe('storeNativeDirectoryPage 與 upsertLineContacts', () => {
  it('寫入聯絡人與聊天室；direct 聊天室的圖片取自聯絡人；空標題不覆蓋既有標題', () => {
    const { db, repo } = setup();
    const c = directoryCase;
    const result = repo.storeNativeDirectoryPage({ ...source, rows: c.rows });
    expect(result).toEqual(c.result);
    expect(db.prepare('SELECT mid, display_name FROM line_contacts').all()).toEqual(c.contacts);
    expect(db.prepare('SELECT chat_id, title, picture_path FROM conversations ORDER BY chat_id').all()).toEqual(c.conversations);

    const again = repo.storeNativeDirectoryPage({ ...source, rows: c.emptyTitleRows });
    expect(again).toEqual(c.emptyTitleResult);
    expect((db.prepare('SELECT title FROM conversations WHERE chat_id = ?').get(c.keptTitleChatId) as Row).title).toBe(c.keptTitle);
  });

  it('checkpoint 的 generation 不同時拒絕', () => {
    const { repo } = setup();
    const c = directoryStaleGenerationCase;
    repo.beginInitialImport({ sourceId: FAKE_SOURCE_ID, ...c.checkpoint });
    expect(() => repo.storeNativeDirectoryPage({ sourceId: FAKE_SOURCE_ID, generation: c.pageGeneration, rows: c.rows }))
      .toThrow(IMPORT_ERRORS.generationStale);
  });

  it('upsertLineContacts：已知名稱不被空值蓋掉；nickname 只在來源明確給 null 時清除', () => {
    const { db } = setup();
    const c = upsertContactsCase;
    expect(upsertLineContacts(db, c.named)).toBe(c.namedChanged);
    expect(upsertLineContacts(db, c.nullName)).toBe(c.nullNameChanged);
    expect(db.prepare('SELECT display_name, nickname, native_type FROM line_contacts').get()).toEqual(c.afterNullName);
    expect(upsertLineContacts(db, c.clearNickname)).toBe(c.clearNicknameChanged);
    expect(db.prepare('SELECT display_name, nickname FROM line_contacts').get()).toEqual(c.afterClearNickname);
    expect(upsertLineContacts(db, c.invalidMids)).toBe(c.invalidMidsChanged);
    expect(upsertLineContacts(db, c.longName)).toBe(c.longNameChanged);
    expect((db.prepare('SELECT display_name FROM line_contacts WHERE mid = ?').get(c.longNameMid) as Row).display_name).toBe(c.truncatedName);
  });
});
