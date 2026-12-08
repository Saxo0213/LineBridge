// T5.2 F3〈同名聊天室〉：用訊息內容確認同名聊天室。給定假的清單項目 Name、訊息 Name 與 DB 預期值，斷言判斷結果。
import { describe, expect, it } from 'vitest';
import {
  decideByContent,
  expectedMessageNames,
  formatDateLabel,
  formatTimeLabel,
  parsePreview,
  previewExpectation,
  recentTextMessages,
  verifyMessages,
  type ChatContentExpectation,
  type PreviewExpectation,
  type StoredMessage,
} from '../../src/main/uia/index.ts';
import { FAKE_CONTENT_FORMAT as F, FAKE_DATE_LABEL, localIso } from '../fixtures/uia.ts';

const TITLE = 'Fake Person A';
const item = (...fields: string[]): string => [TITLE, ...fields].join(', ');

function stored(overrides: Partial<StoredMessage> = {}): StoredMessage {
  return { direction: 'inbound', senderName: TITLE, kind: 'text', text: 'fake hello', recalled: false, occurredAt: localIso(7, 26), ...overrides };
}

function expectation(targetText: string | null, others: PreviewExpectation[] = [], targetIsGroup: boolean | null = false,
  otherIsGroup: boolean | null = false): ChatContentExpectation {
  return {
    target: targetText === null ? { kind: 'unknown' } : { kind: 'text', text: targetText, occurredAt: localIso(7, 26) },
    targetIsGroup,
    others: others.map((preview) => ({ isGroup: otherIsGroup, preview, recent: [] })),
    recent: [],
  };
}

describe('formatDateLabel and formatTimeLabel (local time)', () => {
  it('writes the date as YYYY年M月D日 and the time as 上午|下午 H:MM', () => {
    expect(formatDateLabel(localIso(7, 26))).toBe(FAKE_DATE_LABEL);
    expect(formatTimeLabel(localIso(7, 26), F)).toBe('上午 7:26');
    expect(formatTimeLabel(localIso(13, 5), F)).toBe('下午 1:05');
    expect(formatTimeLabel(localIso(0, 5), F)).toBe('上午 12:05');
  });
});

describe('parsePreview', () => {
  it('reads no preview for a chat with no messages', () => {
    expect(parsePreview(TITLE, TITLE, F)).toEqual({ kind: 'none' });
    expect(parsePreview(item('3人'), TITLE, F)).toEqual({ kind: 'none' });
  });

  it('strips the name and the date, keeping every way to strip unread and member fields', () => {
    expect(parsePreview(item('fake hello', FAKE_DATE_LABEL), TITLE, F)).toEqual({ kind: 'preview', dateLabel: FAKE_DATE_LABEL, previews: new Set(['fake hello']) });
    expect(parsePreview(item('2', '3人', 'fake, hi', FAKE_DATE_LABEL), TITLE, F)).toEqual({
      kind: 'preview', dateLabel: FAKE_DATE_LABEL, previews: new Set(['2, 3人, fake, hi', '3人, fake, hi', 'fake, hi']),
    });
  });

  it('returns null for another name, an unknown date format, or a single field that is not a member count', () => {
    expect(parsePreview('Fake Person B, fake hello, 2026年12月8日', TITLE, F)).toBeNull();
    expect(parsePreview(item('fake hello', '上午 7:26'), TITLE, F)).toBeNull();
    expect(parsePreview(item('fake hello'), TITLE, F)).toBeNull();
  });
});

describe('previewExpectation and recentTextMessages (DB rows, newest first)', () => {
  it('uses the newest non-system message only when it is plain text', () => {
    expect(previewExpectation([])).toEqual({ kind: 'none' });
    expect(previewExpectation([stored(), stored({ text: 'older' })])).toEqual({ kind: 'text', text: 'fake hello', occurredAt: localIso(7, 26) });
    for (const latest of [stored({ kind: 'sticker', text: null }), stored({ recalled: true }), stored({ text: '' }), stored({ kind: 'image' })]) {
      expect(previewExpectation([latest, stored()])).toEqual({ kind: 'unknown' });
    }
  });

  it('keeps plain text messages only, newest first, up to the limit', () => {
    const rows = [stored({ text: 'c' }), stored({ kind: 'sticker', text: null }), stored({ text: 'b', direction: 'outbound' }), stored({ text: 'a' })];
    expect(recentTextMessages(rows, 2)).toEqual([
      { own: false, senderName: TITLE, text: 'c', occurredAt: localIso(7, 26) },
      { own: true, senderName: TITLE, text: 'b', occurredAt: localIso(7, 26) },
    ]);
  });
});

describe('decideByContent (before opening)', () => {
  const twins = [
    { index: 1, itemName: item('fake hello', FAKE_DATE_LABEL), isGroup: false },
    { index: 2, itemName: item('fake bye', FAKE_DATE_LABEL), isGroup: false },
  ];

  it('opens the only candidate whose preview and date match the target', () => {
    expect(decideByContent(twins, TITLE, expectation('fake hello', [{ kind: 'text', text: 'fake bye', occurredAt: localIso(7, 0) }]), F))
      .toEqual({ action: 'open', index: 1 });
    expect(decideByContent([...twins, { index: 3, itemName: TITLE, isGroup: false }], TITLE, expectation('fake bye', [{ kind: 'none' }, { kind: 'unknown' }]), F))
      .toEqual({ action: 'open', index: 2 });
  });

  it('refuses when the target is not plain text', () => {
    expect(decideByContent(twins, TITLE, expectation(null), F)).toEqual({ action: 'reject', code: 'chat_window_content_unverifiable' });
  });

  it('refuses when no candidate, or more than one, matches, or the date differs', () => {
    expect(decideByContent(twins, TITLE, expectation('fake other'), F)).toEqual({ action: 'reject', code: 'chat_window_content_mismatch' });
    const same = [1, 2].map((index) => ({ index, itemName: item('fake hello', FAKE_DATE_LABEL), isGroup: false }));
    expect(decideByContent(same, TITLE, expectation('fake hello'), F)).toEqual({ action: 'reject', code: 'chat_window_content_mismatch' });
    const otherDay = [{ index: 1, itemName: item('fake hello', '2026年12月7日'), isGroup: false }];
    expect(decideByContent(otherDay, TITLE, expectation('fake hello'), F)).toEqual({ action: 'reject', code: 'chat_window_content_mismatch' });
  });

  it('refuses when another same-name chat could also explain the matching preview', () => {
    // 候選的 Name 可以剝成「2, fake hello」或「fake hello」：另一個同名聊天室的最新訊息正好是「2, fake hello」。
    const ambiguous = [{ index: 1, itemName: item('2', 'fake hello', FAKE_DATE_LABEL), isGroup: false }];
    expect(decideByContent(ambiguous, TITLE, expectation('fake hello', [{ kind: 'text', text: '2, fake hello', occurredAt: localIso(7, 26) }]), F))
      .toEqual({ action: 'reject', code: 'chat_window_content_mismatch' });
  });

  it('separates a direct chat from a same-name group with the same preview by the group flag', () => {
    const mixed = [
      { index: 1, itemName: item('fake hi', FAKE_DATE_LABEL), isGroup: false },
      { index: 4, itemName: item('3人', 'fake hi', FAKE_DATE_LABEL), isGroup: true },
    ];
    const hi: PreviewExpectation = { kind: 'text', text: 'fake hi', occurredAt: localIso(7, 26) };
    expect(decideByContent(mixed, TITLE, expectation('fake hi', [hi], false, true), F)).toEqual({ action: 'open', index: 1 });
    expect(decideByContent(mixed, TITLE, expectation('fake hi', [hi], true, false), F)).toEqual({ action: 'open', index: 4 });
    // 類型不確定（null）時不排除，兩個候選都符合，拒絕。
    expect(decideByContent(mixed, TITLE, expectation('fake hi', [hi], null, true), F))
      .toEqual({ action: 'reject', code: 'chat_window_content_mismatch' });
  });
});

describe('expectedMessageNames and verifyMessages (after opening)', () => {
  const other = { own: false, senderName: TITLE, text: 'fake hello', occurredAt: localIso(7, 26) };
  const own = { own: true, senderName: 'Fake Me', text: 'fake, reply', occurredAt: localIso(13, 5) };

  it('builds the exact Names LINE shows for the other side and for own messages', () => {
    expect(expectedMessageNames(other, F)).toEqual(['Fake Person A, fake hello, 上午 7:26']);
    expect(expectedMessageNames(own, F)).toEqual(['fake, reply, 下午 1:05, 已讀', 'fake, reply, 下午 1:05']);
    expect(expectedMessageNames({ ...other, senderName: null }, F)).toEqual([]);
  });

  it('passes when at least one message matches exactly', () => {
    const only = (recent: typeof own[]) => ({ recent, others: [] });
    expect(verifyMessages(['2026年12月8日', 'Fake Person A, fake hello, 上午 7:26'], only([own, other]), F)).toBe(true);
    expect(verifyMessages(['fake, reply, 下午 1:05'], only([own]), F)).toBe(true);
    expect(verifyMessages(['Fake Person A, fake hello, 上午 7:27', 'fake, reply, 下午 1:05, 已編輯'], only([own, other]), F)).toBe(false);
    expect(verifyMessages([], only([own]), F)).toBe(false);
  });

  it('ignores a match that another same-name chat would also show', () => {
    const sameName = { isGroup: true, preview: { kind: 'none' as const }, recent: [other] };
    expect(verifyMessages(['Fake Person A, fake hello, 上午 7:26'], { recent: [other], others: [sameName] }, F)).toBe(false);
    expect(verifyMessages(['Fake Person A, fake hello, 上午 7:26', 'fake, reply, 下午 1:05'], { recent: [other, own], others: [sameName] }, F))
      .toBe(true);
  });
});
