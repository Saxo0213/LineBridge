// T4.1：main 的單一 event bus（同步呼叫，沒有佇列）。LineBridge 新寫。
import type { DashboardEventListener, EventBus, EventBusOptions } from './index.js';

/** 純函式：例外 → 下層代碼。只取代碼形式的字串（小寫或大寫加底線），不取自由文字。 */
export function listenerCauseOf(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  if (/^[a-z][a-z0-9_]{0,63}$/.test(error.message)) return error.message;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : null;
}

export function createEventBus(options: EventBusOptions = {}): EventBus {
  const listeners = new Set<DashboardEventListener>();
  return {
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch (error) {
          options.onListenerError?.({ code: 'events_listener_failed', type: event.type, cause: listenerCauseOf(error) });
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
