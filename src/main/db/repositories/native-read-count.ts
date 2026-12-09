// 〔補強〕已讀數（2026-12-09 使用者要求；LineBridge 新寫）：LINEJS 的已讀數來自登入協定的 message_read_positions，
// LineBridge 沒有這條路。官方 `_message` 列本身有 `_readCount`，這裡在讀取時從 messages.raw.native.row 取出（同 native-reactions.ts 的讀法）。
// 只有 plain 列（format 2）讀得到；dpapi 列、沒有這一欄、格式不對都回 null。

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 合理上限：群組最多 5000 人。 */
export const MAX_READ_COUNT = 5000;

/** 純函式：messages.raw → 已讀人數；讀不到回 null。永不丟例外。 */
export function nativeReadCount(raw: unknown): number | null {
  if (!isRecord(raw) || !isRecord(raw.native)) return null;
  const row = raw.native.row;
  if (!isRecord(row) || !Array.isArray(row.columns) || !Array.isArray(row.cells)) return null;
  const index = row.columns.indexOf('_readCount');
  if (index < 0) return null;
  let cell: unknown = row.cells[index];
  // integer 欄是 `{ sqliteType: 'integer', value: '4' }`；舊資料也可能是純字串。
  if (isRecord(cell)) cell = cell.sqliteType === 'integer' ? cell.value : null;
  if (typeof cell !== 'string' || !/^\d{1,6}$/.test(cell)) return null;
  const count = Number(cell);
  return count <= MAX_READ_COUNT ? count : null;
}

/**
 * 〔補強〕（0.1.20）純函式：把 messages.raw 的 `_readCount` 改成 count。尾端修補只重讀最近 50 列，較舊訊息靠讀取程式
 * 每一輪送來的 readCounts 更新。讀不到這一欄（dpapi 列、沒有這一欄、格式不對）或值沒變回 null，不改。不改動傳入的 raw。
 */
export function withNativeReadCount(raw: unknown, count: number): Record<string, unknown> | null {
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_READ_COUNT) return null;
  const current = nativeReadCount(raw);
  if (current === null || current === count || !isRecord(raw) || !isRecord(raw.native) || !isRecord(raw.native.row)) return null;
  const row = raw.native.row;
  const cells = [...(row.cells as unknown[])];
  cells[(row.columns as unknown[]).indexOf('_readCount')] = { sqliteType: 'integer', value: String(count) };
  return { ...raw, native: { ...raw.native, row: { ...row, cells } } };
}
