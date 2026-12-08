// T5.4 核准元件與 PendingSendRepository：給定請求與決定，斷言回傳結果與 pending_sends 的資料列（in-memory DB，只用假資料）。
// 期限用注入的現在時刻（資料）表示，計時器永遠不觸發；不用假時鐘、不模擬計時回呼（ASTRA_REVIEW §2.5，T5.4 第 1 輪審查 P2）。
// 計時器真的到期的情況由 verify:approval 驗收腳本以真實時間執行。
// onPendingSendCreated／onPendingSendDecided 廣播的內容是元件的輸出資料，收下來與 fixture 比對。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { createApprovalBroker, type ApprovalStore, type PendingSendView } from '../../src/main/permissions/index.ts';
import {
  FAKE_APPROVAL_DEADLINE, FAKE_APPROVAL_JUST_BEFORE_DEADLINE, FAKE_APPROVAL_NOW, FAKE_APPROVAL_REQUEST, FAKE_APPROVAL_TIMEOUT_MS,
  FAKE_APPROVED_ROW, FAKE_CANCELLED_ROW, FAKE_CREATED_VIEW, FAKE_DECISION_EXPIRED, FAKE_DECISION_NOT_PENDING, FAKE_DECISION_OK,
  FAKE_DECISION_STORE_FAILED, FAKE_EXPIRED_AT_DEADLINE_ROW, FAKE_FAILED_DECIDED_EVENTS, FAKE_ORPHAN_ENTRY, FAKE_ORPHAN_EXPIRED_ROW,
  FAKE_ORPHAN_IDS, FAKE_OUTCOME_APPROVED, FAKE_OUTCOME_CANCELLED, FAKE_OUTCOME_EXPIRED, FAKE_OUTCOME_REJECTED, FAKE_OUTCOME_STORE_FAILED,
  FAKE_PENDING_ID, FAKE_PENDING_ID_PREFIX, FAKE_PENDING_ROW, FAKE_REJECTED_ROW, FAKE_REPO_APPROVED_AT, FAKE_REPO_APPROVED_ROW,
  FAKE_REPO_APPROVED_STATE, FAKE_REPO_BAD_JSON_ENTRY, FAKE_REPO_ENTRY, FAKE_REPO_INVALID_AT, FAKE_REPO_INVALID_STATE, FAKE_REPO_INVALID_STATE_ERROR,
  FAKE_REPO_REJECTED_AT, FAKE_REPO_REJECTED_STATE, FAKE_STORE_ERROR_CODE, FAKE_UNKNOWN_PENDING_ID, EXPECTED_NO_CREATED_EVENTS,
  EXPECTED_NO_PENDING, FAKE_DECIDE_NOT_CHANGED, FAKE_NEVER_TIMER_ID, FAKE_NO_PENDING_ENTRIES,
  EXPECTED_FIRST_DECIDE_CHANGED, EXPECTED_SECOND_DECIDE_CHANGED,
} from '../fixtures/approval-broker-data.ts';
import { fakeCodedError } from '../fixtures/errors.ts';

/** 時限永遠不到的計時器。 */
const never = { setTimer: () => FAKE_NEVER_TIMER_ID, clearTimer: () => undefined };

function setup(clock: { now: number } = { now: FAKE_APPROVAL_NOW }, wrap: (store: PendingSendRepository) => ApprovalStore = (store) => store) {
  const db = openDatabase(':memory:');
  migrate(db);
  const store = new PendingSendRepository(db);
  let next = 0;
  const broker = createApprovalBroker({ store: wrap(store), config: { timeoutMs: FAKE_APPROVAL_TIMEOUT_MS }, now: () => clock.now,
    newId: () => `${FAKE_PENDING_ID_PREFIX}${++next}`, ...never });
  const created: PendingSendView[] = [];
  broker.onPendingSendCreated((view) => created.push(view));
  return { store, broker, created };
}

/** 決定時寫入失敗的 store（建立、查詢照常）。 */
function failingDecide(store: PendingSendRepository): ApprovalStore {
  return {
    create: (entry) => { store.create(entry); },
    decide: () => { throw fakeCodedError(FAKE_STORE_ERROR_CODE); },
    listPending: () => store.listPending(),
  };
}

describe('approval broker', () => {
  it('creates a pending row, announces it, and resolves approved when approved', async () => {
    const { store, broker, created } = setup();
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    expect(created).toEqual([FAKE_CREATED_VIEW]);
    expect(broker.listPending().map((view) => view.id)).toEqual([FAKE_PENDING_ID]);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_PENDING_ROW);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_OK);
    expect(await waiting).toEqual(FAKE_OUTCOME_APPROVED);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_APPROVED_ROW);
    expect(broker.listPending()).toEqual(EXPECTED_NO_PENDING);
  });

  it('resolves rejected when rejected, and a second decision is refused', async () => {
    const { store, broker } = setup();
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    expect(broker.reject(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_OK);
    expect(await waiting).toEqual(FAKE_OUTCOME_REJECTED);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_REJECTED_ROW);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_NOT_PENDING);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_REJECTED_ROW);
  });

  it('expires instead of approving once the time limit has passed, and it can no longer be approved', async () => {
    const clock = { now: FAKE_APPROVAL_NOW };
    const { store, broker } = setup(clock);
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    clock.now = FAKE_APPROVAL_DEADLINE;
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_EXPIRED);
    expect(await waiting).toEqual(FAKE_OUTCOME_EXPIRED);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_EXPIRED_AT_DEADLINE_ROW);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_NOT_PENDING);
  });

  it('approves just before the time limit', async () => {
    const clock = { now: FAKE_APPROVAL_NOW };
    const { broker } = setup(clock);
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    clock.now = FAKE_APPROVAL_JUST_BEFORE_DEADLINE;
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_OK);
    expect(await waiting).toEqual(FAKE_OUTCOME_APPROVED);
  });

  it('treats an already dropped connection as cancelled, stores it as expired, and never announces it', async () => {
    const { store, broker, created } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await broker.request(FAKE_APPROVAL_REQUEST, controller.signal)).toEqual(FAKE_OUTCOME_CANCELLED);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_CANCELLED_ROW);
    expect(created).toEqual(EXPECTED_NO_CREATED_EVENTS);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_NOT_PENDING);
  });

  it('treats a connection dropped while waiting as cancelled', async () => {
    const { store, broker } = setup();
    const controller = new AbortController();
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, controller.signal);
    controller.abort();
    expect(await waiting).toEqual(FAKE_OUTCOME_CANCELLED);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_CANCELLED_ROW);
  });

  it('ends the wait with the lower code when a cancel cannot be written, announces it as failed, and refuses a later approval', async () => {
    const { store, broker } = setup({ now: FAKE_APPROVAL_NOW }, failingDecide);
    const decided: unknown[] = [];
    broker.onPendingSendDecided((event) => decided.push(event));
    const controller = new AbortController();
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, controller.signal);
    controller.abort();
    expect(await waiting).toEqual(FAKE_OUTCOME_STORE_FAILED);
    expect(decided).toEqual(FAKE_FAILED_DECIDED_EVENTS);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_NOT_PENDING);
    expect(broker.listPending()).toEqual(EXPECTED_NO_PENDING);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_PENDING_ROW);
  });

  it('ends the wait when an approval cannot be written', async () => {
    const { broker } = setup({ now: FAKE_APPROVAL_NOW }, failingDecide);
    const waiting = broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    expect(broker.approve(FAKE_PENDING_ID)).toEqual(FAKE_DECISION_STORE_FAILED);
    expect(await waiting).toEqual(FAKE_OUTCOME_STORE_FAILED);
  });

  it('refuses to decide an unknown id', () => {
    expect(setup().broker.reject(FAKE_UNKNOWN_PENDING_ID)).toEqual(FAKE_DECISION_NOT_PENDING);
  });

  it('expires pending rows left from an earlier run that nobody waits for', () => {
    const { store, broker } = setup();
    store.create(FAKE_ORPHAN_ENTRY);
    void broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal);
    expect(broker.expireOrphans()).toEqual(FAKE_ORPHAN_IDS);
    expect(store.get(FAKE_ORPHAN_ENTRY.id)).toEqual(FAKE_ORPHAN_EXPIRED_ROW);
    expect(store.get(FAKE_PENDING_ID)).toEqual(FAKE_PENDING_ROW);
  });

  it('reports a failed write without waiting', async () => {
    const broker = createApprovalBroker({
      store: { create: () => { throw fakeCodedError(FAKE_STORE_ERROR_CODE); }, decide: () => FAKE_DECIDE_NOT_CHANGED,
        listPending: () => FAKE_NO_PENDING_ENTRIES },
      config: { timeoutMs: FAKE_APPROVAL_TIMEOUT_MS },
      ...never,
    });
    expect(await broker.request(FAKE_APPROVAL_REQUEST, new AbortController().signal)).toEqual(FAKE_OUTCOME_STORE_FAILED);
  });
});

describe('PendingSendRepository', () => {
  it('changes a row only once and only from pending, and rejects an invalid decision', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const store = new PendingSendRepository(db);
    store.create(FAKE_REPO_ENTRY);
    expect(store.decide(FAKE_REPO_ENTRY.id, FAKE_REPO_APPROVED_STATE, FAKE_REPO_APPROVED_AT)).toBe(EXPECTED_FIRST_DECIDE_CHANGED);
    expect(store.decide(FAKE_REPO_ENTRY.id, FAKE_REPO_REJECTED_STATE, FAKE_REPO_REJECTED_AT)).toBe(EXPECTED_SECOND_DECIDE_CHANGED);
    expect(store.get(FAKE_REPO_ENTRY.id)).toEqual(FAKE_REPO_APPROVED_ROW);
    expect(store.listPending()).toEqual(EXPECTED_NO_PENDING);
    expect(() => store.decide(FAKE_REPO_ENTRY.id, FAKE_REPO_INVALID_STATE as never, FAKE_REPO_INVALID_AT)).toThrow(FAKE_REPO_INVALID_STATE_ERROR);
    expect(() => store.create(FAKE_REPO_BAD_JSON_ENTRY)).toThrow();
  });
});
