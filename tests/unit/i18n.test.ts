import { describe, expect, it } from 'vitest';
import { CATALOGS, LOCALES, LOCALE_NAMES, detectLocale, formatText, resolveText, type Catalogs,
  type TextKey } from '../../src/shared/i18n/index.js';
import { EXPECTED_LOCALE_NAMES, EXPECTED_MCP_ERROR_KEYS } from '../fixtures/i18n.ts';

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

// T8.1：四個語言的文字表 key 相同，每個文字的 {參數} 也相同；MCP 錯誤代碼都有說明文字。
describe('catalogs', () => {
  const slots = (template: string | undefined): string[] => [...(template ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
  const baseKeys = Object.keys(CATALOGS['zh-TW']).sort();

  it.each(LOCALES)('%s has the same keys as zh-TW', (locale) => {
    expect(Object.keys(CATALOGS[locale]).sort()).toEqual(baseKeys);
  });

  it.each(LOCALES)('%s uses the same {slots} as zh-TW in every text', (locale) => {
    const mismatched = baseKeys.filter((key) =>
      slots(CATALOGS[locale][key as TextKey]).join(',') !== slots(CATALOGS['zh-TW'][key as TextKey]).join(','));
    expect(mismatched).toEqual([]);
  });

  it.each(LOCALES)('%s has no empty text', (locale) => {
    expect(baseKeys.filter((key) => !CATALOGS[locale][key as TextKey])).toEqual([]);
  });

  it('has a description for every MCP error code', () => {
    expect(baseKeys.filter((key) => key.startsWith('mcpError.'))).toEqual([...EXPECTED_MCP_ERROR_KEYS].sort());
  });

  it('names each locale in its own language', () => {
    expect(LOCALE_NAMES).toEqual(EXPECTED_LOCALE_NAMES);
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
