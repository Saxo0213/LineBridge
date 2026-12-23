// F3〈介面語言〉：功能能不能用在 LINE 目前的介面語言。LineBridge 新寫。
// LineUia `version` 回應帶 `language`（介面語言代碼，讀不出來時 null）與 `features`（目前語言可用的功能）。
// 字樣只收部分語言的功能（delete、call、contentMatch）在碰 LINE 之前先問這裡，不支援就不動 UIA。
import type { UiaClient, UiaResponse } from '../uia-client.js';

/** 字樣只收部分介面語言的功能（白名單 languageFeatures）。 */
export type LanguageFeature = 'delete' | 'call' | 'contentMatch';

/** 不支援時的代碼；cause 是介面語言代碼。 */
export type LanguageCheckResult = { ok: true } | { ok: false; code: 'language_unsupported'; cause: string };

/**
 * 純函式：LineUia 回應（version 或 find_chat）→ 這個功能能不能用。
 * 回應失敗、沒有 features 欄、或語言讀不出來時算可以用：照原本的流程走，失敗時由各功能自己回代碼。
 */
export function languageAllows(response: UiaResponse, feature: LanguageFeature): LanguageCheckResult {
  if (!response.ok || !Array.isArray(response.features) || typeof response.language !== 'string') return { ok: true };
  return response.features.includes(feature) ? { ok: true } : { ok: false, code: 'language_unsupported', cause: response.language };
}

export interface LanguageCheck {
  supports(feature: LanguageFeature, signal: AbortSignal): Promise<LanguageCheckResult>;
}

export function createLanguageCheck(client: UiaClient): LanguageCheck {
  return {
    async supports(feature, signal) {
      return languageAllows(await client.request('version', {}, signal), feature);
    },
  };
}
