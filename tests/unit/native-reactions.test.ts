// 改寫自 D:\LINEJS\packages\database\src\native-reactions.test.ts；樣本與預期結果在 tests/fixtures（external-monitor.ts、native-reactions-data.ts）。
import { describe, expect, it } from 'vitest';
import { nativeReactions } from '../../src/main/db/repositories/native-reactions.ts';
import { FAKE_REACTION_FUN, FAKE_REACTION_NICE, FAKE_REACTION_PAID } from '../fixtures/external-monitor.ts';
import {
  EXPECTED_CANCELLED, EXPECTED_DUPLICATE_REACTOR, EXPECTED_FUN_SAMPLE, EXPECTED_MANY_GROUPS_COUNT, EXPECTED_MANY_REACTORS, EXPECTED_NICE_SAMPLE,
  EXPECTED_NO_REACTIONS, EXPECTED_PAID_SAMPLE, EXPECTED_SORTED_KINDS, EXPECTED_THREE_REACTORS, FAKE_BAD_PAID, FAKE_CANCELLED, FAKE_DUPLICATE_REACTOR, FAKE_MALFORMED_RAWS,
  FAKE_MANY_GROUPS, FAKE_MANY_REACTORS, FAKE_SORT_BY_CREATED, FAKE_THREE_REACTORS, FAKE_UNKNOWN_TYPES, FAKE_WRAPPED_CELL, rawWith,
} from '../fixtures/native-reactions-data.ts';

describe('nativeReactions', () => {
  it('解析預設與付費 reaction 樣本', () => {
    expect(nativeReactions(rawWith(FAKE_REACTION_NICE))).toEqual(EXPECTED_NICE_SAMPLE);
    expect(nativeReactions(rawWith(FAKE_REACTION_FUN))).toEqual(EXPECTED_FUN_SAMPLE);
    expect(nativeReactions(rawWith(FAKE_REACTION_PAID))).toEqual(EXPECTED_PAID_SAMPLE);
  });

  it('接受 { value, sqliteType } 包裝的 cell', () => {
    expect(nativeReactions(rawWith(FAKE_WRAPPED_CELL))).toEqual(EXPECTED_NICE_SAMPLE);
  });

  it('同一種 reaction 的不同 reactor 合成一組', () => {
    expect(nativeReactions(rawWith(FAKE_THREE_REACTORS))).toEqual(EXPECTED_THREE_REACTORS);
  });

  it('同一 reactor 重複的項目只算一次', () => {
    expect(nativeReactions(rawWith(FAKE_DUPLICATE_REACTOR))).toEqual(EXPECTED_DUPLICATE_REACTOR);
  });

  it('略過 cancel:true，沒有 cancel 欄位的保留', () => {
    expect(nativeReactions(rawWith(FAKE_CANCELLED))).toEqual(EXPECTED_CANCELLED);
  });

  it('略過未知的 PredefinedType 與 type', () => {
    expect(nativeReactions(rawWith(FAKE_UNKNOWN_TYPES))).toEqual(EXPECTED_NO_REACTIONS);
  });

  it('略過 id 格式不對的付費 reaction', () => {
    expect(nativeReactions(rawWith(FAKE_BAD_PAID))).toEqual(EXPECTED_NO_REACTIONS);
  });

  it('缺少、空白、格式錯誤的 cell 回傳 []', () => {
    for (const raw of FAKE_MALFORMED_RAWS) {
      expect(nativeReactions(raw)).toEqual(EXPECTED_NO_REACTIONS);
    }
  });

  it('最多 20 組、每組最多 50 個 reactor，count 仍是實際人數', () => {
    expect(nativeReactions(rawWith(FAKE_MANY_REACTORS))).toEqual(EXPECTED_MANY_REACTORS);
    expect(nativeReactions(rawWith(FAKE_MANY_GROUPS))).toHaveLength(EXPECTED_MANY_GROUPS_COUNT);
  });

  it('依最早的 createdAt 排序各組', () => {
    expect(nativeReactions(rawWith(FAKE_SORT_BY_CREATED)).map((group) => group.kind)).toEqual(EXPECTED_SORTED_KINDS);
  });
});
