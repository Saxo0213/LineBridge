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
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SENDER, FAKE_SOURCE_ID, fakeMessageId } from '../fixtures/external-monitor.ts';

type Row = Record<string, unknown>;
const HOUR = 60 * 60 * 1000;
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const hex = (value: string): string => `id-${Buffer.from(value, 'utf8').toString('hex')}`;

const tempDirs: string[] = [];
function tempDir(): string {
  // realpath：Windows 的暫存路徑可能是 8.3 短檔名，收集器會比對實際路徑。
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'linebridge-t24-')));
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
    batchId: 'batch-1', cursor: { createdTime: '1', id: fakeMessageId(99) }, observations });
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
  const identity = { accountId: FAKE_ACCOUNT_MID, chatId: FAKE_DIRECT_CHAT, messageId: fakeMessageId(1), externalAttachmentId: 'fake-attachment-1' };

  it('direct：accounts/<帳號>/direct/<聊天室>/<年>/<月>/<訊息>/<附件 sha256>/<檔名>', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: { ...identity, chatType: 'direct' },
      occurredAt: '2026-03-04T05:06:07.000Z', originalFileName: 'fake-photo.png' });
    expect(location.managedRelativePath).toBe(['accounts', hex(FAKE_ACCOUNT_MID), 'direct', hex(FAKE_DIRECT_CHAT), '2026', '03',
      hex(fakeMessageId(1)), createHash('sha256').update('fake-attachment-1').digest('hex'), 'fake-photo.png'].join('/'));
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(true);
  });

  it('group：第五段是發言人名稱加 id 雜湊，第六段是本機時間加訊息 id', () => {
    const location = buildAttachmentLocation({ root: tempDir(), identity: { ...identity, chatId: FAKE_GROUP_CHAT, chatType: 'group' },
      occurredAt: '2026-03-04T05:06:07.000Z', originalFileName: 'fake-photo.png', sender: { id: FAKE_SENDER, displayName: 'Fake Sender' } });
    const segments = location.managedRelativePath.split('/');
    expect(segments).toHaveLength(8);
    expect(segments.slice(0, 4)).toEqual(['accounts', hex(FAKE_ACCOUNT_MID), 'group', hex(FAKE_GROUP_CHAT)]);
    expect(segments[4]).toBe(`Fake Sender-${createHash('sha256').update(FAKE_SENDER).digest('hex').slice(0, 12)}`);
    expect(segments[5]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}_${hex(fakeMessageId(1))}$`));
    expect(isPrimaryAttachmentRelativePath(location.managedRelativePath)).toBe(true);
  });

  it('檔名清理：保留字元換成底線，危險名稱拒絕', () => {
    expect(sanitizeAttachmentFilename('fake<a>|b?.png')).toBe('fake_a__b_.png');
    for (const name of ['con.txt', '..', 'a/b.png', 'a:b.png', 'name.', '']) expect(() => sanitizeAttachmentFilename(name)).toThrow();
  });

  it('storeAttachment：檔案寫到 managedRelativePath，sha256 與大小相符', async () => {
    const root = tempDir();
    const stored = await storeAttachment({ root, identity: { ...identity, chatType: 'direct' }, occurredAt: '2026-03-04T05:06:07.000Z',
      originalFileName: 'fake-photo.png', source: (async function* () { yield FAKE_PNG_BYTES; })(), maxBytes: FAKE_PNG_BYTES.length,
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
      fakeImageObservation({ n: 3, contentInfo: null, occurredAt: now - 2 * HOUR }),
    ]);
    const changed = [1, 3].map((n) => ({ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(n) }));
    expect(repo.listNewExternalAttachments(changed, HOUR)).toEqual([attachmentId(db, 1)]);
    expect(repo.listNewExternalAttachments([], HOUR)).toEqual([]);
  });

  it('listExternalCacheSweepCandidates：queued、failed、expired 依 id 分頁，ready 不列入', () => {
    const now = Date.now();
    const { db, repo } = setup([1, 2, 3, 4].map((n) => fakeImageObservation({ n, contentInfo: null, occurredAt: now })));
    const [queued, failed, expired, ready] = [1, 2, 3, 4].map((n) => attachmentId(db, n)) as [string, string, string, string];
    db.prepare("UPDATE attachments SET status = 'failed' WHERE attachment_id = ?").run(failed);
    db.prepare("UPDATE attachments SET status = 'expired' WHERE attachment_id = ?").run(expired);
    db.prepare("UPDATE attachments SET status = 'ready', relative_path = 'x', sha256 = 'y' WHERE attachment_id = ?").run(ready);
    const expected = [queued, failed, expired].sort();
    expect(repo.listExternalCacheSweepCandidates(null, 100)).toEqual(expected);
    expect(repo.listExternalCacheSweepCandidates(null, 2)).toEqual(expected.slice(0, 2));
    expect(repo.listExternalCacheSweepCandidates(expected[1] ?? null, 2)).toEqual(expected.slice(2));
  });

  it('getAttachment：超過 7 天的外部附件讀成 expired，表內仍是 queued', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() - 8 * 24 * HOUR })]);
    const id = attachmentId(db, 1);
    expect(repo.getAttachment(id)).toMatchObject({ status: 'expired', externalSource: true, kind: 'image', chatId: FAKE_GROUP_CHAT,
      messageId: fakeMessageId(1), senderId: FAKE_SENDER, sizeBytes: FAKE_PNG_BYTES.length });
    expect(attachmentRow(db, id).status).toBe('queued');
  });
});

describe('AttachmentRepository：狀態寫入', () => {
  it('markAttachmentRecoveredFromLocal：queued → ready，寫入路徑、sha256、大小並清除 error；已 ready 不再改', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
    const input = { attachmentId: id, relativePath: 'accounts/fake/a.png', sha256: sha256(FAKE_PNG_BYTES), sizeBytes: 26 };
    expect(repo.markAttachmentRecoveredFromLocal(input)).toBe(true);
    expect(attachmentRow(db, id)).toEqual({ status: 'ready', relative_path: 'accounts/fake/a.png', sha256: sha256(FAKE_PNG_BYTES), size_bytes: 26n, error: null });
    expect(repo.markAttachmentRecoveredFromLocal({ ...input, relativePath: 'other' })).toBe(false);
    expect(attachmentRow(db, id).relative_path).toBe('accounts/fake/a.png');
  });

  it('external_attachment_sources：預覽寫入 thumb_ready；之後 not_cached 加 clearPreview 清掉預覽欄、保留快取路徑', () => {
    const { db, repo } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
    repo.upsertExternalAttachmentSource({ attachmentId: id, originalCachePath: 'acct/chat/m/a/fake.eimg', sourceKind: 'original', sourceStatus: 'ready' });
    repo.markExternalAttachmentPreview({ attachmentId: id, sourceKind: 'thumbnail', relativePath: 'p/fake.thumb.png', sha256: 'a'.repeat(64) });
    expect(repo.getExternalAttachmentSource(id)).toMatchObject({ originalCachePath: 'acct/chat/m/a/fake.eimg', sourceKind: 'thumbnail',
      sourceStatus: 'thumb_ready', thumbnailRelativePath: 'p/fake.thumb.png', thumbnailSha256: 'a'.repeat(64) });
    repo.upsertExternalAttachmentSource({ attachmentId: id, sourceKind: null, sourceStatus: 'not_cached', clearPreview: true });
    expect(repo.getExternalAttachmentSource(id)).toMatchObject({ originalCachePath: 'acct/chat/m/a/fake.eimg', sourceKind: null,
      sourceStatus: 'not_cached', thumbnailRelativePath: null, thumbnailSha256: null });
  });
});

describe('AttachmentCollector.collectFromOfficialCache', () => {
  function collector(db: DatabaseSync, root: string, cacheRoot: string): AttachmentCollector {
    return new AttachmentCollector({ store: new AttachmentRepository(db), root, accountId: () => FAKE_ACCOUNT_MID,
      officialCache: { collector: new OfficialCacheCollector({ cacheRoot, store: testStore(root) }) } });
  }

  it('官方已存檔的圖片：附件變 ready，sha256 與受管目錄裡的檔案相符', async () => {
    const work = tempDir();
    const saved = join(work, 'fake-saved.png');
    writeFileSync(saved, FAKE_PNG_BYTES);
    const { db } = setup([fakeImageObservation({ n: 1, contentInfo: { downloadedPath: saved }, occurredAt: Date.now(), name: 'fake-photo.png' })]);
    const id = attachmentId(db, 1);
    const root = join(work, 'attachments');
    expect(await collector(db, root, join(work, 'cache')).collectFromOfficialCache(id)).toBe('LOCAL_CACHE_READY');
    const row = attachmentRow(db, id);
    expect(row).toMatchObject({ status: 'ready', sha256: sha256(FAKE_PNG_BYTES), size_bytes: BigInt(FAKE_PNG_BYTES.length), error: null });
    expect(sha256(readFileSync(join(root, ...String(row.relative_path).split('/'))))).toBe(row.sha256);
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual([{ source_kind: 'saved', source_status: 'ready' }]);
  });

  it('快取裡沒有：記為 not_cached，附件維持 queued，訊息保留', async () => {
    const work = tempDir();
    const { db } = setup([fakeImageObservation({ n: 1, contentInfo: null, occurredAt: Date.now() })]);
    const id = attachmentId(db, 1);
    expect(await collector(db, join(work, 'attachments'), join(work, 'cache')).collectFromOfficialCache(id)).toBe('LOCAL_CACHE_NOT_CACHED');
    expect(attachmentRow(db, id)).toMatchObject({ status: 'queued', relative_path: null, sha256: null });
    expect(db.prepare('SELECT source_kind, source_status FROM external_attachment_sources').all()).toEqual([{ source_kind: null, source_status: 'not_cached' }]);
    expect(db.prepare('SELECT count(*) AS n FROM messages WHERE message_id = ?').get(fakeMessageId(1))).toEqual({ n: 1n });
  });
});
