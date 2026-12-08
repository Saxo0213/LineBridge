// T5.4 核准元件與 PendingSendRepository：給定請求與決定，斷言回傳結果與 pending_sends 的資料列（in-memory DB，只用假資料）。
// 逾時用注入的計時器表示「時限已到」（立即觸發），不用假時鐘、不等真實時間（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { createApprovalBroker, type ApprovalDeps, type PendingSendView } from '../../src/main/permissions/index.ts';
import { FAKE_DIRECT } from '../fixtures/permissions.ts';

const ITEMS = [{ type: 'text', text: 'Fake text' }];
const REQUEST = { chatType: FAKE_DIRECT.chatType, chatId: FAKE_DIRECT.chatId, items: ITEMS };
const NOW = 1_700_000_000_000;

/** 時限永遠不到的計時器。 */
const never = { setTimer: () => 0, clearTimer: () => undefined };
/** 時限已經到了的計時器（下一個 microtask 觸發）。 */
const elapsed = { setTimer: (callback: () => void) => { queueMicrotask(callback); return 0; }, clearTimer: () => undefined };

function setup(timer: Pick<ApprovalDeps, 'setTimer' | 'clearTimer'> = never) {
  const db = openDatabase(':memory:');
  migrate(db);
  const store = new PendingSendRepository(db);
  let next = 0;
  const broker = createApprovalBroker({ store, config: { timeoutMs: 600_000 }, now: () => NOW, newId: () => `pending-${++next}`, ...timer });
  const created: PendingSendView[] = [];
  broker.onPendingSendCreated((view) => created.push(view));
  return { store, broker, created };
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

  it('expires when the time limit passes, and it can no longer be approved', async () => {
    const { store, broker } = setup(elapsed);
    expect(await broker.request(REQUEST, new AbortController().signal)).toEqual({ outcome: 'expired', id: 'pending-1', code: 'approval_expired' });
    expect(store.get('pending-1')).toMatchObject({ state: 'expired', decidedAt: NOW });
    expect(broker.approve('pending-1')).toEqual({ ok: false, code: 'approval_not_pending' });
  });

  it('treats a dropped connection as cancelled and stores it as expired', async () => {
    const { store, broker } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await broker.request(REQUEST, controller.signal)).toEqual({ outcome: 'cancelled', id: 'pending-1', code: 'approval_cancelled' });
    expect(store.get('pending-1')).toMatchObject({ state: 'expired' });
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
      store: { create: () => { throw new Error('disk full'); }, decide: () => false, listPending: () => [] },
      config: { timeoutMs: 600_000 },
      ...never,
    });
    expect(await broker.request(REQUEST, new AbortController().signal)).toEqual({ outcome: 'error', code: 'approval_store_failed' });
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
