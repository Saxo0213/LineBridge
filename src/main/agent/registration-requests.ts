// F9〈agent 登記〉〔補強〕：外部 agent 用 MCP 要求登記，儀表板「確認／取消」，60 秒沒回答就是 expired（LineBridge 新寫）。
// - 同一時間只收一筆：還有一筆在等時，新的要求回 busy（避免洗版）。
// - 只在記憶體；不寫 log。
import { randomUUID } from 'node:crypto';

export const REGISTRATION_REQUEST_TIMEOUT_MS = 60_000;

export interface RegistrationRequest {
  name: string;
  accountFolder: string;
}

export interface PendingRegistrationRequest extends RegistrationRequest {
  id: string;
  expiresAt: number;
}

export type RegistrationDecision = 'approved' | 'rejected' | 'expired' | 'cancelled' | 'busy';

interface Waiter {
  request: PendingRegistrationRequest;
  resolve: (decision: RegistrationDecision) => void;
}

export class RegistrationRequests {
  private waiter: Waiter | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly timeoutMs = REGISTRATION_REQUEST_TIMEOUT_MS, private readonly now: () => number = Date.now) {}

  /** 等使用者回答；signal 中止（MCP request 結束）時回 cancelled。 */
  ask(request: RegistrationRequest, signal: AbortSignal): Promise<RegistrationDecision> {
    if (signal.aborted) return Promise.resolve('cancelled');
    if (this.waiter) return Promise.resolve('busy');
    return new Promise((resolve) => {
      const id = randomUUID();
      const finish = (decision: RegistrationDecision): void => {
        if (this.waiter?.request.id !== id) return;
        clearTimeout(timer);
        this.waiter = undefined;
        signal.removeEventListener('abort', onAbort);
        resolve(decision);
        this.changed();
      };
      const onAbort = (): void => finish('cancelled');
      const timer = setTimeout(() => finish('expired'), this.timeoutMs);
      timer.unref();
      this.waiter = { request: { id, name: request.name, accountFolder: request.accountFolder, expiresAt: this.now() + this.timeoutMs },
        resolve: finish };
      signal.addEventListener('abort', onAbort, { once: true });
      this.changed();
    });
  }

  /** 儀表板的確認／取消；已結束或不是這一筆回 false。 */
  decide(id: string, approve: boolean): boolean {
    if (this.waiter?.request.id !== id) return false;
    this.waiter.resolve(approve ? 'approved' : 'rejected');
    return true;
  }

  list(): PendingRegistrationRequest[] {
    return this.waiter ? [{ ...this.waiter.request }] : [];
  }

  /** 清單改變時通知（儀表板重新讀取）。回傳取消訂閱的函式。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** LineBridge 結束。 */
  cancelAll(): void {
    this.waiter?.resolve('cancelled');
  }

  private changed(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* 通知失敗不影響要求 */ }
    }
  }
}
