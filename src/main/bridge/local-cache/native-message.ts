// 來源：D:\LINEJS\apps\desktop\src\main\services\official-download-bridge\native-message.ts
//   （照搬；只取 NativeRowInput、isRecord、cellValue、cellText、parseObject、nativeContentInfoFromRow、nativeRowFromEnvelope；
//   刪除：BridgeMessage、cellInteger、cellId、scalarText、buildMessageFromNativeRow、nativeIdentityFromRow、nativeFlags、
//   buildPlainMessageFromNativeRow，它們只給 download bridge 用）
// Never log or audit any value of the result. It holds a key (`ENC_KM`) and object ids.

/** Row of the native `_message` envelope: `raw.native.row`. */
export interface NativeRowInput {
  readonly columns: readonly string[];
  readonly cells: readonly unknown[];
}

const MAX_TEXT_BYTES = 64 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cellValue(row: NativeRowInput, name: string): unknown {
  const index = row.columns.indexOf(name);
  return index < 0 ? undefined : row.cells[index];
}

function cellText(row: NativeRowInput, name: string): string | null {
  const cell = cellValue(row, name);
  if (typeof cell === 'string') return Buffer.byteLength(cell, 'utf8') <= MAX_TEXT_BYTES ? cell : null;
  if (isRecord(cell) && (cell.sqliteType === 'text' || cell.sqliteType === 'blob') && cell.encoding === 'base64' && typeof cell.data === 'string') {
    if (cell.data.length > MAX_TEXT_BYTES * 2) return null;
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(cell.data, 'base64'));
      return Buffer.byteLength(decoded, 'utf8') <= MAX_TEXT_BYTES ? decoded : null;
    } catch { return null; }
  }
  return null;
}

function parseObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch { return null; }
}

/**
 * The parsed `_contentInfo` object of the official row, or null.
 * It can hold `keyMaterial` (a key). Never log, audit or store any value of it.
 */
export function nativeContentInfoFromRow(row: NativeRowInput | null | undefined): Record<string, unknown> | null {
  if (!row || !Array.isArray(row.columns) || !Array.isArray(row.cells)) return null;
  return parseObject(cellText(row, '_contentInfo'));
}

/** Takes the native envelope (raw.native of an External Monitor message) and returns the plain _message row. Null for any other shape. */
export function nativeRowFromEnvelope(native: unknown): NativeRowInput | null {
  if (!isRecord(native)) return null;
  if (native.format !== 2 || native.encoding !== 'plain' || native.table !== '_message' || !isRecord(native.row)) return null;
  const row = native.row;
  return Array.isArray(row.columns) && Array.isArray(row.cells) ? { columns: row.columns as string[], cells: row.cells as unknown[] } : null;
}
