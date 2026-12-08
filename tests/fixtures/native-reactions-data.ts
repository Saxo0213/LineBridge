// native-reactions 測試的假資料：假的 _reactionStatus cell、假 reactor id、格式錯誤的輸入與預期的 reaction 分組。不含任何真實使用者資料。
import { FAKE_PAID_PRODUCT, FAKE_REACTION_NICE } from './external-monitor.ts';

/** 預設的假欄位名稱。 */
export const FAKE_REACTION_COLUMNS = ['_id', '_reactionStatus'];

/** 把 cell 包成 nativeReactions 的輸入（第一欄是假 id）。 */
export const rawWith = (cell: unknown, columns: unknown = FAKE_REACTION_COLUMNS) => ({ native: { row: { columns, cells: ['1', cell] } } });
/** 一筆假的預設 reaction（NICE），可用 extra 覆蓋欄位。 */
export const entry = (reactor: string, extra: Record<string, unknown> = {}) =>
  ({ reactor, type: 1, PredefinedType: 2, PaidType: {}, createdAt: 1000, updatedAt: 1000, ...extra });
/** 把多筆 reaction 組成 _reactionStatus 的 JSON 字串。 */
export const statusOf = (...entries: unknown[]) => JSON.stringify({ reactionList: entries, totalCount: 0, countByType: {} });
/** 一筆假的付費 reaction。 */
export const paid = (paidType: unknown) => entry('ua', { type: 2, PaidType: paidType });

/** external-monitor.ts 三個 reaction 樣本的預期結果。 */
export const EXPECTED_NICE_SAMPLE = [{ kind: 'NICE', count: 1, reactorIds: ['ufake-reactor-a'] }];
export const EXPECTED_FUN_SAMPLE = [{ kind: 'FUN', count: 1, reactorIds: ['ufake-reactor-b'] }];
export const EXPECTED_PAID_SAMPLE = [{ kind: 'PAID', productId: FAKE_PAID_PRODUCT, emojiId: '004', count: 1, reactorIds: ['ufake-reactor-c'] }];

/** { value, sqliteType } 包裝的 cell。 */
export const FAKE_WRAPPED_CELL = { value: FAKE_REACTION_NICE, sqliteType: 'text' };

/** 三個不同 reactor 的 NICE。 */
export const FAKE_THREE_REACTORS = statusOf(entry('ua'), entry('ub'), entry('uc'));
export const EXPECTED_THREE_REACTORS = [{ kind: 'NICE', count: 3, reactorIds: ['ua', 'ub', 'uc'] }];

/** 同一 reactor 重複兩次。 */
export const FAKE_DUPLICATE_REACTOR = statusOf(entry('ua'), entry('ua', { createdAt: 2000 }));
export const EXPECTED_DUPLICATE_REACTOR = [{ kind: 'NICE', count: 1, reactorIds: ['ua'] }];

/** 一筆 cancel:true、一筆沒有 cancel 欄位。 */
export const FAKE_CANCELLED = statusOf(entry('ua', { cancel: true }), entry('ub'));
export const EXPECTED_CANCELLED = [{ kind: 'NICE', count: 1, reactorIds: ['ub'] }];

/** 未知的 PredefinedType 與 type。 */
export const FAKE_UNKNOWN_TYPES = statusOf(entry('ua', { PredefinedType: 1 }), entry('ub', { PredefinedType: 8 }), entry('uc', { type: 3 }));

/** id 格式不對的付費 reaction。 */
export const FAKE_BAD_PAID = statusOf(
  paid({ productId: 'XYZ', emojiId: '004' }), paid({ productId: FAKE_PAID_PRODUCT, emojiId: 'abc' }),
  paid({ productId: FAKE_PAID_PRODUCT, emojiId: '1234567' }), paid({ productId: FAKE_PAID_PRODUCT.toUpperCase(), emojiId: '1' }),
  paid({}), paid(null), paid({ productId: 1, emojiId: 2 }),
);

/** 缺少、空白、格式錯誤的輸入。 */
export const FAKE_MALFORMED_RAWS: unknown[] = [null, undefined, 'x', 1, [], {}, { native: {} }, { native: { row: {} } },
  rawWith(null), rawWith(''), rawWith('{not json'), rawWith('[]'), rawWith('{}'), rawWith('{"reactionList":"x"}'),
  rawWith(FAKE_REACTION_NICE, ['_id', 'other']), rawWith(FAKE_REACTION_NICE, 'broken'), { native: { row: { columns: ['_reactionStatus'], cells: [] } } }];

/** 60 個不同 reactor 的 NICE：count 是 60，reactorIds 只留前 50 個。 */
export const FAKE_MANY_REACTORS = statusOf(...Array.from({ length: 60 }, (_, i) => entry(`u${i}`)));
export const EXPECTED_MANY_REACTORS = [{ kind: 'NICE', count: 60, reactorIds: Array.from({ length: 50 }, (_, i) => `u${i}`) }];
/** 25 組不同的付費 reaction：只留 20 組。 */
export const FAKE_MANY_GROUPS = statusOf(...Array.from({ length: 25 }, (_, i) =>
  entry('ua', { type: 2, PaidType: { productId: FAKE_PAID_PRODUCT, emojiId: String(i + 1) } })));
export const EXPECTED_MANY_GROUPS_COUNT = 20;
/** 全部被略過、或 cell 無法解析時沒有任何 reaction。 */
export const EXPECTED_NO_REACTIONS: readonly unknown[] = [];

/** 各組的最早 createdAt 不同，預期依此排序。 */
export const FAKE_SORT_BY_CREATED = statusOf(
  entry('ua', { PredefinedType: 3, createdAt: 3000 }), entry('ub', { PredefinedType: 5, createdAt: 1000 }),
  entry('uc', { PredefinedType: 3, createdAt: 500 }), entry('ud', { PredefinedType: 7, createdAt: 2000 }));
export const EXPECTED_SORTED_KINDS = ['LOVE', 'AMAZING', 'OMG'];
