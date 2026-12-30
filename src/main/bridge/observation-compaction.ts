// 〔補強〕LineBridge 新增：背景整理舊資料，拿掉觀察列裡與訊息重複的原始資料（規則在 db 的 compactNextObservationPage）。
// 一次處理一頁、每頁之間暫停，讓主程式先處理同步與畫面；中途關閉程式時，下次啟動從記錄的位置接著做。
import type { ObservationCompactionStore } from '../db/index.js';

export interface ObservationCompactionOptions {
  readonly store: ObservationCompactionStore;
  readonly signal: AbortSignal;
  /** 一頁的列數。 */
  readonly pageSize: number;
  /** 每頁之間暫停的毫秒數。 */
  readonly pauseMs: number;
  /** 整理完（或停止）時記一筆：拿掉了幾列、是否因關閉而停止。 */
  readonly onFinished?: (summary: { compacted: number; stopped: boolean }) => void;
  readonly onError?: (error: unknown) => void;
}

/** 在背景執行到整理完或 signal 中止為止。It never throws. */
export async function runObservationCompaction(options: ObservationCompactionOptions): Promise<void> {
  let compacted = 0;
  try {
    for (;;) {
      if (options.signal.aborted) {
        if (compacted > 0) options.onFinished?.({ compacted, stopped: true });
        return;
      }
      const page = options.store.compactNextObservationPage({ limit: options.pageSize });
      compacted += page.compacted;
      if (page.done) {
        if (compacted > 0) options.onFinished?.({ compacted, stopped: false });
        return;
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, options.pauseMs); });
    }
  } catch (error) {
    try { options.onError?.(error); } catch { /* Diagnostics never change compaction state. */ }
  }
}
