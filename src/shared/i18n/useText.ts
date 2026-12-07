import { useCallback, useMemo } from 'react';
import { isLocale, t, type Locale, type TextArgs, type TextKey } from './index.js';

/** renderer 的語言由 main 在載入頁面時帶在網址 query（?locale=）。 */
export function rendererLocale(): Locale {
  const value = new URLSearchParams(window.location.search).get('locale');
  return isLocale(value) ? value : 'zh-TW';
}

export function useText(): <K extends TextKey>(key: K, ...args: TextArgs<K>) => string {
  const locale = useMemo(rendererLocale, []);
  return useCallback(<K extends TextKey>(key: K, ...args: TextArgs<K>) => t(locale, key, ...args), [locale]);
}
