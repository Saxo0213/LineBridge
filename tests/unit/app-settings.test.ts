import { describe, expect, it } from 'vitest';
import { isBoundsVisible, openingBounds, parseSettings } from '../../src/main/app-settings.js';
import { FAKE_BOUNDS_VISIBLE_CASES, FAKE_MCP_PORT_CASES, FAKE_OPENING_BOUNDS_CASES } from '../fixtures/app-settings-data.ts';

// MCP port：LINEJS 也用 38471，LineBridge 改用 38571，存的舊預設值讀成新預設值（F4〈Transport〉〔補強〕）。
describe('parseSettings mcpPort', () => {
  it.each(FAKE_MCP_PORT_CASES)('$name', ({ text, expected }) => {
    expect(parseSettings(text).mcpPort).toEqual(expected);
  });
});

// 記錄的視窗位置必須落在某個螢幕內才沿用，否則改用預設位置。
describe('isBoundsVisible', () => {
  it.each(FAKE_BOUNDS_VISIBLE_CASES)('%j on %j -> %s', (bounds, areas, expected) => {
    expect(isBoundsVisible(bounds, areas)).toBe(expected);
  });
});

// 主視窗開啟的位置與大小：看不到的記錄改用預設；寬度小於 800 時以 800 開啟（F6〈形式〉）。
describe('openingBounds', () => {
  it.each(FAKE_OPENING_BOUNDS_CASES)('%j on %j -> %j', (saved, areas, expected) => {
    expect(openingBounds(saved, areas)).toEqual(expected);
  });
});
