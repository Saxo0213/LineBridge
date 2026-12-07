import { describe, expect, it } from 'vitest';
import { isBoundsVisible } from '../../src/main/app-settings.js';

// 記錄的視窗位置必須落在某個螢幕內才沿用，否則改用預設位置。
describe('isBoundsVisible', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const right = { x: 1920, y: 0, width: 1920, height: 1040 };

  it.each([
    [{ x: 100, y: 100, width: 900, height: 600 }, [primary], true],
    [{ x: 2100, y: 100, width: 900, height: 600 }, [primary, right], true],
    [{ x: 2100, y: 100, width: 900, height: 600 }, [primary], false],
    [{ x: 1880, y: 100, width: 900, height: 600 }, [primary], false],
    [{ x: -850, y: 100, width: 900, height: 600 }, [primary], false],
    [{ x: 100, y: 1000, width: 900, height: 600 }, [primary], false],
  ] as const)('%j on %j -> %s', (bounds, areas, expected) => {
    expect(isBoundsVisible(bounds, areas)).toBe(expected);
  });
});
