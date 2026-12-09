// dashboard-events 測試的假資料：listener 假錯誤、cause 輸入與預期、renderer state 的預期結果。不含任何真實使用者資料。
import type { DashboardEvent, DashboardSyncSnapshot } from '../../src/shared/ipc-contract.ts';
import { FAKE_DASHBOARD_EVENTS, FAKE_PENDING_B, FAKE_SYNC_SNAPSHOT_AFTER_EVENTS } from './dashboard.ts';

/** 會丟錯的 listener 用的假錯誤。 */
export const FAKE_LISTENER_FAILURE = new Error('fake listener failure');

/** listener 失敗時回報的代碼。 */
export const LISTENER_FAILED_CODE = 'events_listener_failed';
/** 每個 FAKE_DASHBOARD_EVENTS 事件預期回報的 listener 失敗。 */
export const EXPECTED_LISTENER_FAILURES = FAKE_DASHBOARD_EVENTS.map((event) => ({ code: LISTENER_FAILED_CODE, type: event.type, cause: null }));

/** listenerCauseOf 的輸入與預期輸出（只保留像代碼的 cause）。 */
export const FAKE_LISTENER_CAUSE_INPUTS: unknown[] = [
  new Error('fake_send_failed'),
  new Error('fake free text'),
  Object.assign(new Error('fake free text'), { code: 'ERR_FAKE_CODE' }),
  Object.assign(new Error('fake failure'), { code: 'fake_listener_failed' }),
  Object.assign(new Error('failed'), { code: 'ERR_FAKE_CODE' }),
  Object.assign(new Error('fake_message_code'), { code: 'not a code' }),
  'fake string',
];
export const EXPECTED_LISTENER_CAUSES = ['fake_send_failed', null, 'ERR_FAKE_CODE', 'fake_listener_failed', 'ERR_FAKE_CODE', 'fake_message_code', null];

/** 不認得的事件類型（不轉給 renderer）。 */
export const FAKE_UNKNOWN_EVENT = { type: 'fakeUnknown' } as unknown as DashboardEvent;

/** FAKE_DASHBOARD_EVENTS 全部套用後的 renderer state。 */
export const EXPECTED_STATE_AFTER_EVENTS = {
  sync: FAKE_SYNC_SNAPSHOT_AFTER_EVENTS,
  lastRoundAt: '2026-12-08T01:00:05.000Z',
  pending: [FAKE_PENDING_B],
  sendLogVersion: 2,
  agentQuestionsVersion: 1,
};

/** 任意到達順序之後都要得到的同步狀態（新的 poll、status、progress）。 */
export const EXPECTED_NEWEST_SYNC: DashboardSyncSnapshot = {
  status: { state: 'schema_changed', code: 'source_schema_unsupported', retryInMs: null },
  lastPollAt: '2026-12-08T02:00:00.000Z',
  progress: { stage: 'importing_history', copiedBytes: null, totalBytes: null, committedRows: '40', eligibleRows: '80' },
  versions: { status: 13, lastPollAt: 11, progress: 15 },
};

/** 視窗打開時讀到的同步快照，交給 renderer 的 action。 */
export function syncSnapshotAction(snapshot: DashboardSyncSnapshot) {
  return { type: 'syncSnapshot', snapshot } as const;
}
export const FAKE_SYNC_SNAPSHOT_ACTION = syncSnapshotAction(FAKE_SYNC_SNAPSHOT_AFTER_EVENTS);

/** 同一筆待確認送出建立兩次的事件。 */
export const FAKE_PENDING_B_CREATED: DashboardEvent = { type: 'pendingSendCreated', ...FAKE_PENDING_B };
/** 建立兩次之後只留一張卡片。 */
export const EXPECTED_SINGLE_PENDING = [FAKE_PENDING_B];
