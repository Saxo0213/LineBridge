// T5.4 核准元件與 PendingSendRepository：給定請求與決定，斷言回傳結果與 pending_sends 的資料列（in-memory DB，只用假資料）。
// 期限用注入的現在時刻（資料）表示，計時器永遠不觸發；不用假時鐘、不模擬計時回呼（ASTRA_REVIEW §2.5，T5.4 第 1 輪審查 P2）。
// 計時器真的到期的情況由 verify:approval 驗收腳本以真實時間執行。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { createApprovalBroker, type ApprovalStore, type PendingSendView } from '../../src/main/permissions/index.ts';
import { FAKE_DIRECT } from '../fixtures/permissions.ts';

const ITEMS = [{ type: 'text', text: 'Fake text' }];
const REQUEST = { chatType: FAKE_DIRECT.chatType, chatId: FAKE_DIRECT.chatId, items: ITEMS };
const NOW = 1_700_000_000_000;
const TIMEOUT = 600_000;

/** 時限永遠不到的計時器。 */
const never = { setTimer: () => 0, clearTimer: () => undefined };

function setup(clock: { now: number } = { now: NOW }, wrap: (store: PendingSendRepository) => ApprovalStore = (store) => store) {
  const db = openDatabase(':memory:');
  migrate(db);
  const store = new PendingSendRepository(db);
  let next = 0;
  const broker = createApprovalBroker({ store: wrap(store), config: { timeoutMs: TIMEOUT }, now: () => clock.now,
    newId: () => `pending-${++next}`, ...never });
  const created: PendingSendView[] = [];
  broker.onPendingSendCreated((view) => created.push(view));
  return { store, broker, created };
}

/** 決定時寫入失敗的 store（建立、查詢照常）。 */
function failingDecide(store: PendingSendRepository): ApprovalStore {
  return {
    create: (entry) => { store.create(entry); },
    decide: () => { throw Object.assign(new Error('disk full'), { code: 'ERR_SQLITE_ERROR' }); },
    listPending: () => store.listPending(),
  };
}

describe('approval broker', () => {
  it('creates a pending row, announces it, and resolves approved when approved', async () => {
    const { store, broker, created } = setup();
    const waiting = broker.request(REQUEST, new AbortController().signal);
    expect(created).toEqual([{ id: 'pending-1', ...REQUEST, requestedAt: NOW, expiresAt: NOW + 600_000 }]);
    expect(broker.listPending().map((view) => view.id)).toEqual(['pending-1']);
    expect(store.get('pending-1')).toEqual({ id: 'pending-1', chatType: REQUEST.chatType, chatId: REQUEST.chatId,
      itemsJson: JSON.stringify(ITEMS), requestedAt: NOW, state: 'pending', decidedAt: null });
    expect(broker.approve('pending-1')).toEqual({ ok: true });
    expect(await waiting).toEqual({ outcome: 'approved', id: 'pending-1' });
    expect(store.get('pending-1')).toMatchObject({ state: 'approved', decidedAt: NOW });
    expect(broker.listPending()).toEqual([]);
  });

  it('resolves rejected when rejected, and a second decision is refused', async () => {
    const { store, broker } = setup();
    const waiting = broker.request(REQUEST, new AbortController().signal);
    expect(broker.reject('pending-1')).toEqual({ ok: true });
    expect(await waiting).toEqual({ outcome: 'rejected', id: 'pending-1', code: 'approval_rejected' });
    expect(store.get('pending-1')).toMatchObject({ state: 'rejected', decidedAt: NOW });
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_not_pending' });
    expect(store.get('pending-1')).toMatchObject({ state: 'rejected' });
  });

  it('expires instead of approving once the time limit has passed, and it can no longer be approved', async () => {
    const clock = { now: NOW };
    const { store, broker } = setup(clock);
    const waiting = broker.request(REQUEST, new AbortController().signal);
    clock.now = NOW + TIMEOUT;
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_expired' });
    expect(await waiting).toEqual({ outcome: 'expired', id: 'pending-1', code: 'approval_expired' });
    expect(store.get('pending-1')).toMatchObject({ state: 'expired', decidedAt: NOW + TIMEOUT });
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_not_pending' });
  });

  it('approves just before the time limit', async () => {
    const clock = { now: NOW };
    const { broker } = setup(clock);
    const waiting = broker.request(REQUEST, new AbortController().signal);
    clock.now = NOW + TIMEOUT - 1;
    expect(broker.approve('pending-1')).toEqual({ ok: true });
    expect(await waiting).toEqual({ outcome: 'approved', id: 'pending-1' });
  });

  it('treats an already dropped connection as cancelled, stores it as expired, and never announces it', async () => {
    const { store, broker, created } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await broker.request(REQUEST, controller.signal)).toEqual({ outcome: 'cancelled', id: 'pending-1', code: 'approval_cancelled' });
    expect(store.get('pending-1')).toMatchObject({ state: 'expired' });
    expect(created).toEqual([]);
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_not_pending' });
  });

  it('treats a connection dropped while waiting as cancelled', async () => {
    const { store, broker } = setup();
    const controller = new AbortController();
    const waiting = broker.request(REQUEST, controller.signal);
    controller.abort();
    expect(await waiting).toEqual({ outcome: 'cancelled', id: 'pending-1', code: 'approval_cancelled' });
    expect(store.get('pending-1')).toMatchObject({ state: 'expired' });
  });

  it('ends the wait with the lower code when a cancel cannot be written, announces it as failed, and refuses a later approval', async () => {
    const { store, broker } = setup({ now: NOW }, failingDecide);
    const decided: unknown[] = [];
    broker.onPendingSendDecided((event) => decided.push(event));
    const controller = new AbortController();
    const waiting = broker.request(REQUEST, controller.signal);
    controller.abort();
    expect(await waiting).toEqual({ outcome: 'error', code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' });
    expect(decided).toEqual([{ id: 'pending-1', state: 'failed' }]);
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_not_pending' });
    expect(broker.listPending()).toEqual([]);
    expect(store.get('pending-1')).toMatchObject({ state: 'pending' });
  });

  it('ends the wait when an approval cannot be written', async () => {
    const { broker } = setup({ now: NOW }, failingDecide);
    const waiting = broker.request(REQUEST, new AbortController().signal);
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' });
    expect(await waiting).toEqual({ outcome: 'error', code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' });
  });

  it('refuses to decide an unknown id', () => {
    expect(setup().broker.reject('missing')).toEqual({ ok: false, code: 'approval_not_pending' });
  });

  it('expires pending rows left from an earlier run that nobody waits for', () => {
    const { store, broker } = setup();
    store.create({ id: 'old-1', chatType: 'group', chatId: 'g1', itemsJson: '[]', requestedAt: NOW - 10 });
    void broker.request(REQUEST, new AbortController().signal);
    expect(broker.expireOrphans()).toEqual(['old-1']);
    expect(store.get('old-1')).toMatchObject({ state: 'expired', decidedAt: NOW });
    expect(store.get('pending-1')).toMatchObject({ state: 'pending' });
  });

  it('reports a failed write without waiting', async () => {
    const broker = createApprovalBroker({
      store: { create: () => { throw Object.assign(new Error('disk full'), { code: 'ERR_SQLITE_ERROR' }); }, decide: () => false, listPending: () => [] },
      config: { timeoutMs: TIMEOUT },
      ...never,
    });
    expect(await broker.request(REQUEST, new AbortController().signal)).toEqual({ outcome: 'error', code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' });
  });
});

describe('PendingSendRepository', () => {
  it('changes a row only once and only from pending, and rejects an invalid decision', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const store = new PendingSendRepository(db);
    store.create({ id: 'p1', chatType: 'direct', chatId: 'c1', itemsJson: '[]', requestedAt: 1 });
    expect(store.decide('p1', 'approved', 2)).toBe(true);
    expect(store.decide('p1', 'rejected', 3)).toBe(false);
    expect(store.get('p1')).toMatchObject({ state: 'approved', decidedAt: 2 });
    expect(store.listPending()).toEqual([]);
    expect(() => store.decide('p1', 'pending' as never, 4)).toThrow('pending_send_invalid_state');
    expect(() => store.create({ id: 'p2', chatType: 'direct', chatId: 'c1', itemsJson: 'not json', requestedAt: 1 })).toThrow();
  });
});
