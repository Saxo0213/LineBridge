// T4.1 儀表板事件的假資料。聊天室 id 與送出內容都是假的。
import type { DashboardEvent } from '../../src/shared/ipc-contract.ts';

export const FAKE_PENDING_A = {
  id: 'fake-pending-a', chatType: 'group', chatId: 'fake-group-1', items: [{ type: 'text', text: 'Fake hello' }],
  requestedAt: 1_765_000_000_000, expiresAt: 1_765_000_600_000,
};
export const FAKE_PENDING_B = {
  id: 'fake-pending-b', chatType: 'direct', chatId: 'fake-direct-1', items: [{ type: 'file', path: 'C:\\Fake\\a.png' }],
  requestedAt: 1_765_000_001_000, expiresAt: 1_765_000_601_000,
};

export const FAKE_DASHBOARD_EVENTS: DashboardEvent[] = [
  { type: 'syncStatus', state: 'importing', code: null, retryInMs: null },
  { type: 'syncStatus', state: 'retrying', code: 'external_monitor_reader_failed:process_missing', retryInMs: 30_000 },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:00.000Z' },
  { type: 'pendingSendCreated', ...FAKE_PENDING_A },
  { type: 'pendingSendCreated', ...FAKE_PENDING_B },
  { type: 'pendingSendResolved', id: 'fake-pending-a', state: 'approved' },
  { type: 'sendLogAppended', id: 41, state: 'queued' },
  { type: 'sendLogAppended', id: 42, state: 'sent' },
  { type: 'syncRoundComplete', at: '2026-12-08T01:00:05.000Z' },
];
