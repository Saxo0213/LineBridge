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
