// T2.5 supervisor：只測資料輸入輸出（退避間隔、失敗代碼的分類）。計時器不測（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { classifyStartFailure, classifySyncFailure, failedStageCode, nextRetryDelay, startFailureCode, SyncSupervisor,
  type SyncClassification, type SyncStatus } from '../../src/main/bridge/supervisor.js';

const classification: SyncClassification = {
  schemaChangedDetails: new Set(['source_schema_unsupported', 'snapshot_database_header_invalid', 'mid_or_schema_mismatch']),
  lineNotRunningDetails: new Set(['process_missing']),
};

describe('nextRetryDelay', () => {
  it('doubles the delay up to the limit', () => {
    const delays: number[] = [];
    let current = 30_000;
    for (let i = 0; i < 7; i += 1) { delays.push(current); current = nextRetryDelay(current, 600_000); }
    expect(delays).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
  });
});

describe('classifySyncFailure', () => {
  it('retries a reader failure and reports waiting_for_line when official LINE is not running', () => {
    expect(classifySyncFailure('external_monitor_reader_failed', 'process_missing', classification))
      .toEqual({ state: 'waiting_for_line', retry: true });
  });
  it('retries other transient codes', () => {
    expect(classifySyncFailure('external_monitor_reader_failed', 'snapshot_hot_journal', classification)).toEqual({ state: 'retrying', retry: true });
    expect(classifySyncFailure('external_monitor_database_failed', null, classification)).toEqual({ state: 'retrying', retry: true });
  });
  it('stops on a schema change even for a transient code', () => {
    expect(classifySyncFailure('external_monitor_reader_failed', 'source_schema_unsupported', classification))
      .toEqual({ state: 'schema_changed', retry: false });
    expect(classifySyncFailure('external_monitor_reader_startup_failed', 'mid_or_schema_mismatch', classification))
      .toEqual({ state: 'schema_changed', retry: false });
  });
  it('stops on codes that need the user', () => {
    expect(classifySyncFailure('external_monitor_source_changed', null, classification)).toEqual({ state: 'stopped', retry: false });
    expect(classifySyncFailure(null, null, classification)).toEqual({ state: 'stopped', retry: false });
  });
  it('uses the lists it is given', () => {
    const none: SyncClassification = { schemaChangedDetails: new Set(), lineNotRunningDetails: new Set() };
    expect(classifySyncFailure('external_monitor_reader_failed', 'process_missing', none)).toEqual({ state: 'retrying', retry: true });
  });
});

describe('classifyStartFailure', () => {
  it('waits for official LINE when the identity read finds no process', () => {
    expect(classifyStartFailure({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
      message: 'external_monitor_reader_startup_failed:reader_inventory:process_missing' }, classification))
      .toEqual({ state: 'waiting_for_line', retry: true });
  });
  it('stops on a schema change', () => {
    expect(classifyStartFailure({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
      message: 'snapshot_database_header_invalid' }, classification)).toEqual({ state: 'schema_changed', retry: false });
  });
  it('stops when the result is not retryable', () => {
    expect(classifyStartFailure({ ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
      message: 'LINE history import is not available in this build.' }, classification)).toEqual({ state: 'stopped', retry: false });
  });
});

describe('failedStageCode', () => {
  it('keeps a code-shaped failed message and replaces free text', () => {
    expect(failedStageCode('source_schema_unsupported')).toBe('source_schema_unsupported');
    expect(failedStageCode('external_monitor_reader_failed:process_missing')).toBe('external_monitor_reader_failed:process_missing');
    expect(failedStageCode('LINE import failed.')).toBe('sync_import_failed');
    expect(failedStageCode(null)).toBe('sync_import_failed');
  });
});

describe('SyncSupervisor failed stage', () => {
  // 只餵進度資料，看發布的狀態；這些情況都不排程重試，沒有計時器。
  function statusesAfter(progress: { stage: string; message: string | null }[]): SyncStatus[] {
    const statuses: SyncStatus[] = [];
    const supervisor = new SyncSupervisor({ retryInitialMs: 1, retryMaxMs: 1, classification,
      start: () => Promise.resolve({ ok: true }), resume: () => Promise.resolve(), busy: () => false,
      onStatus: (status) => statuses.push(status) });
    for (const item of progress) supervisor.observeProgress(item);
    return statuses;
  }
  it('reports schema_changed when an import stops on an unsupported schema', () => {
    expect(statusesAfter([{ stage: 'importing_history', message: null }, { stage: 'failed', message: 'source_schema_unsupported' }]))
      .toEqual([{ state: 'importing', code: null, retryInMs: null },
        { state: 'schema_changed', code: 'source_schema_unsupported', retryInMs: null }]);
  });
  it('reports stopped with sync_import_failed for a failure without a code', () => {
    expect(statusesAfter([{ stage: 'importing_history', message: null }, { stage: 'failed', message: 'LINE import failed.' }]).at(-1))
      .toEqual({ state: 'stopped', code: 'sync_import_failed', retryInMs: null });
  });
  it('leaves a retryable failure to the retry schedule', () => {
    expect(statusesAfter([{ stage: 'monitoring', message: null }, { stage: 'failed', message: 'external_monitor_database_failed' }]))
      .toEqual([{ state: 'monitoring', code: null, retryInMs: null }]);
  });
});

describe('startFailureCode', () => {
  it('keeps a code-shaped message and replaces free text with the result code', () => {
    expect(startFailureCode({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true, message: 'reader_inventory_failed' }))
      .toBe('reader_inventory_failed');
    expect(startFailureCode({ ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
      message: 'LINE history import is not available in this build.' })).toBe('EXTERNAL_IMPORT_UNAVAILABLE');
  });
});
