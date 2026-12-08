// T7.3 搜尋結果跳轉（LineBridge 新增；審查 T7.3 第 1、2 輪 P2）。
import type { ViewerMessage } from '../../../shared/ipc-contract.js';

// 排序和 DB 分頁的 cursor 一樣用 (occurredAt, messageId)：比已載入最新的一則還新（或沒有任何已載入訊息）時，要從最新一頁往回讀；
// 否則從 cursor 往前分頁。
export function isNewerThanLoaded(result: { occurredAt: string; messageId: string },
  newest: { occurredAt: string; messageId: string } | undefined): boolean {
  if (!newest) return true;
  return result.occurredAt > newest.occurredAt || (result.occurredAt === newest.occurredAt && result.messageId > newest.messageId);
}

/**
 * 跳轉讀到的頁面併入時間軸，結果一定是連續的範圍，cursor 接在 pages 的最後一頁之後：
 * - newer：pages 是從最新一頁往回讀到目標為止，本身就是「最新 → 目標」的連續範圍。直接取代時間軸，
 *   不和已載入的部分拼接（中間可能有沒讀到的缺口）；更舊的部分由「載入較舊」從 cursor 接著讀。
 * - 否則：pages 從目前的 cursor 往前讀，接在已載入最舊那一則之前；已有的訊息不重複加入。
 */
export function mergeJumpPages(current: ViewerMessage[], pages: ViewerMessage[], newer: boolean): ViewerMessage[] {
  const unique = [...new Map(pages.map((item) => [item.messageId, item])).values()];
  if (newer) return byCursorOrder(unique);
  const known = new Set(current.map((item) => item.messageId));
  return byCursorOrder([...unique.filter((item) => !known.has(item.messageId)), ...current]);
}

/**
 * 由舊到新，排序和 DB 分頁的 cursor 一樣用 (occurredAt, messageId)（審查 T7.3 第 3 輪 P2）。
 * 頁面是從新往舊收集的，只比時間（chronological）時，跨頁的同時間訊息會排成頁面順序。
 * 跳轉併入與定期重讀（Conversations.tsx 的 mergeRefreshed）共用。
 */
export function byCursorOrder(messages: ViewerMessage[]): ViewerMessage[] {
  return [...messages].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)
    || (left.messageId < right.messageId ? -1 : left.messageId > right.messageId ? 1 : 0));
}
