// F5 核准元件（approval broker；F4〈系統元件〉「核准」、F5〈規則〉）。LineBridge 新寫，不參考 LINEJS（F5 開頭）。
// confirm 等級的送出：建立一筆 pending_sends（pending），發出 pendingSendCreated 事件，MCP 呼叫一直等到有結果才回傳：
// - approve(id)：approved，呼叫者接著把項目放進送出佇列。
// - reject(id)：rejected，不送出。
// - 超過 timeoutMs（F5：600 秒）沒有決定：expired，不送出。
// - 等待中 MCP 的 HTTP 連線中斷（signal 中止）：視為取消。pending_sends 沒有 cancelled 狀態，所以存成 expired（之後不能再核准），
//   回傳 cancelled 讓呼叫者區分。
// 不寫 send_log、不送出：結果交給呼叫者（dispatcher 組合紀錄元件與送出佇列，F4〈系統元件〉）。
// 程式重新啟動後，上一次留下的 pending 沒有人在等，expireOrphans() 把它們改成 expired，避免核准後沒有人送出。

/**
 * 核准元件的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - `approval_rejected`、`approval_expired`、`approval_cancelled`：等待的結果（給呼叫者寫 send_log 的 error）。
 * - `approval_store_failed`：寫 pending_sends 失敗，沒有建立待核准項目。
 * - `approval_not_pending`：approve／reject 的 id 不存在、已經決定過，或沒有呼叫在等它。
 */
export const APPROVAL_ERROR_CODES = ['approval_rejected', 'approval_expired', 'approval_cancelled', 'approval_store_failed',
  'approval_not_pending'] as const;
export type ApprovalErrorCode = typeof APPROVAL_ERROR_CODES[number];

/** 核准元件需要的 pending_sends 讀寫契約（db 的 PendingSendRepository 符合）。 */
export interface ApprovalStore {
  create(entry: { id: string; chatType: string; chatId: string; itemsJson: string; requestedAt: number }): void;
  decide(id: string, state: 'approved' | 'rejected' | 'expired', decidedAt: number): boolean;
  listPending(): { id: string; chatType: string; chatId: string; itemsJson: string; requestedAt: number }[];
}

export interface ApprovalConfig {
  /** 等待核准的上限（毫秒；F5：600 秒）。 */
  timeoutMs: number;
}

export interface ApprovalDeps {
  store: ApprovalStore;
  config: ApprovalConfig;
  now?: () => number;
  newId?: () => string;
  /** 計時器（預設 setTimeout，unref：不讓計時器撐住程序）。 */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** 給儀表板（T4.5）的待核准項目。 */
export interface PendingSendView {
  id: string;
  chatType: string;
  chatId: string;
  items: unknown;
  requestedAt: number;
  expiresAt: number;
}

export type ApprovalOutcome =
  | { outcome: 'approved'; id: string }
  | { outcome: 'rejected' | 'expired' | 'cancelled'; id: string; code: ApprovalErrorCode }
  | { outcome: 'error'; code: 'approval_store_failed' };

export type ApprovalDecideResult = { ok: true } | { ok: false; code: 'approval_not_pending' };

export interface ApprovalRequest {
  chatType: string;
  chatId: string;
  /** 要送出的項目（存成 pending_sends.items_json）。 */
  items: readonly unknown[];
}

export interface ApprovalBroker {
  /** 建立待核准項目並等待結果。 */
  request(request: ApprovalRequest, signal: AbortSignal): Promise<ApprovalOutcome>;
  approve(id: string): ApprovalDecideResult;
  reject(id: string): ApprovalDecideResult;
  /** 目前在等待的待核准項目（舊到新）。 */
  listPending(): PendingSendView[];
  /** 把 DB 裡沒有呼叫在等的 pending 改成 expired（啟動時呼叫），回傳改到的 id。 */
  expireOrphans(): string[];
  /** 訂閱事件；回傳取消訂閱的函式。 */
  onPendingSendCreated(listener: (pending: PendingSendView) => void): () => void;
  onPendingSendDecided(listener: (decided: { id: string; state: 'approved' | 'rejected' | 'expired' }) => void): () => void;
}

interface Waiter {
  view: PendingSendView;
  settle: (outcome: ApprovalOutcome) => void;
}

function defaultSetTimer(callback: () => void, ms: number): unknown {
  const timer = setTimeout(callback, ms);
  timer.unref();
  return timer;
}

export function createApprovalBroker(deps: ApprovalDeps): ApprovalBroker {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const setTimer = deps.setTimer ?? defaultSetTimer;
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const waiters = new Map<string, Waiter>();
  const createdListeners = new Set<(pending: PendingSendView) => void>();
  const decidedListeners = new Set<(decided: { id: string; state: 'approved' | 'rejected' | 'expired' }) => void>();

  /** 把等待中的那一筆決定成 `state`；DB 沒有改到（已經決定過）時回 false，不通知等待者。 */
  function decide(id: string, state: 'approved' | 'rejected' | 'expired', outcome: ApprovalOutcome): boolean {
    const waiter = waiters.get(id);
    if (!waiter) return false;
    let changed: boolean;
    try { changed = deps.store.decide(id, state, now()); } catch { changed = false; }
    if (!changed) return false;
    waiter.settle(outcome);
    for (const listener of decidedListeners) listener({ id, state });
    return true;
  }

  return {
    request(request, signal) {
      const id = newId();
      const requestedAt = now();
      try {
        deps.store.create({ id, chatType: request.chatType, chatId: request.chatId, itemsJson: JSON.stringify(request.items), requestedAt });
      } catch {
        return Promise.resolve({ outcome: 'error', code: 'approval_store_failed' });
      }
      const view: PendingSendView = { id, chatType: request.chatType, chatId: request.chatId, items: request.items, requestedAt,
        expiresAt: requestedAt + deps.config.timeoutMs };
      return new Promise<ApprovalOutcome>((resolve) => {
        const onAbort = (): void => {
          decide(id, 'expired', { outcome: 'cancelled', id, code: 'approval_cancelled' });
        };
        const timer = setTimer(() => {
          decide(id, 'expired', { outcome: 'expired', id, code: 'approval_expired' });
        }, deps.config.timeoutMs);
        waiters.set(id, {
          view,
          settle(outcome) {
            waiters.delete(id);
            clearTimer(timer);
            signal.removeEventListener('abort', onAbort);
            resolve(outcome);
          },
        });
        signal.addEventListener('abort', onAbort, { once: true });
        for (const listener of createdListeners) listener(view);
        if (signal.aborted) onAbort();
      });
    },

    approve(id) {
      return decide(id, 'approved', { outcome: 'approved', id }) ? { ok: true } : { ok: false, code: 'approval_not_pending' };
    },

    reject(id) {
      return decide(id, 'rejected', { outcome: 'rejected', id, code: 'approval_rejected' }) ? { ok: true } : { ok: false, code: 'approval_not_pending' };
    },

    listPending() {
      return [...waiters.values()].map((waiter) => waiter.view).sort((a, b) => a.requestedAt - b.requestedAt);
    },

    expireOrphans() {
      const expired: string[] = [];
      for (const row of deps.store.listPending()) {
        if (waiters.has(row.id)) continue;
        if (deps.store.decide(row.id, 'expired', now())) expired.push(row.id);
      }
      return expired;
    },

    onPendingSendCreated(listener) {
      createdListeners.add(listener);
      return () => { createdListeners.delete(listener); };
    },

    onPendingSendDecided(listener) {
      decidedListeners.add(listener);
      return () => { decidedListeners.delete(listener); };
    },
  };
}
