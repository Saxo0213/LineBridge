// events 模組對外介面（T4.1；ARCHITECTURE〈模組依賴方向〉「需要通知的事件用 main 裡的單一 event bus」）。
// 發出事件的一方（bridge、permissions、system 的接線）與訂閱的一方（ipc 轉給 renderer）只依賴這個介面，彼此不 import。
// 實作在 src/main/index.ts 建立一個，再傳給接線處。事件型別在 shared/ipc-contract.ts（renderer 也要用）。
import type { DashboardEvent } from '../../shared/ipc-contract.js';

export type { DashboardEvent, DashboardEventType } from '../../shared/ipc-contract.js';
export { DASHBOARD_EVENT_TYPES } from '../../shared/ipc-contract.js';

export type DashboardEventListener = (event: DashboardEvent) => void;

export interface EventBus {
  /** 依訂閱順序通知每個訂閱者。某個訂閱者丟出例外時，不影響其他訂閱者，也不影響發出的一方（例外交給 onListenerError）。 */
  emit(event: DashboardEvent): void;
  /** 訂閱所有事件；回傳取消訂閱的函式。 */
  subscribe(listener: DashboardEventListener): () => void;
}

/**
 * event bus 的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - events_listener_failed：訂閱者丟出例外。`cause` 是下層代碼（代碼形式的 error.message，或 error.code），沒有時為 null；
 *   不傳例外的自由文字或事件內容。
 */
export const EVENT_BUS_ERROR_CODES = ['events_listener_failed'] as const;
export type EventBusErrorCode = (typeof EVENT_BUS_ERROR_CODES)[number];

export interface EventBusOptions {
  /** 訂閱者丟出例外時通知組裝點記 log：代碼、事件類型、下層代碼。 */
  onListenerError?: (failure: { code: EventBusErrorCode; type: DashboardEvent['type']; cause: string | null }) => void;
}

export { createEventBus, listenerCauseOf } from './event-bus.js';
