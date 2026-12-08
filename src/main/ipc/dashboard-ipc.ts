// F6 儀表板的 IPC（T4.1）：把 main 的儀表板事件轉給 renderer。只轉送 DASHBOARD_EVENT_TYPES 裡的事件類型。
// 不 import events 模組：訂閱函式由 src/main/index.ts 傳入（ARCHITECTURE〈模組化介面〉）。
// T4.2～T4.5 的讀取與操作 handler 之後加在這個檔案。
import { DASHBOARD_EVENT_TYPES, IPC_CHANNELS, type DashboardEvent } from '../../shared/ipc-contract.js';
import type { DashboardEventSink, DashboardEventSubscribe } from './index.js';

const KNOWN_TYPES: ReadonlySet<string> = new Set(DASHBOARD_EVENT_TYPES);

/** 純函式：要轉給 renderer 的事件；不認得的類型回 null（不轉送）。 */
export function dashboardEventForRenderer(event: DashboardEvent): DashboardEvent | null {
  return KNOWN_TYPES.has(event.type) ? event : null;
}

/** 訂閱事件並轉給 renderer；回傳取消訂閱的函式。sink 在沒有視窗時應直接略過。 */
export function forwardDashboardEvents(subscribe: DashboardEventSubscribe, sink: DashboardEventSink): () => void {
  return subscribe((event) => {
    const forwarded = dashboardEventForRenderer(event);
    if (forwarded) sink(IPC_CHANNELS.dashboardEvent, forwarded);
  });
}
