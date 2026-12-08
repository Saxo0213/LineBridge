// i18n 測試的假資料：假的小型文字表、假的樣板與參數、Windows UI 語言與預期的語言。不含任何真實使用者資料。
import type { Catalogs } from '../../src/shared/i18n/index.ts';

/** 文字表比對的基準語言；MCP 錯誤說明的 key 前綴；沒有不一致的 key。 */
export const BASE_LOCALE = 'zh-TW' as const;
export const MCP_ERROR_KEY_PREFIX = 'mcpError.';
export const EXPECTED_NO_MISMATCHED_KEYS: readonly string[] = [];

/** fallback 測試用的假文字表：ja 缺 tray.*，en 缺 tray.quit，ko 全空。 */
export const FAKE_FALLBACK_CATALOGS: Catalogs = {
  'zh-TW': { 'app.heading': '標題', 'tray.open': '開啟', 'tray.quit': '結束' },
  en: { 'app.heading': 'Heading', 'tray.open': 'Open' },
  ja: { 'app.heading': '見出し' },
  ko: {},
};

/** [語言, key, 預期文字]。 */
export const FAKE_OWN_LOCALE_CASES = [['ja', 'app.heading', '見出し']] as const;
export const FAKE_EN_FALLBACK_CASES = [['ja', 'tray.open', 'Open'], ['ko', 'app.heading', 'Heading']] as const;
export const FAKE_ZH_FALLBACK_CASES = [['ja', 'tray.quit', '結束'], ['en', 'tray.quit', '結束']] as const;

/** formatText：樣板、參數、預期結果。 */
export const FAKE_FORMAT_CASE = { template: '{count} 則未讀，{x}', values: { count: 3 }, expected: '3 則未讀，{x}' };

/** [Windows UI 語言, 預期語言]。 */
export const FAKE_DETECT_LOCALE_CASES = [
  [['zh-Hant-TW'], 'zh-TW'],
  [['en-US'], 'en'],
  [['ja-JP'], 'ja'],
  [['ko-KR'], 'ko'],
  [['fr-FR', 'ja-JP'], 'ja'],
  [['fr-FR'], 'zh-TW'],
  [[], 'zh-TW'],
] as const;
