import { describe, expect, it } from 'vitest';
import { importCursor, mentions, sameJsonValue, toExternalObservation } from '../../src/main/bridge/normalize.ts';
import { fakeImportRow } from '../fixtures/external-monitor.ts';
import {
  CURSOR_WITH_EXTRA, DROPPED_SENDER_NAMES, EMPTY_CURSOR, EMPTY_MENTION_METADATA, FAKE_NULL_TEXT, EMPTY_MENTION_RANGES, EMPTY_MENTIONS,
  EXPECTED_BASIC_OBSERVATION, EXPECTED_KEPT_ATTACHMENTS, FAKE_MENTION_RANGES, FAKE_ROW_INDEX, FAKE_ROW_TEXT, FAKE_SENDER_NAME, FAKE_SHORT_TEXT,
  GOOD_ATTACHMENT_ROW_OVERRIDES, INVALID_CURSOR, INVALID_CURSOR_ERROR, MENTION_DEDUP_CASE, MENTION_FULL_TEXT, MENTION_SHORT_TEXT,
  MENTION_SKIP_CASE, MIXED_ATTACHMENT_ROW_OVERRIDES, NUL_TEXT,
  NULL_TEXT_MENTIONEES, REJECTED_ROWS, SAME_JSON_CASES,
} from '../fixtures/bridge-normalize-data.ts';

const n = FAKE_ROW_INDEX;

describe('toExternalObservation：ImportRow → observation', () => {
  it('基本欄位：createdTime 轉 ISO、canonicalMessageId 為 null、nativeMetadata 預設值', () => {
    const row = fakeImportRow(n, FAKE_ROW_TEXT);
    expect(toExternalObservation(row)).toEqual({ ...EXPECTED_BASIC_OBSERVATION, nativePayload: row.nativePayload });
  });

  it('text 的 NUL 換成 U+FFFD；senderName 空字串、含 NUL 或過長時省略', () => {
    expect(toExternalObservation(fakeImportRow(n, NUL_TEXT.input)).text).toBe(NUL_TEXT.expected);
    expect(toExternalObservation(fakeImportRow(n, FAKE_SHORT_TEXT, { senderName: FAKE_SENDER_NAME })).senderName).toBe(FAKE_SENDER_NAME);
    for (const senderName of DROPPED_SENDER_NAMES) {
      expect(toExternalObservation(fakeImportRow(n, FAKE_SHORT_TEXT, { senderName }))).not.toHaveProperty('senderName');
    }
  });

  it('mentionRanges：全部合法才保留；任一筆超出文字長度、或 text 為 null 時整個省略', () => {
    const ranges = FAKE_MENTION_RANGES;
    expect(toExternalObservation(fakeImportRow(n, MENTION_FULL_TEXT, { mentionRanges: ranges })).mentionRanges).toEqual(ranges);
    expect(toExternalObservation(fakeImportRow(n, MENTION_SHORT_TEXT, { mentionRanges: ranges }))).not.toHaveProperty('mentionRanges');
    expect(toExternalObservation(fakeImportRow(n, FAKE_NULL_TEXT, { mentionRanges: ranges }))).not.toHaveProperty('mentionRanges');
    expect(toExternalObservation(fakeImportRow(n, MENTION_FULL_TEXT, { mentionRanges: EMPTY_MENTION_RANGES })))
      .not.toHaveProperty('mentionRanges');
  });

  it('nativeAttachments：全部通過 schema 才保留，否則省略', () => {
    expect(toExternalObservation(fakeImportRow(n, FAKE_NULL_TEXT, GOOD_ATTACHMENT_ROW_OVERRIDES)).attachments).toEqual(EXPECTED_KEPT_ATTACHMENTS);
    expect(toExternalObservation(fakeImportRow(n, FAKE_NULL_TEXT, MIXED_ATTACHMENT_ROW_OVERRIDES)))
      .not.toHaveProperty('attachments');
  });

  it('拒絕 unsupported 聊天室與不合法的時間戳記', () => {
    for (const { overrides, error } of REJECTED_ROWS) {
      expect(() => toExternalObservation(fakeImportRow(n, FAKE_SHORT_TEXT, overrides))).toThrow(error);
    }
  });
});

describe('mentions：_contentMetadata.MENTION 的 MENTIONEES', () => {
  const metadata = (mentionees: unknown) => ({ MENTION: JSON.stringify({ MENTIONEES: mentionees }) });

  it('S／E 字串轉數字；A="1" 或 true 為 @all；mentionIds 去重', () => {
    expect(mentions(MENTION_DEDUP_CASE.text, metadata(MENTION_DEDUP_CASE.mentionees))).toEqual(MENTION_DEDUP_CASE.expected);
  });

  it('跳過不合法的單筆（範圍反向、超出文字、沒有 M），其餘保留', () => {
    expect(mentions(MENTION_SKIP_CASE.text, metadata(MENTION_SKIP_CASE.mentionees))).toEqual(MENTION_SKIP_CASE.expected);
  });

  it('text 為 null、沒有 MENTION、JSON 不合法、MENTIONEES 不是陣列時回傳空結果', () => {
    expect(mentions(FAKE_NULL_TEXT, metadata(NULL_TEXT_MENTIONEES))).toEqual(EMPTY_MENTIONS);
    for (const value of EMPTY_MENTION_METADATA) expect(mentions(FAKE_SHORT_TEXT, value)).toEqual(EMPTY_MENTIONS);
  });
});

describe('importCursor／sameJsonValue', () => {
  it('importCursor：空物件為 null；欄位型別不對時拒絕', () => {
    expect(importCursor(EMPTY_CURSOR)).toBeNull();
    expect(importCursor(CURSOR_WITH_EXTRA.input)).toEqual(CURSOR_WITH_EXTRA.expected);
    expect(() => importCursor(INVALID_CURSOR)).toThrow(INVALID_CURSOR_ERROR);
  });

  it('sameJsonValue：key 順序無關、陣列順序相關、null 與 {} 不同', () => {
    for (const [a, b, expected] of SAME_JSON_CASES) expect(sameJsonValue(a, b), JSON.stringify([a, b])).toBe(expected);
  });
});
