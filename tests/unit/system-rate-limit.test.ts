// T3.1 速率限制：給定時間戳記與目前時間（假資料），斷言是否允許與保存的時間戳記。不用計時器（ASTRA_REVIEW §2.5）。
import { describe, expect, it } from 'vitest';
import { admitSlidingWindow } from '../../src/main/system/index.ts';

const PER_MINUTE_60 = { limit: 60, windowMs: 60_000 };

describe('admitSlidingWindow', () => {
  it('admits up to the limit within one window and records each admitted time', () => {
    let times: number[] = [];
    const admitted: boolean[] = [];
    for (let i = 0; i < 61; i += 1) {
      const result = admitSlidingWindow(times, 1_000_000 + i * 100, PER_MINUTE_60);
      admitted.push(result.admitted);
      times = result.times;
    }
    expect(admitted.filter(Boolean)).toHaveLength(60);
    expect(admitted[60]).toBe(false);
    expect(times).toHaveLength(60);
  });

  it('drops times at or before the window cutoff and admits again', () => {
    const full = Array.from({ length: 60 }, (_, i) => 1_000 + i);
    expect(admitSlidingWindow(full, 60_999, PER_MINUTE_60)).toEqual({ admitted: false, times: full });
    expect(admitSlidingWindow(full, 61_000, PER_MINUTE_60)).toEqual({ admitted: true, times: [...full.slice(1), 61_000] });
  });

  it('uses the configured limit and window', () => {
    expect(admitSlidingWindow([10, 20], 30, { limit: 2, windowMs: 100 })).toEqual({ admitted: false, times: [10, 20] });
    expect(admitSlidingWindow([10, 20], 115, { limit: 2, windowMs: 100 })).toEqual({ admitted: true, times: [20, 115] });
  });
});
