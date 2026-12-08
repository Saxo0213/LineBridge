// T2.5 supervisor：只測資料輸入輸出（退避間隔、失敗代碼的分類）。計時器不測（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { classifyStartFailure, classifySyncFailure, nextRetryDelay, startFailureCode, type SyncClassification }
  from '../../src/main/bridge/supervisor.js';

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

describe('startFailureCode', () => {
  it('keeps a code-shaped message and replaces free text with the result code', () => {
    expect(startFailureCode({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true, message: 'reader_inventory_failed' }))
      .toBe('reader_inventory_failed');
    expect(startFailureCode({ ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
      message: 'LINE history import is not available in this build.' })).toBe('EXTERNAL_IMPORT_UNAVAILABLE');
  });
});
