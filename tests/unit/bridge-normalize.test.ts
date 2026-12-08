import { describe, expect, it } from 'vitest';
import { importCursor, mentions, sameJsonValue, toExternalObservation } from '../../src/main/bridge/normalize.ts';
import { FAKE_BASE_TIME, FAKE_GROUP_CHAT, FAKE_SENDER, fakeImportRow, fakeMessageId } from '../fixtures/external-monitor.ts';

describe('toExternalObservation：ImportRow → observation', () => {
  it('基本欄位：createdTime 轉 ISO、canonicalMessageId 為 null、nativeMetadata 預設值', () => {
    const row = fakeImportRow(1, 'fake text one');
    expect(toExternalObservation(row)).toEqual({
      observationId: `official-line-db:${fakeMessageId(1)}`, canonicalMessageId: null, nativeConversationKind: 'group',
      nativeConversationId: FAKE_GROUP_CHAT, nativeMessageId: fakeMessageId(1), chatType: 'group', chatId: FAKE_GROUP_CHAT,
      conversationTitle: null, nativeMetadata: { midType: null, parentChatId: null, communityId: null }, nativeContentType: 0,
      senderId: FAKE_SENDER, kind: 'text', occurredAt: new Date(FAKE_BASE_TIME + 1000).toISOString(), text: 'fake text one',
      nativePayload: row.nativePayload,
    });
  });

  it('text 的 NUL 換成 U+FFFD；senderName 空字串、含 NUL 或過長時省略', () => {
    expect(toExternalObservation(fakeImportRow(1, 'a\0b')).text).toBe('a�b');
    expect(toExternalObservation(fakeImportRow(1, 'x', { senderName: 'Fake Name' })).senderName).toBe('Fake Name');
    expect(toExternalObservation(fakeImportRow(1, 'x', { senderName: '' }))).not.toHaveProperty('senderName');
    expect(toExternalObservation(fakeImportRow(1, 'x', { senderName: 'a\0b' }))).not.toHaveProperty('senderName');
    expect(toExternalObservation(fakeImportRow(1, 'x', { senderName: 'n'.repeat(257) }))).not.toHaveProperty('senderName');
  });

  it('mentionRanges：全部合法才保留；任一筆超出文字長度、或 text 為 null 時整個省略', () => {
    const ranges = [{ start: 0, end: 2, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' }];
    expect(toExternalObservation(fakeImportRow(1, '@x @all', { mentionRanges: ranges })).mentionRanges).toEqual(ranges);
    expect(toExternalObservation(fakeImportRow(1, '@x', { mentionRanges: ranges }))).not.toHaveProperty('mentionRanges');
    expect(toExternalObservation(fakeImportRow(1, null, { mentionRanges: ranges }))).not.toHaveProperty('mentionRanges');
    expect(toExternalObservation(fakeImportRow(1, '@x @all', { mentionRanges: [{ start: 2, end: 2, userId: 'u' }] })))
      .not.toHaveProperty('mentionRanges');
  });

  it('nativeAttachments：全部通過 schema 才保留，否則省略', () => {
    const good = { id: 'fake-attachment-1', kind: 'image' as const, name: null, mimeType: 'image/jpeg', sizeBytes: 10, expiresAt: null };
    expect(toExternalObservation(fakeImportRow(1, null, { kind: 'image', nativeAttachments: [good] })).attachments).toEqual([good]);
    const bad = { ...good, kind: 'sticker' } as unknown as typeof good;
    expect(toExternalObservation(fakeImportRow(1, null, { kind: 'image', nativeAttachments: [good, bad] }))).not.toHaveProperty('attachments');
  });

  it('拒絕 unsupported 聊天室與不合法的時間戳記', () => {
    expect(() => toExternalObservation(fakeImportRow(1, 'x', { chatType: 'unsupported' })))
      .toThrow('Official LINE row has no safe archive classification');
    expect(() => toExternalObservation(fakeImportRow(1, 'x', { createdTime: '01' }))).toThrow('Invalid LINE message timestamp');
    expect(() => toExternalObservation(fakeImportRow(1, 'x', { createdTime: '9223372036854775808' })))
      .toThrow('LINE message timestamp is outside int64');
    expect(() => toExternalObservation(fakeImportRow(1, 'x', { createdTime: '9007199254740993' })))
      .toThrow('LINE message timestamp is outside supported date range');
  });
});

describe('mentions：_contentMetadata.MENTION 的 MENTIONEES', () => {
  const metadata = (mentionees: unknown) => ({ MENTION: JSON.stringify({ MENTIONEES: mentionees }) });

  it('S／E 字串轉數字；A="1" 或 true 為 @all；mentionIds 去重', () => {
    expect(mentions('@x @all @x', metadata([
      { S: '0', E: '2', M: 'ufake-target' }, { S: '3', E: '7', A: '1' }, { S: '8', E: '10', M: 'ufake-target' }, { S: 3, E: 7, A: true },
    ]))).toEqual({
      mentionIds: ['ufake-target', '@all'],
      mentionRanges: [{ start: 0, end: 2, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' },
        { start: 8, end: 10, userId: 'ufake-target' }, { start: 3, end: 7, userId: '@all' }],
    });
  });

  it('跳過不合法的單筆（範圍反向、超出文字、沒有 M），其餘保留', () => {
    expect(mentions('@x', metadata([
      { S: '2', E: '1', M: 'ufake-a' }, { S: '0', E: '9', M: 'ufake-b' }, { S: '0', E: '1' }, { S: '0', E: '2', M: 'ufake-c' },
    ]))).toEqual({ mentionIds: ['ufake-c'], mentionRanges: [{ start: 0, end: 2, userId: 'ufake-c' }] });
  });

  it('text 為 null、沒有 MENTION、JSON 不合法、MENTIONEES 不是陣列時回傳空結果', () => {
    const empty = { mentionIds: [], mentionRanges: [] };
    expect(mentions(null, metadata([{ S: '0', E: '1', M: 'u' }]))).toEqual(empty);
    expect(mentions('x', {})).toEqual(empty);
    expect(mentions('x', { MENTION: '{bad json' })).toEqual(empty);
    expect(mentions('x', { MENTION: JSON.stringify({ MENTIONEES: 'x' }) })).toEqual(empty);
  });
});

describe('importCursor／sameJsonValue', () => {
  it('importCursor：空物件為 null；欄位型別不對時拒絕', () => {
    expect(importCursor({})).toBeNull();
    expect(importCursor({ createdTime: '1', id: '2', extra: true })).toEqual({ createdTime: '1', id: '2' });
    expect(() => importCursor({ createdTime: 1, id: '2' })).toThrow('Persisted LINE import cursor is invalid');
  });

  it('sameJsonValue：key 順序無關、陣列順序相關、null 與 {} 不同', () => {
    expect(sameJsonValue({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(sameJsonValue({ c: [1, 2] }, { c: [2, 1] })).toBe(false);
    expect(sameJsonValue(null, {})).toBe(false);
    expect(sameJsonValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  });
});
