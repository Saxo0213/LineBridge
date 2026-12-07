import { describe, expect, it } from 'vitest';
import { detectLocale, formatText, resolveText, type Catalogs } from '../../src/shared/i18n/index.js';

// F7〈語言〉：找不到文字時，依序改用 en、再改用 zh-TW。
describe('resolveText fallback', () => {
  const catalogs: Catalogs = {
    'zh-TW': { 'app.heading': '標題', 'tray.open': '開啟', 'tray.quit': '結束' },
    en: { 'app.heading': 'Heading', 'tray.open': 'Open' },
    ja: { 'app.heading': '見出し' },
    ko: {},
  };

  it('uses the requested locale when the key exists', () => {
    expect(resolveText(catalogs, 'ja', 'app.heading')).toBe('見出し');
  });

  it('falls back to en when the requested locale lacks the key', () => {
    expect(resolveText(catalogs, 'ja', 'tray.open')).toBe('Open');
    expect(resolveText(catalogs, 'ko', 'app.heading')).toBe('Heading');
  });

  it('falls back to zh-TW when both the locale and en lack the key', () => {
    expect(resolveText(catalogs, 'ja', 'tray.quit')).toBe('結束');
    expect(resolveText(catalogs, 'en', 'tray.quit')).toBe('結束');
  });
});

describe('formatText', () => {
  it('fills named slots and keeps unknown slots', () => {
    expect(formatText('{count} 則未讀，{x}', { count: 3 })).toBe('3 則未讀，{x}');
  });
});

// F7〈實作〉：第一次啟動時依 Windows UI 語言決定；不支援的語言用預設 zh-TW。
describe('detectLocale', () => {
  it.each([
    [['zh-Hant-TW'], 'zh-TW'],
    [['en-US'], 'en'],
    [['ja-JP'], 'ja'],
    [['ko-KR'], 'ko'],
    [['fr-FR', 'ja-JP'], 'ja'],
    [['fr-FR'], 'zh-TW'],
    [[], 'zh-TW'],
  ] as const)('%j -> %s', (langs, expected) => {
    expect(detectLocale(langs)).toBe(expected);
  });
});
