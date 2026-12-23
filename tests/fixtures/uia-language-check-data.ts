// 假的 LineUia 回應（version）：介面語言與可用功能。
import type { LanguageCheckResult, LanguageFeature, UiaResponse } from '../../src/main/uia/index.ts';

const ALLOWED: LanguageCheckResult = { ok: true };
const ALL = ['delete', 'call', 'contentMatch'];

export const LANGUAGE_CHECK_CASES: { response: UiaResponse; feature: LanguageFeature; expected: LanguageCheckResult }[] = [
  { response: { ok: true, language: 'zh-TW', features: ALL }, feature: 'delete', expected: ALLOWED },
  { response: { ok: true, language: 'en', features: [] }, feature: 'delete', expected: { ok: false, code: 'language_unsupported', cause: 'en' } },
  { response: { ok: true, language: 'es-419', features: [] }, feature: 'call', expected: { ok: false, code: 'language_unsupported', cause: 'es-419' } },
  // 語言讀不出來（不在「聊天」分頁）、舊版回應沒有欄位、LineUia 失敗：照原本的流程。
  { response: { ok: true, language: null, features: ALL }, feature: 'delete', expected: ALLOWED },
  { response: { ok: true }, feature: 'contentMatch', expected: ALLOWED },
  { response: { ok: false, code: 'uia_line_not_running' }, feature: 'delete', expected: ALLOWED },
];
