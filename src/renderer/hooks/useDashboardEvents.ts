// T4.1：訂閱 main 推送的儀表板事件（window.lineBridge.dashboard.onEvent），更新儀表板的 state。
// 狀態轉換是純函式 reduceDashboardEvent；T4.2～T4.5 的元件讀這個 state。
// T4.3：同步狀態用 shared/dashboard-sync.ts 的純函式（和 main 保存的最新值同一組）。視窗開啟時先訂閱事件，再讀一次 main 的最新值；
// 事件與快照到達的順序不固定，每個欄位一律取 seq 較大的值（審查第 1、2 輪 P2），所以任何順序的結果都相同，也不必暫存事件。
import { useEffect, useReducer } from 'react';
import { INITIAL_SYNC_SNAPSHOT, mergeSyncSnapshot, reduceSyncSnapshot } from '../../shared/dashboard-sync.js';
import type { DashboardEvent, DashboardPendingSend, DashboardSyncSnapshot } from '../../shared/ipc-contract.js';
import { dashboardClient, lineBridge } from '../api.js';

export interface DashboardEventState {
  /** 同步狀態區塊：bridge 狀態、最後一次 poll 的時間、匯入進度。 */
  sync: DashboardSyncSnapshot;
  /** 最後一輪「有資料變動」的監控結束時間（ISO）；聊天室列表依這個值重新讀取。還沒收到時為 null。 */
  lastRoundAt: string | null;
  /** 等待核准的送出（舊到新），結束等待時移除。 */
  pending: DashboardPendingSend[];
  /** send_log 新增的次數：送出紀錄元件依這個值重新讀取。 */
  sendLogVersion: number;
  /** agent 工具詢問改變的次數：卡片依這個值重新讀取。 */
  agentQuestionsVersion: number;
}

/** 事件，或視窗開啟時讀到的同步狀態最新值。 */
export type DashboardAction = DashboardEvent | { type: 'syncSnapshot'; snapshot: DashboardSyncSnapshot };

export const INITIAL_DASHBOARD_EVENT_STATE: DashboardEventState = { sync: INITIAL_SYNC_SNAPSHOT, lastRoundAt: null, pending: [], sendLogVersion: 0,
  agentQuestionsVersion: 0 };

/** 純函式：收到一個事件後的 state。 */
export function reduceDashboardEvent(state: DashboardEventState, action: DashboardAction): DashboardEventState {
  switch (action.type) {
    case 'syncSnapshot':
      return { ...state, sync: mergeSyncSnapshot(state.sync, action.snapshot) };
    case 'syncStatus':
    case 'syncPolled':
    case 'syncProgress':
      return { ...state, sync: reduceSyncSnapshot(state.sync, action) };
    case 'syncRoundComplete':
      return { ...state, lastRoundAt: action.at };
    case 'pendingSendCreated': {
      const pending: DashboardPendingSend = { id: action.id, chatType: action.chatType, chatId: action.chatId, items: action.items,
        requestedAt: action.requestedAt, expiresAt: action.expiresAt };
      return { ...state, pending: [...state.pending.filter((item) => item.id !== pending.id), pending] };
    }
    case 'pendingSendResolved':
      return { ...state, pending: state.pending.filter((item) => item.id !== action.id) };
    case 'sendLogAppended':
      return { ...state, sendLogVersion: state.sendLogVersion + 1 };
    case 'agentQuestionsChanged':
      return { ...state, agentQuestionsVersion: state.agentQuestionsVersion + 1 };
    default:
      return state;
  }
}

export function useDashboardEvents(): DashboardEventState {
  const [state, dispatch] = useReducer(reduceDashboardEvent, INITIAL_DASHBOARD_EVENT_STATE);
  useEffect(() => {
    const stop = lineBridge().dashboard.onEvent(dispatch);
    let active = true;
    // 讀不到時保留事件更新的值（沒有事件時畫面顯示「尚未取得」）。
    dashboardClient().getSyncSnapshot().then((snapshot) => { if (active) dispatch({ type: 'syncSnapshot', snapshot }); }, () => undefined);
    return () => { active = false; stop(); };
  }, []);
  return state;
}
