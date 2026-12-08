// F4〈系統元件〉速率限制：全域每分鐘次數上限。
// 判斷邏輯照搬自 D:\LINEJS\apps\desktop\src\main\services\mcp-service.ts 的 `McpService.checkExternalRateLimit`
// （一個共用的滑動視窗：保留視窗內的時間戳記，數量達上限就拒絕，否則記下這次）。
// LineBridge 的調整：上限與視窗長度不寫死（LINEJS DEFAULT_MCP_RATE_LIMIT_PER_MINUTE、RATE_LIMIT_WINDOW_MS），由 src/main/index.ts 傳入；
// 判斷抽成純函式 `admitSlidingWindow`，類別只負責保存時間戳記與取得目前時間。

/** 速率限制元件的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。 */
export const RATE_LIMIT_ERROR_CODES = ['rate_limit_exceeded'] as const;
export type RateLimitErrorCode = typeof RATE_LIMIT_ERROR_CODES[number];

export interface RateLimitConfig {
  /** 視窗內允許的次數。 */
  limit: number;
  /** 視窗長度（毫秒）。 */
  windowMs: number;
}

/** 速率限制的介面：允許就記下這次並回 true，超過上限回 false（不記下）。 */
export interface RateLimiter {
  tryAcquire(): boolean;
}

export interface SlidingWindowResult {
  admitted: boolean;
  /** 判斷後要保存的時間戳記（只留視窗內的）。 */
  times: number[];
}

/** 純函式：依目前時間 `now` 判斷這次是否允許（LINEJS checkExternalRateLimit 的邏輯）。 */
export function admitSlidingWindow(times: readonly number[], now: number, config: RateLimitConfig): SlidingWindowResult {
  const cutoff = now - config.windowMs;
  const kept = times.filter((ts) => ts > cutoff);
  if (kept.length >= config.limit) return { admitted: false, times: kept };
  kept.push(now);
  return { admitted: true, times: kept };
}

export class SlidingWindowRateLimiter implements RateLimiter {
  private times: number[] = [];

  constructor(private readonly config: RateLimitConfig) {}

  tryAcquire(): boolean {
    const result = admitSlidingWindow(this.times, Date.now(), this.config);
    this.times = result.times;
    return result.admitted;
  }
}
