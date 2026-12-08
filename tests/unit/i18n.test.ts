import { describe, expect, it } from 'vitest';
import { CATALOGS, LOCALES, LOCALE_NAMES, detectLocale, formatText, resolveText, type TextKey } from '../../src/shared/i18n/index.js';
import { EXPECTED_LOCALE_NAMES, EXPECTED_MCP_ERROR_KEYS } from '../fixtures/i18n.ts';
import { FAKE_DETECT_LOCALE_CASES, FAKE_EN_FALLBACK_CASES, FAKE_FALLBACK_CATALOGS as catalogs, FAKE_FORMAT_CASE, FAKE_OWN_LOCALE_CASES,
  FAKE_ZH_FALLBACK_CASES, BASE_LOCALE, EXPECTED_NO_MISMATCHED_KEYS, MCP_ERROR_KEY_PREFIX } from '../fixtures/i18n-data.ts';

// F7〈語言〉：找不到文字時，依序改用 en、再改用 zh-TW。
describe('resolveText fallback', () => {
  it('uses the requested locale when the key exists', () => {
    for (const [locale, key, expected] of FAKE_OWN_LOCALE_CASES) expect(resolveText(catalogs, locale, key)).toBe(expected);
  });

  it('falls back to en when the requested locale lacks the key', () => {
    for (const [locale, key, expected] of FAKE_EN_FALLBACK_CASES) expect(resolveText(catalogs, locale, key)).toBe(expected);
  });

  it('falls back to zh-TW when both the locale and en lack the key', () => {
    for (const [locale, key, expected] of FAKE_ZH_FALLBACK_CASES) expect(resolveText(catalogs, locale, key)).toBe(expected);
  });
});

describe('formatText', () => {
  it('fills named slots and keeps unknown slots', () => {
    expect(formatText(FAKE_FORMAT_CASE.template, FAKE_FORMAT_CASE.values)).toBe(FAKE_FORMAT_CASE.expected);
  });
});

// T8.1：四個語言的文字表 key 相同，每個文字的 {參數} 也相同；MCP 錯誤代碼都有說明文字。
describe('catalogs', () => {
  const slots = (template: string | undefined): string[] => [...(template ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
  const baseKeys = Object.keys(CATALOGS[BASE_LOCALE]).sort();

  it.each(LOCALES)('%s has the same keys as zh-TW', (locale) => {
    expect(Object.keys(CATALOGS[locale]).sort()).toEqual(baseKeys);
  });

  it.each(LOCALES)('%s uses the same {slots} as zh-TW in every text', (locale) => {
    const mismatched = baseKeys.filter((key) =>
      slots(CATALOGS[locale][key as TextKey]).join(',') !== slots(CATALOGS[BASE_LOCALE][key as TextKey]).join(','));
    expect(mismatched).toEqual(EXPECTED_NO_MISMATCHED_KEYS);
  });

  it.each(LOCALES)('%s has no empty text', (locale) => {
    expect(baseKeys.filter((key) => !CATALOGS[locale][key as TextKey])).toEqual(EXPECTED_NO_MISMATCHED_KEYS);
  });

  it('has a description for every MCP error code', () => {
    expect(baseKeys.filter((key) => key.startsWith(MCP_ERROR_KEY_PREFIX))).toEqual([...EXPECTED_MCP_ERROR_KEYS].sort());
  });

  it('names each locale in its own language', () => {
    expect(LOCALE_NAMES).toEqual(EXPECTED_LOCALE_NAMES);
  });
});

// F7〈實作〉：第一次啟動時依 Windows UI 語言決定；不支援的語言用預設 zh-TW。
describe('detectLocale', () => {
  it.each(FAKE_DETECT_LOCALE_CASES)('%j -> %s', (langs, expected) => {
    expect(detectLocale(langs)).toBe(expected);
  });
});
