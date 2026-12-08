// T5.3 送出佇列、紀錄元件、send_log repository：給定輸入資料，斷言輸出資料（假資料在 tests/fixtures/send-queue-data.ts）。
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
import {
  EXPECTED_APPEND_ONLY_ERROR, EXPECTED_FIXED_NOW_SEQUENCE, EXPECTED_INVALID_CONFIG_ERROR, EXPECTED_INVALID_STATE_ERROR,
  EXPECTED_INVALID_STATE_RESULT, EXPECTED_SKIPPED_ROWS, EXPECTED_SQLITE_RESULT, EXPECTED_UNCODED_RESULT, FAKE_ALL_SENT,
  FAKE_APPENDED_ID, FAKE_APPROVAL_LOG_CASES, FAKE_CANCELLED_BATCH, FAKE_NO_SKIP_QUEUE_CONFIG, FAKE_QUEUED_STATE, FAKE_SENT_STATE, FAKE_CLEAN_BATCH, FAKE_DELETE_SEND_LOG, FAKE_FAILING_BATCH, FAKE_FIXED_NOW,
  FAKE_INTERVAL_CASES, FAKE_LIST_LIMIT, FAKE_LOG_TARGET, FAKE_LOG_TEXT, FAKE_LOGGER_NOW, FAKE_NEXT_INCREASING_CASES, FAKE_NO_SKIP, FAKE_NOW,
  FAKE_QUEUE_CONFIG, FAKE_QUEUED_ENTRY, FAKE_RANDOM, FAKE_REVERSED_MIN_INTERVAL_MS, FAKE_SEND_ERROR_MESSAGE, FAKE_SKIP_AFTER_FAILED,
  FAKE_SKIP_AFTER_UNKNOWN, FAKE_SKIPPED_ENTRY, FAKE_THROW_IS_UNKNOWN, FAKE_THROW_ITEM, FAKE_UNKNOWN_STATE, FAKE_UPDATE_SEND_LOG,
  FAKE_WAIT_CASES, expectedQueuedThenSentRows, fakeSqliteError, fakeUncodedError, NORMALIZED_LOG_ROW_ID,
  EXPECTED_RECORD_OK,
} from '../fixtures/send-queue-data.ts';

const immediate = { delay: () => Promise.resolve(), random: () => FAKE_RANDOM, now: () => FAKE_NOW };

/** 每一項的結果由 items 本身決定（item 就是結果，或 'throw'）。 */
const sendAs = (item: QueueSendResult | typeof FAKE_THROW_ITEM): Promise<QueueSendResult> =>
  item === FAKE_THROW_ITEM ? Promise.reject(new Error(FAKE_SEND_ERROR_MESSAGE)) : Promise.resolve(item);

describe('send queue', () => {
  it('returns each result in order when every item is sent', async () => {
    const queue = createSendQueue(FAKE_QUEUE_CONFIG, immediate);
    expect(await queue.run(FAKE_ALL_SENT.items, sendAs)).toEqual(FAKE_ALL_SENT.expected);
  });

  it('marks the rest of the batch skipped after failed or unknown, and does not retry', async () => {
    const queue = createSendQueue(FAKE_QUEUE_CONFIG, immediate);
    expect(await queue.run(FAKE_SKIP_AFTER_FAILED.items, sendAs)).toEqual(FAKE_SKIP_AFTER_FAILED.expected);
    expect(await queue.run(FAKE_SKIP_AFTER_UNKNOWN.items, sendAs)).toEqual(FAKE_SKIP_AFTER_UNKNOWN.expected);
  });

  it('treats a send that throws as unknown', async () => {
    const queue = createSendQueue(FAKE_QUEUE_CONFIG, immediate);
    expect(await queue.run(FAKE_THROW_IS_UNKNOWN.items, sendAs)).toEqual(FAKE_THROW_IS_UNKNOWN.expected);
  });

  it('keeps going after a failure when the batch strategy is off', async () => {
    const queue = createSendQueue(FAKE_NO_SKIP_QUEUE_CONFIG, immediate);
    expect(await queue.run(FAKE_NO_SKIP.items, sendAs)).toEqual(FAKE_NO_SKIP.expected);
  });

  it('a later batch is not affected by a failure in an earlier one', async () => {
    const queue = createSendQueue(FAKE_QUEUE_CONFIG, immediate);
    const [first, second] = await Promise.all([
      queue.run(FAKE_FAILING_BATCH.items, sendAs),
      queue.run(FAKE_CLEAN_BATCH.items, sendAs),
    ]);
    expect(first).toEqual(FAKE_FAILING_BATCH.expected);
    expect(second).toEqual(FAKE_CLEAN_BATCH.expected);
  });

  it('marks every item skipped when the batch is cancelled before it starts', async () => {
    const controller = new AbortController();
    controller.abort();
    const queue = createSendQueue(FAKE_QUEUE_CONFIG, immediate);
    expect(await queue.run(FAKE_CANCELLED_BATCH.items, sendAs, controller.signal)).toEqual(FAKE_CANCELLED_BATCH.expected);
  });

  it('refuses an interval range that is reversed', () => {
    expect(() => createSendQueue({ ...FAKE_QUEUE_CONFIG, minIntervalMs: FAKE_REVERSED_MIN_INTERVAL_MS }, immediate)).toThrow(EXPECTED_INVALID_CONFIG_ERROR);
  });
});

describe('send queue interval', () => {
  it('maps the random value onto the whole range, both ends included', () => {
    for (const [random, config, expected] of FAKE_INTERVAL_CASES) expect(intervalMs(random, config)).toBe(expected);
  });

  it('waits only for what is left of the interval since the last send ended', () => {
    for (const [lastEnd, interval, now, expected] of FAKE_WAIT_CASES) expect(waitBeforeNext(lastEnd, interval, now)).toBe(expected);
  });
});

describe('send log state for an approval outcome', () => {
  it('writes nothing for approved, and rejected, expired, cancelled or a store failure with its code', () => {
    for (const [outcome, code, expected] of FAKE_APPROVAL_LOG_CASES) expect(approvalLogState(outcome, code)).toEqual(expected);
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
    const logger = createSendLogger(repository, () => FAKE_LOGGER_NOW);
    const requestedAt = logger.nextRequestedAt();
    const item = { ...FAKE_LOG_TARGET, text: FAKE_LOG_TEXT, requestedAt };
    expect(logger.record({ ...item, ...FAKE_QUEUED_STATE }).ok).toBe(EXPECTED_RECORD_OK);
    expect(logger.record({ ...item, ...FAKE_SENT_STATE }).ok).toBe(EXPECTED_RECORD_OK);
    const rows = repository.listRecent(FAKE_LIST_LIMIT);
    expect(rows.map((row) => ({ ...row, id: NORMALIZED_LOG_ROW_ID }))).toEqual(expectedQueuedThenSentRows(requestedAt));
    const ids = rows.map((row) => row.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
  });

  it('gives strictly increasing requested times, even within the same millisecond', () => {
    for (const [now, last, expected] of FAKE_NEXT_INCREASING_CASES) expect(nextIncreasing(now, last)).toBe(expected);
    const logger = createSendLogger({ append: () => FAKE_APPENDED_ID }, () => FAKE_FIXED_NOW);
    expect([logger.nextRequestedAt(), logger.nextRequestedAt(), logger.nextRequestedAt()]).toEqual(EXPECTED_FIXED_NOW_SEQUENCE);
  });

  it('keeps the table append-only and stores the error code', () => {
    const { db, repository } = setup();
    repository.append(FAKE_SKIPPED_ENTRY);
    expect(() => db.prepare(FAKE_UPDATE_SEND_LOG).run()).toThrow(EXPECTED_APPEND_ONLY_ERROR);
    expect(() => db.prepare(FAKE_DELETE_SEND_LOG).run()).toThrow(EXPECTED_APPEND_ONLY_ERROR);
    expect(repository.listRecent(FAKE_LIST_LIMIT).map((row) => [row.state, row.error])).toEqual(EXPECTED_SKIPPED_ROWS);
  });

  it('rejects an unknown state, and reports a write failure as a code', () => {
    const { repository } = setup();
    expect(() => repository.append({ ...FAKE_QUEUED_ENTRY, state: FAKE_UNKNOWN_STATE as never })).toThrow(EXPECTED_INVALID_STATE_ERROR);
    // 下層的代碼保留在 cause；自由文字（可能含內容）不帶出。
    expect(createSendLogger(repository).record({ ...FAKE_QUEUED_ENTRY, state: FAKE_UNKNOWN_STATE as never })).toEqual(EXPECTED_INVALID_STATE_RESULT);
    expect(createSendLogger({ append: () => { throw fakeSqliteError(); } }).record(FAKE_QUEUED_ENTRY)).toEqual(EXPECTED_SQLITE_RESULT);
    expect(createSendLogger({ append: () => { throw fakeUncodedError(); } }).record(FAKE_QUEUED_ENTRY)).toEqual(EXPECTED_UNCODED_RESULT);
  });
});
