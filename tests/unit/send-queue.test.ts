// T5.3 送出佇列、紀錄元件、send_log repository：給定輸入資料，斷言輸出資料。
// 佇列的等待用注入的 delay（立即結束），不用假計時器；只斷言每一項的結果與純函式的回傳值（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { SendLogRepository } from '../../src/main/db/repositories/send-log.ts';
import {
  approvalLogState,
  createSendLogger,
  createSendQueue,
  intervalMs,
  nextIncreasing,
  waitBeforeNext,
  type QueueSendResult,
} from '../../src/main/system/index.ts';
import { FAKE_DIRECT } from '../fixtures/permissions.ts';

const CONFIG = { minIntervalMs: 1000, maxIntervalMs: 5000, skipAfterFailure: true };
const immediate = { delay: () => Promise.resolve(), random: () => 0.5, now: () => 1_000_000 };

/** 每一項的結果由 items 本身決定（item 就是結果，或 'throw'）。 */
const sendAs = (item: QueueSendResult | 'throw'): Promise<QueueSendResult> =>
  item === 'throw' ? Promise.reject(new Error('fake')) : Promise.resolve(item);

describe('send queue', () => {
  it('returns each result in order when every item is sent', async () => {
    const queue = createSendQueue(CONFIG, immediate);
    expect(await queue.run(['sent', 'sent', 'sent'] as const, sendAs)).toEqual(['sent', 'sent', 'sent']);
  });

  it('marks the rest of the batch skipped after failed or unknown, and does not retry', async () => {
    const queue = createSendQueue(CONFIG, immediate);
    expect(await queue.run(['sent', 'failed', 'sent', 'sent'] as const, sendAs)).toEqual(['sent', 'failed', 'skipped', 'skipped']);
    expect(await queue.run(['unknown', 'sent'] as const, sendAs)).toEqual(['unknown', 'skipped']);
  });

  it('treats a send that throws as unknown', async () => {
    const queue = createSendQueue(CONFIG, immediate);
    expect(await queue.run(['sent', 'throw', 'sent'] as const, sendAs)).toEqual(['sent', 'unknown', 'skipped']);
  });

  it('keeps going after a failure when the batch strategy is off', async () => {
    const queue = createSendQueue({ ...CONFIG, skipAfterFailure: false }, immediate);
    expect(await queue.run(['failed', 'sent', 'unknown', 'sent'] as const, sendAs)).toEqual(['failed', 'sent', 'unknown', 'sent']);
  });

  it('a later batch is not affected by a failure in an earlier one', async () => {
    const queue = createSendQueue(CONFIG, immediate);
    const [first, second] = await Promise.all([
      queue.run(['failed', 'sent'] as const, sendAs),
      queue.run(['sent', 'sent'] as const, sendAs),
    ]);
    expect(first).toEqual(['failed', 'skipped']);
    expect(second).toEqual(['sent', 'sent']);
  });

  it('marks every item skipped when the batch is cancelled before it starts', async () => {
    const controller = new AbortController();
    controller.abort();
    const queue = createSendQueue(CONFIG, immediate);
    expect(await queue.run(['sent', 'sent'] as const, sendAs, controller.signal)).toEqual(['skipped', 'skipped']);
  });

  it('refuses an interval range that is reversed', () => {
    expect(() => createSendQueue({ ...CONFIG, minIntervalMs: 6000 }, immediate)).toThrow('send_queue_invalid_config');
  });
});

describe('send queue interval', () => {
  it('maps the random value onto the whole range, both ends included', () => {
    expect(intervalMs(0, CONFIG)).toBe(1000);
    expect(intervalMs(0.5, CONFIG)).toBe(3000);
    expect(intervalMs(0.99999999, CONFIG)).toBe(5000);
    expect(intervalMs(0.7, { minIntervalMs: 2000, maxIntervalMs: 2000 })).toBe(2000);
  });

  it('waits only for what is left of the interval since the last send ended', () => {
    expect(waitBeforeNext(0, 3000, 50_000)).toBe(0);
    expect(waitBeforeNext(50_000, 3000, 51_000)).toBe(2000);
    expect(waitBeforeNext(50_000, 3000, 60_000)).toBe(0);
  });
});

describe('send log state for an approval outcome', () => {
  it('writes nothing for approved, and rejected, expired, cancelled or a store failure with its code', () => {
    expect(approvalLogState('approved')).toBeNull();
    expect(approvalLogState('rejected', 'approval_rejected')).toEqual({ state: 'rejected', error: 'approval_rejected' });
    expect(approvalLogState('expired', 'approval_expired')).toEqual({ state: 'expired', error: 'approval_expired' });
    expect(approvalLogState('cancelled')).toEqual({ state: 'expired', error: 'approval_cancelled' });
    expect(approvalLogState('error')).toEqual({ state: 'failed', error: 'approval_store_failed' });
  });
});

describe('send log', () => {
  function setup() {
    const db = openDatabase(':memory:');
    migrate(db);
    return { db, repository: new SendLogRepository(db) };
  }

  it('appends one row per state of an item, linked by the same requested time', () => {
    const { repository } = setup();
    const logger = createSendLogger(repository, () => 1_700_000_000_000);
    const requestedAt = logger.nextRequestedAt();
    const item = { chatType: FAKE_DIRECT.chatType, chatId: FAKE_DIRECT.chatId, text: 'Fake text', requestedAt };
    expect(logger.record({ ...item, state: 'queued' }).ok).toBe(true);
    expect(logger.record({ ...item, state: 'sent' }).ok).toBe(true);
    const rows = repository.listRecent(10);
    expect(rows.map((row) => ({ ...row, id: 0 }))).toEqual([
      { ...item, id: 0, state: 'sent', messageId: null, error: null },
      { ...item, id: 0, state: 'queued', messageId: null, error: null },
    ]);
    const ids = rows.map((row) => row.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
  });

  it('gives strictly increasing requested times, even within the same millisecond', () => {
    expect(nextIncreasing(100, 0)).toBe(100);
    expect(nextIncreasing(100, 100)).toBe(101);
    expect(nextIncreasing(99, 101)).toBe(102);
    const logger = createSendLogger({ append: () => 1 }, () => 5);
    expect([logger.nextRequestedAt(), logger.nextRequestedAt(), logger.nextRequestedAt()]).toEqual([5, 6, 7]);
  });

  it('keeps the table append-only and stores the error code', () => {
    const { db, repository } = setup();
    repository.append({ chatType: 'direct', chatId: 'c1', text: null, requestedAt: 1, state: 'skipped', error: 'send_queue_skipped' });
    expect(() => db.prepare("UPDATE send_log SET state = 'sent'").run()).toThrow(/append-only/);
    expect(() => db.prepare('DELETE FROM send_log').run()).toThrow(/append-only/);
    expect(repository.listRecent(10).map((row) => [row.state, row.error])).toEqual([['skipped', 'send_queue_skipped']]);
  });

  it('rejects an unknown state, and reports a write failure as a code', () => {
    const { repository } = setup();
    expect(() => repository.append({ chatType: 'direct', chatId: 'c1', text: null, requestedAt: 1, state: 'done' as never })).toThrow('send_log_invalid_state');
    const entry = { chatType: 'direct', chatId: 'c1', text: null, requestedAt: 1, state: 'queued' as const };
    // 下層的代碼保留在 cause；自由文字（可能含內容）不帶出。
    expect(createSendLogger(repository).record({ ...entry, state: 'done' as never })).toEqual({ ok: false, code: 'send_log_write_failed', cause: 'send_log_invalid_state' });
    const sqliteError = Object.assign(new Error('SQLITE_FULL: database or disk is full'), { code: 'ERR_SQLITE_ERROR' });
    expect(createSendLogger({ append: () => { throw sqliteError; } }).record(entry)).toEqual({ ok: false, code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR' });
    expect(createSendLogger({ append: () => { throw new Error('disk full'); } }).record(entry)).toEqual({ ok: false, code: 'send_log_write_failed' });
  });
});
