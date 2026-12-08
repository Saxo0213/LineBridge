// T4.1：訂閱 main 推送的儀表板事件（window.lineBridge.dashboard.onEvent），更新儀表板的 state。
// 狀態轉換是純函式 reduceDashboardEvent；T4.2～T4.5 的元件讀這個 state。
import { useEffect, useReducer } from 'react';
import type { DashboardEvent, DashboardPendingSend, DashboardSyncState } from '../../shared/ipc-contract.js';
import { lineBridge } from '../api.js';

export interface DashboardEventState {
  /** 最新的同步狀態；還沒收到時為 null。 */
  sync: { state: DashboardSyncState; code: string | null; retryInMs: number | null } | null;
  /** 最後一輪監控結束的時間（ISO）；還沒收到時為 null。 */
  lastRoundAt: string | null;
  /** 等待核准的送出（舊到新），結束等待時移除。 */
  pending: DashboardPendingSend[];
  /** send_log 新增的次數：送出紀錄元件依這個值重新讀取。 */
  sendLogVersion: number;
}

export const INITIAL_DASHBOARD_EVENT_STATE: DashboardEventState = { sync: null, lastRoundAt: null, pending: [], sendLogVersion: 0 };

/** 純函式：收到一個事件後的 state。 */
export function reduceDashboardEvent(state: DashboardEventState, event: DashboardEvent): DashboardEventState {
  switch (event.type) {
    case 'syncStatus':
      return { ...state, sync: { state: event.state, code: event.code, retryInMs: event.retryInMs } };
    case 'syncRoundComplete':
      return { ...state, lastRoundAt: event.at };
    case 'pendingSendCreated': {
      const pending: DashboardPendingSend = { id: event.id, chatType: event.chatType, chatId: event.chatId, items: event.items,
        requestedAt: event.requestedAt, expiresAt: event.expiresAt };
      return { ...state, pending: [...state.pending.filter((item) => item.id !== pending.id), pending] };
    }
    case 'pendingSendResolved':
      return { ...state, pending: state.pending.filter((item) => item.id !== event.id) };
    case 'sendLogAppended':
      return { ...state, sendLogVersion: state.sendLogVersion + 1 };
    default:
      return state;
  }
}

export function useDashboardEvents(): DashboardEventState {
  const [state, dispatch] = useReducer(reduceDashboardEvent, INITIAL_DASHBOARD_EVENT_STATE);
  useEffect(() => lineBridge().dashboard.onEvent(dispatch), []);
  return state;
}
