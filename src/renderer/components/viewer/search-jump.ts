// T7.3 搜尋結果跳轉的方向（LineBridge 新增；審查 T7.3 第 1 輪 P2）。
// 排序和 DB 分頁的 cursor 一樣用 (occurredAt, messageId)：比已載入最新的一則還新（或沒有任何已載入訊息）時，要從最新一頁往回讀；
// 否則從 cursor 往前分頁。
export function isNewerThanLoaded(result: { occurredAt: string; messageId: string },
  newest: { occurredAt: string; messageId: string } | undefined): boolean {
  if (!newest) return true;
  return result.occurredAt > newest.occurredAt || (result.occurredAt === newest.occurredAt && result.messageId > newest.messageId);
}
