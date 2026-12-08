// system 模組對外的介面（F4〈系統元件〉；ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案）。
export { RATE_LIMIT_ERROR_CODES, SlidingWindowRateLimiter, admitSlidingWindow } from './rate-limit.js';
export type { RateLimitConfig, RateLimitErrorCode, RateLimiter, SlidingWindowResult } from './rate-limit.js';
