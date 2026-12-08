// T4.1 儀表板事件：給定事件（tests/fixtures/dashboard.ts 的假資料），斷言 event bus 交給訂閱者的事件、轉給 renderer 的內容，
// 以及 renderer 的 state。不測時序或呼叫次數（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { createEventBus, listenerCauseOf, type DashboardEvent } from '../../src/main/events/index.ts';
import { dashboardEventForRenderer, forwardDashboardEvents } from '../../src/main/ipc/index.ts';
import { IPC_CHANNELS } from '../../src/shared/ipc-contract.ts';
import { INITIAL_DASHBOARD_EVENT_STATE, reduceDashboardEvent, type DashboardAction } from '../../src/renderer/hooks/useDashboardEvents.ts';
import { INITIAL_SYNC_SNAPSHOT, reduceSyncSnapshot } from '../../src/shared/dashboard-sync.ts';
import { FAKE_DASHBOARD_EVENTS, FAKE_NEW_POLL, FAKE_NEW_PROGRESS, FAKE_NEW_STATUS, FAKE_OLD_POLL, FAKE_OLD_PROGRESS, FAKE_OLD_STATUS,
  FAKE_SYNC_SNAPSHOT_AFTER_EVENTS } from '../fixtures/dashboard.ts';
import { EXPECTED_LISTENER_CAUSES, EXPECTED_LISTENER_FAILURES, EXPECTED_NEWEST_SYNC, EXPECTED_SINGLE_PENDING, EXPECTED_STATE_AFTER_EVENTS, FAKE_LISTENER_CAUSE_INPUTS,
  FAKE_LISTENER_FAILURE, FAKE_PENDING_B_CREATED, FAKE_UNKNOWN_EVENT } from '../fixtures/dashboard-events-data.ts';

/** 所有排列（到達順序）。 */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

describe('event bus', () => {
  it('gives every subscriber the emitted events, and none after it unsubscribes', () => {
    const bus = createEventBus();
    const first: DashboardEvent[] = [];
    const second: DashboardEvent[] = [];
    bus.subscribe((event) => first.push(event));
    const stop = bus.subscribe((event) => second.push(event));
    const [head, ...rest] = FAKE_DASHBOARD_EVENTS;
    if (head) bus.emit(head);
    stop();
    for (const event of rest) bus.emit(event);
    expect(first).toEqual(FAKE_DASHBOARD_EVENTS);
    expect(second).toEqual(FAKE_DASHBOARD_EVENTS.slice(0, 1));
  });

  it('still gives the event to the other subscribers when one throws, and reports events_listener_failed with the event type', () => {
    const failed: unknown[] = [];
    const bus = createEventBus({ onListenerError: (failure) => failed.push(failure) });
    const received: DashboardEvent[] = [];
    bus.subscribe(() => { throw FAKE_LISTENER_FAILURE; });
    bus.subscribe((event) => received.push(event));
    for (const event of FAKE_DASHBOARD_EVENTS) bus.emit(event);
    expect(received).toEqual(FAKE_DASHBOARD_EVENTS);
    expect(failed).toEqual(EXPECTED_LISTENER_FAILURES);
  });

  it('keeps only a code-like cause from a listener error, never free text', () => {
    expect(FAKE_LISTENER_CAUSE_INPUTS.map(listenerCauseOf)).toEqual(EXPECTED_LISTENER_CAUSES);
  });
});

describe('dashboard IPC', () => {
  it('forwards each known event to the renderer on the dashboard channel', () => {
    const bus = createEventBus();
    const sent: Array<[string, DashboardEvent]> = [];
    forwardDashboardEvents((listener) => bus.subscribe(listener), (channel, event) => sent.push([channel, event]));
    for (const event of FAKE_DASHBOARD_EVENTS) bus.emit(event);
    expect(sent).toEqual(FAKE_DASHBOARD_EVENTS.map((event) => [IPC_CHANNELS.dashboardEvent, event]));
  });

  it('does not forward an unknown event type', () => {
    expect(dashboardEventForRenderer(FAKE_UNKNOWN_EVENT)).toBeNull();
  });
});

describe('dashboard state in the renderer', () => {
  it('keeps the latest sync status, poll time and progress, the round time, the pending sends still waiting, and counts send_log rows', () => {
    expect(FAKE_DASHBOARD_EVENTS.reduce(reduceDashboardEvent, INITIAL_DASHBOARD_EVENT_STATE)).toEqual(EXPECTED_STATE_AFTER_EVENTS);
  });

  it('uses the snapshot read when the window opens when no sync event came before it', () => {
    const state = reduceDashboardEvent(INITIAL_DASHBOARD_EVENT_STATE, { type: 'syncSnapshot', snapshot: FAKE_SYNC_SNAPSHOT_AFTER_EVENTS });
    expect(state).toEqual({ ...INITIAL_DASHBOARD_EVENT_STATE, sync: FAKE_SYNC_SNAPSHOT_AFTER_EVENTS });
  });

  it('ends with the newest values whatever order the events and the snapshots arrive in', () => {
    // 兩個快照的欄位版本交錯：舊快照有新的 progress，新快照有舊的 progress。
    const olderSnapshot = [FAKE_OLD_POLL, FAKE_OLD_STATUS, FAKE_NEW_PROGRESS].reduce(reduceSyncSnapshot, INITIAL_SYNC_SNAPSHOT);
    const newerSnapshot = [FAKE_NEW_POLL, FAKE_NEW_STATUS, FAKE_OLD_PROGRESS].reduce(reduceSyncSnapshot, INITIAL_SYNC_SNAPSHOT);
    const actions: DashboardAction[] = [FAKE_OLD_POLL, FAKE_NEW_POLL, FAKE_OLD_STATUS, FAKE_NEW_STATUS, FAKE_OLD_PROGRESS, FAKE_NEW_PROGRESS,
      { type: 'syncSnapshot', snapshot: olderSnapshot }, { type: 'syncSnapshot', snapshot: newerSnapshot }];
    const results = new Set(permutations(actions).map((order) => JSON.stringify(order.reduce(reduceDashboardEvent, INITIAL_DASHBOARD_EVENT_STATE).sync)));
    expect([...results].map((value) => JSON.parse(value) as unknown)).toEqual([EXPECTED_NEWEST_SYNC]);
  });

  it('keeps one card when the same pending send is created twice', () => {
    expect([FAKE_PENDING_B_CREATED, FAKE_PENDING_B_CREATED].reduce(reduceDashboardEvent, INITIAL_DASHBOARD_EVENT_STATE).pending).toEqual(EXPECTED_SINGLE_PENDING);
  });
});
