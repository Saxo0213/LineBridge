// 改寫自 D:\LINEJS\packages\database\src\native-reactions.test.ts；樣本改成 tests/fixtures 的假資料。
import { describe, expect, it } from 'vitest';
import { nativeReactions } from '../../src/main/db/repositories/native-reactions.ts';
import { FAKE_PAID_PRODUCT, FAKE_REACTION_FUN, FAKE_REACTION_NICE, FAKE_REACTION_PAID } from '../fixtures/external-monitor.ts';

const rawWith = (cell: unknown, columns: unknown = ['_id', '_reactionStatus']) => ({ native: { row: { columns, cells: ['1', cell] } } });
const entry = (reactor: string, extra: Record<string, unknown> = {}) =>
  ({ reactor, type: 1, PredefinedType: 2, PaidType: {}, createdAt: 1000, updatedAt: 1000, ...extra });
const statusOf = (...entries: unknown[]) => JSON.stringify({ reactionList: entries, totalCount: 0, countByType: {} });

describe('nativeReactions', () => {
  it('解析預設與付費 reaction 樣本', () => {
    expect(nativeReactions(rawWith(FAKE_REACTION_NICE))).toEqual([{ kind: 'NICE', count: 1, reactorIds: ['ufake-reactor-a'] }]);
    expect(nativeReactions(rawWith(FAKE_REACTION_FUN))).toEqual([{ kind: 'FUN', count: 1, reactorIds: ['ufake-reactor-b'] }]);
    expect(nativeReactions(rawWith(FAKE_REACTION_PAID))).toEqual([{ kind: 'PAID', productId: FAKE_PAID_PRODUCT, emojiId: '004', count: 1, reactorIds: ['ufake-reactor-c'] }]);
  });

  it('接受 { value, sqliteType } 包裝的 cell', () => {
    expect(nativeReactions(rawWith({ value: FAKE_REACTION_NICE, sqliteType: 'text' }))).toHaveLength(1);
  });

  it('同一種 reaction 的不同 reactor 合成一組', () => {
    expect(nativeReactions(rawWith(statusOf(entry('ua'), entry('ub'), entry('uc'))))).toEqual([{ kind: 'NICE', count: 3, reactorIds: ['ua', 'ub', 'uc'] }]);
  });

  it('同一 reactor 重複的項目只算一次', () => {
    expect(nativeReactions(rawWith(statusOf(entry('ua'), entry('ua', { createdAt: 2000 }))))[0]).toMatchObject({ count: 1, reactorIds: ['ua'] });
  });

  it('略過 cancel:true，沒有 cancel 欄位的保留', () => {
    expect(nativeReactions(rawWith(statusOf(entry('ua', { cancel: true }), entry('ub'))))).toEqual([{ kind: 'NICE', count: 1, reactorIds: ['ub'] }]);
  });

  it('略過未知的 PredefinedType 與 type', () => {
    expect(nativeReactions(rawWith(statusOf(entry('ua', { PredefinedType: 1 }), entry('ub', { PredefinedType: 8 }), entry('uc', { type: 3 }))))).toEqual([]);
  });

  it('略過 id 格式不對的付費 reaction', () => {
    const paid = (paidType: unknown) => entry('ua', { type: 2, PaidType: paidType });
    expect(nativeReactions(rawWith(statusOf(
      paid({ productId: 'XYZ', emojiId: '004' }), paid({ productId: FAKE_PAID_PRODUCT, emojiId: 'abc' }),
      paid({ productId: FAKE_PAID_PRODUCT, emojiId: '1234567' }), paid({ productId: FAKE_PAID_PRODUCT.toUpperCase(), emojiId: '1' }),
      paid({}), paid(null), paid({ productId: 1, emojiId: 2 }),
    )))).toEqual([]);
  });

  it('缺少、空白、格式錯誤的 cell 回傳 []', () => {
    for (const raw of [null, undefined, 'x', 1, [], {}, { native: {} }, { native: { row: {} } },
      rawWith(null), rawWith(''), rawWith('{not json'), rawWith('[]'), rawWith('{}'), rawWith('{"reactionList":"x"}'),
      rawWith(FAKE_REACTION_NICE, ['_id', 'other']), rawWith(FAKE_REACTION_NICE, 'broken'), { native: { row: { columns: ['_reactionStatus'], cells: [] } } }]) {
      expect(nativeReactions(raw)).toEqual([]);
    }
  });

  it('最多 20 組、每組最多 50 個 reactor，count 仍是實際人數', () => {
    const many = Array.from({ length: 60 }, (_, i) => entry(`u${i}`));
    const result = nativeReactions(rawWith(statusOf(...many)));
    expect(result[0]?.count).toBe(60);
    expect(result[0]?.reactorIds).toHaveLength(50);
    const groups = Array.from({ length: 25 }, (_, i) => entry('ua', { type: 2, PaidType: { productId: FAKE_PAID_PRODUCT, emojiId: String(i + 1) } }));
    expect(nativeReactions(rawWith(statusOf(...groups)))).toHaveLength(20);
  });

  it('依最早的 createdAt 排序各組', () => {
    const result = nativeReactions(rawWith(statusOf(
      entry('ua', { PredefinedType: 3, createdAt: 3000 }), entry('ub', { PredefinedType: 5, createdAt: 1000 }),
      entry('uc', { PredefinedType: 3, createdAt: 500 }), entry('ud', { PredefinedType: 7, createdAt: 2000 }))));
    expect(result.map((group) => group.kind)).toEqual(['LOVE', 'AMAZING', 'OMG']);
  });
});
