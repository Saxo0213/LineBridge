// F9〔補強〕：agent 的工具詢問交給儀表板「確認／取消」，60 秒沒回答就是 cancelled（LineBridge 新寫）。
// 只在記憶體；不寫 log、不存 agent 的參數，只有標題與類別。
import { randomUUID } from 'node:crypto';
import type { AgentPermissionQuestion } from './agent-runner.js';

export const PERMISSION_QUESTION_TIMEOUT_MS = 60_000;

export interface PendingPermissionQuestion extends AgentPermissionQuestion {
  id: string;
  expiresAt: number;
}

interface Waiter {
  question: PendingPermissionQuestion;
  resolve: (decision: 'allow' | 'reject' | 'cancelled') => void;
  timer: NodeJS.Timeout;
}

export class PermissionQuestions {
  private readonly waiters = new Map<string, Waiter>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly timeoutMs = PERMISSION_QUESTION_TIMEOUT_MS, private readonly now: () => number = Date.now) {}

  /** AgentRunnerDeps.askUser：等使用者回答；signal 中止或到期時回 cancelled。 */
  ask(question: AgentPermissionQuestion, signal: AbortSignal): Promise<'allow' | 'reject' | 'cancelled'> {
    if (signal.aborted) return Promise.resolve('cancelled');
    return new Promise((resolve) => {
      const id = randomUUID();
      const finish = (decision: 'allow' | 'reject' | 'cancelled'): void => {
        const waiter = this.waiters.get(id);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        this.waiters.delete(id);
        signal.removeEventListener('abort', onAbort);
        resolve(decision);
        this.changed();
      };
      const onAbort = (): void => finish('cancelled');
      const timer = setTimeout(() => finish('cancelled'), this.timeoutMs);
      timer.unref();
      this.waiters.set(id, { question: { id, title: question.title, kind: question.kind, expiresAt: this.now() + this.timeoutMs },
        resolve: finish, timer });
      signal.addEventListener('abort', onAbort, { once: true });
      this.changed();
    });
  }

  /** 儀表板的確認／取消；已結束的詢問回 false。 */
  decide(id: string, decision: 'allow' | 'reject'): boolean {
    const waiter = this.waiters.get(id);
    if (!waiter) return false;
    waiter.resolve(decision);
    return true;
  }

  list(): PendingPermissionQuestion[] {
    return [...this.waiters.values()].map((waiter) => ({ ...waiter.question }));
  }

  /** 清單改變時通知（儀表板重新讀取）。回傳取消訂閱的函式。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 全部回 cancelled（LineBridge 結束）。 */
  cancelAll(): void {
    for (const waiter of [...this.waiters.values()]) waiter.resolve('cancelled');
  }

  private changed(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* 通知失敗不影響詢問 */ }
    }
  }
}
