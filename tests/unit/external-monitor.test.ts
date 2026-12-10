import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import { ExternalMonitorRepository, type ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import { FAKE_SOURCE_ID } from '../fixtures/external-monitor.ts';
import {
  EM_CURSOR_1, EM_CURSOR_2, EM_ERRORS, EM_GENERATION, EM_MESSAGE_1, EM_MESSAGE_2, EM_NO_CHECKPOINT, EM_NO_OBSERVATIONS, EM_TAIL,
  attachmentCase, checkpointMismatchCase, communityMemberCase, conflictCase, contentChangeCase, conversationMetadataCase,
  directPollTailCase, dpapiReplaceCase, editCase, editSeed, insertCase, localRowCase, mentionCase, nullTextEditCase,
  pollEditCase, pollForwardCase, recallCase, replayCase, reprojectCase, revisionDedupCase, sourceDeleteCase,
  sourceDeleteLimitCase, presenceDeleteCase, presenceGuardCase, tailNoCheckpointCase, tailProvenanceMismatchCase, tailSeed, tailTamperCase, unchangedResendCase,
  unreadCase, EXPECTED_TIMESTAMP_PARSEABLE,
} from '../fixtures/external-monitor-data.ts';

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

function stage(repo: ExternalMonitorRepository, batchId: string, observations: ExternalObservation[],
  expectedCheckpoint: Record<string, unknown> | null, next: Record<string, unknown>, tail?: { marker: Record<string, unknown> }) {
  return repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint, batchId, cursor: next, observations,
    ...(tail ? { tail } : {}) });
}

describe('stageAndProjectBatch：新增與 replay', () => {
  it('新增：寫入 messages、observation、provenance、conversation 與 checkpoint', () => {
    const { db, repo } = setup();
    const c = insertCase;
    const result = stage(repo, c.batchId, [c.observation], EM_NO_CHECKPOINT,c.cursor);
    expect(result).toEqual(c.result);

    const row = message(db, c.messageId);
    expect(row).toMatchObject(c.row);
    const raw = rawOf(row);
    expect(raw.native).toEqual(c.observation.nativePayload);
    expect(raw.message).toMatchObject(c.rawMessage);

    expect(db.prepare('SELECT status, canonical_message_id FROM external_source_observations').all()).toEqual(c.observationRows);
    expect(db.prepare('SELECT message_id, origin, redacted FROM message_source_provenance').all()).toEqual(c.provenanceRows);
    expect(db.prepare('SELECT chat_type, chat_id, title, native_metadata FROM conversations').all()).toEqual(c.conversationRows);
    expect(db.prepare('SELECT generation, cursor, committed_count FROM external_source_checkpoints').get()).toEqual(c.checkpointRow);
  });

  it('replay：同一批再送一次回傳 replayed，不重複寫入；同 batch id 不同內容會被拒絕', () => {
    const { db, repo } = setup();
    const c = replayCase;
    const first = stage(repo, c.batchId, c.observations, EM_NO_CHECKPOINT,c.cursor);
    const second = stage(repo, c.batchId, c.observations, EM_NO_CHECKPOINT,c.cursor);
    expect(second).toEqual({ ...first, ...c.replayedOverride });
    expect([count(db, 'messages'), count(db, 'external_source_observations'), count(db, 'external_source_batches'),
      count(db, 'message_source_provenance')]).toEqual(c.counts);
    expect(() => stage(repo, c.batchId, c.mismatchedObservations, EM_NO_CHECKPOINT,c.cursor)).toThrow(EM_ERRORS.replayDigest);
  });

  it('同一則訊息以新 batch 重送且內容不變：不產生變更', () => {
    const { db, repo } = setup();
    const c = unchangedResendCase;
    stage(repo, c.batchIds[0], [c.observation], EM_NO_CHECKPOINT,c.cursor);
    const result = stage(repo, c.batchIds[1], [c.observation], c.cursor, c.cursor);
    expect(result).toMatchObject(c.result);
    expect(count(db, 'messages')).toBe(c.messageCount);
  });

  it('checkpoint 不符時拒絕，整批 rollback', () => {
    const { db, repo } = setup();
    const { seed, wrongExpected, otherGeneration } = checkpointMismatchCase;
    stage(repo, seed.batchId, [seed.observation], EM_NO_CHECKPOINT,seed.cursor);
    expect(() => stage(repo, wrongExpected.batchId, [wrongExpected.observation], wrongExpected.expected, wrongExpected.cursor))
      .toThrow(EM_ERRORS.checkpointMismatch);
    expect(() => repo.stageAndProjectBatch({ sourceId: FAKE_SOURCE_ID, generation: otherGeneration.generation,
      expectedCheckpoint: otherGeneration.expected, batchId: otherGeneration.batchId, cursor: otherGeneration.cursor,
      observations: otherGeneration.observations })).toThrow(EM_ERRORS.checkpointMismatch);
    expect([count(db, 'messages'), count(db, 'external_source_batches')]).toEqual(checkpointMismatchCase.counts);
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION })).toEqual(checkpointMismatchCase.fenceGeneration1);
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: otherGeneration.generation }))
      .toEqual(checkpointMismatchCase.fenceGeneration2);
  });

  it('PC LINE 傳送中的本機列（native id 不是 LINE int64）在 direct poll 被略過', () => {
    const { db, repo } = setup();
    const c = localRowCase;
    const result = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: EM_NO_CHECKPOINT, batchId: c.batchId,
      cursor: c.cursor, forwardObservations: [c.observation], tailObservations: EM_NO_OBSERVATIONS});
    expect(result).toMatchObject(c.result);
    expect(count(db, 'messages')).toBe(c.messageCount);
  });
});

describe('stageAndProjectBatch：編輯、內容變動、收回', () => {
  function seed() {
    const ctx = setup();
    stage(ctx.repo, editSeed.batchId, [editSeed.observation], EM_NO_CHECKPOINT,editSeed.cursor);
    return { ...ctx, original: editSeed.observation };
  }

  it('編輯（有 UPDATED_TIME marker）：舊版本寫入 message_revisions，reason=edit', () => {
    const { db, repo, original } = seed();
    const c = editCase;
    const result = stage(repo, c.edited.batchId, [c.edited.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(result).toMatchObject(c.result);
    expect(message(db, EM_MESSAGE_1)).toMatchObject(c.row);

    const revisions = db.prepare('SELECT message_id, text_content, raw, reason, digest, revised_at FROM message_revisions').all() as Row[];
    expect(revisions).toHaveLength(c.revisionCount);
    expect(revisions[0]).toMatchObject(c.revision);
    expect(String(revisions[0]?.digest)).toMatch(c.digestPattern);
    expect(rawOf(revisions[0]).native).toEqual(original.nativePayload);

    stage(repo, c.again.batchId, [c.again.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(db.prepare('SELECT text_content FROM message_revisions ORDER BY revised_at').all()).toEqual(c.revisionTexts);
  });

  it('〔補強〕內容變動（沒有 marker）：先把舊的 text_content、content、raw 寫入 revision，reason=content_change', () => {
    const { db, repo, original } = seed();
    const c = contentChangeCase;
    const before = message(db, EM_MESSAGE_1);
    const result = stage(repo, c.batchId, [c.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(result).toMatchObject(c.result);
    expect(message(db, EM_MESSAGE_1)).toMatchObject(c.row);
    expect(rawOf(message(db, EM_MESSAGE_1)).native).toEqual(c.observation.nativePayload);

    const revisions = db.prepare('SELECT text_content, content, raw, reason FROM message_revisions').all() as Row[];
    expect(revisions).toEqual([{ ...c.revision, content: before?.content, raw: before?.raw }]);
    expect(rawOf(revisions[0]).native).toEqual(original.nativePayload);
  });

  it('〔補強〕同一份內容重複處理：不產生重複的 revision', () => {
    const { db, repo } = seed();
    const c = revisionDedupCase;
    for (const batchId of c.batchIds) stage(repo, batchId, [c.observation], EM_CURSOR_1, EM_CURSOR_1);
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: EM_CURSOR_1, batchId: c.pollBatchId,
      cursor: EM_CURSOR_1, forwardObservations: [c.observation], tailObservations: EM_NO_OBSERVATIONS});
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual(c.revisions);
  });

  it('〔補強〕有編輯 marker、其中一邊文字是 null：reason 仍是 edit（兩個方向）', () => {
    const { toNull, fromNull } = nullTextEditCase;
    // 原本有文字 → 編輯後為 null
    const { db, repo } = seed();
    stage(repo, toNull.batchId, [toNull.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual(toNull.revisions);

    // 原本是 null → 編輯後有文字
    const other = setup();
    stage(other.repo, fromNull.seed.batchId, [fromNull.seed.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    stage(other.repo, fromNull.edited.batchId, [fromNull.edited.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(other.db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual(fromNull.revisions);
  });

  it('〔補強〕只有投影結果不同（文字與 raw.native 不變）：reason=reproject', () => {
    const { db, repo, original } = seed();
    const c = reprojectCase;
    db.prepare('UPDATE messages SET content = ?, content_rule_version = ? WHERE message_id = ?')
      .run(c.staleContent, c.staleRuleVersion, EM_MESSAGE_1);
    stage(repo, c.batchId, [original], EM_CURSOR_1, EM_CURSOR_1);
    expect(message(db, EM_MESSAGE_1)).toMatchObject(c.row);
    const revisions = db.prepare('SELECT text_content, content, reason FROM message_revisions').all() as Row[];
    expect(revisions).toMatchObject(c.revisions);
    expect(JSON.parse(String(revisions[0]?.content))).toEqual(c.staleContentParsed);
  });

  it('收回：content.type=unsent，text_content 保留，raw.recall.original 只寫一次，recalled_at 由 trigger 設定', () => {
    const { db, repo, original } = seed();
    const c = recallCase;
    expect(message(db, EM_MESSAGE_1)?.recalled_at).toBeNull();
    stage(repo, c.recalled.batchId, [c.recalled.observation], EM_CURSOR_1, EM_CURSOR_1);

    const row = message(db, EM_MESSAGE_1);
    expect(JSON.parse(String(row?.content))).toEqual(c.unsentContent);
    expect(row?.text_content).toBe(c.keptText);
    expect(typeof row?.recalled_at).toBe(c.recalledAtType);
    const raw = rawOf(row);
    const recall = raw.recall as { original: unknown; recalledAt: string };
    expect(recall.original).toEqual(original.nativePayload);
    expect(Number.isFinite(Date.parse(recall.recalledAt))).toBe(EXPECTED_TIMESTAMP_PARSEABLE);
    expect(raw.native).toEqual(c.recalled.observation.nativePayload);
    // 〔補強〕收回前的版本也寫入 revision，reason=recall。
    const recallRevision = db.prepare('SELECT text_content, raw, reason FROM message_revisions').all() as Row[];
    expect(recallRevision).toHaveLength(c.revisionCount);
    expect(recallRevision[0]).toMatchObject(c.revision);
    expect(rawOf(recallRevision[0]).native).toEqual(original.nativePayload);

    // 再收到一份不同的收回列：raw.recall 與 recalled_at 都不變。
    stage(repo, c.recalledAgain.batchId, [c.recalledAgain.observation], EM_CURSOR_1, EM_CURSOR_1);
    const after = message(db, EM_MESSAGE_1);
    expect(rawOf(after).recall).toEqual(recall);
    expect(after?.recalled_at).toBe(row?.recalled_at);
    expect(after?.text_content).toBe(c.keptText);
    expect(rawOf(after).native).toEqual(c.recalledAgain.observation.nativePayload);
    // 第二份收回列換掉 raw.native，被換掉的那份也保存下來（S2），reason=content_change。
    expect(db.prepare('SELECT reason FROM message_revisions ORDER BY revised_at, reason').all().map((r) => (r as Row).reason).sort())
      .toEqual(c.reasons);
  });
});

describe('stageAndProjectBatch：conflict', () => {
  it('同一個 observation id、digest 改變且沒有 native identity：寫入 conflict，訊息不變', () => {
    const { db, repo } = setup();
    const c = conflictCase;
    stage(repo, c.seed.batchId, [c.seed.observation], EM_NO_CHECKPOINT,c.seed.cursor);
    const before = db.prepare('SELECT message_id, text_content FROM messages').all() as Row[];
    expect(before).toHaveLength(c.messageCount);
    expect(String(before[0]?.message_id)).toMatch(c.messageIdPattern);

    const result = stage(repo, c.changed.batchId, [c.changed.observation], c.seed.cursor, c.seed.cursor);
    expect(result).toMatchObject(c.result);
    expect(db.prepare('SELECT message_id, text_content FROM messages').all()).toEqual(before);
    const conflicts = db.prepare('SELECT observation_id, batch_id, conflict_reason, normalized_payload FROM external_source_conflicts').all() as Row[];
    expect(conflicts).toHaveLength(c.conflictCount);
    expect(conflicts[0]).toMatchObject(c.conflict);
    expect(JSON.parse(String(conflicts[0]?.normalized_payload))).toMatchObject(c.conflictPayload);
    expect(db.prepare('SELECT status FROM external_source_observations').all()).toEqual(c.observationStatuses);
  });
});

describe('tail repair', () => {
  function seedTwo() {
    const ctx = setup();
    stage(ctx.repo, tailSeed.batchId, [tailSeed.a, tailSeed.b], EM_NO_CHECKPOINT,tailSeed.cursor);
    return { ...ctx, a: tailSeed.a };
  }

  it('已投影的訊息被改動時，tail repair 依官方資料修回，checkpoint 只換 tail marker', () => {
    const { db, repo, a } = seedTwo();
    const c = tailTamperCase;
    db.prepare('UPDATE messages SET text_content = ? WHERE message_id = ?').run(c.tamperedText, EM_MESSAGE_1);
    const result = stage(repo, c.batchId, [a], c.expected, c.next, EM_TAIL);
    expect(result).toMatchObject(c.result);
    expect(message(db, EM_MESSAGE_1)?.text_content).toBe(c.restoredText);
    expect(JSON.parse(String((db.prepare('SELECT cursor FROM external_source_checkpoints').get() as Row).cursor))).toEqual(c.checkpoint);
  });

  it('provenance 指向別的訊息：記成 CANONICAL_ARCHIVE_MISMATCH', () => {
    const { db, repo, a } = seedTwo();
    const c = tailProvenanceMismatchCase;
    db.prepare('UPDATE message_source_provenance SET message_id = ? WHERE observation_id = ?').run(EM_MESSAGE_2, a.observationId);
    const result = stage(repo, c.batchId, [a], c.cursor, c.cursor, EM_TAIL);
    expect(result).toMatchObject(c.result);
    expect(db.prepare('SELECT observation_id, conflict_reason FROM external_source_conflicts').all()).toEqual(c.conflicts);
  });

  it('tail repair 需要既有 checkpoint', () => {
    const { repo } = setup();
    expect(() => stage(repo, tailNoCheckpointCase.batchId, EM_NO_OBSERVATIONS,EM_NO_CHECKPOINT,tailNoCheckpointCase.cursor, EM_TAIL))
      .toThrow(EM_ERRORS.tailNeedsCheckpoint);
  });

  it('commitDirectPoll 的 tail：訊息被改動或缺 provenance 時重新投影並計入 tailRepaired', () => {
    const { db, repo } = setup();
    const c = directPollTailCase;
    const a = c.observation;
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: EM_NO_CHECKPOINT, batchId: c.batchIds[0],
      cursor: c.cursor, forwardObservations: [a], tailObservations: EM_NO_OBSERVATIONS});
    const clean = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: c.cursor,
      batchId: c.batchIds[1], cursor: c.cursor, forwardObservations: EM_NO_OBSERVATIONS, tailObservations: [a] });
    expect(clean).toMatchObject(c.clean);
    expect(count(db, 'external_source_batches')).toBe(c.batchCountAfterClean);

    db.prepare('UPDATE messages SET text_content = ? WHERE message_id = ?').run(c.tamperedText, EM_MESSAGE_1);
    db.prepare('DELETE FROM message_source_provenance').run();
    const repaired = repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: c.cursor,
      batchId: c.batchIds[2], cursor: c.cursor, forwardObservations: EM_NO_OBSERVATIONS, tailObservations: [a] });
    expect(repaired).toMatchObject(c.repaired);
    expect(message(db, EM_MESSAGE_1)?.text_content).toBe(c.restoredText);
    expect(count(db, 'message_source_provenance')).toBe(c.provenanceCount);
  });
});

describe('commitDirectPoll', () => {
  const poll = (repo: ExternalMonitorRepository, batchId: string, expected: Record<string, unknown> | null, next: Record<string, unknown>,
    forward: ExternalObservation[], extra: Partial<Parameters<ExternalMonitorRepository['commitDirectPoll']>[0]> = {}) =>
    repo.commitDirectPoll({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION, expectedCheckpoint: expected, batchId, cursor: next,
      forwardObservations: forward, tailObservations: EM_NO_OBSERVATIONS, ...extra });

  it('forward：新增訊息、推進 cursor；replay 回傳 replayed 且不帶 changedMessages', () => {
    const { db, repo } = setup();
    const c = pollForwardCase;
    const first = poll(repo, c.batchId, EM_NO_CHECKPOINT,c.cursor, [c.observation]);
    expect(first).toMatchObject(c.first);
    expect(poll(repo, c.batchId, EM_NO_CHECKPOINT,c.cursor, [c.observation])).toMatchObject(c.replay);
    expect([count(db, 'messages'), count(db, 'external_source_batches')]).toEqual(c.counts);
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: EM_GENERATION })).toEqual(c.fence);
  });

  it('forward 編輯（有 marker）寫 revision；同一份舊版本不會重複', () => {
    const { db, repo } = setup();
    const c = pollEditCase;
    poll(repo, c.original.batchId, EM_NO_CHECKPOINT,c.cursor, [c.original.observation]);
    poll(repo, c.edited.batchId, c.cursor, c.cursor, [c.edited.observation]);
    expect(db.prepare('SELECT text_content, reason FROM message_revisions').all()).toEqual(c.revisions);
    expect(message(db, EM_MESSAGE_1)?.text_content).toBe(c.text);
  });

  it('來源刪除與恢復：tailWindow 缺少的訊息標記 raw.sourceDeleted，重新出現時移除', () => {
    const { db, repo } = setup();
    const c = sourceDeleteCase;
    const { a, b } = c;
    poll(repo, c.batchIds[0], EM_NO_CHECKPOINT,c.cursor, [a, b]);

    const deleted = poll(repo, c.batchIds[1], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ tailObservations: [b], tailWindow: c.deleteWindow });
    expect(deleted.changedMessages).toEqual(c.changedMessages);
    const marked = rawOf(message(db, EM_MESSAGE_1));
    expect(Number.isFinite(Date.parse((marked.sourceDeleted as { detectedAt: string }).detectedAt))).toBe(EXPECTED_TIMESTAMP_PARSEABLE);
    // 刪除只做標記：原文與 raw.native 都還在。
    expect(message(db, EM_MESSAGE_1)?.text_content).toBe(c.keptText);
    expect(marked.native).toEqual(a.nativePayload);
    expect(rawOf(message(db, EM_MESSAGE_2)).sourceDeleted).toBeUndefined();
    expect(count(db, 'messages')).toBe(c.messageCount);

    const restored = poll(repo, c.batchIds[2], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ tailObservations: [a, b], tailWindow: c.restoreWindow });
    expect(restored.changedMessages).toEqual(c.changedMessages);
    expect(rawOf(message(db, EM_MESSAGE_1)).sourceDeleted).toBeUndefined();
    expect(rawOf(message(db, EM_MESSAGE_1)).native).toEqual(a.nativePayload);
  });

  it('來源刪除每輪最多標 50 則，從最新的開始；window 下界之前的訊息不判定', () => {
    const { db, repo } = setup();
    const c = sourceDeleteLimitCase;
    poll(repo, c.batchIds[0], EM_NO_CHECKPOINT,c.cursor, c.observations);
    const result = poll(repo, c.batchIds[1], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ tailWindow: c.window });
    expect(result.changedMessages).toHaveLength(c.changedCount);
    const marked = (db.prepare(`SELECT message_id FROM messages WHERE json_type(raw, '$.sourceDeleted') IS NOT NULL ORDER BY occurred_at`)
      .all() as Row[]).map((row) => row.message_id);
    expect(marked).toEqual(c.markedIds);
  });

  it('presence window：缺少的訊息標記 raw.sourceDeleted，重新出現時移除；別的聊天室的 window 不影響', () => {
    const { db, repo } = setup();
    const c = presenceDeleteCase;
    poll(repo, c.batchIds[0], EM_NO_CHECKPOINT, c.cursor, [c.a, c.b]);
    const other = poll(repo, c.batchIds[1], c.cursor, c.cursor, EM_NO_OBSERVATIONS, { tailWindow: c.tailWindow, presenceWindows: c.otherChatWindows });
    expect(other.changedMessages).toEqual(c.noChanges);
    const deleted = poll(repo, c.batchIds[2], c.cursor, c.cursor, EM_NO_OBSERVATIONS, { tailWindow: c.tailWindow, presenceWindows: c.deleteWindows });
    expect(deleted.changedMessages).toEqual(c.changedMessages);
    expect(rawOf(message(db, EM_MESSAGE_2)).sourceDeleted).toBeUndefined();
    const restored = poll(repo, 'poll-4', c.cursor, c.cursor, EM_NO_OBSERVATIONS, { tailWindow: c.tailWindow, presenceWindows: c.restoreWindows });
    expect(restored.changedMessages).toEqual(c.changedMessages);
    expect(rawOf(message(db, EM_MESSAGE_1)).sourceDeleted).toBeUndefined();
  });

  it('presence window 缺超過 20 則：不標記，只回報 presenceGuardedMissing', () => {
    const { db, repo } = setup();
    const c = presenceGuardCase;
    poll(repo, c.batchIds[0], EM_NO_CHECKPOINT, c.cursor, c.observations);
    const result = poll(repo, c.batchIds[1], c.cursor, c.cursor, EM_NO_OBSERVATIONS, { tailWindow: c.tailWindow, presenceWindows: c.presenceWindows });
    const marked = (db.prepare(`SELECT message_id FROM messages WHERE json_type(raw, '$.sourceDeleted') IS NOT NULL`).all() as Row[]).map((row) => row.message_id);
    expect({ changedMessages: result.changedMessages, presenceGuardedMissing: result.presenceGuardedMissing, marked }).toEqual(c.expected);
  });

  it('unreadCounts：列出的聊天室覆蓋未讀數，其他聊天室設為 0', () => {
    const { db, repo } = setup();
    const c = unreadCase;
    poll(repo, c.batchIds[0], EM_NO_CHECKPOINT,c.cursor, c.observations);
    const first = poll(repo, c.batchIds[1], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ unreadCounts: c.first });
    expect(first.unreadChanged).toBe(c.firstChanged);
    const second = poll(repo, c.batchIds[2], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ unreadCounts: c.second });
    expect(second.unreadChanged).toBe(c.secondChanged);
    expect(db.prepare('SELECT chat_id, unread_count FROM conversations ORDER BY chat_id').all()).toEqual(c.rows);
    expect(() => poll(repo, c.batchIds[3], c.cursor, c.cursor, EM_NO_OBSERVATIONS,{ unreadCounts: c.invalid })).toThrow(EM_ERRORS.invalidUnread);
  });
});

describe('附件、提及、社群成員名稱', () => {
  it('附件 metadata 寫入 attachments（queued），重送時補上缺的欄位', () => {
    const { db, repo } = setup();
    const c = attachmentCase;
    stage(repo, c.first.batchId, [c.first.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    expect(db.prepare('SELECT external_attachment_id, chat_type, chat_id, message_id, kind, name, mime_type, size_bytes, status, error FROM attachments').all())
      .toEqual(c.rows);
    expect(message(db, EM_MESSAGE_1)).toMatchObject(c.row);

    stage(repo, c.more.batchId, [c.more.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(db.prepare('SELECT name, size_bytes FROM attachments').all()).toEqual(c.updatedRows);
  });

  it('提及範圍寫入 mention_ranges／mention_ids', () => {
    const { db, repo } = setup();
    const c = mentionCase;
    stage(repo, c.batchId, [c.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    const row = message(db, EM_MESSAGE_1);
    expect(JSON.parse(String(row?.mention_ranges))).toEqual(c.ranges);
    expect(JSON.parse(String(row?.mention_ids))).toEqual(c.ids);
  });

  it('社群訊息的寄件者名稱寫入 conversation_members，已知名稱不被空值蓋掉', () => {
    const { db, repo } = setup();
    const c = communityMemberCase;
    stage(repo, c.named.batchId, [c.named.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    stage(repo, c.unnamed.batchId, [c.unnamed.observation], EM_CURSOR_1, EM_CURSOR_2);
    expect(db.prepare('SELECT chat_type, chat_id, member_id, display_name FROM conversation_members').all()).toEqual(c.members);
  });

  it('聊天室標題與 native metadata 只在提供且不同時更新', () => {
    const { db, repo } = setup();
    const c = conversationMetadataCase;
    stage(repo, c.first.batchId, [c.first.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    stage(repo, c.second.batchId, [c.second.observation], EM_CURSOR_1, EM_CURSOR_2);
    const row = db.prepare('SELECT title, native_metadata FROM conversations').get() as Row;
    expect(row.title).toBe(c.title);
    expect(JSON.parse(String(row.native_metadata))).toEqual(c.nativeMetadata);
  });

  it('plain 信封取代同一列的 dpapi 信封', () => {
    const { db, repo } = setup();
    const c = dpapiReplaceCase;
    stage(repo, c.protectedRow.batchId, [c.protectedRow.observation], EM_NO_CHECKPOINT,EM_CURSOR_1);
    expect((rawOf(message(db, EM_MESSAGE_1)).native as { encoding: string }).encoding).toBe(c.protectedEncoding);
    stage(repo, c.plain.batchId, [c.plain.observation], EM_CURSOR_1, EM_CURSOR_1);
    expect(rawOf(message(db, EM_MESSAGE_1)).native).toEqual(c.plain.observation.nativePayload);
  });
});
