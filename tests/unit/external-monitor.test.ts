import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import { ExternalMonitorRepository, type ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import {
  FAKE_BASE_TIME, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, FAKE_SOURCE_ID,
  dpapiEnvelope, fakeMessageId, legacyObservation, nativeObservation,
} from '../fixtures/external-monitor.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, repo: new ExternalMonitorRepository(db) };
}

type Row = Record<string, unknown>;
const count = (db: DatabaseSync, table: string): number =>
  Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as Row).n);
const message = (db: DatabaseSync, messageId: string): Row | undefined =>
  db.prepare('SELECT * FROM messages WHERE message_id = ?').get(messageId) as Row | undefined;
const rawOf = (row: Row | undefined): Record<string, unknown> => JSON.parse(String(row?.raw)) as Record<string, unknown>;
const cursor = (n: number) => ({ createdTime: String(FAKE_BASE_TIME + n * 1000), id: fakeMessageId(n) });

function stage(repo: ExternalMonitorRepository, batchId: string, observations: ExternalObservation[],
  expectedCheckpoint: Record<string, unknown> | null, next: Record<string, unknown>, tail?: { marker: Record<string, unknown> }) {
  return repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint, batchId, cursor: next, observations,
    ...(tail ? { tail } : {}) });
}

describe('stageAndProjectBatch：新增與 replay', () => {
  it('新增：寫入 messages、observation、provenance、conversation 與 checkpoint', () => {
    const { db, repo } = setup();
    const observation = nativeObservation({ n: 1, text: 'fake text one' });
    const result = stage(repo, 'batch-1', [observation], null, cursor(1));
    expect(result).toEqual({ staged: 1, projected: 1, conflicts: 0, replayed: false,
      changedMessages: [{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }] });

    const row = message(db, fakeMessageId(1));
    expect(row).toMatchObject({ chat_type: 'group', chat_id: FAKE_GROUP_CHAT, kind: 'text', text_content: 'fake text one',
      content: null, content_rule_version: 2n, ingestion_source: 'history', occurred_at: BigInt(FAKE_BASE_TIME + 1000),
      event_id: `external:${FAKE_SOURCE_ID}:official-line-db:${fakeMessageId(1)}`, recalled_at: null });
    const raw = rawOf(row);
    expect(raw.native).toEqual(observation.nativePayload);
    expect(raw.message).toMatchObject({ id: fakeMessageId(1), text: 'fake text one', contentType: 0, createdTime: FAKE_BASE_TIME + 1000 });

    expect(db.prepare('SELECT status, canonical_message_id FROM external_source_observations').all())
      .toEqual([{ status: 'PROJECTED', canonical_message_id: fakeMessageId(1) }]);
    expect(db.prepare('SELECT message_id, origin, redacted FROM message_source_provenance').all())
      .toEqual([{ message_id: fakeMessageId(1), origin: 'EXTERNAL_MONITOR', redacted: 1n }]);
    expect(db.prepare('SELECT chat_type, chat_id, title, native_metadata FROM conversations').all())
      .toEqual([{ chat_type: 'group', chat_id: FAKE_GROUP_CHAT, title: '', native_metadata: '{"midType":null,"parentChatId":null,"communityId":null}' }]);
    expect(db.prepare('SELECT generation, cursor, committed_count FROM external_source_checkpoints').get())
      .toEqual({ generation: 1n, cursor: JSON.stringify(cursor(1)), committed_count: 0n });
  });

  it('replay：同一批再送一次回傳 replayed，不重複寫入；同 batch id 不同內容會被拒絕', () => {
    const { db, repo } = setup();
    const observations = [nativeObservation({ n: 1, text: 'fake text one' }), nativeObservation({ n: 2, text: 'fake text two' })];
    const first = stage(repo, 'batch-1', observations, null, cursor(2));
    const second = stage(repo, 'batch-1', observations, null, cursor(2));
    expect(second).toEqual({ ...first, replayed: true });
    expect([count(db, 'messages'), count(db, 'external_source_observations'), count(db, 'external_source_batches'),
      count(db, 'message_source_provenance')]).toEqual([2, 2, 1, 2]);
    expect(() => stage(repo, 'batch-1', observations.slice(0, 1), null, cursor(2))).toThrow('External batch replay digest mismatch');
  });

  it('同一則訊息以新 batch 重送且內容不變：不產生變更', () => {
    const { db, repo } = setup();
    const observation = nativeObservation({ n: 1, text: 'fake text one' });
    stage(repo, 'batch-1', [observation], null, cursor(1));
    const result = stage(repo, 'batch-2', [observation], cursor(1), cursor(1));
    expect(result).toMatchObject({ staged: 1, projected: 1, conflicts: 0, replayed: false, changedMessages: [] });
    expect(count(db, 'messages')).toBe(1);
  });

  it('checkpoint 不符時拒絕，整批 rollback', () => {
    const { db, repo } = setup();
    stage(repo, 'batch-1', [nativeObservation({ n: 1, text: 'fake text one' })], null, cursor(1));
    expect(() => stage(repo, 'batch-2', [nativeObservation({ n: 2, text: 'fake text two' })], cursor(9), cursor(2)))
      .toThrow('External predecessor checkpoint mismatch');
    expect(() => repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: 2, expectedCheckpoint: cursor(1), batchId: 'batch-3',
      cursor: cursor(2), observations: [] })).toThrow('External predecessor checkpoint mismatch');
    expect([count(db, 'messages'), count(db, 'external_source_batches')]).toEqual([1, 1]);
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toEqual({ expectedCheckpoint: cursor(1) });
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: 2 })).toEqual({ expectedCheckpoint: null });
  });

  it('PC LINE 傳送中的本機列（native id 不是 LINE int64）在 direct poll 被略過', () => {
    const { db, repo } = setup();
    const local = nativeObservation({ n: 1, text: 'fake sending' });
    const observation = { ...local, canonicalMessageId: 'local-fake-1', nativeMessageId: 'local-fake-1', observationId: 'official-line-db:local-fake-1' };
    const result = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: null, batchId: 'poll-1',
      cursor: cursor(1), forwardObservations: [observation], tailObservations: [] });
    expect(result).toMatchObject({ staged: 1, projected: 0 });
    expect(count(db, 'messages')).toBe(0);
  });
});

describe('stageAndProjectBatch：編輯、內容變動、收回', () => {
  function seed() {
    const ctx = setup();
    const original = nativeObservation({ n: 1, text: 'fake original' });
    stage(ctx.repo, 'batch-1', [original], null, cursor(1));
    return { ...ctx, original };
  }

  it('編輯（有 UPDATED_TIME marker）：舊版本寫入 message_revisions，reason=edit', () => {
    const { db, repo, original } = seed();
    const editedAt = FAKE_BASE_TIME + 5000;
    const edited = nativeObservation({ n: 1, text: 'fake edited', metadata: { UPDATED_TIME: String(editedAt) } });
    const result = stage(repo, 'batch-2', [edited], cursor(1), cursor(1));
    expect(result).toMatchObject({ projected: 1, conflicts: 0, changedMessages: [{ messageId: fakeMessageId(1) }] });
    expect(message(db, fakeMessageId(1))).toMatchObject({ text_content: 'fake edited' });

    const revisions = db.prepare('SELECT message_id, text_content, raw, reason, digest, revised_at FROM message_revisions').all() as Row[];
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ message_id: fakeMessageId(1), text_content: 'fake original', reason: 'edit', revised_at: BigInt(editedAt) });
    expect(String(revisions[0]?.digest)).toMatch(/^[0-9a-f]{64}$/);
    expect(rawOf(revisions[0]).native).toEqual(original.nativePayload);

    const again = nativeObservation({ n: 1, text: 'fake edited twice', metadata: { UPDATED_TIME: String(editedAt + 1000) } });
    stage(repo, 'batch-3', [again], cursor(1), cursor(1));
    expect(db.prepare('SELECT text_content FROM message_revisions ORDER BY revised_at').all())
      .toEqual([{ text_content: 'fake original' }, { text_content: 'fake edited' }]);
  });

  it('〔補強〕內容變動（沒有 marker）：先把舊的 text_content、content、raw 寫入 revision，reason=content_change', () => {
    const { db, repo, original } = seed();
    const before = message(db, fakeMessageId(1));
    const changed = nativeObservation({ n: 1, text: 'fake changed' });
    const result = stage(repo, 'batch-2', [changed], cursor(1), cursor(1));
    expect(result).toMatchObject({ projected: 1, conflicts: 0, changedMessages: [{ messageId: fakeMessageId(1) }] });
    expect(message(db, fakeMessageId(1))).toMatchObject({ text_content: 'fake changed' });
    expect(rawOf(message(db, fakeMessageId(1))).native).toEqual(changed.nativePayload);

    const revisions = db.prepare('SELECT text_content, content, raw, reason FROM message_revisions').all() as Row[];
    expect(revisions).toEqual([{ text_content: 'fake original', content: before?.content ?? null, raw: before?.raw, reason: 'content_change' }]);
    expect(rawOf(revisions[0]).native).toEqual(original.nativePayload);
  });

  it('〔補強〕同一份內容重複處理：不產生重複的 revision', () => {
    const { db, repo } = seed();
    const changed = nativeObservation({ n: 1, text: 'fake changed' });
    stage(repo, 'batch-2', [changed], cursor(1), cursor(1));
    stage(repo, 'batch-2', [changed], cursor(1), cursor(1));
    stage(repo, 'batch-3', [changed], cursor(1), cursor(1));
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1), batchId: 'poll-1',
      cursor: cursor(1), forwardObservations: [changed], tailObservations: [] });
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all())
      .toEqual([{ text_content: 'fake original', reason: 'content_change' }]);
  });

  it('〔補強〕有編輯 marker、其中一邊文字是 null：reason 仍是 edit（兩個方向）', () => {
    const marker = { UPDATED_TIME: String(FAKE_BASE_TIME + 5000) };
    // 原本有文字 → 編輯後為 null
    const { db, repo } = seed();
    stage(repo, 'batch-2', [nativeObservation({ n: 1, text: null, metadata: marker })], cursor(1), cursor(1));
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual([{ text_content: 'fake original', reason: 'edit' }]);

    // 原本是 null → 編輯後有文字
    const other = setup();
    stage(other.repo, 'batch-1', [nativeObservation({ n: 1, text: null })], null, cursor(1));
    stage(other.repo, 'batch-2', [nativeObservation({ n: 1, text: 'fake edited', metadata: marker })], cursor(1), cursor(1));
    expect(other.db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual([{ text_content: null, reason: 'edit' }]);
  });

  it('〔補強〕只有投影結果不同（文字與 raw.native 不變）：reason=reproject', () => {
    const { db, repo, original } = seed();
    // 模擬舊版投影規則留下的列：content 與 content_rule_version 和現在的 bridge 結果不同。
    db.prepare(`UPDATE messages SET content = '{"format":1,"type":"text","text":"stale"}', content_rule_version = 0
      WHERE message_id = ?`).run(fakeMessageId(1));
    stage(repo, 'batch-2', [original], cursor(1), cursor(1));
    expect(message(db, fakeMessageId(1))).toMatchObject({ content: null, content_rule_version: 2n });
    const revisions = db.prepare('SELECT text_content, content, reason FROM message_revisions').all() as Row[];
    expect(revisions).toMatchObject([{ text_content: 'fake original', reason: 'reproject' }]);
    expect(JSON.parse(String(revisions[0]?.content))).toEqual({ format: 1, type: 'text', text: 'stale' });
  });

  it('收回：content.type=unsent，text_content 保留，raw.recall.original 只寫一次，recalled_at 由 trigger 設定', () => {
    const { db, repo, original } = seed();
    expect(message(db, fakeMessageId(1))?.recalled_at).toBeNull();
    const recalled = nativeObservation({ n: 1, text: null, metadata: { UNSENT: 'true' } });
    stage(repo, 'batch-2', [recalled], cursor(1), cursor(1));

    const row = message(db, fakeMessageId(1));
    expect(JSON.parse(String(row?.content))).toEqual({ format: 1, type: 'unsent' });
    expect(row?.text_content).toBe('fake original');
    expect(typeof row?.recalled_at).toBe('bigint');
    const raw = rawOf(row);
    const recall = raw.recall as { original: unknown; recalledAt: string };
    expect(recall.original).toEqual(original.nativePayload);
    expect(Number.isFinite(Date.parse(recall.recalledAt))).toBe(true);
    expect(raw.native).toEqual(recalled.nativePayload);
    // 〔補強〕收回前的版本也寫入 revision，reason=recall。
    const recallRevision = db.prepare('SELECT text_content, raw, reason FROM message_revisions').all() as Row[];
    expect(recallRevision).toHaveLength(1);
    expect(recallRevision[0]).toMatchObject({ text_content: 'fake original', reason: 'recall' });
    expect(rawOf(recallRevision[0]).native).toEqual(original.nativePayload);

    // 再收到一份不同的收回列：raw.recall 與 recalled_at 都不變。
    const recalledAgain = nativeObservation({ n: 1, text: null, metadata: { UNSENT: true } });
    stage(repo, 'batch-3', [recalledAgain], cursor(1), cursor(1));
    const after = message(db, fakeMessageId(1));
    expect(rawOf(after).recall).toEqual(recall);
    expect(after?.recalled_at).toBe(row?.recalled_at);
    expect(after?.text_content).toBe('fake original');
    expect(rawOf(after).native).toEqual(recalledAgain.nativePayload);
    // 第二份收回列換掉 raw.native，被換掉的那份也保存下來（S2），reason=content_change。
    expect(db.prepare('SELECT reason FROM message_revisions ORDER BY revised_at, reason').all().map((r) => (r as Row).reason).sort())
      .toEqual(['content_change', 'recall']);
  });
});

describe('stageAndProjectBatch：conflict', () => {
  it('同一個 observation id、digest 改變且沒有 native identity：寫入 conflict，訊息不變', () => {
    const { db, repo } = setup();
    stage(repo, 'batch-1', [legacyObservation(1, 'fake legacy')], null, cursor(1));
    const before = db.prepare('SELECT message_id, text_content FROM messages').all() as Row[];
    expect(before).toHaveLength(1);
    expect(String(before[0]?.message_id)).toMatch(/^ext1:[0-9a-f]{64}$/);

    const result = stage(repo, 'batch-2', [legacyObservation(1, 'fake legacy changed')], cursor(1), cursor(1));
    expect(result).toMatchObject({ staged: 1, projected: 0, conflicts: 1, changedMessages: [] });
    expect(db.prepare('SELECT message_id, text_content FROM messages').all()).toEqual(before);
    const conflicts = db.prepare('SELECT observation_id, batch_id, conflict_reason, normalized_payload FROM external_source_conflicts').all() as Row[];
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ observation_id: 'official-line-db:legacy-fake-1', batch_id: 'batch-2',
      conflict_reason: 'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST' });
    expect(JSON.parse(String(conflicts[0]?.normalized_payload))).toMatchObject({ text: 'fake legacy changed' });
    expect(db.prepare('SELECT status FROM external_source_observations').all()).toEqual([{ status: 'PROJECTED' }]);
  });
});

describe('tail repair', () => {
  function seedTwo() {
    const ctx = setup();
    const a = nativeObservation({ n: 1, text: 'fake text one' });
    const b = nativeObservation({ n: 2, text: 'fake text two' });
    stage(ctx.repo, 'batch-1', [a, b], null, cursor(2));
    return { ...ctx, a, b };
  }

  it('已投影的訊息被改動時，tail repair 依官方資料修回，checkpoint 只換 tail marker', () => {
    const { db, repo, a } = seedTwo();
    db.prepare('UPDATE messages SET text_content = ? WHERE message_id = ?').run('fake tampered', fakeMessageId(1));
    const result = stage(repo, 'tail-1', [a], cursor(2), cursor(9), { marker: { round: 1 } });
    expect(result).toMatchObject({ projected: 1, conflicts: 0, changedMessages: [{ messageId: fakeMessageId(1) }] });
    expect(message(db, fakeMessageId(1))?.text_content).toBe('fake text one');
    expect(JSON.parse(String((db.prepare('SELECT cursor FROM external_source_checkpoints').get() as Row).cursor)))
      .toEqual({ ...cursor(2), tail: { round: 1 } });
  });

  it('provenance 指向別的訊息：記成 CANONICAL_ARCHIVE_MISMATCH', () => {
    const { db, repo, a } = seedTwo();
    db.prepare('UPDATE message_source_provenance SET message_id = ? WHERE observation_id = ?')
      .run(fakeMessageId(2), a.observationId);
    const result = stage(repo, 'tail-1', [a], cursor(2), cursor(2), { marker: { round: 1 } });
    expect(result).toMatchObject({ projected: 0, conflicts: 1 });
    expect(db.prepare('SELECT observation_id, conflict_reason FROM external_source_conflicts').all())
      .toEqual([{ observation_id: a.observationId, conflict_reason: 'CANONICAL_ARCHIVE_MISMATCH' }]);
  });

  it('tail repair 需要既有 checkpoint', () => {
    const { repo } = setup();
    expect(() => stage(repo, 'tail-1', [], null, cursor(1), { marker: { round: 1 } }))
      .toThrow('External tail repair requires an existing checkpoint');
  });

  it('commitDirectPoll 的 tail：訊息被改動或缺 provenance 時重新投影並計入 tailRepaired', () => {
    const { db, repo } = setup();
    const a = nativeObservation({ n: 1, text: 'fake text one' });
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: null, batchId: 'poll-1',
      cursor: cursor(1), forwardObservations: [a], tailObservations: [] });
    const clean = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1), batchId: 'poll-2',
      cursor: cursor(1), forwardObservations: [], tailObservations: [a] });
    expect(clean).toMatchObject({ tailRepaired: 0, changedMessages: [] });
    expect(count(db, 'external_source_batches')).toBe(1);

    db.prepare('UPDATE messages SET text_content = ? WHERE message_id = ?').run('fake tampered', fakeMessageId(1));
    db.prepare('DELETE FROM message_source_provenance').run();
    const repaired = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: cursor(1), batchId: 'poll-3',
      cursor: cursor(1), forwardObservations: [], tailObservations: [a] });
    expect(repaired).toMatchObject({ tailRepaired: 1, changedMessages: [{ messageId: fakeMessageId(1) }] });
    expect(message(db, fakeMessageId(1))?.text_content).toBe('fake text one');
    expect(count(db, 'message_source_provenance')).toBe(1);
  });
});

describe('commitDirectPoll', () => {
  const poll = (repo: ExternalMonitorRepository, batchId: string, expected: Record<string, unknown> | null, next: Record<string, unknown>,
    forward: ExternalObservation[], extra: Partial<Parameters<ExternalMonitorRepository['commitDirectPoll']>[0]> = {}) =>
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: 1, expectedCheckpoint: expected, batchId, cursor: next,
      forwardObservations: forward, tailObservations: [], ...extra });

  it('forward：新增訊息、推進 cursor；replay 回傳 replayed 且不帶 changedMessages', () => {
    const { db, repo } = setup();
    const a = nativeObservation({ n: 1, text: 'fake text one' });
    const first = poll(repo, 'poll-1', null, cursor(1), [a]);
    expect(first).toMatchObject({ staged: 1, projected: 1, conflicts: 0, replayed: false, tailRepaired: 0, unreadChanged: 0,
      changedMessages: [{ messageId: fakeMessageId(1) }] });
    expect(poll(repo, 'poll-1', null, cursor(1), [a])).toMatchObject({ replayed: true, changedMessages: [], projected: 1 });
    expect([count(db, 'messages'), count(db, 'external_source_batches')]).toEqual([1, 1]);
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: 1 })).toEqual({ expectedCheckpoint: cursor(1) });
  });

  it('forward 編輯（有 marker）寫 revision；同一份舊版本不會重複', () => {
    const { db, repo } = setup();
    poll(repo, 'poll-1', null, cursor(1), [nativeObservation({ n: 1, text: 'fake original' })]);
    const edited = nativeObservation({ n: 1, text: 'fake edited', metadata: { EDITED: 'true' } });
    poll(repo, 'poll-2', cursor(1), cursor(1), [edited]);
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual([{ text_content: 'fake original', reason: 'edit' }]);
    expect(message(db, fakeMessageId(1))?.text_content).toBe('fake edited');
  });

  it('沒有 native identity、同一個 id 內容改變：和 stage 相同，寫 conflict，訊息不變', () => {
    const { db, repo } = setup();
    poll(repo, 'poll-1', null, cursor(1), [legacyObservation(1, 'fake original')]);
    const before = db.prepare('SELECT message_id, text_content FROM messages').all() as Row[];
    const result = poll(repo, 'poll-2', cursor(1), cursor(1), [legacyObservation(1, 'fake changed')]);
    expect(result).toMatchObject({ projected: 0, conflicts: 1 });
    expect(db.prepare('SELECT message_id, text_content FROM messages').all()).toEqual(before);
    expect(db.prepare('SELECT conflict_reason FROM external_source_conflicts').all())
      .toEqual([{ conflict_reason: 'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST' }]);
  });

  it('來源刪除後，訊息以 forward 列或不帶 tailWindow 的 tail 列重新出現：標記都會移除，原文保留', () => {
    const window = { upper: cursor(2), lower: null, ids: [] as string[] };
    for (const restore of ['forward', 'tail-without-window'] as const) {
      const { db, repo } = setup();
      const a = nativeObservation({ n: 1, text: 'fake text one' });
      poll(repo, 'poll-1', null, cursor(1), [a]);
      poll(repo, 'poll-2', cursor(1), cursor(1), [], { tailWindow: window });
      expect(rawOf(message(db, fakeMessageId(1))).sourceDeleted).toBeDefined();

      const result = restore === 'forward'
        ? poll(repo, 'poll-3', cursor(1), cursor(1), [a], { tailWindow: { ...window, ids: [fakeMessageId(1)] } })
        : poll(repo, 'poll-3', cursor(1), cursor(1), [], { tailObservations: [a] });
      expect(result.changedMessages).toEqual([{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }]);
      const raw = rawOf(message(db, fakeMessageId(1)));
      expect(raw.sourceDeleted).toBeUndefined();
      expect(raw.native).toEqual(a.nativePayload);
      expect(message(db, fakeMessageId(1))?.text_content).toBe('fake text one');
    }
  });

  it('來源刪除與恢復：tailWindow 缺少的訊息標記 raw.sourceDeleted，重新出現時移除', () => {
    const { db, repo } = setup();
    const a = nativeObservation({ n: 1, text: 'fake text one' });
    const b = nativeObservation({ n: 2, text: 'fake text two' });
    poll(repo, 'poll-1', null, cursor(2), [a, b]);

    const window = (ids: string[]) => ({ upper: cursor(2), lower: null, ids });
    const deleted = poll(repo, 'poll-2', cursor(2), cursor(2), [], { tailObservations: [b], tailWindow: window([fakeMessageId(2)]) });
    expect(deleted.changedMessages).toEqual([{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }]);
    const marked = rawOf(message(db, fakeMessageId(1)));
    expect(Number.isFinite(Date.parse((marked.sourceDeleted as { detectedAt: string }).detectedAt))).toBe(true);
    // 刪除只做標記：原文與 raw.native 都還在。
    expect(message(db, fakeMessageId(1))?.text_content).toBe('fake text one');
    expect(marked.native).toEqual(a.nativePayload);
    expect(rawOf(message(db, fakeMessageId(2))).sourceDeleted).toBeUndefined();
    expect(count(db, 'messages')).toBe(2);

    const restored = poll(repo, 'poll-3', cursor(2), cursor(2), [], { tailObservations: [a, b], tailWindow: window([fakeMessageId(1), fakeMessageId(2)]) });
    expect(restored.changedMessages).toEqual([{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }]);
    expect(rawOf(message(db, fakeMessageId(1))).sourceDeleted).toBeUndefined();
    expect(rawOf(message(db, fakeMessageId(1))).native).toEqual(a.nativePayload);
  });

  it('來源刪除每輪最多標 50 則，從最新的開始；window 下界之前的訊息不判定', () => {
    const { db, repo } = setup();
    const observations = Array.from({ length: 60 }, (_, index) => nativeObservation({ n: index + 1, text: `fake text ${index + 1}` }));
    poll(repo, 'poll-1', null, cursor(60), observations);
    const result = poll(repo, 'poll-2', cursor(60), cursor(60), [], { tailWindow: { upper: cursor(60), lower: cursor(5), ids: [] } });
    expect(result.changedMessages).toHaveLength(50);
    const marked = (db.prepare(`SELECT message_id FROM messages WHERE json_type(raw, '$.sourceDeleted') IS NOT NULL ORDER BY occurred_at`)
      .all() as Row[]).map((row) => row.message_id);
    expect(marked).toEqual(Array.from({ length: 50 }, (_, index) => fakeMessageId(index + 11)));
  });

  it('unreadCounts：列出的聊天室覆蓋未讀數，其他聊天室設為 0', () => {
    const { db, repo } = setup();
    poll(repo, 'poll-1', null, cursor(2), [nativeObservation({ n: 1, text: 'fake a' }),
      nativeObservation({ n: 2, text: 'fake b', chatType: 'direct', chatId: FAKE_DIRECT_CHAT })]);
    const first = poll(repo, 'poll-2', cursor(2), cursor(2), [], { unreadCounts: { entries: [[FAKE_GROUP_CHAT, 3]] } });
    expect(first.unreadChanged).toBe(1);
    const second = poll(repo, 'poll-3', cursor(2), cursor(2), [], { unreadCounts: { entries: [[FAKE_DIRECT_CHAT, 2]] } });
    expect(second.unreadChanged).toBe(2);
    expect(db.prepare('SELECT chat_id, unread_count FROM conversations ORDER BY chat_id').all())
      .toEqual([{ chat_id: FAKE_GROUP_CHAT, unread_count: 0n }, { chat_id: FAKE_DIRECT_CHAT, unread_count: 2n }]);
    expect(() => poll(repo, 'poll-4', cursor(2), cursor(2), [], { unreadCounts: { entries: [[FAKE_GROUP_CHAT, 0]] } }))
      .toThrow('Invalid external unread counts');
  });
});

describe('附件、提及、社群成員名稱', () => {
  it('附件 metadata 寫入 attachments（queued），重送時補上缺的欄位', () => {
    const { db, repo } = setup();
    const descriptor = { id: 'fake-attachment-1', kind: 'image' as const, name: null, mimeType: 'image/jpeg', sizeBytes: null, expiresAt: null };
    const image = nativeObservation({ n: 1, text: null, kind: 'image', contentType: 1, extra: { attachments: [descriptor] } });
    stage(repo, 'batch-1', [image], null, cursor(1));
    expect(db.prepare('SELECT external_attachment_id, chat_type, chat_id, message_id, kind, name, mime_type, size_bytes, status, error FROM attachments').all())
      .toEqual([{ external_attachment_id: 'fake-attachment-1', chat_type: 'group', chat_id: FAKE_GROUP_CHAT, message_id: fakeMessageId(1),
        kind: 'image', name: null, mime_type: 'image/jpeg', size_bytes: null, status: 'queued', error: null }]);
    expect(message(db, fakeMessageId(1))).toMatchObject({ kind: 'image', text_content: null });

    const more = { ...image, attachments: [{ ...descriptor, name: 'fake-photo.jpg', sizeBytes: 1234 }] };
    stage(repo, 'batch-2', [more], cursor(1), cursor(1));
    expect(db.prepare('SELECT name, size_bytes FROM attachments').all()).toEqual([{ name: 'fake-photo.jpg', size_bytes: 1234n }]);
  });

  it('提及範圍寫入 mention_ranges／mention_ids', () => {
    const { db, repo } = setup();
    const observation = nativeObservation({ n: 1, text: '@fakeuser hello', extra: {
      mentionRanges: [{ start: 0, end: 9, userId: FAKE_OTHER_SENDER }] } });
    stage(repo, 'batch-1', [observation], null, cursor(1));
    const row = message(db, fakeMessageId(1));
    expect(JSON.parse(String(row?.mention_ranges))).toEqual([{ start: 0, end: 9, userId: FAKE_OTHER_SENDER }]);
    expect(JSON.parse(String(row?.mention_ids))).toEqual([FAKE_OTHER_SENDER]);
  });

  it('社群訊息的寄件者名稱寫入 conversation_members，已知名稱不被空值蓋掉', () => {
    const { db, repo } = setup();
    const named = nativeObservation({ n: 1, text: 'fake hi', chatType: 'community', chatId: FAKE_COMMUNITY_CHAT,
      extra: { senderName: 'Fake Member' } });
    stage(repo, 'batch-1', [named], null, cursor(1));
    const unnamed = nativeObservation({ n: 2, text: 'fake again', chatType: 'community', chatId: FAKE_COMMUNITY_CHAT });
    stage(repo, 'batch-2', [unnamed], cursor(1), cursor(2));
    expect(db.prepare('SELECT chat_type, chat_id, member_id, display_name FROM conversation_members').all())
      .toEqual([{ chat_type: 'community', chat_id: FAKE_COMMUNITY_CHAT, member_id: named.senderId, display_name: 'Fake Member' }]);
  });

  it('聊天室標題與 native metadata 只在提供且不同時更新', () => {
    const { db, repo } = setup();
    stage(repo, 'batch-1', [nativeObservation({ n: 1, text: 'fake a', extra: { conversationTitle: 'Fake Group',
      nativeMetadata: { midType: 2, parentChatId: null, communityId: null } } })], null, cursor(1));
    stage(repo, 'batch-2', [nativeObservation({ n: 2, text: 'fake b' })], cursor(1), cursor(2));
    const row = db.prepare('SELECT title, native_metadata FROM conversations').get() as Row;
    expect(row.title).toBe('Fake Group');
    expect(JSON.parse(String(row.native_metadata))).toEqual({ midType: 2, parentChatId: null, communityId: null });
  });

  it('plain 信封取代同一列的 dpapi 信封', () => {
    const { db, repo } = setup();
    const plain = nativeObservation({ n: 1, text: 'fake text one' });
    const protectedRow = { ...plain, nativePayload: dpapiEnvelope(plain.nativePayload?.sourceDigest ?? '') };
    stage(repo, 'batch-1', [protectedRow], null, cursor(1));
    expect((rawOf(message(db, fakeMessageId(1))).native as { encoding: string }).encoding).toBe('dpapi');
    stage(repo, 'batch-2', [plain], cursor(1), cursor(1));
    expect(rawOf(message(db, fakeMessageId(1))).native).toEqual(plain.nativePayload);
  });
});
