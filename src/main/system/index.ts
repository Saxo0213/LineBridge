// system 模組對外的介面（F4〈系統元件〉；ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案）。
export { RATE_LIMIT_ERROR_CODES, SlidingWindowRateLimiter, admitSlidingWindow } from './rate-limit.js';
export type { RateLimitConfig, RateLimitErrorCode, RateLimiter, SlidingWindowResult } from './rate-limit.js';
export { createSendQueue, defaultDelay, intervalMs, QUEUE_SEND_RESULTS, SEND_QUEUE_ERROR_CODES, waitBeforeNext } from './send-queue.js';
export type { QueueItemState, QueueSendResult, SendQueue, SendQueueConfig, SendQueueDeps, SendQueueErrorCode } from './send-queue.js';
export { approvalLogState, createSendLogger, nextIncreasing, SEND_LOG_ERROR_CODES } from './send-log.js';
export type { SendLogErrorCode, SendLogger, SendLogStore, SendLogWriteResult } from './send-log.js';
export { checkSendFile, decideSendFile, isLocalAbsolutePath, SEND_BLOCKED_EXTENSIONS, SEND_FILE_CHECK_ERROR_CODES, SEND_FILE_MAX_BYTES,
  SEND_IMAGE_EXTENSIONS, SEND_IMAGE_MAX_BYTES } from './send-file-check.js';
export type { SendFileCheckErrorCode, SendFileCheckResult } from './send-file-check.js';
