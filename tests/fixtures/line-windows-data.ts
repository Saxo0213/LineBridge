// line_windows 回應的假資料（只有矩形數字，沒有任何使用者資料）。
import type { UiaResponse } from '../../src/main/uia/index.ts';

export const LINE_WINDOWS_CASES: readonly { name: string; response: UiaResponse; expected: unknown }[] = [
  { name: 'two windows', response: { ok: true, windows: [{ x: 5, y: 0, width: 766, height: 1039 }, { x: -1920, y: 40, width: 420, height: 600 }] },
    expected: [{ x: 5, y: 0, width: 766, height: 1039 }, { x: -1920, y: 40, width: 420, height: 600 }] },
  { name: 'no window', response: { ok: true, windows: [] }, expected: [] },
  { name: 'failure', response: { ok: false, code: 'uia_line_not_running' }, expected: null },
  { name: 'missing list', response: { ok: true }, expected: null },
  { name: 'fractional number', response: { ok: true, windows: [{ x: 1.5, y: 0, width: 10, height: 10 }] }, expected: null },
  { name: 'zero width', response: { ok: true, windows: [{ x: 0, y: 0, width: 0, height: 10 }] }, expected: null },
  { name: 'too many', response: { ok: true, windows: Array.from({ length: 9 }, () => ({ x: 0, y: 0, width: 10, height: 10 })) }, expected: null },
];
