// T7.3 檢視器附件顯示的輸入與預期結果（純函式與 viewer:retryAttachment）。全部是假資料。
import type { ViewerAttachment, ViewerMessage, ViewerRetryResult } from '../../src/shared/ipc-contract.ts';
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

/** 檔案卡片的大小：狀態與位元組數 → 顯示（null 是不顯示）。 */
export const FAKE_SIZE_LABEL_CASES: Array<{ status: Status; sizeBytes: number; expected: string | null }> = [
  { status: 'ready', sizeBytes: 0, expected: '0 B' },
  { status: 'ready', sizeBytes: 1536, expected: '1.5 KB' },
  { status: 'queued', sizeBytes: 0, expected: null },
  { status: 'queued', sizeBytes: 2048, expected: '2.0 KB' },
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

/** 搜尋跳轉併入時間軸：已載入的訊息、跳轉讀到的頁面（DB 分頁順序）、方向 → 併入後的 messageId（由舊到新）。 */
function fakeMessage(index: number): ViewerMessage {
  return {
    chatType: 'group', chatId: 'cfake-jump', messageId: `j-${String(index).padStart(3, '0')}`, senderId: 'ufake-a', senderName: 'ufake-a',
    text: `fake ${index}`, occurredAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), direction: 'inbound', mentionRanges: [],
    kind: 'text', content: null, postNotificationType: null, sticker: null, replyToMessageId: null, replyTo: null, deleted: false,
    deletedAtSource: false, recalledContent: null, recalledKind: null, edited: null, attachments: [],
  };
}
const sameTime = (index: number): ViewerMessage => ({ ...fakeMessage(index), occurredAt: '2026-01-01T00:00:00.000Z' });
const range = (from: number, to: number): ViewerMessage[] => Array.from({ length: to - from + 1 }, (_, offset) => fakeMessage(from + offset));
const ids = (from: number, to: number): string[] => range(from, to).map((item) => item.messageId);
/** 每頁由舊到新，頁面從最新往回。 */
const pages = (...spans: Array<[number, number]>): ViewerMessage[] => spans.flatMap(([from, to]) => range(from, to));
export const FAKE_JUMP_MERGE_CASES: Array<{ name: string; current: ViewerMessage[]; pages: ViewerMessage[]; newer: boolean; expected: string[] }> = [
  // 已載入 1～75，DB 增加到 300，目標 250：讀到 101～300 就找到。不和 1～75 拼接，結果是 101～300（cursor 接在 101 之前）。
  { name: 'newer target, gap to loaded range', current: range(1, 75), pages: pages([101, 300]), newer: true, expected: ids(101, 300) },
  // 原本沒有訊息（或定期重讀已載入 226～300），目標 100：讀到 1～300，結果就是這一段。
  { name: 'newer target, empty timeline', current: [], pages: pages([101, 300], [1, 100]), newer: true, expected: ids(1, 300) },
  { name: 'newer target, refresh loaded the newest page meanwhile', current: range(226, 300), pages: pages([101, 300], [1, 100]), newer: true, expected: ids(1, 300) },
  // 從 cursor 往前：接在已載入最舊那一則之前，不重複。
  { name: 'older target', current: range(151, 225), pages: pages([76, 150], [1, 75]), newer: false, expected: ids(1, 225) },
  { name: 'older target, overlap', current: range(151, 225), pages: pages([140, 160]), newer: false, expected: ids(140, 225) },
  // 同一時間的訊息跨兩頁：依 (occurredAt, messageId) 排，不是頁面順序。
  { name: 'same time across pages', current: [], pages: [sameTime(3), sameTime(4), sameTime(1), sameTime(2)], newer: true,
    expected: [sameTime(1), sameTime(2), sameTime(3), sameTime(4)].map((item) => item.messageId) },
];

/** 定期重讀併入時的排序：已載入與重讀到的頁面（同一時間）→ 依 (occurredAt, messageId) 由舊到新。 */
export const FAKE_CURSOR_ORDER_INPUT: ViewerMessage[] = [sameTime(1), sameTime(2), sameTime(5), sameTime(6), sameTime(3), sameTime(4)];
export const FAKE_CURSOR_ORDER_EXPECTED: string[] = [1, 2, 3, 4, 5, 6].map((index) => sameTime(index).messageId);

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
/** 其他動作的替身回傳：找不到路徑、開啟成功（空字串）；retry 沒有結果。 */
export const FAKE_NO_RESOLVED_PATH = null;
export const FAKE_OPEN_SUCCESS = '';
export const FAKE_NO_RETRY_RESULT = null;
/** 測試不需要 viewer store 時，傳給 createViewerIpcHandlers 的 store。 */
export const FAKE_NO_STORE = null;
export const FAKE_RETRY_FAILED_RESULT = { ok: false, code: 'viewer_retry_failed', cause: FAKE_RETRY_THROWN_CODE } as const;
