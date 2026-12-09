// 已讀數〔補強〕的假資料：messages.raw 的 native plain 列。
const COLUMNS = ['_id', '_text', '_readCount', '_reactionStatus'];

export function fakeRaw(cells: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { native: { format: 2, table: '_message', sourceDigest: 'a'.repeat(64), encoding: 'plain', row: { columns: COLUMNS, cells }, ...extra } };
}

export const READ_COUNT_CASES: Array<{ name: string; raw: unknown; expected: number | null }> = [
  { name: 'integer cell', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '4' }, null]), expected: 4 },
  { name: 'zero', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '0' }, null]), expected: 0 },
  { name: 'plain string cell', raw: fakeRaw(['m1', 'fake text', '7', null]), expected: 7 },
  { name: 'null cell', raw: fakeRaw(['m1', 'fake text', null, null]), expected: null },
  { name: 'negative', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '-1' }, null]), expected: null },
  { name: 'real cell', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'real', value: '4' }, null]), expected: null },
  { name: 'over max', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '5001' }, null]), expected: null },
  { name: 'no column', raw: { native: { format: 2, row: { columns: ['_id'], cells: ['m1'] } } }, expected: null },
  { name: 'dpapi envelope', raw: { native: { format: 1, encoding: 'dpapi', data: 'AAAA' } }, expected: null },
  { name: 'no raw', raw: null, expected: null },
];

/** 舊版本：0.1.9 以前已讀數一變就多存一份文字相同的版本。 */
export const EDIT_VERSION_CASES: Array<{ name: string; versions: Array<{ text: string; until: number }>; current: string | null;
  expected: Array<{ text: string; until: number }> }> = [
  { name: 'read-count-only versions dropped', versions: [{ text: 'fake A', until: 1 }, { text: 'fake A', until: 2 }], current: 'fake A', expected: [] },
  { name: 'real edit kept', versions: [{ text: 'fake A', until: 1 }], current: 'fake B', expected: [{ text: 'fake A', until: 1 }] },
  { name: 'edit among duplicates', versions: [{ text: 'fake A', until: 1 }, { text: 'fake A', until: 2 }, { text: 'fake B', until: 3 }],
    current: 'fake B', expected: [{ text: 'fake A', until: 2 }] },
  { name: 'no versions', versions: [], current: 'fake A', expected: [] },
];

/** 0.1.20：readCounts 更新 raw 的 `_readCount`。expected null＝不改。 */
export const WITH_READ_COUNT_CASES: Array<{ name: string; raw: unknown; count: number; expected: unknown }> = [
  { name: 'zero becomes 1', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '0' }, null]), count: 1,
    expected: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '1' }, null]) },
  { name: 'group count grows', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '2' }, '{"r":1}']), count: 5,
    expected: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '5' }, '{"r":1}']) },
  { name: 'plain string cell', raw: fakeRaw(['m1', 'fake text', '0', null]), count: 1,
    expected: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '1' }, null]) },
  { name: 'same value', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '3' }, null]), count: 3, expected: null },
  { name: 'null cell', raw: fakeRaw(['m1', 'fake text', null, null]), count: 1, expected: null },
  { name: 'dpapi envelope', raw: { native: { format: 1, encoding: 'dpapi', data: 'AAAA' } }, count: 1, expected: null },
  { name: 'count zero', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '1' }, null]), count: 0, expected: null },
  { name: 'count over max', raw: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '1' }, null]), count: 5001, expected: null },
  { name: 'no raw', raw: null, count: 1, expected: null },
];

/** 0.1.20：讀取程式送來的 readCounts 形狀。expected 'invalid'＝丟 reader_page_invalid。 */
export const PARSE_READ_COUNTS_CASES: Array<{ name: string; value: unknown; expected: unknown }> = [
  { name: 'valid', value: { entries: [['fake-m1', 1], ['fake-m2', 12]] }, expected: { entries: [['fake-m1', 1], ['fake-m2', 12]] } },
  { name: 'empty', value: { entries: [] }, expected: { entries: [] } },
  { name: 'over 5000', value: { entries: [['fake-m1', 5001]] }, expected: 'invalid' },
  { name: 'zero', value: { entries: [['fake-m1', 0]] }, expected: 'invalid' },
  { name: 'duplicate id', value: { entries: [['fake-m1', 1], ['fake-m1', 2]] }, expected: 'invalid' },
  { name: 'extra key', value: { entries: [], more: 1 }, expected: 'invalid' },
];

/** 只有已讀數／反應／digest 不同：比較用的 raw 相同。 */
export const COMPARABLE_SAME = {
  before: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '3' }, null]),
  after: { native: { ...(fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '4' }, '{"reactionList":[]}']).native as object),
    sourceDigest: 'b'.repeat(64) } },
};
/** 文字不同：比較用的 raw 不同。 */
export const COMPARABLE_DIFFERENT = {
  before: fakeRaw(['m1', 'fake text', { sqliteType: 'integer', value: '3' }, null]),
  after: fakeRaw(['m1', 'fake text 2', { sqliteType: 'integer', value: '3' }, null]),
};
