// T4.1：main 的單一 event bus（同步呼叫，沒有佇列）。LineBridge 新寫。
import type { DashboardEventListener, EventBus, EventBusOptions } from './index.js';

export function createEventBus(options: EventBusOptions = {}): EventBus {
  const listeners = new Set<DashboardEventListener>();
  return {
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch {
          options.onListenerError?.(event.type);
        }
      }
    },
    subscribe(listener) {
      // 每次訂閱各自獨立（同一個函式訂閱兩次會收到兩次）；回傳的取消函式只取消這一次訂閱，重複呼叫無害。
      const wrapped: DashboardEventListener = (event) => listener(event);
      listeners.add(wrapped);
      return () => { listeners.delete(wrapped); };
    },
  };
}
