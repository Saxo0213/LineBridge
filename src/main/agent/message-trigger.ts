// F9 message_received 的觸發（LineBridge 新寫）：同步一輪結束時，把水位之後別人傳來的新訊息排成事件。
// - 水位在同步第一次進入監控時設成目前最大 rowid：初次匯入與啟動前的訊息不觸發。
// - agent 沒開或沒選 message_received 時只推進水位，之後打開不會一次湧進舊訊息。
// - 一輪最多讀 MAX_ROWS_PER_ROUND 列；讀滿時下一輪接著讀。
import { messageEventsFrom, type IncomingMessage } from './message-events.js';
import type { AgentEvent } from './index.js';

export const MAX_ROWS_PER_ROUND = 500;

export interface MessageTriggerDeps {
  wanted(): boolean;
  maxRowid(): number;
  /** 水位之後別人傳來的訊息；自己的帳號讀不到時回 null（不觸發，水位不動）。 */
  listAfter(afterRowid: number, limit: number): (IncomingMessage & { rowid: number })[] | null;
  isHidden(chatType: string, chatId: string): boolean;
  enqueue(event: AgentEvent): void;
}

export class MessageTrigger {
  private watermark: number | null = null;

  constructor(private readonly deps: MessageTriggerDeps) {}

  get currentWatermark(): number | null {
    return this.watermark;
  }

  /** 同步進入監控。已經有水位（重試後回到監控）時不改，期間的新訊息照樣觸發。 */
  onMonitoring(): void {
    if (this.watermark === null) this.watermark = this.deps.maxRowid();
  }

  /** 同步一輪結束而且有資料變動。回傳排進佇列的事件數。 */
  onRoundComplete(): number {
    if (this.watermark === null) return 0;
    if (!this.deps.wanted()) {
      this.watermark = this.deps.maxRowid();
      return 0;
    }
    const rows = this.deps.listAfter(this.watermark, MAX_ROWS_PER_ROUND);
    if (rows === null) return 0;
    const last = rows.at(-1)?.rowid ?? this.watermark;
    // 讀不滿代表已讀到最後：水位跳到目前最大值（中間是自己的訊息）。listAfter 與 maxRowid 都是同步查詢，中間不會有新寫入。
    this.watermark = rows.length < MAX_ROWS_PER_ROUND ? Math.max(last, this.deps.maxRowid()) : last;
    const events = messageEventsFrom(rows, this.deps.isHidden);
    for (const event of events) this.deps.enqueue(event);
    return events.length;
  }
}
