// app-settings 測試的假資料：假的螢幕工作區與視窗位置，以及預期的可見結果。不含任何真實使用者資料。

/** 主螢幕的假工作區。 */
export const FAKE_PRIMARY_AREA = { x: 0, y: 0, width: 1920, height: 1040 } as const;
/** 右側第二個螢幕的假工作區。 */
export const FAKE_RIGHT_AREA = { x: 1920, y: 0, width: 1920, height: 1040 } as const;

/** [視窗位置, 螢幕工作區, 是否可見]。 */
export const FAKE_BOUNDS_VISIBLE_CASES = [
  [{ x: 100, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], true],
  [{ x: 2100, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA, FAKE_RIGHT_AREA], true],
  [{ x: 2100, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], false],
  [{ x: 1880, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], false],
  [{ x: -850, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], false],
  [{ x: 100, y: 1000, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], false],
] as const;

/** [記錄的視窗位置, 螢幕工作區, 預期的開啟位置與大小]。最小寬度 800、預設 1100x720（F6〈形式〉）。 */
export const FAKE_OPENING_BOUNDS_CASES = [
  // 沒有記錄：預設大小，不指定位置。
  [null, [FAKE_PRIMARY_AREA], { width: 1100, height: 720 }],
  // 記錄看得到、寬度夠：照記錄開啟。
  [{ x: 100, y: 100, width: 900, height: 600 }, [FAKE_PRIMARY_AREA], { x: 100, y: 100, width: 900, height: 600 }],
  // 記錄看得到、寬度小於 800：以 800 開啟，位置與高度照記錄。
  [{ x: 100, y: 100, width: 640, height: 600 }, [FAKE_PRIMARY_AREA], { x: 100, y: 100, width: 800, height: 600 }],
  // 剛好 800：不變。
  [{ x: 100, y: 100, width: 800, height: 500 }, [FAKE_PRIMARY_AREA], { x: 100, y: 100, width: 800, height: 500 }],
  // 記錄看不到（外接螢幕拔掉）：預設大小，不指定位置。
  [{ x: 2100, y: 100, width: 640, height: 600 }, [FAKE_PRIMARY_AREA], { width: 1100, height: 720 }],
] as const;

/** settings.json 的 mcpPort 解析（0.1.14 預設改成 38571；存的 38471 是舊預設值）。 */
export const FAKE_MCP_PORT_CASES: Array<{ name: string; text: string; expected: number }> = [
  { name: 'old default 38471 reads as the new default', text: '{"mcpPort":38471}', expected: 38571 },
  { name: 'missing port uses the default', text: '{}', expected: 38571 },
  { name: 'user-chosen port is kept', text: '{"mcpPort":40000}', expected: 40000 },
  { name: 'out of range uses the default', text: '{"mcpPort":80}', expected: 38571 },
];
