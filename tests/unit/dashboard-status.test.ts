// T4.3 儀表板：同步狀態、送出紀錄、全域停送開關。只用假資料（tests/fixtures/dashboard.ts），只斷言輸入輸出。
import { afterEach, describe, expect, it } from 'vitest';
import { PermissionRepository, SettingsRepository, type DashboardRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { createDashboardIpcHandlers, type DashboardStore } from '../../src/main/ipc/index.ts';
import { createSendRecheck } from '../../src/main/permissions/index.ts';
import { progressPercent } from '../../src/renderer/components/dashboard-model.ts';
import { INITIAL_SYNC_SNAPSHOT, reduceSyncSnapshot } from '../../src/shared/dashboard-sync.ts';
import type { DashboardSyncProgress } from '../../src/shared/ipc-contract.ts';
import { dashboardDeps, FAKE_DASHBOARD_EVENTS, FAKE_MISSING_CHAT, FAKE_SYNC_SNAPSHOT_AFTER_EVENTS,
  openDashboardFixture } from '../fixtures/dashboard.ts';
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT } from '../fixtures/mcp-read.ts';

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
    expect(reduceSyncSnapshot(INITIAL_SYNC_SNAPSHOT, { type: 'sendLogAppended', id: 1, state: 'sent' })).toEqual(INITIAL_SYNC_SNAPSHOT);
  });

  it('returns the snapshot kept by main', () => {
    expect(createDashboardIpcHandlers(dashboardDeps(null, [], FAKE_SYNC_SNAPSHOT_AFTER_EVENTS)).getSyncSnapshot())
      .toEqual({ ok: true, value: FAKE_SYNC_SNAPSHOT_AFTER_EVENTS });
  });

  it.each<[DashboardSyncProgress, number | null]>([
    [{ stage: 'copying_snapshot', copiedBytes: '512', totalBytes: '2048', committedRows: '0', eligibleRows: null }, 25],
    [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '300', eligibleRows: '1200' }, 25],
    [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '99999999999999999999', eligibleRows: '99999999999999999999' }, 100],
    [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: '0' }, null],
    [{ stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: null }, null],
    [{ stage: 'counting_rows', copiedBytes: null, totalBytes: null, committedRows: '5', eligibleRows: '10' }, null],
    [{ stage: 'copying_snapshot', copiedBytes: 'x', totalBytes: '10', committedRows: '0', eligibleRows: null }, null],
  ])('computes the progress percent of %j', (progress, percent) => {
    expect(progressPercent(progress)).toBe(percent);
  });
});

describe('send log', () => {
  it('lists the newest send_log rows first, with the chat title', () => {
    const { store } = setup();
    expect(createDashboardIpcHandlers(dashboardDeps(store)).listSendLog()).toEqual({ ok: true, value: [
      { id: 4, chatType: 'group', chatId: FAKE_MISSING_CHAT, title: '', text: 'fake missing chat',
        requestedAt: new Date(1_765_000_002_000).toISOString(), state: 'rejected', error: null },
      { id: 3, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', text: null,
        requestedAt: new Date(1_765_000_001_000).toISOString(), state: 'failed', error: 'file_dialog_not_found' },
      { id: 2, chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', text: 'fake outgoing hello',
        requestedAt: new Date(1_765_000_000_000).toISOString(), state: 'sent', error: null },
      { id: 1, chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', text: 'fake outgoing hello',
        requestedAt: new Date(1_765_000_000_000).toISOString(), state: 'queued', error: null },
    ] });
  });

  it('limits the list to the latest rows', () => {
    const { repo } = setup();
    expect(repo.listSendLog(2).map((row) => row.id)).toEqual([4, 3]);
  });

  it('returns an empty list without a DB', () => {
    expect(createDashboardIpcHandlers(dashboardDeps(null)).listSendLog()).toEqual({ ok: true, value: [] });
  });
});

describe('global send stop', () => {
  it('turns sending off and on for every chat at once', () => {
    const { db: opened, store } = setup();
    const permissions = new PermissionRepository(opened);
    permissions.setLevel('group', FAKE_GROUP_CHAT, 'auto');
    permissions.setLevel('direct', FAKE_DIRECT_CHAT, 'confirm');
    const settings = new SettingsRepository(opened);
    // MCP 的送出前再確認讀同一個 DB（src/main/index.ts createPermissionStore 的組合）。
    const recheck = createSendRecheck({ getLevel: (type, id) => permissions.getLevel(type, id), isSendStopped: () => settings.isSendStopped() },
      { unsendableChatTypes: ['community', 'thread'] });
    const changes: boolean[] = [];
    const handlers = createDashboardIpcHandlers(dashboardDeps(store), { onSendStoppedChanged: (stopped) => changes.push(stopped) });

    expect(handlers.getSendStopped()).toEqual({ ok: true, value: false });
    expect(recheck({ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false)).toBeNull();

    expect(handlers.setSendStopped({ stopped: true })).toEqual({ ok: true, value: true });
    expect(recheck({ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false)).toBe('permission_send_stopped');
    expect(recheck({ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }, true)).toBe('permission_send_stopped');

    expect(handlers.setSendStopped({ stopped: false })).toEqual({ ok: true, value: false });
    expect(recheck({ chatType: 'group', chatId: FAKE_GROUP_CHAT }, false)).toBeNull();
    expect(changes).toEqual([true, false]);
  });

  it.each([[{ stopped: 'yes' }], [{ stopped: true, extra: 1 }], [null], [true]])('rejects invalid input %j', (input) => {
    const { store } = setup();
    expect(createDashboardIpcHandlers(dashboardDeps(store)).setSendStopped(input))
      .toEqual({ ok: false, code: 'dashboard_invalid_input', cause: null });
    expect(store.isSendStopped()).toBe(false);
  });

  it('reports a missing DB and a failed write by code', () => {
    const { store } = setup();
    const handlers = createDashboardIpcHandlers(dashboardDeps(null));
    expect(handlers.getSendStopped()).toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
    expect(handlers.setSendStopped({ stopped: true })).toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
    const failing: DashboardStore = { ...store, setSendStopped: () => { throw Object.assign(new Error('fake'), { code: 'ERR_SQLITE_ERROR' }); } };
    expect(createDashboardIpcHandlers(dashboardDeps(failing)).setSendStopped({ stopped: true }))
      .toEqual({ ok: false, code: 'dashboard_write_failed', cause: 'ERR_SQLITE_ERROR' });
  });
});
