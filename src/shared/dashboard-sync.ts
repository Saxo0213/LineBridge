// T4.3 同步狀態區塊的資料（F6〈畫面區塊〉：bridge 狀態、最後一次 poll 的時間、初次匯入進度）。LineBridge 新寫。
// main（保存最新值，給視窗開啟時讀）和 renderer（收到事件時更新）共用同一個純函式。
import type { DashboardEvent, DashboardSyncSnapshot } from './ipc-contract.js';

export const INITIAL_SYNC_SNAPSHOT: DashboardSyncSnapshot = { status: null, lastPollAt: null, progress: null };

/** 純函式：收到一個事件後的同步狀態；和同步無關的事件回傳原本的物件。 */
export function reduceSyncSnapshot(snapshot: DashboardSyncSnapshot, event: DashboardEvent): DashboardSyncSnapshot {
  switch (event.type) {
    case 'syncStatus':
      return { ...snapshot, status: { state: event.state, code: event.code, retryInMs: event.retryInMs } };
    case 'syncPolled':
      return { ...snapshot, lastPollAt: event.at };
    case 'syncProgress':
      return { ...snapshot, progress: { stage: event.stage, copiedBytes: event.copiedBytes, totalBytes: event.totalBytes,
        committedRows: event.committedRows, eligibleRows: event.eligibleRows } };
    default:
      return snapshot;
  }
}
