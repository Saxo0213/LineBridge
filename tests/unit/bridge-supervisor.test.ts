// T2.5 supervisor：只測資料輸入輸出（退避間隔、失敗代碼的分類）。計時器不測（ASTRA_REVIEW §2.5）。
// onStatus 發布的狀態是 supervisor 的輸出資料，收下來與 fixture 比對。
import { describe, expect, it } from 'vitest';
import { classifyStartFailure, classifySyncFailure, failedStageCode, nextRetryDelay, startFailureCode, SyncSupervisor,
  type SyncStatus } from '../../src/main/bridge/supervisor.js';
import {
  FAKE_EMPTY_CLASSIFICATION, FAKE_FAILED_STAGE_CASES, FAKE_PROGRESS_RETRYABLE, FAKE_PROGRESS_SCHEMA_CHANGED, FAKE_PROGRESS_STOPPED,
  FAKE_RETRY_BACKOFF, FAKE_START_FAILURE_CODE_CASES, FAKE_START_NO_PROCESS, FAKE_START_NOT_RETRYABLE, FAKE_START_SCHEMA_CHANGED,
  FAKE_START_OK, FAKE_SUPERVISOR_BUSY, FAKE_SUPERVISOR_RETRY_MS, FAKE_SYNC_CLASSIFICATION as classification, FAKE_SYNC_EMPTY_LIST_CASE, FAKE_SYNC_RETRY_CASES,
  FAKE_SYNC_SCHEMA_CASES, FAKE_SYNC_STOP_CASES, FAKE_SYNC_WAITING_CASES,
} from '../fixtures/bridge-supervisor-data.ts';

describe('nextRetryDelay', () => {
  it('doubles the delay up to the limit', () => {
    const delays: number[] = [];
    let current = FAKE_RETRY_BACKOFF.initialMs;
    for (let i = 0; i < FAKE_RETRY_BACKOFF.steps; i += 1) { delays.push(current); current = nextRetryDelay(current, FAKE_RETRY_BACKOFF.maxMs); }
    expect(delays).toEqual(FAKE_RETRY_BACKOFF.delays);
  });
});

describe('classifySyncFailure', () => {
  it('retries a reader failure and reports waiting_for_line when official LINE is not running', () => {
    for (const [code, detail, expected] of FAKE_SYNC_WAITING_CASES) expect(classifySyncFailure(code, detail, classification)).toEqual(expected);
  });
  it('retries other transient codes', () => {
    for (const [code, detail, expected] of FAKE_SYNC_RETRY_CASES) expect(classifySyncFailure(code, detail, classification)).toEqual(expected);
  });
  it('stops on a schema change even for a transient code', () => {
    for (const [code, detail, expected] of FAKE_SYNC_SCHEMA_CASES) expect(classifySyncFailure(code, detail, classification)).toEqual(expected);
  });
  it('stops on codes that need the user', () => {
    for (const [code, detail, expected] of FAKE_SYNC_STOP_CASES) expect(classifySyncFailure(code, detail, classification)).toEqual(expected);
  });
  it('uses the lists it is given', () => {
    const [code, detail, expected] = FAKE_SYNC_EMPTY_LIST_CASE;
    expect(classifySyncFailure(code, detail, FAKE_EMPTY_CLASSIFICATION)).toEqual(expected);
  });
});

describe('classifyStartFailure', () => {
  it('waits for official LINE when the identity read finds no process', () => {
    expect(classifyStartFailure(FAKE_START_NO_PROCESS.result, classification)).toEqual(FAKE_START_NO_PROCESS.expected);
  });
  it('stops on a schema change', () => {
    expect(classifyStartFailure(FAKE_START_SCHEMA_CHANGED.result, classification)).toEqual(FAKE_START_SCHEMA_CHANGED.expected);
  });
  it('stops when the result is not retryable', () => {
    expect(classifyStartFailure(FAKE_START_NOT_RETRYABLE.result, classification)).toEqual(FAKE_START_NOT_RETRYABLE.expected);
  });
});

describe('failedStageCode', () => {
  it('keeps a code-shaped failed message and replaces free text', () => {
    for (const [message, expected] of FAKE_FAILED_STAGE_CASES) expect(failedStageCode(message)).toBe(expected);
  });
});

describe('SyncSupervisor failed stage', () => {
  // 只餵進度資料，看發布的狀態；這些情況都不排程重試，沒有計時器。
  function statusesAfter(progress: readonly { stage: string; message: string | null }[]): SyncStatus[] {
    const statuses: SyncStatus[] = [];
    const supervisor = new SyncSupervisor({ retryInitialMs: FAKE_SUPERVISOR_RETRY_MS, retryMaxMs: FAKE_SUPERVISOR_RETRY_MS, classification,
      start: () => Promise.resolve(FAKE_START_OK), resume: () => Promise.resolve(), busy: () => FAKE_SUPERVISOR_BUSY,
      onStatus: (status) => statuses.push(status) });
    for (const item of progress) supervisor.observeProgress(item);
    return statuses;
  }
  it('reports schema_changed when an import stops on an unsupported schema', () => {
    expect(statusesAfter(FAKE_PROGRESS_SCHEMA_CHANGED.progress)).toEqual(FAKE_PROGRESS_SCHEMA_CHANGED.statuses);
  });
  it('reports stopped with sync_import_failed for a failure without a code', () => {
    expect(statusesAfter(FAKE_PROGRESS_STOPPED.progress).at(-1)).toEqual(FAKE_PROGRESS_STOPPED.lastStatus);
  });
  it('leaves a retryable failure to the retry schedule', () => {
    expect(statusesAfter(FAKE_PROGRESS_RETRYABLE.progress)).toEqual(FAKE_PROGRESS_RETRYABLE.statuses);
  });
});

describe('startFailureCode', () => {
  it('keeps a code-shaped message and replaces free text with the result code', () => {
    for (const { result, expected } of FAKE_START_FAILURE_CODE_CASES) expect(startFailureCode(result)).toBe(expected);
  });
});
