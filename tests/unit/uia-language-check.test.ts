// F3〈介面語言〉：LineUia 回應 → 功能能不能用（純函式）。
import { describe, expect, it } from 'vitest';
import { languageAllows } from '../../src/main/uia/index.ts';
import { LANGUAGE_CHECK_CASES } from '../fixtures/uia-language-check-data.ts';

describe('interface language check', () => {
  it('allows a feature only when the reported language lists it, and allows when the language is not known', () => {
    expect(LANGUAGE_CHECK_CASES.map((c) => languageAllows(c.response, c.feature))).toEqual(LANGUAGE_CHECK_CASES.map((c) => c.expected));
  });
});
