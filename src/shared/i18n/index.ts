import { ZH_TW } from './zh-TW.js';
import { EN } from './en.js';
import { JA } from './ja.js';
import { KO } from './ko.js';

export const LOCALES = ['zh-TW', 'en', 'ja', 'ko'] as const;
export type Locale = (typeof LOCALES)[number];

/** 語言選單顯示的名稱：每個語言用自己的寫法，不隨介面語言翻譯（T8.1）。 */
export const LOCALE_NAMES: Record<Locale, string> = { 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' };

export type TextKey = keyof typeof ZH_TW;
/** zh-TW 以外的語言檔可以缺 key，缺的 key 會 fallback。 */
export type TextTable = Partial<Record<TextKey, string>>;
export type Catalogs = Record<Locale, TextTable>;

type Slots<S extends string> = S extends `${string}{${infer K}}${infer Rest}` ? K | Slots<Rest> : never;
export type TextArgs<K extends TextKey> = [Slots<(typeof ZH_TW)[K]>] extends [never]
  ? []
  : [values: Record<Slots<(typeof ZH_TW)[K]>, string | number>];

/** 各語言的文字檔（T8.1 補齊；測試檢查 key 與 {arg} 和 zh-TW 一致）。 */
export const CATALOGS: Catalogs = { 'zh-TW': ZH_TW, en: EN, ja: JA, ko: KO };

/** 找不到文字時，依序改用 en、zh-TW（F7〈語言〉）。 */
export function resolveText(catalogs: Catalogs, locale: Locale, key: TextKey): string {
  return catalogs[locale][key] ?? catalogs.en[key] ?? catalogs['zh-TW'][key] ?? key;
}

export function formatText(template: string, values: Record<string, string | number> | undefined): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => {
    const value = values[name];
    return value === undefined ? slot : String(value);
  });
}

export function t<K extends TextKey>(locale: Locale, key: K, ...args: TextArgs<K>): string {
  return formatText(resolveText(CATALOGS, locale, key), args[0]);
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** 依 Windows UI 語言（例如 `zh-Hant-TW`、`ja-JP`）決定介面語言；不支援的語言用預設的 zh-TW。 */
export function detectLocale(systemLanguages: readonly string[]): Locale {
  for (const tag of systemLanguages) {
    const lower = tag.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-TW';
    if (lower.startsWith('en')) return 'en';
    if (lower.startsWith('ja')) return 'ja';
    if (lower.startsWith('ko')) return 'ko';
  }
  return 'zh-TW';
}
