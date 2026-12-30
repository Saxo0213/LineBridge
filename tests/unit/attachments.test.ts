// T2.4 附件立即複製：路徑規則、SQLite 選取與狀態寫入、從官方快取複製到受管目錄（只用 tests/fixtures 的假資料與暫存資料夾）。
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { AttachmentRepository } from '../../src/main/db/repositories/attachments.ts';
import { ExternalMonitorRepository, type ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import { AttachmentCollector } from '../../src/main/bridge/attachment-collector.ts';
import { buildAttachmentLocation, isPrimaryAttachmentRelativePath, sanitizeAttachmentFilename, storeAttachment } from '../../src/main/bridge/attachment-store.ts';
import type { BridgeAttachmentStore } from '../../src/main/bridge/local-cache/bridge-attachment-store.ts';
import { OfficialCacheCollector } from '../../src/main/bridge/local-cache/official-cache-collector.ts';
import { FAKE_ACCOUNT_MID, FAKE_PNG_BYTES, fakeImageObservation } from '../fixtures/attachments.ts';
import {
  DIRECT_CHAT_TYPE, EXPECTED_COLLECT_NOT_CACHED, EXPECTED_COLLECT_READY, EXPECTED_DIRECT_RELATIVE_PATH, EXPECTED_GROUP_PREFIX_SEGMENTS,
  EXPECTED_GROUP_SENDER_SEGMENT, EXPECTED_GROUP_TIME_SEGMENT_PATTERN, EXPECTED_MESSAGE_KEPT, EXPECTED_NEW_ATTACHMENT_NUMBERS,
  EXPECTED_RECOVERED_ROW, EXPECTED_SAVED_ROW, EXPECTED_STORED_PNG, EXPECTED_STORED_STATUS_QUEUED,
  FAKE_ATTACHMENTS_DIR_NAME, FAKE_CACHE_DIR_NAME, FAKE_DIRECT_IDENTITY, FAKE_GENERATION, FAKE_GROUP_IDENTITY, FAKE_MESSAGE_ID,
  FAKE_MESSAGE_NUMBER, FAKE_NEW_ATTACHMENT_CASES, FAKE_PNG_SHA256, EXPECTED_NOT_CACHED_ROW, EXPECTED_NOT_CACHED_SOURCES, EXPECTED_SAVED_SOURCES,
  FAKE_BATCH_CURSOR, FAKE_BATCH_ID, FAKE_CHANGED_CHAT, FAKE_CHANGED_MESSAGE_NUMBERS, FAKE_EXPIRED_AGE_MS, FAKE_EXPIRED_ATTACHMENT_EXPECTED,
  FAKE_GROUP_PATH_SEGMENT_COUNT, FAKE_GROUP_SENDER, FAKE_OCCURRED_AT, FAKE_PHOTO_NAME, FAKE_PREVIEW_INPUT, FAKE_RECOVERED_OTHER_PATH,
  FAKE_RECOVERED_RELATIVE_PATH, FAKE_RECOVERED_SIZE, FAKE_REJECTED_FILE_NAMES, FAKE_SANITIZED_FILE_NAME, FAKE_SAVED_PHOTO_NAME,
  FAKE_SOURCE_AFTER_CLEAR, FAKE_SOURCE_AFTER_PREVIEW, FAKE_SOURCE_NOT_CACHED, FAKE_SOURCE_ORIGINAL, FAKE_STORE_TIMEOUT_MS,
  FAKE_SWEEP_CANDIDATE_NUMBERS, FAKE_SWEEP_CURSOR_INDEX, FAKE_SWEEP_MESSAGE_NUMBERS, FAKE_SWEEP_PAGE_SIZE, FAKE_SWEEP_PAGE_SIZE_ALL,
  FAKE_TEMP_DIR_PREFIX, FAKE_UNKNOWN_SENDER, FAKE_UNSAFE_FILE_NAME, HOUR_MS, SQL_MARK_EXPIRED, SQL_MARK_FAILED, SQL_MARK_READY,
  fakeQueuedImage, fakeSavedImage, EXPECTED_NO_ATTACHMENT_IDS, FAKE_FIRST_PAGE_CURSOR, FAKE_NO_CHANGED_MESSAGES, FAKE_NO_CHECKPOINT,
  FAKE_NO_CONTENT_INFO, FAKE_PORTABLE_STORE_OPTIONS, EXPECTED_IS_PRIMARY_ATTACHMENT_PATH, EXPECTED_RECOVERED_FROM_QUEUED,
  EXPECTED_RECOVERED_WHEN_READY,
} from '../fixtures/attachments-data.ts';
import { FAKE_SOURCE_ID, fakeMessageId } from '../fixtures/external-monitor.ts';

type Row = Record<string, unknown>;
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const tempDirs: string[] = [];
function tempDir(): string {
  // realpath：Windows 的暫存路徑可能是 8.3 短檔名，收集器會比對實際路徑。
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), FAKE_TEMP_DIR_PREFIX)));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(observations: ExternalObservation[]) {
  const db = openDatabase(':memory:');
  migrate(db);
  new ExternalMonitorRepository(db).stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: FAKE_GENERATION, expectedCheckpoint: FAKE_NO_CHECKPOINT,
    batchId: FAKE_BATCH_ID, cursor: FAKE_BATCH_CURSOR, observations });
  return { db, repo: new AttachmentRepository(db) };
}
const attachmentId = (db: DatabaseSync, n: number): string =>
  String((db.prepare('SELECT attachment_id FROM attachments WHERE message_id = ?').get(fakeMessageId(n)) as Row).attachment_id);
const attachmentRow = (db: DatabaseSync, id: string): Row =>
  db.prepare('SELECT status, relative_path, sha256, size_bytes, error FROM attachments WHERE attachment_id = ?').get(id) as Row;

/** 測試用的受管存放：和 createBridgeAttachmentStore 相同的 identity，Windows 上改用 Vitest 專用的可攜路徑（不經 native broker）。 */
function testStore(root: string): BridgeAttachmentStore {
  return async (input) => {
    const { attachment } = input;
    const stored = await storeAttachment({ root, identity: { accountId: attachment.accountId, chatType: attachment.chatType as 'group',
      chatId: attachment.chatId, messageId: attachment.messageId, externalAttachmentId: attachment.externalAttachmentId },
    occurredAt: attachment.occurredAt, originalFileName: input.name,
    ...(attachment.chatType !== DIRECT_CHAT_TYPE ? { sender: { id: attachment.senderId ?? FAKE_UNKNOWN_SENDER.id,
      displayName: attachment.senderDisplayName ?? FAKE_UNKNOWN_SENDER.displayName } } : {}),
    source: input.source, maxBytes: input.maxBytes, timeoutMs: FAKE_STORE_TIMEOUT_MS, signal: input.signal },
    FAKE_PORTABLE_STORE_OPTIONS);
    return { relativePath: stored.managedRelativePath.replaceAll('\\', '/'), sha256: stored.sha256, sizeBytes: stored.size, name: stored.sanitizedDisplayFileName };
  };
}

describe('attachment-store 路徑規則（照搬 LINEJS）', () => {
  it('direct：accounts/<帳號>/direct/<聊天室>/<年>/<月>/<訊息>/<附件 sha256>/<檔名>', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: FAKE_DIRECT_IDENTITY,
      occurredAt: FAKE_OCCURRED_AT, originalFileName: FAKE_PHOTO_NAME });
    expect(location.managedRelativePath).toBe(EXPECTED_DIRECT_RELATIVE_PATH);
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(EXPECTED_IS_PRIMARY_ATTACHMENT_PATH);
  });

  it('group：第五段是發言人名稱加 id 雜湊，第六段是本機時間加訊息 id', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: FAKE_GROUP_IDENTITY,
      occurredAt: FAKE_OCCURRED_AT, originalFileName: FAKE_PHOTO_NAME, sender: FAKE_GROUP_SENDER });
    const segments = location.managedRelativePath.split('/');
    expect(segments).toHaveLength(FAKE_GROUP_PATH_SEGMENT_COUNT);
    expect(segments.slice(0, EXPECTED_GROUP_PREFIX_SEGMENTS.length)).toEqual(EXPECTED_GROUP_PREFIX_SEGMENTS);
    expect(segments[4]).toBe(EXPECTED_GROUP_SENDER_SEGMENT);
    expect(segments[5]).toMatch(EXPECTED_GROUP_TIME_SEGMENT_PATTERN);
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(EXPECTED_IS_PRIMARY_ATTACHMENT_PATH);
  });

  it('檔名清理：保留字元換成底線，危險名稱拒絕', () => {
    expect(sanitizeAttachmentFilename(FAKE_UNSAFE_FILE_NAME)).toBe(FAKE_SANITIZED_FILE_NAME);
    for (const name of FAKE_REJECTED_FILE_NAMES) expect(() => sanitizeAttachmentFilename(name)).toThrow();
  });

  it('storeAttachment：檔案寫到 managedRelativePath，sha256 與大小相符', async () => {
    const root = tempDir();
    const stored = await storeAttachment({ root, identity: FAKE_DIRECT_IDENTITY, occurredAt: FAKE_OCCURRED_AT,
      originalFileName: FAKE_PHOTO_NAME, source: (async function* () { yield FAKE_PNG_BYTES; })(), maxBytes: FAKE_PNG_BYTES.length,
      timeoutMs: FAKE_STORE_TIMEOUT_MS }, FAKE_PORTABLE_STORE_OPTIONS);
    expect({ sha256: stored.sha256, size: stored.size }).toEqual(EXPECTED_STORED_PNG);
    expect(sha256(readFileSync(join(root, ...stored.managedRelativePath.split('/'))))).toBe(FAKE_PNG_SHA256);
  });
});

describe('AttachmentRepository：選取查詢', () => {
  it('listNewExternalAttachments：只回傳這次改變、queued、不早於期限的外部附件', () => {
    const now = Date.now();
    const { db, repo } = setup(FAKE_NEW_ATTACHMENT_CASES.map(({ n, ageMs }) => fakeImageObservation({ n, contentInfo: FAKE_NO_CONTENT_INFO, occurredAt: now - ageMs })));
    const changed = FAKE_CHANGED_MESSAGE_NUMBERS.map((n) => ({ ...FAKE_CHANGED_CHAT, messageId: fakeMessageId(n) }));
    expect(repo.listNewExternalAttachments(changed, HOUR_MS)).toEqual(EXPECTED_NEW_ATTACHMENT_NUMBERS.map((n) => attachmentId(db, n)));
    expect(repo.listNewExternalAttachments(FAKE_NO_CHANGED_MESSAGES, HOUR_MS)).toEqual(EXPECTED_NO_ATTACHMENT_IDS);
  });

  it('listExternalCacheSweepCandidates：queued、failed、expired 依 id 分頁，ready 不列入', () => {
    const now = Date.now();
    const { db, repo } = setup(FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => fakeImageObservation({ n, contentInfo: FAKE_NO_CONTENT_INFO, occurredAt: now })));
    const [, failed, expired, ready] = FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => attachmentId(db, n)) as [string, string, string, string];
    db.prepare(SQL_MARK_FAILED).run(failed);
    db.prepare(SQL_MARK_EXPIRED).run(expired);
    db.prepare(SQL_MARK_READY).run(ready);
    const expected = FAKE_SWEEP_CANDIDATE_NUMBERS.map((n) => attachmentId(db, n)).sort();
    expect(repo.listExternalCacheSweepCandidates(FAKE_FIRST_PAGE_CURSOR, FAKE_SWEEP_PAGE_SIZE_ALL)).toEqual(expected);
    expect(repo.listExternalCacheSweepCandidates(FAKE_FIRST_PAGE_CURSOR, FAKE_SWEEP_PAGE_SIZE)).toEqual(expected.slice(0, FAKE_SWEEP_PAGE_SIZE));
    expect(repo.listExternalCacheSweepCandidates(expected[FAKE_SWEEP_CURSOR_INDEX] ?? FAKE_FIRST_PAGE_CURSOR, FAKE_SWEEP_PAGE_SIZE))
      .toEqual(expected.slice(FAKE_SWEEP_PAGE_SIZE));
  });

  it('listExternalCacheSweepCandidates：已查過、本機沒有快取（not_cached）的列不再列入', () => {
    const now = Date.now();
    const { db, repo } = setup(FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => fakeImageObservation({ n, contentInfo: FAKE_NO_CONTENT_INFO, occurredAt: now })));
    const ids = FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => attachmentId(db, n));
    const [notCached] = ids as [string];
    repo.upsertExternalAttachmentSource({ attachmentId: notCached, ...FAKE_SOURCE_NOT_CACHED });
    expect(repo.listExternalCacheSweepCandidates(FAKE_FIRST_PAGE_CURSOR, FAKE_SWEEP_PAGE_SIZE_ALL))
      .toEqual(ids.filter((id) => id !== notCached).sort());
  });

  it('getAttachment：超過 7 天的外部附件讀成 expired，表內仍是 queued', () => {
    const { db, repo } = setup([fakeQueuedImage(Date.now() - FAKE_EXPIRED_AGE_MS)]);
    const id = attachmentId(db, FAKE_MESSAGE_NUMBER);
    expect(repo.getAttachment(id)).toMatchObject(FAKE_EXPIRED_ATTACHMENT_EXPECTED);
    expect(attachmentRow(db, id).status).toBe(EXPECTED_STORED_STATUS_QUEUED);
  });
});

describe('AttachmentRepository：狀態寫入', () => {
  it('markAttachmentRecoveredFromLocal：queued → ready，寫入路徑、sha256、大小並清除 error；已 ready 不再改', () => {
    const { db, repo } = setup([fakeQueuedImage(Date.now())]);
    const id = attachmentId(db, FAKE_MESSAGE_NUMBER);
    const input = { attachmentId: id, relativePath: FAKE_RECOVERED_RELATIVE_PATH, sha256: FAKE_PNG_SHA256, sizeBytes: FAKE_RECOVERED_SIZE };
    expect(repo.markAttachmentRecoveredFromLocal(input)).toBe(EXPECTED_RECOVERED_FROM_QUEUED);
    expect(attachmentRow(db, id)).toEqual(EXPECTED_RECOVERED_ROW);
    expect(repo.markAttachmentRecoveredFromLocal({ ...input, relativePath: FAKE_RECOVERED_OTHER_PATH })).toBe(EXPECTED_RECOVERED_WHEN_READY);
    expect(attachmentRow(db, id).relative_path).toBe(FAKE_RECOVERED_RELATIVE_PATH);
  });

  it('external_attachment_sources：預覽寫入 thumb_ready；之後 not_cached 加 clearPreview 清掉預覽欄、保留快取路徑', () => {
    const { db, repo } = setup([fakeQueuedImage(Date.now())]);
    const id = attachmentId(db, FAKE_MESSAGE_NUMBER);
    repo.upsertExternalAttachmentSource({ attachmentId: id, ...FAKE_SOURCE_ORIGINAL });
    repo.markExternalAttachmentPreview({ attachmentId: id, ...FAKE_PREVIEW_INPUT });
    expect(repo.getExternalAttachmentSource(id)).toMatchObject(FAKE_SOURCE_AFTER_PREVIEW);
    repo.upsertExternalAttachmentSource({ attachmentId: id, ...FAKE_SOURCE_NOT_CACHED });
    expect(repo.getExternalAttachmentSource(id)).toMatchObject(FAKE_SOURCE_AFTER_CLEAR);
  });
});

describe('AttachmentCollector.collectFromOfficialCache', () => {
  function collector(db: DatabaseSync, root: string, cacheRoot: string): AttachmentCollector {
    return new AttachmentCollector({ store: new AttachmentRepository(db), root, accountId: () => FAKE_ACCOUNT_MID,
      officialCache: { collector: new OfficialCacheCollector({ cacheRoot, store: testStore(root) }) } });
  }

  it('官方已存檔的圖片：附件變 ready，sha256 與受管目錄裡的檔案相符', async () => {
    const work = tempDir();
    const saved = join(work, FAKE_SAVED_PHOTO_NAME);
    writeFileSync(saved, FAKE_PNG_BYTES);
    const { db } = setup([fakeSavedImage(saved, Date.now())]);
    const id = attachmentId(db, FAKE_MESSAGE_NUMBER);
    const root = join(work, FAKE_ATTACHMENTS_DIR_NAME);
    expect(await collector(db, root, join(work, FAKE_CACHE_DIR_NAME)).collectFromOfficialCache(id)).toBe(EXPECTED_COLLECT_READY);
    const row = attachmentRow(db, id);
    expect(row).toMatchObject(EXPECTED_SAVED_ROW);
    expect(sha256(readFileSync(join(root, ...String(row.relative_path).split('/'))))).toBe(row.sha256);
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual(EXPECTED_SAVED_SOURCES);
  });

  it('快取裡沒有：記為 not_cached，附件維持 queued，訊息保留', async () => {
    const work = tempDir();
    const { db } = setup([fakeQueuedImage(Date.now())]);
    const id = attachmentId(db, FAKE_MESSAGE_NUMBER);
    expect(await collector(db, join(work, FAKE_ATTACHMENTS_DIR_NAME), join(work, FAKE_CACHE_DIR_NAME)).collectFromOfficialCache(id))
      .toBe(EXPECTED_COLLECT_NOT_CACHED);
    expect(attachmentRow(db, id)).toMatchObject(EXPECTED_NOT_CACHED_ROW);
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual(EXPECTED_NOT_CACHED_SOURCES);
    expect(db.prepare('SELECT count(*) AS n FROM messages WHERE message_id = ?').get(FAKE_MESSAGE_ID)).toEqual(EXPECTED_MESSAGE_KEPT);
  });
});
