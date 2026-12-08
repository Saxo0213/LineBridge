// T4.3 同步狀態區塊的資料（F6〈畫面區塊〉：bridge 狀態、最後一次 poll 的時間、初次匯入進度）。LineBridge 新寫。
// main（保存最新值，給視窗開啟時讀）和 renderer（收到事件、讀到快照時更新）共用這裡的純函式。
// 新舊一律比 seq（main 依發出順序給的序號），不看到達順序：每個欄位各記最後一次更新的 seq，較大的才採用（審查第 2 輪 P2）。
import type { DashboardEvent, DashboardSyncSnapshot } from './ipc-contract.js';

export const INITIAL_SYNC_SNAPSHOT: DashboardSyncSnapshot = { status: null, lastPollAt: null, progress: null,
  versions: { status: 0, lastPollAt: 0, progress: 0 } };

/** 純函式：收到一個事件後的同步狀態。和同步無關的事件、或 seq 不比目前新的事件，回傳原本的物件。 */
export function reduceSyncSnapshot(snapshot: DashboardSyncSnapshot, event: DashboardEvent): DashboardSyncSnapshot {
  switch (event.type) {
    case 'syncStatus':
      if (event.seq <= snapshot.versions.status) return snapshot;
      return { ...snapshot, status: { state: event.state, code: event.code, retryInMs: event.retryInMs },
        versions: { ...snapshot.versions, status: event.seq } };
    case 'syncPolled':
      if (event.seq <= snapshot.versions.lastPollAt) return snapshot;
      return { ...snapshot, lastPollAt: event.at, versions: { ...snapshot.versions, lastPollAt: event.seq } };
    case 'syncProgress':
      if (event.seq <= snapshot.versions.progress) return snapshot;
      return { ...snapshot, progress: { stage: event.stage, copiedBytes: event.copiedBytes, totalBytes: event.totalBytes,
        committedRows: event.committedRows, eligibleRows: event.eligibleRows }, versions: { ...snapshot.versions, progress: event.seq } };
    default:
      return snapshot;
  }
}

/** 純函式：合併目前的值與讀到的快照，每個欄位取 seq 較大的一方。 */
export function mergeSyncSnapshot(current: DashboardSyncSnapshot, incoming: DashboardSyncSnapshot): DashboardSyncSnapshot {
  const status = incoming.versions.status > current.versions.status ? incoming : current;
  const poll = incoming.versions.lastPollAt > current.versions.lastPollAt ? incoming : current;
  const progress = incoming.versions.progress > current.versions.progress ? incoming : current;
  return {
    status: status.status,
    lastPollAt: poll.lastPollAt,
    progress: progress.progress,
    versions: { status: status.versions.status, lastPollAt: poll.versions.lastPollAt, progress: progress.versions.progress },
  };
}
