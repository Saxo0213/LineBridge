// T2.5 supervisor：只測資料輸入輸出（退避間隔、失敗代碼的分類）。計時器不測（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { classifyStartFailure, classifySyncFailure, nextRetryDelay } from '../../src/main/bridge/supervisor.js';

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
    expect(classifySyncFailure('external_monitor_reader_failed', 'process_missing')).toEqual({ state: 'waiting_for_line', retry: true });
  });
  it('retries other transient codes', () => {
    expect(classifySyncFailure('external_monitor_reader_failed', 'snapshot_hot_journal')).toEqual({ state: 'retrying', retry: true });
    expect(classifySyncFailure('external_monitor_database_failed', null)).toEqual({ state: 'retrying', retry: true });
  });
  it('stops on a schema change even for a transient code', () => {
    expect(classifySyncFailure('external_monitor_reader_failed', 'source_schema_unsupported')).toEqual({ state: 'schema_changed', retry: false });
    expect(classifySyncFailure('external_monitor_reader_startup_failed', 'mid_or_schema_mismatch')).toEqual({ state: 'schema_changed', retry: false });
  });
  it('stops on codes that need the user', () => {
    expect(classifySyncFailure('external_monitor_source_changed', null)).toEqual({ state: 'stopped', retry: false });
    expect(classifySyncFailure(null, null)).toEqual({ state: 'stopped', retry: false });
  });
});

describe('classifyStartFailure', () => {
  it('waits for official LINE when the identity read finds no process', () => {
    expect(classifyStartFailure({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
      message: 'external_monitor_reader_startup_failed:reader_inventory:process_missing' })).toEqual({ state: 'waiting_for_line', retry: true });
  });
  it('stops on a schema change', () => {
    expect(classifyStartFailure({ ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', retryable: true,
      message: 'snapshot_database_header_invalid' })).toEqual({ state: 'schema_changed', retry: false });
  });
  it('stops when the result is not retryable', () => {
    expect(classifyStartFailure({ ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', retryable: false,
      message: 'LINE history import is not available in this build.' })).toEqual({ state: 'stopped', retry: false });
  });
});
