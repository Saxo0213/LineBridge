// T4.3 儀表板：同步狀態、送出紀錄、全域停送開關。只用假資料（tests/fixtures/dashboard.ts），只斷言輸入輸出。
import { afterEach, describe, expect, it } from 'vitest';
import { PermissionRepository, SettingsRepository, type DashboardRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { createDashboardIpcHandlers, type DashboardStore } from '../../src/main/ipc/index.ts';
import { createSendRecheck } from '../../src/main/permissions/index.ts';
import { chatListRefreshKey, progressPercent } from '../../src/renderer/components/dashboard-model.ts';
import { INITIAL_SYNC_SNAPSHOT, reduceSyncSnapshot } from '../../src/shared/dashboard-sync.ts';
import { dashboardDeps, FAKE_CHAT_REFRESH_INITIAL_KEY, FAKE_CHAT_REFRESH_STEPS, FAKE_DASHBOARD_EVENTS, FAKE_INVALID_INPUT_RESULT,
  FAKE_INVALID_SEND_STOPPED_INPUTS, FAKE_NON_SYNC_EVENT, FAKE_PROGRESS_PERCENT_CASES, FAKE_SEND_LOG_EMPTY_RESULT, FAKE_SEND_LOG_LIMIT_CASE,
  FAKE_SEND_LOG_FILTER_CASES, FAKE_SEND_LOG_INVALID_FILTERS, FAKE_SEND_LOG_INVALID_RESULT,
  FAKE_SEND_LOG_RESULT, FAKE_SEND_RECHECK_CONFIG, FAKE_SEND_STOP_INITIAL, FAKE_SEND_STOP_LEVELS, FAKE_SEND_STOP_ON_INPUT, FAKE_SEND_STOP_STEPS,
  FAKE_SEND_STOPPED_AFTER_INVALID, FAKE_STORE_WRITE_ERROR, FAKE_STORE_WRITE_FAILED, FAKE_SYNC_SNAPSHOT_AFTER_EVENTS, FAKE_SYNC_SNAPSHOT_RESULT,
  FAKE_UNAVAILABLE_RESULT, openDashboardFixture, type FakeRecheckCase, FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS } from '../fixtures/dashboard.ts';

let db: DatabaseSync | null = null;
afterEach(() => {
  db?.close();
  db = null;
});

function setup(): { db: DatabaseSync; repo: DashboardRepository; store: DashboardStore } {
  const opened = openDashboardFixture();
  db = opened.db;
  return opened;
}

describe('sync snapshot', () => {
  it('keeps the latest status, poll time and progress from the events, and ignores other events', () => {
    expect(FAKE_DASHBOARD_EVENTS.reduce(reduceSyncSnapshot, INITIAL_SYNC_SNAPSHOT)).toEqual(FAKE_SYNC_SNAPSHOT_AFTER_EVENTS);
    expect(reduceSyncSnapshot(INITIAL_SYNC_SNAPSHOT, FAKE_NON_SYNC_EVENT)).toEqual(INITIAL_SYNC_SNAPSHOT);
  });

  it('returns the snapshot kept by main', () => {
    expect(createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS, FAKE_SYNC_SNAPSHOT_AFTER_EVENTS)).getSyncSnapshot())
      .toEqual(FAKE_SYNC_SNAPSHOT_RESULT);
  });

  it.each(FAKE_PROGRESS_PERCENT_CASES)('computes the progress percent of %j', (progress, percent) => {
    expect(progressPercent(progress)).toBe(percent);
  });

  it('changes the chat list refresh key when the import completes or monitoring starts', () => {
    let snapshot = INITIAL_SYNC_SNAPSHOT;
    expect(chatListRefreshKey(snapshot)).toBe(FAKE_CHAT_REFRESH_INITIAL_KEY);
    const keys = FAKE_CHAT_REFRESH_STEPS.map(([event]) => {
      snapshot = reduceSyncSnapshot(snapshot, event);
      return chatListRefreshKey(snapshot);
    });
    expect(keys).toEqual(FAKE_CHAT_REFRESH_STEPS.map(([, key]) => key));
  });
});

describe('send log', () => {
  it('lists the newest send_log rows first, with the chat title', () => {
    const { store } = setup();
    expect(createDashboardIpcHandlers(dashboardDeps(store)).listSendLog()).toEqual(FAKE_SEND_LOG_RESULT);
  });

  it('limits the list to the latest rows', () => {
    const { repo } = setup();
    expect(repo.listSendLog(FAKE_SEND_LOG_LIMIT_CASE.limit).map((row) => row.id)).toEqual(FAKE_SEND_LOG_LIMIT_CASE.ids);
  });

  it('filters by time range, content and chat name', () => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    const ids = FAKE_SEND_LOG_FILTER_CASES.map(({ filter }) => {
      const result = handlers.listSendLog(filter);
      return result.ok ? result.value.map((row) => row.id) : null;
    });
    expect(ids).toEqual(FAKE_SEND_LOG_FILTER_CASES.map((c) => c.ids));
  });

  it('rejects an invalid filter', () => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(store));
    expect(FAKE_SEND_LOG_INVALID_FILTERS.map((filter) => handlers.listSendLog(filter)))
      .toEqual(FAKE_SEND_LOG_INVALID_FILTERS.map(() => FAKE_SEND_LOG_INVALID_RESULT));
  });

  it('returns an empty list without a DB', () => {
    expect(createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE)).listSendLog()).toEqual(FAKE_SEND_LOG_EMPTY_RESULT);
  });
});

describe('global send stop', () => {
  it('turns sending off and on for every chat at once', () => {
    const { db: opened, store } = setup();
    const permissions = new PermissionRepository(opened);
    for (const { chatType, chatId, level } of FAKE_SEND_STOP_LEVELS) permissions.setLevel(chatType, chatId, level);
    const settings = new SettingsRepository(opened);
    // MCP 的送出前再確認讀同一個 DB（src/main/index.ts createPermissionStore 的組合）。
    const recheck = createSendRecheck({ getLevel: (type, id) => permissions.getLevel(type, id), isSendStopped: () => settings.isSendStopped() },
      FAKE_SEND_RECHECK_CONFIG);
    const rechecked = (cases: readonly FakeRecheckCase[]) => cases.map(([target, approved]) => recheck(target, approved));
    const changes: boolean[] = [];
    const handlers = createDashboardIpcHandlers(dashboardDeps(store), { onSendStoppedChanged: (stopped) => changes.push(stopped) });

    expect(handlers.getSendStopped()).toEqual(FAKE_SEND_STOP_INITIAL.result);
    expect(rechecked(FAKE_SEND_STOP_INITIAL.rechecks)).toEqual(FAKE_SEND_STOP_INITIAL.rechecks.map(([, , code]) => code));
    for (const step of FAKE_SEND_STOP_STEPS) {
      expect(handlers.setSendStopped(step.input)).toEqual(step.result);
      expect(rechecked(step.rechecks)).toEqual(step.rechecks.map(([, , code]) => code));
    }
    expect(changes).toEqual(FAKE_SEND_STOP_STEPS.map((step) => step.input.stopped));
  });

  it.each(FAKE_INVALID_SEND_STOPPED_INPUTS.map((input) => [input]))('rejects invalid input %j', (input) => {
    const { store } = setup();
    expect(createDashboardIpcHandlers(dashboardDeps(store)).setSendStopped(input))
      .toEqual(FAKE_INVALID_INPUT_RESULT);
    expect(store.isSendStopped()).toBe(FAKE_SEND_STOPPED_AFTER_INVALID);
  });

  it('reports a missing DB and a failed write by code', () => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE));
    expect(handlers.getSendStopped()).toEqual(FAKE_UNAVAILABLE_RESULT);
    expect(handlers.setSendStopped(FAKE_SEND_STOP_ON_INPUT)).toEqual(FAKE_UNAVAILABLE_RESULT);
    const failing: DashboardStore = { ...store, setSendStopped: () => { throw FAKE_STORE_WRITE_ERROR; } };
    expect(createDashboardIpcHandlers(dashboardDeps(failing)).setSendStopped(FAKE_SEND_STOP_ON_INPUT)).toEqual(FAKE_STORE_WRITE_FAILED);
  });
});
