// external-monitor 初次匯入、native catalog／directory 與 upsertLineContacts 測試的假資料：輸入、預期結果與錯誤訊息。不含任何真實使用者資料。
import type { LineContactInput } from '../../src/main/db/repositories/contacts.ts';
import type { NativeDirectoryRow } from '../../src/shared/contracts/native-source.ts';
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SOURCE_ID, nativeObservation, plainEnvelope } from './external-monitor.ts';
import { fakeCursor } from './external-monitor-data.ts';

export const IMPORT_SNAPSHOT = 'a'.repeat(64);
export const IMPORT_SCHEMA_VERSION = 'fake-schema-v1';
export const IMPORT_GENERATION = 1;
export const IMPORT_OTHER_GENERATION = 2;
export const IMPORT_CURSOR_1 = fakeCursor(1);
export const IMPORT_CURSOR_2 = fakeCursor(2);
export const IMPORT_CURSOR_3 = fakeCursor(3);
/** 匯入開始時的空 checkpoint。 */
export const IMPORT_START_CHECKPOINT = {};
export const IMPORT_HIGH_WATER = IMPORT_CURSOR_2;
export const IMPORT_ELIGIBLE_COUNT = '2';
/** catalog 案例：開始匯入時還不知道 high water 與列數。 */
export const IMPORT_NO_HIGH_WATER = null;
export const IMPORT_NO_ELIGIBLE_COUNT = null;
/** 匯入頁的批次標記為初次匯入。 */
export const IMPORT_INITIAL_IMPORT_FLAG = true;

export const IMPORT_ERRORS = {
  rowCountMismatch: 'External initial import row count mismatch',
  checkpointStale: 'External initial import checkpoint is stale',
  noLongerActive: 'External initial import is no longer active',
  checkpointMismatch: 'External predecessor checkpoint mismatch',
  generationStale: 'External source generation is stale',
  duplicateObservation: 'External initial import page contains a duplicate observation',
  missingCanonicalId: 'External initial import page contains a row without a canonical message ID',
  resetRefused: 'Completed or changed imports cannot be reset',
  catalogTableMismatch: 'Catalog envelope table must match tableName',
} as const;

/** 第 n 頁匯入用的假訊息。 */
export const importPageObservation = (n: number) => nativeObservation({ n, text: `fake text ${n}` });

export const importPagesCase = {
  initialState: { sourceId: FAKE_SOURCE_ID, generation: IMPORT_GENERATION, initialImportComplete: false, committedCount: '0',
    highWater: IMPORT_HIGH_WATER, eligibleCount: IMPORT_ELIGIBLE_COUNT, snapshotDigest: IMPORT_SNAPSHOT,
    schemaVersion: IMPORT_SCHEMA_VERSION, cursor: {} },
  page1: { batchId: 'import-1', pages: [1] },
  page1Result: { projected: 1, conflicts: 0, replayed: false },
  page1Replay: { projected: 1, replayed: true },
  page2: { batchId: 'import-2', pages: [2] },
  stateAfterPage2: { committedCount: '2', cursor: IMPORT_CURSOR_2 },
  completedState: { initialImportComplete: true },
  /** messages、message_source_provenance 的列數。 */
  counts: [2, 2],
  statuses: [{ status: 'PROJECTED' }],
  page3: { batchId: 'import-3', pages: [3] },
};

export const importNoCheckpointCase = {
  page: { batchId: 'import-1', pages: [1] },
  otherGeneration: { generation: IMPORT_OTHER_GENERATION, snapshotDigest: IMPORT_SNAPSHOT, schemaVersion: IMPORT_SCHEMA_VERSION,
    highWater: null, eligibleCount: null },
};

const duplicateOne = importPageObservation(1);
export const importBadPageCase = {
  duplicate: { batchId: 'dup', observations: [duplicateOne, duplicateOne] },
  missingId: { batchId: 'null-id', observations: [{ ...duplicateOne, canonicalMessageId: null, nativeMessageId: null }] },
};

export const importResetCase = {
  page: { batchId: 'import-1', pages: [1] },
  reset: { snapshotDigest: 'b'.repeat(64), schemaVersion: IMPORT_SCHEMA_VERSION, highWater: null, eligibleCount: '5' },
  /** external_source_observations、external_source_batches、message_source_provenance、messages 的列數。 */
  counts: [0, 0, 0, 1],
  stateAfterReset: { committedCount: '0', cursor: {}, snapshotDigest: 'b'.repeat(64), eligibleCount: '5', highWater: null },
  replayAfterReset: { projected: 1, replayed: false },
};

// ── 初次匯入直接讀（commitDirectPoll + completeDirectInitialImport）──

/** 直接讀沒有快照：snapshot_digest 欄存來源識別值，沒有 high water 與總筆數。 */
export const directImportBegin = { snapshotDigest: 'c'.repeat(64), schemaVersion: IMPORT_SCHEMA_VERSION, highWater: null, eligibleCount: null };
/** 〔補強〕觀察列不重複存原始資料：寫入兩列後，兩列都只留 nativePayloadRef；同一頁換 batch 重送結果不變。 */
export const compactionCase = {
  page: { batchId: 'compact-1', pages: [1, 2], next: IMPORT_CURSOR_2 },
  replay: { batchId: 'compact-2' },
  storedShape: [{ full: null, ref: 'object' }, { full: null, ref: 'object' }],
  replayResult: { projected: 2, conflicts: 0, replayed: false },
  /** 模擬 migration 006 之前的資料：觀察列存完整 nativePayload。 */
  oldShape: [{ full: 'object', ref: null }, { full: 'object', ref: null }],
  backgroundPages: [{ done: false, compacted: 1 }, { done: false, compacted: 1 }, { done: true, compacted: 0 }],
  progressAfterDone: [],
  /** compactObservationPayload：不是 PROJECTED、訊息的 native 不同、沒有 nativePayload 時都不拿掉。 */
  notCompacted: null,
} as const;

export const directImportCase = {
  page1: { batchId: 'direct-1', pages: [1, 2], next: IMPORT_CURSOR_2 },
  page2: { batchId: 'direct-2', pages: [3], next: IMPORT_CURSOR_3 },
  /** 第 1 頁之後中斷，重新開始：checkpoint 不變，從第 1 頁的 cursor 接著讀。 */
  stateAfterPage1: { initialImportComplete: false, committedCount: '2', cursor: IMPORT_CURSOR_2, snapshotDigest: 'c'.repeat(64),
    highWater: null, eligibleCount: null },
  /** 同一頁重送（replay）不重複計數。 */
  stateAfterReplay: { committedCount: '2', cursor: IMPORT_CURSOR_2 },
  stateAfterPage2: { initialImportComplete: false, committedCount: '3', cursor: IMPORT_CURSOR_3 },
  completedFirst: true,
  completedAgain: false,
  completedState: { initialImportComplete: true, committedCount: '3', cursor: IMPORT_CURSOR_3 },
  messageCount: 3,
};

/** 空的 LINE 資料庫：第一頁就是最後一頁，cursor 仍是起點。 */
export const directImportEmptyCase = {
  page: { batchId: 'direct-empty', pages: [] as number[], next: {} },
  completed: true,
  completedState: { initialImportComplete: true, committedCount: '0', cursor: {} },
};

// ── storeNativeCatalogPage ──

/** table 與 tableName 不符的 catalog 列（envelope table 是 _message）。 */
export const mismatchedCatalogRecord = (key: string, name: string) => ({ tableName: '_contact' as const, recordKey: key,
  nativePayload: plainEnvelope({ m_id: key, m_displayName: name }, '_message') });
export const catalogRecord = (key: string, name: string) => {
  const base = mismatchedCatalogRecord(key, name);
  return { ...base, nativePayload: { ...base.nativePayload, table: '_contact' as const } };
};

const catalogRecords = [catalogRecord('fake-contact-1', 'Fake One'), catalogRecord('fake-contact-2', 'Fake Two')];
export const catalogCase = {
  input: { sourceId: FAKE_SOURCE_ID, generation: IMPORT_GENERATION, expectedCheckpoint: {}, snapshotDigest: IMPORT_SNAPSHOT },
  first: { batchId: 'catalog:1', records: catalogRecords },
  firstResult: { stored: 2, changed: 2, replayed: false },
  replayResult: { stored: 2, changed: 2, replayed: true },
  renamed: { batchId: 'catalog:2', records: [catalogRecord('fake-contact-1', 'Fake One'), catalogRecord('fake-contact-2', 'Fake Two Renamed')] },
  renamedResult: { stored: 2, changed: 1, replayed: false },
  recordCount: 2,
  contactCount: 0,
  otherSnapshot: { snapshotDigest: 'c'.repeat(64), batchId: 'catalog:3', records: catalogRecords },
  mismatched: { batchId: 'catalog:4', records: [mismatchedCatalogRecord('fake-contact-3', 'x')] },
};

// ── storeNativeDirectoryPage 與 upsertLineContacts ──

const groupNativeMetadata = { midType: 2, parentChatId: null, communityId: null };
export const directoryCase = {
  rows: [
    { kind: 'contact', mid: FAKE_DIRECT_CHAT, displayName: 'Fake Friend', nickname: null, type: 0, status: 1, picturePath: '/fake/picture' },
    { kind: 'conversation', chatId: FAKE_DIRECT_CHAT, chatType: 'direct', title: 'Fake Friend', picturePath: null,
      nativeMetadata: { midType: 0, parentChatId: null, communityId: null } },
    { kind: 'conversation', chatId: FAKE_GROUP_CHAT, chatType: 'group', title: 'Fake Group', nativeMetadata: groupNativeMetadata },
  ] satisfies NativeDirectoryRow[],
  result: { contacts: 1, contactsChanged: 1, conversationsChanged: 2 },
  contacts: [{ mid: FAKE_DIRECT_CHAT, display_name: 'Fake Friend' }],
  conversations: [
    { chat_id: FAKE_GROUP_CHAT, title: 'Fake Group', picture_path: null },
    { chat_id: FAKE_DIRECT_CHAT, title: 'Fake Friend', picture_path: 'https://profile.line-scdn.net/fake/picture' },
  ],
  emptyTitleRows: [
    { kind: 'conversation', chatId: FAKE_GROUP_CHAT, chatType: 'group', title: null, nativeMetadata: groupNativeMetadata },
  ] satisfies NativeDirectoryRow[],
  emptyTitleResult: { contacts: 0, contactsChanged: 0, conversationsChanged: 0 },
  keptTitleChatId: FAKE_GROUP_CHAT,
  keptTitle: 'Fake Group',
};

export const directoryStaleGenerationCase = {
  checkpoint: { generation: IMPORT_OTHER_GENERATION, snapshotDigest: IMPORT_SNAPSHOT, schemaVersion: IMPORT_SCHEMA_VERSION,
    highWater: null, eligibleCount: null },
  pageGeneration: IMPORT_GENERATION,
  rows: [] as NativeDirectoryRow[],
};

const LONG_NAME_LIMIT = 256;
export const upsertContactsCase = {
  named: [{ mid: 'ufake-contact-1', displayName: 'Fake Name', nickname: 'Fake Nick', nativeType: 1 }] satisfies LineContactInput[],
  namedChanged: 1,
  nullName: [{ mid: 'ufake-contact-1', displayName: null }] satisfies LineContactInput[],
  nullNameChanged: 0,
  afterNullName: { display_name: 'Fake Name', nickname: 'Fake Nick', native_type: 1n },
  clearNickname: [{ mid: 'ufake-contact-1', displayName: null, nickname: null }] satisfies LineContactInput[],
  clearNicknameChanged: 1,
  afterClearNickname: { display_name: 'Fake Name', nickname: null },
  invalidMids: [{ mid: '', displayName: 'x' }, { mid: 'bad\0mid', displayName: 'x' }] satisfies LineContactInput[],
  invalidMidsChanged: 0,
  longName: [{ mid: 'ufake-contact-2', displayName: 'y'.repeat(300) }] satisfies LineContactInput[],
  longNameChanged: 1,
  longNameMid: 'ufake-contact-2',
  truncatedName: 'y'.repeat(LONG_NAME_LIMIT),
};
