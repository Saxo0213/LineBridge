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
 * - `approval_store_failed`：寫 pending_sends 失敗（建立失敗，或決定時寫入失敗／那一筆已經不是 pending）。決定時失敗會結束等待，不送出。
 *   有下層代碼時放在 cause。
 * - `approval_not_pending`：approve／reject 的 id 不存在、已經決定過，或沒有呼叫在等它。
 * - approve 時期限已過：改決定成 expired，回 `approval_expired`。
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

/**
 * 等待的結果。error：寫 pending_sends 失敗（建立失敗，或決定時寫入失敗）；這時不送出，也不能再核准。
 * cause＝下層的錯誤代碼（例如 ERR_SQLITE_ERROR），只保留代碼樣式的字串（ARCHITECTURE〈錯誤代碼〉）。
 */
export type ApprovalOutcome =
  | { outcome: 'approved'; id: string }
  | { outcome: 'rejected' | 'expired' | 'cancelled'; id: string; code: ApprovalErrorCode }
  | { outcome: 'error'; code: 'approval_store_failed'; cause?: string };

/** approve／reject 的結果。期限已過時改決定成 expired，回 approval_expired。 */
export type ApprovalDecideResult = { ok: true }
  | { ok: false; code: 'approval_not_pending' | 'approval_expired' }
  | { ok: false; code: 'approval_store_failed'; cause?: string };

export interface PendingSendDecided {
  id: string;
  state: 'approved' | 'rejected' | 'expired' | 'failed';
}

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
  /** 等待結束時通知（給儀表板移除卡片）。failed＝寫 pending_sends 失敗而結束等待（DB 那一筆可能還是 pending，重啟時 expireOrphans 處理）。 */
  onPendingSendDecided(listener: (decided: PendingSendDecided) => void): () => void;
}

interface Waiter {
  view: PendingSendView;
  settle: (outcome: ApprovalOutcome) => void;
}

/** 下層錯誤的代碼（只保留代碼樣式的字串，不帶訊息內容）。 */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(code) ? code : undefined;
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
  const decidedListeners = new Set<(decided: PendingSendDecided) => void>();

  /**
   * 把等待中的那一筆決定成 `state`，通知等待者並結束等待。
   * - 沒有呼叫在等這個 id：not_pending，什麼都不改。
   * - 要核准但期限已過（計時器還沒觸發，例如事件迴圈被卡住）：改決定成 expired（第 1 輪審查 P2）。
   * - 寫入失敗或 DB 那一筆已經不是 pending：等待者收到 error 並結束，之後不能再核准（第 1 輪審查 P1）。
   */
  function decide(id: string, state: 'approved' | 'rejected' | 'expired', outcome: ApprovalOutcome): ApprovalDecideResult {
    const waiter = waiters.get(id);
    if (!waiter) return { ok: false, code: 'approval_not_pending' };
    const at = now();
    if (state === 'approved' && at >= waiter.view.expiresAt) {
      const expired = decide(id, 'expired', { outcome: 'expired', id, code: 'approval_expired' });
      return expired.ok ? { ok: false, code: 'approval_expired' } : expired;
    }
    let changed: boolean;
    let cause: string | undefined;
    try { changed = deps.store.decide(id, state, at); } catch (error) { changed = false; cause = codeOf(error); }
    if (!changed) {
      const failed = { code: 'approval_store_failed' as const, cause: cause ?? 'approval_not_pending' };
      waiter.settle({ outcome: 'error', ...failed });
      // 儀表板要移除這張卡片；DB 沒有改成功，所以用 failed，不說成 expired（第 2 輪審查 P2）。
      for (const listener of decidedListeners) listener({ id, state: 'failed' });
      return { ok: false, ...failed };
    }
    waiter.settle(outcome);
    for (const listener of decidedListeners) listener({ id, state });
    return { ok: true };
  }

  return {
    request(request, signal) {
      const id = newId();
      const requestedAt = now();
      try {
        deps.store.create({ id, chatType: request.chatType, chatId: request.chatId, itemsJson: JSON.stringify(request.items), requestedAt });
      } catch (error) {
        const cause = codeOf(error);
        return Promise.resolve({ outcome: 'error', code: 'approval_store_failed', ...(cause ? { cause } : {}) });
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
        // 呼叫前就已經取消：先決定成 expired，不發建立事件，訂閱者沒有機會核准它（第 1 輪審查 P2）。
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
        for (const listener of createdListeners) listener(view);
      });
    },

    approve(id) {
      return decide(id, 'approved', { outcome: 'approved', id });
    },

    reject(id) {
      return decide(id, 'rejected', { outcome: 'rejected', id, code: 'approval_rejected' });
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
