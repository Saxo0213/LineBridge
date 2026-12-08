// T4.5 待確認送出卡片：核准／拒絕的 IPC（接真的核准元件與 in-memory pending_sends）、卡片顯示用的純函式。只斷言輸入輸出（§2.5）。
// 現在時刻固定、計時器永遠不觸發，不模擬時間推進（§2.5）；逾時等結果用核准元件的回傳資料斷言 IPC 對應。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { createDashboardIpcHandlers } from '../../src/main/ipc/index.ts';
import { createApprovalBroker } from '../../src/main/permissions/index.ts';
import { countdownText, pendingItemsView, remainingSeconds } from '../../src/renderer/components/dashboard-model.ts';
import { dashboardDeps, FAKE_BROKER_OK, FAKE_COUNTDOWN_CASES, FAKE_DECIDE_NOT_FOUND, FAKE_DECIDE_OK, FAKE_DECIDE_RESULT_CASES,
  FAKE_DECISION_INPUT_A, FAKE_DECISION_INPUT_B, FAKE_INVALID_DECISION_INPUTS, FAKE_INVALID_INPUT_RESULT,
  FAKE_PENDING_DECIDED, FAKE_PENDING_ID_FALLBACK, FAKE_PENDING_IDS, FAKE_UNAVAILABLE_RESULT,
  FAKE_PENDING_ITEMS_MIXED, FAKE_PENDING_ITEMS_MIXED_VIEW, FAKE_PENDING_ITEMS_NOT_A_LIST, FAKE_PENDING_ITEMS_NOT_A_LIST_VIEW, FAKE_PENDING_NOW, FAKE_PENDING_REQUEST_A, FAKE_PENDING_REQUEST_B,
  FAKE_PENDING_TIMEOUT_MS, FAKE_APPROVE_DECISION, FAKE_NEVER_TIMER_ID, FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS } from '../fixtures/dashboard.ts';

const NOW = FAKE_PENDING_NOW;
const TIMEOUT = FAKE_PENDING_TIMEOUT_MS;
const [ID_A, ID_B] = FAKE_PENDING_IDS;

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  const store = new PendingSendRepository(db);
  const ids = [...FAKE_PENDING_IDS];
  const broker = createApprovalBroker({ store, config: { timeoutMs: TIMEOUT }, now: () => NOW,
    newId: () => ids.shift() ?? FAKE_PENDING_ID_FALLBACK, setTimer: () => FAKE_NEVER_TIMER_ID, clearTimer: () => undefined });
  const decided: string[] = [];
  const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS, undefined,
    (id, decision) => (decision === FAKE_APPROVE_DECISION ? broker.approve(id) : broker.reject(id))), {
    onPendingDecided: (decision) => decided.push(decision),
  });
  return { store, broker, handlers, decided };
}

describe('pending send IPC', () => {
  it('approves one pending send and rejects another; the waiting requests get the decisions', async () => {
    const { store, broker, handlers, decided } = setup();
    const first = broker.request(FAKE_PENDING_REQUEST_A, new AbortController().signal);
    const second = broker.request(FAKE_PENDING_REQUEST_B, new AbortController().signal);
    expect(handlers.approvePending(FAKE_DECISION_INPUT_A)).toEqual(FAKE_DECIDE_OK);
    expect(handlers.rejectPending(FAKE_DECISION_INPUT_B)).toEqual(FAKE_DECIDE_OK);
    expect([await first, await second]).toEqual(FAKE_PENDING_DECIDED.outcomes);
    expect([store.get(ID_A), store.get(ID_B)]).toMatchObject(FAKE_PENDING_DECIDED.rows);
    expect(decided).toEqual(FAKE_PENDING_DECIDED.decisions);
  });

  it('reports a pending send that has already been decided as not found', async () => {
    const { broker, handlers } = setup();
    const first = broker.request(FAKE_PENDING_REQUEST_A, new AbortController().signal);
    expect(handlers.rejectPending(FAKE_DECISION_INPUT_A)).toEqual(FAKE_DECIDE_OK);
    await first;
    expect(handlers.approvePending(FAKE_DECISION_INPUT_A)).toEqual(FAKE_DECIDE_NOT_FOUND);
  });

  // 核准元件的回傳結果（資料）→ IPC 結果。逾時本身由核准元件決定（T5.4 已測），這裡只斷言對應（T4.5 審查第 1 輪 P2）。
  it.each(FAKE_DECIDE_RESULT_CASES)('maps the broker result %j to %j', (result, expected) => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS, undefined, () => result));
    expect(handlers.approvePending(FAKE_DECISION_INPUT_A)).toEqual(expected);
    expect(handlers.rejectPending(FAKE_DECISION_INPUT_A)).toEqual(expected);
  });

  // 核准元件一律回成功：結果仍是 invalid input，表示輸入檢查在決定之前就拒絕。
  it.each(FAKE_INVALID_DECISION_INPUTS)('rejects %s without deciding', (_name, input) => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE, FAKE_NO_PENDING_SENDS, undefined, () => FAKE_BROKER_OK));
    expect(handlers.approvePending(input)).toEqual(FAKE_INVALID_INPUT_RESULT);
    expect(handlers.rejectPending(input)).toEqual(FAKE_INVALID_INPUT_RESULT);
  });

  it('reports unavailable before the approval broker exists', () => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(FAKE_NO_DASHBOARD_STORE));
    expect(handlers.approvePending(FAKE_DECISION_INPUT_A)).toEqual(FAKE_UNAVAILABLE_RESULT);
  });
});

describe('pending send card model', () => {
  it('shows text and file items, and marks an unknown shape', () => {
    expect(pendingItemsView(FAKE_PENDING_ITEMS_MIXED)).toEqual(FAKE_PENDING_ITEMS_MIXED_VIEW);
    expect(pendingItemsView(FAKE_PENDING_ITEMS_NOT_A_LIST)).toEqual(FAKE_PENDING_ITEMS_NOT_A_LIST_VIEW);
  });

  it.each(FAKE_COUNTDOWN_CASES)('counts down from expiresAt %d at now %d to %d seconds (%s)', (expiresAt, now, seconds, shown) => {
    expect(remainingSeconds(expiresAt, now)).toBe(seconds);
    expect(countdownText(seconds)).toBe(shown);
  });
});
