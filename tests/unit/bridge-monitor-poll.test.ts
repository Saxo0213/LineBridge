import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { ExternalMonitorRepository } from '../../src/main/db/repositories/external-monitor.ts';
import { directPollInput } from '../../src/main/bridge/monitor.ts';
import { toExternalObservation } from '../../src/main/bridge/normalize.ts';
import {
  FAKE_CHECKPOINT_EXTRA, FAKE_FORWARD_ROWS, FAKE_MENTION_ROWS, FAKE_POLL_BASE, FAKE_POLL_TAIL_WINDOW, FAKE_POLL_TAIL_WINDOW_RESULT,
  FAKE_POLL_UNREAD_COUNTS, FAKE_POLL_UNREAD_COUNTS_RESULT, FAKE_ROUND_TRIP_CHAT_ID, FAKE_ROUND_TRIP_COMMIT_RESULT, FAKE_ROUND_TRIP_MESSAGE_ID,
  FAKE_ROUND_TRIP_MESSAGE_ROW, FAKE_ROUND_TRIP_UNREAD, FAKE_ROUND_TRIP_UNREAD_ROW, FAKE_TAIL_ROWS, fakeMonitorPage as page,
  fakePollCursor as cursor,
} from '../fixtures/bridge-monitor-poll-data.ts';

const base = FAKE_POLL_BASE;

describe('directPollInput：DirectMonitorPage → commitDirectPoll 輸入', () => {
  it('有 forward rows：cursor 用 page.lastCursor；rows／tailRows 轉成 observation', () => {
    expect(directPollInput({ ...base, expectedCheckpoint: cursor(1), checkpoint: cursor(1),
      page: page({ rows: FAKE_FORWARD_ROWS, tailRows: FAKE_TAIL_ROWS, lastCursor: cursor(2), hasMore: true }) })).toEqual({
      ...base, expectedCheckpoint: cursor(1), cursor: cursor(2),
      forwardObservations: FAKE_FORWARD_ROWS.map(toExternalObservation), tailObservations: FAKE_TAIL_ROWS.map(toExternalObservation),
    });
  });

  it('沒有 forward rows：cursor 沿用目前 checkpoint；空 checkpoint 變成 {}', () => {
    expect(directPollInput({ ...base, expectedCheckpoint: cursor(3), checkpoint: { ...cursor(3), ...FAKE_CHECKPOINT_EXTRA }, page: page({}) }).cursor)
      .toEqual(cursor(3));
    expect(directPollInput({ ...base, expectedCheckpoint: {}, checkpoint: {}, page: page({}) }).cursor).toEqual({});
  });

  it('tailWindow 去掉 complete、ids 複製；unreadCounts 原樣轉成 entries', () => {
    const poll = directPollInput({ ...base, expectedCheckpoint: cursor(2), checkpoint: cursor(2),
      page: page({ tailWindow: FAKE_POLL_TAIL_WINDOW, unreadCounts: FAKE_POLL_UNREAD_COUNTS }) });
    expect(poll.tailWindow).toEqual(FAKE_POLL_TAIL_WINDOW_RESULT);
    expect(poll.unreadCounts).toEqual(FAKE_POLL_UNREAD_COUNTS_RESULT);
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
    const poll = directPollInput({ ...base, expectedCheckpoint: null, checkpoint: {},
      page: page({ rows: FAKE_MENTION_ROWS, lastCursor: cursor(1), unreadCounts: FAKE_ROUND_TRIP_UNREAD }) });
    expect(repo.commitDirectPoll(poll)).toMatchObject(FAKE_ROUND_TRIP_COMMIT_RESULT);

    const message = db.prepare('SELECT text_content, mention_ranges, mention_ids FROM messages WHERE message_id = ?').get(FAKE_ROUND_TRIP_MESSAGE_ID);
    expect(message).toEqual(FAKE_ROUND_TRIP_MESSAGE_ROW);
    expect(repo.readBatchFence({ sourceId: base.sourceId, generation: base.generation }).expectedCheckpoint).toEqual(cursor(1));
    expect(db.prepare('SELECT unread_count FROM conversations WHERE chat_id = ?').get(FAKE_ROUND_TRIP_CHAT_ID)).toEqual(FAKE_ROUND_TRIP_UNREAD_ROW);
  });
});
