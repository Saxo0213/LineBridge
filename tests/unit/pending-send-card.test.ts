// T4.5 待確認送出卡片：核准／拒絕的 IPC（接真的核准元件與 in-memory pending_sends）、卡片顯示用的純函式。只斷言輸入輸出（§2.5）。
// 現在時刻固定、計時器永遠不觸發，不模擬時間推進（§2.5）；逾時等結果用核准元件的回傳資料斷言 IPC 對應。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { createDashboardIpcHandlers } from '../../src/main/ipc/index.ts';
import { createApprovalBroker, type ApprovalDecideResult } from '../../src/main/permissions/index.ts';
import { countdownText, pendingItemsView, remainingSeconds } from '../../src/renderer/components/dashboard-model.ts';
import { dashboardDeps, FAKE_PENDING_A, FAKE_PENDING_B, FAKE_PENDING_IDS } from '../fixtures/dashboard.ts';

const NOW = 1_765_000_000_000;
const TIMEOUT = 600_000;
const [ID_A, ID_B] = FAKE_PENDING_IDS;

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  const store = new PendingSendRepository(db);
  const ids = [...FAKE_PENDING_IDS];
  const broker = createApprovalBroker({ store, config: { timeoutMs: TIMEOUT }, now: () => NOW,
    newId: () => ids.shift() ?? 'unexpected', setTimer: () => 0, clearTimer: () => undefined });
  const decided: string[] = [];
  const handlers = createDashboardIpcHandlers(dashboardDeps(null, [], undefined,
    (id, decision) => (decision === 'approve' ? broker.approve(id) : broker.reject(id))), {
    onPendingDecided: (decision) => decided.push(decision),
  });
  return { store, broker, handlers, decided };
}

describe('pending send IPC', () => {
  it('approves one pending send and rejects another; the waiting requests get the decisions', async () => {
    const { store, broker, handlers, decided } = setup();
    const first = broker.request({ chatType: FAKE_PENDING_A.chatType, chatId: FAKE_PENDING_A.chatId, items: FAKE_PENDING_A.items },
      new AbortController().signal);
    const second = broker.request({ chatType: FAKE_PENDING_B.chatType, chatId: FAKE_PENDING_B.chatId, items: FAKE_PENDING_B.items },
      new AbortController().signal);
    expect(handlers.approvePending({ id: ID_A })).toEqual({ ok: true, value: null });
    expect(handlers.rejectPending({ id: ID_B })).toEqual({ ok: true, value: null });
    expect(await first).toEqual({ outcome: 'approved', id: ID_A });
    expect(await second).toEqual({ outcome: 'rejected', id: ID_B, code: 'approval_rejected' });
    expect(store.get(ID_A)).toMatchObject({ state: 'approved', decidedAt: NOW });
    expect(store.get(ID_B)).toMatchObject({ state: 'rejected', decidedAt: NOW });
    expect(decided).toEqual(['approve', 'reject']);
  });

  it('reports a pending send that has already been decided as not found', async () => {
    const { broker, handlers } = setup();
    const first = broker.request({ chatType: 'group', chatId: 'fake-group-1', items: FAKE_PENDING_A.items }, new AbortController().signal);
    expect(handlers.rejectPending({ id: ID_A })).toEqual({ ok: true, value: null });
    await first;
    expect(handlers.approvePending({ id: ID_A })).toEqual({ ok: false, code: 'dashboard_pending_not_found', cause: null });
  });

  // 核准元件的回傳結果（資料）→ IPC 結果。逾時本身由核准元件決定（T5.4 已測），這裡只斷言對應（T4.5 審查第 1 輪 P2）。
  it.each([
    [{ ok: false, code: 'approval_not_pending' }, { ok: false, code: 'dashboard_pending_not_found', cause: null }],
    [{ ok: false, code: 'approval_expired' }, { ok: false, code: 'dashboard_pending_expired', cause: null }],
    [{ ok: false, code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' },
      { ok: false, code: 'dashboard_write_failed', cause: 'approval_store_failed:ERR_SQLITE_ERROR' }],
    [{ ok: false, code: 'approval_store_failed' }, { ok: false, code: 'dashboard_write_failed', cause: 'approval_store_failed' }],
  ] as [ApprovalDecideResult, unknown][])('maps the broker result %j to %j', (result, expected) => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(null, [], undefined, () => result));
    expect(handlers.approvePending({ id: ID_A })).toEqual(expected);
    expect(handlers.rejectPending({ id: ID_A })).toEqual(expected);
  });

  it.each([
    ['a missing id', {}],
    ['an id that is not a UUID', { id: 'fake-pending-a' }],
    ['an extra field', { id: ID_A, extra: 1 }],
    ['a non-object', ID_A],
  ] as const)('rejects %s without deciding', (_name, input) => {
    const calls: string[] = [];
    const handlers = createDashboardIpcHandlers(dashboardDeps(null, [], undefined, (id) => { calls.push(id); return { ok: true }; }));
    expect(handlers.approvePending(input)).toEqual({ ok: false, code: 'dashboard_invalid_input', cause: null });
    expect(handlers.rejectPending(input)).toEqual({ ok: false, code: 'dashboard_invalid_input', cause: null });
    expect(calls).toEqual([]);
  });

  it('reports unavailable before the approval broker exists', () => {
    const handlers = createDashboardIpcHandlers(dashboardDeps(null));
    expect(handlers.approvePending({ id: ID_A })).toEqual({ ok: false, code: 'dashboard_unavailable', cause: null });
  });
});

describe('pending send card model', () => {
  it('shows text and file items, and marks an unknown shape', () => {
    expect(pendingItemsView([...FAKE_PENDING_A.items, ...FAKE_PENDING_B.items, { type: 'sticker', id: 1 }, null]))
      .toEqual([{ kind: 'text', text: 'Fake hello' }, { kind: 'file', path: 'C:\\Fake\\a.png' }, { kind: 'unknown' }, { kind: 'unknown' }]);
    expect(pendingItemsView('not a list')).toEqual([{ kind: 'unknown' }]);
  });

  it.each([
    [NOW + TIMEOUT, NOW, 600, '10:00'],
    [NOW + TIMEOUT, NOW + 1, 600, '10:00'],
    [NOW + 61_000, NOW, 61, '1:01'],
    [NOW + 999, NOW, 1, '0:01'],
    [NOW, NOW, 0, '0:00'],
    [NOW, NOW + 5_000, 0, '0:00'],
  ])('counts down from expiresAt %d at now %d to %d seconds (%s)', (expiresAt, now, seconds, shown) => {
    expect(remainingSeconds(expiresAt, now)).toBe(seconds);
    expect(countdownText(seconds)).toBe(shown);
  });
});
