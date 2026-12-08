// T7.3 檢視器附件顯示的輸入與預期結果（純函式與 viewer:retryAttachment）。全部是假資料。
import type { ViewerAttachment, ViewerRetryResult } from '../../src/shared/ipc-contract.ts';
import { ATT_QUEUED, ATT_READY } from './mcp-read.ts';

export { ATT_QUEUED, ATT_READY };

type Status = ViewerAttachment['status'];
type Kind = ViewerAttachment['kind'];

/** 種類、狀態 → 圖片直接顯示、開啟、重新取得。 */
export const FAKE_ATTACHMENT_ACTION_CASES: Array<{ kind: Kind; status: Status; expected: { inlineImage: boolean; canOpen: boolean; canRetry: boolean } }> = [
  { kind: 'image', status: 'ready', expected: { inlineImage: true, canOpen: true, canRetry: false } },
  { kind: 'file', status: 'ready', expected: { inlineImage: false, canOpen: true, canRetry: false } },
  { kind: 'video', status: 'ready', expected: { inlineImage: false, canOpen: true, canRetry: false } },
  { kind: 'audio', status: 'ready', expected: { inlineImage: false, canOpen: true, canRetry: false } },
  { kind: 'image', status: 'queued', expected: { inlineImage: false, canOpen: false, canRetry: true } },
  { kind: 'file', status: 'failed', expected: { inlineImage: false, canOpen: false, canRetry: true } },
  { kind: 'video', status: 'expired', expected: { inlineImage: false, canOpen: false, canRetry: true } },
  { kind: 'file', status: 'downloading', expected: { inlineImage: false, canOpen: false, canRetry: false } },
];

/** 位元組數 → 顯示（zh-TW）。 */
export const FAKE_SIZE_LOCALE = 'zh-TW';
export const FAKE_SIZE_CASES: Array<{ bytes: number; expected: string }> = [
  { bytes: 0, expected: '0 B' },
  { bytes: 1023, expected: '1,023 B' },
  { bytes: 1024, expected: '1.0 KB' },
  { bytes: 1536, expected: '1.5 KB' },
  { bytes: 1024 * 1024, expected: '1.0 MB' },
  { bytes: 25 * 1024 * 1024 + 512 * 1024, expected: '25.5 MB' },
];

/** 重新取得的結果代碼 → 說明的 key（null 是不顯示）。 */
export const FAKE_RETRY_TEXT_CASES: Array<{ result: ViewerRetryResult; expected: string | null }> = [
  { result: 'LOCAL_CACHE_READY', expected: null },
  { result: 'LOCAL_CACHE_THUMB_READY', expected: 'viewer.retryPreviewOnly' },
  { result: 'LOCAL_CACHE_NOT_CACHED', expected: 'viewer.retryNotCached' },
  { result: 'LOCAL_CACHE_HMAC_FAILED', expected: 'viewer.retryCacheUnreadable' },
  { result: 'LOCAL_CACHE_KEY_MISSING', expected: 'viewer.retryCacheUnreadable' },
  { result: 'LOCAL_CACHE_FORMAT_INVALID', expected: 'viewer.retryCacheUnreadable' },
  { result: null, expected: 'viewer.unableToDownloadAttachmentTryAgainLater' },
];

/** 搜尋結果跳轉：結果與已載入最新一則 → 是否要從最新一頁往回讀。 */
const NEWEST = { occurredAt: '2026-01-01T00:05:00.000Z', messageId: 'm-5' } as const;
export const FAKE_JUMP_DIRECTION_CASES: Array<{ name: string; result: { occurredAt: string; messageId: string };
  newest: { occurredAt: string; messageId: string } | undefined; expected: boolean }> = [
  { name: 'nothing loaded', result: { occurredAt: '2026-01-01T00:01:00.000Z', messageId: 'm-1' }, newest: undefined, expected: true },
  { name: 'later time', result: { occurredAt: '2026-01-01T00:06:00.000Z', messageId: 'm-0' }, newest: NEWEST, expected: true },
  { name: 'same time, larger id', result: { occurredAt: NEWEST.occurredAt, messageId: 'm-6' }, newest: NEWEST, expected: true },
  { name: 'same time, smaller id', result: { occurredAt: NEWEST.occurredAt, messageId: 'm-4' }, newest: NEWEST, expected: false },
  { name: 'earlier time', result: { occurredAt: '2026-01-01T00:04:00.000Z', messageId: 'm-9' }, newest: NEWEST, expected: false },
];

/** viewer:retryAttachment：collector 回傳的結果 → IPC 結果。 */
export const FAKE_RETRY_IPC_INPUT = { attachmentId: ATT_QUEUED } as const;
export const FAKE_RETRY_IPC_CASES: Array<{ collected: ViewerRetryResult; expected: unknown }> = [
  { collected: 'LOCAL_CACHE_READY', expected: { ok: true, value: 'LOCAL_CACHE_READY' } },
  { collected: 'LOCAL_CACHE_NOT_CACHED', expected: { ok: true, value: 'LOCAL_CACHE_NOT_CACHED' } },
  { collected: null, expected: { ok: true, value: null } },
];
export const FAKE_RETRY_INVALID_INPUTS: unknown[] = [null, {}, { attachmentId: 'x' }, { attachmentId: ATT_READY, extra: 1 }];
export const FAKE_RETRY_INVALID_RESULT = { ok: false, code: 'viewer_invalid_input', cause: null } as const;
export const FAKE_RETRY_UNAVAILABLE_RESULT = { ok: false, code: 'viewer_attachment_unavailable', cause: null } as const;
export const FAKE_RETRY_THROWN_CODE = 'ERR_FAKE_COLLECTOR';
export const FAKE_RETRY_FAILED_RESULT = { ok: false, code: 'viewer_retry_failed', cause: FAKE_RETRY_THROWN_CODE } as const;
