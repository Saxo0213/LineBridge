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
  EXPECTED_MESSAGE_KEPT, EXPECTED_NOT_CACHED_ROW, EXPECTED_NOT_CACHED_SOURCES, EXPECTED_SAVED_SOURCES, FAKE_ATTACHMENT_IDENTITY, FAKE_BATCH_CURSOR,
  FAKE_BATCH_ID, FAKE_CHANGED_CHAT, FAKE_CHANGED_MESSAGE_NUMBERS, FAKE_EXPIRED_AGE_MS, FAKE_EXPIRED_ATTACHMENT_EXPECTED, FAKE_EXTERNAL_ATTACHMENT_ID,
  FAKE_GROUP_PATH_SEGMENT_COUNT, FAKE_GROUP_SENDER, FAKE_OCCURRED_AT, FAKE_OCCURRED_YEAR_MONTH, FAKE_PHOTO_NAME, FAKE_PREVIEW_INPUT, FAKE_RECOVERED_OTHER_PATH,
  FAKE_RECOVERED_RELATIVE_PATH, FAKE_RECOVERED_ROW, FAKE_RECOVERED_SIZE, FAKE_REJECTED_FILE_NAMES, FAKE_SANITIZED_FILE_NAME, FAKE_SAVED_PHOTO_NAME,
  FAKE_SENDER_DISPLAY_NAME, FAKE_SOURCE_AFTER_CLEAR, FAKE_SOURCE_AFTER_PREVIEW, FAKE_SOURCE_NOT_CACHED, FAKE_SOURCE_ORIGINAL, FAKE_SWEEP_MESSAGE_NUMBERS,
  FAKE_SWEEP_PAGE_SIZE, FAKE_SWEEP_PAGE_SIZE_ALL, FAKE_TEMP_DIR_PREFIX, FAKE_UNSAFE_FILE_NAME, HOUR_MS, SQL_MARK_EXPIRED, SQL_MARK_FAILED, SQL_MARK_READY,
} from '../fixtures/attachments-data.ts';
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SENDER, FAKE_SOURCE_ID, fakeMessageId } from '../fixtures/external-monitor.ts';

type Row = Record<string, unknown>;
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const hex = (value: string): string => `id-${Buffer.from(value, 'utf8').toString('hex')}`;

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
  new ExternalMonitorRepository(db).stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: null,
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
    ...(attachment.chatType !== 'direct' ? { sender: { id: attachment.senderId ?? 'unknown', displayName: attachment.senderDisplayName ?? null } } : {}),
    source: input.source, maxBytes: input.maxBytes, timeoutMs: 60_000, signal: input.signal }, { unsafeAllowPortableFilesystemOnWindowsForTests: true });
    return { relativePath: stored.managedRelativePath.replaceAll('\\', '/'), sha256: stored.sha256, sizeBytes: stored.size, name: stored.sanitizedDisplayFileName };
  };
}

describe('attachment-store 路徑規則（照搬 LINEJS）', () => {
  const identity = FAKE_ATTACHMENT_IDENTITY;

  it('direct：accounts/<帳號>/direct/<聊天室>/<年>/<月>/<訊息>/<附件 sha256>/<檔名>', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: { ...identity, chatType: 'direct' },
      occurredAt: FAKE_OCCURRED_AT, originalFileName: FAKE_PHOTO_NAME });
    expect(location.managedRelativePath).toBe(['accounts', hex(FAKE_ACCOUNT_MID), 'direct', hex(FAKE_DIRECT_CHAT), ...FAKE_OCCURRED_YEAR_MONTH,
      hex(fakeMessageId(1)), createHash('sha256').update(FAKE_EXTERNAL_ATTACHMENT_ID).digest('hex'), FAKE_PHOTO_NAME].join('/'));
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(true);
  });

  it('group：第五段是發言人名稱加 id 雜湊，第六段是本機時間加訊息 id', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: { ...identity, chatId: FAKE_GROUP_CHAT, chatType: 'group' },
      occurredAt: FAKE_OCCURRED_AT, originalFileName: FAKE_PHOTO_NAME, sender: FAKE_GROUP_SENDER });
    const segments = location.managedRelativePath.split('/');
    expect(segments).toHaveLength(FAKE_GROUP_PATH_SEGMENT_COUNT);
    expect(segments.slice(0, 4)).toEqual(['accounts', hex(FAKE_ACCOUNT_MID), 'group', hex(FAKE_GROUP_CHAT)]);
    expect(segments[4]).toBe(`${FAKE_SENDER_DISPLAY_NAME}-${createHash('sha256').update(FAKE_SENDER).digest('hex').slice(0, 12)}`);
    expect(segments[5]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}_${hex(fakeMessageId(1))}$`));
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(true);
  });

  it('檔名清理：保留字元換成底線，危險名稱拒絕', () => {
    expect(sanitizeAttachmentFilename(FAKE_UNSAFE_FILE_NAME)).toBe(FAKE_SANITIZED_FILE_NAME);
    for (const name of FAKE_REJECTED_FILE_NAMES) expect(() => sanitizeAttachmentFilename(name)).toThrow();
  });

  it('storeAttachment：檔案寫到 managedRelativePath，sha256 與大小相符', async () => {
    const root = tempDir();
    const stored = await storeAttachment({ root, identity: { ...identity, chatType: 'direct' }, occurredAt: FAKE_OCCURRED_AT,
      originalFileName: FAKE_PHOTO_NAME, source: (async function* () { yield FAKE_PNG_BYTES; })(), maxBytes: FAKE_PNG_BYTES.length,
      timeoutMs: 60_000 }, { unsafeAllowPortableFilesystemOnWindowsForTests: true });
    expect({ sha256: stored.sha256, size: stored.size }).toEqual({ sha256: sha256(FAKE_PNG_BYTES), size: FAKE_PNG_BYTES.length });
    expect(sha256(readFileSync(join(root, ...stored.managedRelativePath.split('/'))))).toBe(sha256(FAKE_PNG_BYTES));
  });
});

describe('AttachmentRepository：選取查詢', () => {
  it('listNewExternalAttachments：只回傳這次改變、queued、不早於期限的外部附件', () => {
    const now = Date.now();
    const { db, repo } = setup([
      fakeImageObservation({ n: 1, contentInfo: null, occurredAt: now - 60_000 }),
      fakeImageObservation({ n: 2, contentInfo: null, occurredAt: now - 60_000 }),
      fakeImageObservation({ n: 3, contentInfo: null, occurredAt: now - 2 * HOUR_MS }),
    ]);
    const changed = FAKE_CHANGED_MESSAGE_NUMBERS.map((n) => ({ ...FAKE_CHANGED_CHAT, messageId: fakeMessageId(n) }));
    expect(repo.listNewExternalAttachments(changed, HOUR_MS)).toEqual([attachmentId(db, 1)]);
    expect(repo.listNewExternalAttachments([], HOUR_MS)).toEqual([]);
  });

  it('listExternalCacheSweepCandidates：queued、failed、expired 依 id 分頁，ready 不列入', () => {
    const now = Date.now();
    const { db, repo } = setup(FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => fakeImageObservation({ n, contentInfo: null, occurredAt: now })));
    const [queued, failed, expired, ready] = FAKE_SWEEP_MESSAGE_NUMBERS.map((n) => attachmentId(db, n)) as [string, string, string, string];
    db.prepare(SQL_MARK_FAILED).run(failed);
    db.prepare(SQL_MARK_EXPIRED).run(expired);
    db.prepare(SQL_MARK_READY).run(ready);
    const expected = [queued, failed, expired].sort();
    expect(repo.listExternalCacheSweepCandidates(null, FAKE_SWEEP_PAGE_SIZE_ALL)).toEqual(expected);
    expect(repo.listExternalCacheSweepCandidates(null, FAKE_SWEEP_PAGE_SIZE)).toEqual(expected.slice(0, 2));
    expect(repo.listExternalCacheSweepCandidates(expected[1] ?? null, FAKE_SWEEP_PAGE_SIZE)).toEqual(expected.slice(2));
  });

  it('getAttachment：超過 7 天的外部附件讀成 expired，表內仍是 queued', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() - FAKE_EXPIRED_AGE_MS })]);
    const id = attachmentId(db, 1);
    expect(repo.getAttachment(id)).toMatchObject(FAKE_EXPIRED_ATTACHMENT_EXPECTED);
    expect(attachmentRow(db, id).status).toBe('queued');
  });
});

describe('AttachmentRepository：狀態寫入', () => {
  it('markAttachmentRecoveredFromLocal：queued → ready，寫入路徑、sha256、大小並清除 error；已 ready 不再改', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
    const input = { attachmentId: id, relativePath: FAKE_RECOVERED_RELATIVE_PATH, sha256: sha256(FAKE_PNG_BYTES), sizeBytes: FAKE_RECOVERED_SIZE };
    expect(repo.markAttachmentRecoveredFromLocal(input)).toBe(true);
    expect(attachmentRow(db, id)).toEqual({ ...FAKE_RECOVERED_ROW, sha256: sha256(FAKE_PNG_BYTES) });
    expect(repo.markAttachmentRecoveredFromLocal({ ...input, relativePath: FAKE_RECOVERED_OTHER_PATH })).toBe(false);
    expect(attachmentRow(db, id).relative_path).toBe(FAKE_RECOVERED_RELATIVE_PATH);
  });

  it('external_attachment_sources：預覽寫入 thumb_ready；之後 not_cached 加 clearPreview 清掉預覽欄、保留快取路徑', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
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
    const { db } = setup([fakeImageObservation({ n: 1, contentInfo: { downloadedPath: saved }, occurredAt: Date.now(), name: FAKE_PHOTO_NAME })]);
    const id = attachmentId(db, 1);
    const root = join(work, 'attachments');
    expect(await collector(db, root, join(work, 'cache')).collectFromOfficialCache(id)).toBe('LOCAL_CACHE_READY');
    const row = attachmentRow(db, id);
    expect(row).toMatchObject({ status: 'ready', sha256: sha256(FAKE_PNG_BYTES), size_bytes: BigInt(FAKE_PNG_BYTES.length), error: null });
    expect(sha256(readFileSync(join(root, ...String(row.relative_path).split('/'))))).toBe(row.sha256);
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual(EXPECTED_SAVED_SOURCES);
  });

  it('快取裡沒有：記為 not_cached，附件維持 queued，訊息保留', async () => {
    const work = tempDir();
    const { db } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
    expect(await collector(db, join(work, 'attachments'), join(work, 'cache')).collectFromOfficialCache(id)).toBe('LOCAL_CACHE_NOT_CACHED');
    expect(attachmentRow(db, id)).toMatchObject(EXPECTED_NOT_CACHED_ROW);
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual(EXPECTED_NOT_CACHED_SOURCES);
    expect(db.prepare('SELECT count(*) AS n FROM messages WHERE message_id = ?').get(fakeMessageId(1))).toEqual(EXPECTED_MESSAGE_KEPT);
  });
});
