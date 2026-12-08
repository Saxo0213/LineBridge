// approval-broker 測試的假資料：假的送出請求、假的時刻與期限、預期的決定結果與 pending_sends 資料列、假錯誤代碼。不含任何真實使用者資料。
import { FAKE_DIRECT } from './permissions.ts';

/** 注入的現在時刻（ms）。 */
export const FAKE_APPROVAL_NOW = 1_700_000_000_000;
/** 核准期限（ms）。 */
export const FAKE_APPROVAL_TIMEOUT_MS = 600_000;
/** 期限到的那一刻。 */
export const FAKE_APPROVAL_DEADLINE = FAKE_APPROVAL_NOW + FAKE_APPROVAL_TIMEOUT_MS;
/** 期限前 1 ms。 */
export const FAKE_APPROVAL_JUST_BEFORE_DEADLINE = FAKE_APPROVAL_DEADLINE - 1;

export const FAKE_APPROVAL_ITEMS = [{ type: 'text', text: 'Fake text' }];
export const FAKE_APPROVAL_REQUEST = { chatType: FAKE_DIRECT.chatType, chatId: FAKE_DIRECT.chatId, items: FAKE_APPROVAL_ITEMS };

/** newId 依序產生的 id 前綴；第一個請求的 id 是 FAKE_PENDING_ID。 */
export const FAKE_PENDING_ID_PREFIX = 'pending-';
export const FAKE_PENDING_ID = 'pending-1';
/** 不存在的 pending id。 */
export const FAKE_UNKNOWN_PENDING_ID = 'missing';

/** 建立後廣播的 pending 檢視。 */
export const FAKE_CREATED_VIEW = { id: FAKE_PENDING_ID, ...FAKE_APPROVAL_REQUEST, requestedAt: FAKE_APPROVAL_NOW, expiresAt: FAKE_APPROVAL_DEADLINE };

/** 建立後 pending_sends 的資料列。 */
export const FAKE_PENDING_ROW = { id: FAKE_PENDING_ID, chatType: FAKE_APPROVAL_REQUEST.chatType, chatId: FAKE_APPROVAL_REQUEST.chatId,
  itemsJson: JSON.stringify(FAKE_APPROVAL_ITEMS), requestedAt: FAKE_APPROVAL_NOW, state: 'pending', decidedAt: null };
export const FAKE_APPROVED_ROW = { ...FAKE_PENDING_ROW, state: 'approved', decidedAt: FAKE_APPROVAL_NOW };
export const FAKE_REJECTED_ROW = { ...FAKE_PENDING_ROW, state: 'rejected', decidedAt: FAKE_APPROVAL_NOW };
export const FAKE_EXPIRED_AT_DEADLINE_ROW = { ...FAKE_PENDING_ROW, state: 'expired', decidedAt: FAKE_APPROVAL_DEADLINE };
export const FAKE_CANCELLED_ROW = { ...FAKE_PENDING_ROW, state: 'expired', decidedAt: FAKE_APPROVAL_NOW };

export const FAKE_DECISION_OK = { ok: true };
export const FAKE_DECISION_NOT_PENDING = { ok: false, code: 'approval_not_pending' };
export const FAKE_DECISION_EXPIRED = { ok: false, code: 'approval_expired' };

export const FAKE_OUTCOME_APPROVED = { outcome: 'approved', id: FAKE_PENDING_ID };
export const FAKE_OUTCOME_REJECTED = { outcome: 'rejected', id: FAKE_PENDING_ID, code: 'approval_rejected' };
export const FAKE_OUTCOME_EXPIRED = { outcome: 'expired', id: FAKE_PENDING_ID, code: 'approval_expired' };
export const FAKE_OUTCOME_CANCELLED = { outcome: 'cancelled', id: FAKE_PENDING_ID, code: 'approval_cancelled' };

/** store 寫入失敗時，假錯誤帶的代碼。 */
export const FAKE_STORE_ERROR_CODE = 'ERR_SQLITE_ERROR';
export const FAKE_OUTCOME_STORE_FAILED = { outcome: 'error', code: 'approval_store_failed', cause: FAKE_STORE_ERROR_CODE };
export const FAKE_DECISION_STORE_FAILED = { ok: false, code: 'approval_store_failed', cause: FAKE_STORE_ERROR_CODE };
/** 取消寫不進去時廣播的決定事件。 */
export const FAKE_FAILED_DECIDED_EVENTS = [{ id: FAKE_PENDING_ID, state: 'failed' }];

/** 上一次執行留下、沒人在等的 pending 列。 */
export const FAKE_ORPHAN_ENTRY = { id: 'old-1', chatType: 'group', chatId: 'g1', itemsJson: '[]', requestedAt: FAKE_APPROVAL_NOW - 10 } as const;
export const FAKE_ORPHAN_IDS = [FAKE_ORPHAN_ENTRY.id];
export const FAKE_ORPHAN_EXPIRED_ROW = { ...FAKE_ORPHAN_ENTRY, state: 'expired', decidedAt: FAKE_APPROVAL_NOW };

/** PendingSendRepository 直接測試用的列與決定時刻。 */
export const FAKE_REPO_ENTRY = { id: 'p1', chatType: 'direct', chatId: 'c1', itemsJson: '[]', requestedAt: 1 } as const;
export const FAKE_REPO_APPROVED_AT = 2;
export const FAKE_REPO_REJECTED_AT = 3;
export const FAKE_REPO_INVALID_AT = 4;
/** PendingSendRepository.decide 的決定輸入：核准、拒絕，以及不合法的 pending。 */
export const FAKE_REPO_APPROVED_STATE = 'approved' as const;
export const FAKE_REPO_REJECTED_STATE = 'rejected' as const;
export const FAKE_REPO_INVALID_STATE = 'pending';
export const FAKE_REPO_APPROVED_ROW = { ...FAKE_REPO_ENTRY, state: FAKE_REPO_APPROVED_STATE, decidedAt: FAKE_REPO_APPROVED_AT };
export const FAKE_REPO_INVALID_STATE_ERROR = 'pending_send_invalid_state';
/** 時限永遠不到的計時器替身回傳的 timer id。 */
export const FAKE_NEVER_TIMER_ID = 0;
/** 寫入失敗的 store 替身：decide 回 false、沒有等待中的項目。 */
export const FAKE_DECIDE_NOT_CHANGED = false;
export const FAKE_NO_PENDING_ENTRIES: never[] = [];
/** 沒有等待中的項目、沒有廣播任何建立事件。 */
export const EXPECTED_NO_PENDING: readonly unknown[] = [];
export const EXPECTED_NO_CREATED_EVENTS: readonly unknown[] = [];
/** items_json 不是 JSON 的列（寫入要被拒絕）。 */
export const FAKE_REPO_BAD_JSON_ENTRY = { id: 'p2', chatType: 'direct', chatId: 'c1', itemsJson: 'not json', requestedAt: 1 } as const;
/** decide 的預期回傳：第一次從 pending 改成功，第二次已不是 pending、不改。 */
export const EXPECTED_FIRST_DECIDE_CHANGED = true;
export const EXPECTED_SECOND_DECIDE_CHANGED = false;
