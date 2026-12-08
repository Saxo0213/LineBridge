import { describe, expect, it } from 'vitest';
import { isBoundsVisible } from '../../src/main/app-settings.js';
import { FAKE_BOUNDS_VISIBLE_CASES } from '../fixtures/app-settings-data.ts';

// 記錄的視窗位置必須落在某個螢幕內才沿用，否則改用預設位置。
describe('isBoundsVisible', () => {
  it.each(FAKE_BOUNDS_VISIBLE_CASES)('%j on %j -> %s', (bounds, areas, expected) => {
    expect(isBoundsVisible(bounds, areas)).toBe(expected);
  });
});
