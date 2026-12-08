import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { ExternalMonitorRepository } from '../../src/main/db/repositories/external-monitor.ts';
import { directPollInput } from '../../src/main/bridge/monitor.ts';
import { toExternalObservation } from '../../src/main/bridge/normalize.ts';
import type { DirectMonitorPage } from '../../src/main/bridge/protocol.ts';
import { FAKE_BASE_TIME, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SOURCE_ID, fakeImportRow, fakeMessageId } from '../fixtures/external-monitor.ts';

const cursor = (n: number) => ({ createdTime: String(FAKE_BASE_TIME + n * 1000), id: fakeMessageId(n) });
const page = (extra: Partial<DirectMonitorPage>): DirectMonitorPage =>
  ({ pageNumber: 1, batchDigest: 'b'.repeat(64), rows: [], tailRows: [], lastCursor: null, hasMore: false, ...extra });
const base = { sourceId: FAKE_SOURCE_ID, generation: 1, batchId: 'direct-fake-1' };

describe('directPollInput：DirectMonitorPage → commitDirectPoll 輸入', () => {
  it('有 forward rows：cursor 用 page.lastCursor；rows／tailRows 轉成 observation', () => {
    const rows = [fakeImportRow(2, 'fake two')];
    const tailRows = [fakeImportRow(1, 'fake one')];
    expect(directPollInput({ ...base, expectedCheckpoint: cursor(1), checkpoint: cursor(1),
      page: page({ rows, tailRows, lastCursor: cursor(2), hasMore: true }) })).toEqual({
      ...base, expectedCheckpoint: cursor(1), cursor: cursor(2),
      forwardObservations: rows.map(toExternalObservation), tailObservations: tailRows.map(toExternalObservation),
    });
  });

  it('沒有 forward rows：cursor 沿用目前 checkpoint；空 checkpoint 變成 {}', () => {
    expect(directPollInput({ ...base, expectedCheckpoint: cursor(3), checkpoint: { ...cursor(3), extra: 'x' }, page: page({}) }).cursor)
      .toEqual(cursor(3));
    expect(directPollInput({ ...base, expectedCheckpoint: {}, checkpoint: {}, page: page({}) }).cursor).toEqual({});
  });

  it('tailWindow 去掉 complete、ids 複製；unreadCounts 原樣轉成 entries', () => {
    const tailWindow = { upper: cursor(2), lower: null, complete: true as const, ids: [fakeMessageId(1), fakeMessageId(2)] };
    const unreadCounts = { entries: [[FAKE_GROUP_CHAT, 3], [FAKE_DIRECT_CHAT, 1]] as const };
    const poll = directPollInput({ ...base, expectedCheckpoint: cursor(2), checkpoint: cursor(2), page: page({ tailWindow, unreadCounts }) });
    expect(poll.tailWindow).toEqual({ upper: cursor(2), lower: null, ids: [fakeMessageId(1), fakeMessageId(2)] });
    expect(poll.unreadCounts).toEqual({ entries: [[FAKE_GROUP_CHAT, 3], [FAKE_DIRECT_CHAT, 1]] });
    expect(directPollInput({ ...base, expectedCheckpoint: cursor(2), checkpoint: cursor(2), page: page({}) }))
      .not.toHaveProperty('unreadCounts');
  });
});

describe('ImportRow → SQLite（in-memory DB round trip）', () => {
  function setup() {
    const db = openDatabase(':memory:');
    migrate(db);
    return { db, repo: new ExternalMonitorRepository(db) };
  }

  it('directPollInput 的結果交給 commitDirectPoll：訊息、mention、cursor、未讀數一起寫入', () => {
    const { db, repo } = setup();
    const ranges = [{ start: 0, end: 2, userId: 'ufake-target' }];
    const rows = [fakeImportRow(1, '@x fake', { mentionRanges: ranges })];
    const poll = directPollInput({ ...base, expectedCheckpoint: null, checkpoint: {},
      page: page({ rows, lastCursor: cursor(1), unreadCounts: { entries: [[FAKE_GROUP_CHAT, 4]] } }) });
    expect(repo.commitDirectPoll(poll)).toMatchObject({ projected: 1, replayed: false, unreadChanged: 1,
      changedMessages: [{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }] });

    const message = db.prepare('SELECT text_content, mention_ranges, mention_ids FROM messages WHERE message_id = ?').get(fakeMessageId(1));
    expect(message).toEqual({ text_content: '@x fake', mention_ranges: JSON.stringify(ranges), mention_ids: JSON.stringify(['ufake-target']) });
    expect(repo.readBatchFence({ sourceId: FAKE_SOURCE_ID, generation: 1 }).expectedCheckpoint).toEqual(cursor(1));
    expect(db.prepare('SELECT unread_count FROM conversations WHERE chat_id = ?').get(FAKE_GROUP_CHAT)).toEqual({ unread_count: 4n });
  });
});
