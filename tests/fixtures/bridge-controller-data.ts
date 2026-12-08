// bridge-controller 測試的假資料：假的 frame 欄位、directory page、tail window、未讀數與預期的錯誤代碼。不含任何真實使用者資料。

export const FAKE_CONTROLLER_REQUEST_ID = 'a'.repeat(32);
export const FAKE_CONTROLLER_DIGEST = 'b'.repeat(64);
/** frame 共用的 envelope 欄位。 */
export const FAKE_CONTROLLER_ENVELOPE = { version: 1, requestId: FAKE_CONTROLLER_REQUEST_ID, sequence: 5 } as const;

export const DIRECTORY_PAGE_TYPE = 'directory_page';
export const DIRECTORY_PAGE_INVALID = 'reader_directory_page_invalid';
export const READER_PAGE_INVALID = 'reader_page_invalid';

/** 空的最後一頁。 */
export const FAKE_EMPTY_FINAL_PAGE = { pageNumber: 1, batchDigest: FAKE_CONTROLLER_DIGEST, rows: [], hasMore: false };
export const FAKE_EMPTY_FINAL_PAGE_EXPECTED_NUMBER = 1;
export const FAKE_EMPTY_FINAL_PAGE_RESULT = { requestId: FAKE_CONTROLLER_REQUEST_ID, pageNumber: 1, batchDigest: FAKE_CONTROLLER_DIGEST,
  hasMore: false, rows: [] };

/** 預期是 directory page 卻收到的其他 frame 類型。 */
export const FAKE_WRONG_FRAME_TYPES = ['catalog_page', 'page'];

/** 頁碼不是預期的那一頁：要被拒絕。 */
export const FAKE_WRONG_PAGE_NUMBER_CASE = { page: { pageNumber: 3, batchDigest: FAKE_CONTROLLER_DIGEST, rows: [], hasMore: false }, expectedNumber: 2 };

/** [frame 內容, 預期頁碼]：空頁卻說還有下一頁、digest 錯誤、超過 2000 列，都要被拒絕。 */
export const FAKE_INVALID_DIRECTORY_PAGES: readonly (readonly [Record<string, unknown>, number])[] = [
  [{ pageNumber: 1, batchDigest: FAKE_CONTROLLER_DIGEST, rows: [], hasMore: true }, 1],
  [{ pageNumber: 1, batchDigest: 'x', rows: [], hasMore: false }, 1],
  [{ pageNumber: 1, batchDigest: FAKE_CONTROLLER_DIGEST, rows: new Array(2001).fill({}), hasMore: false }, 1],
];

export const FAKE_TAIL_UPPER = { createdTime: '1700000000000', id: 'm2' };
export const FAKE_TAIL_LOWER = { createdTime: '1690000000000', id: 'm1' };
export const FAKE_COMPLETE_TAIL_WINDOW = { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: true, ids: ['m1', 'm2'] };
export const FAKE_COMPLETE_TAIL_WINDOW_RESULT = { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: true, ids: ['m1', 'm2'] };
export const FAKE_TAIL_WINDOW_WITHOUT_LOWER = { upper: FAKE_TAIL_UPPER, lower: null, complete: true, ids: [] };

/** 都要被拒絕的 tail window。 */
export const FAKE_INVALID_TAIL_WINDOWS: readonly unknown[] = [
  { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: false, ids: [] },
  { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: true, ids: ['m1', 'm1'] },
  { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: true, ids: [], extra: 1 },
  { upper: FAKE_TAIL_UPPER, lower: FAKE_TAIL_LOWER, complete: true, ids: Array.from({ length: 51 }, (_, i) => `m${i}`) },
  { upper: { createdTime: 'x', id: 'm2' }, lower: FAKE_TAIL_LOWER, complete: true, ids: [] },
];

export const FAKE_UNREAD_COUNTS = { entries: [['c1', 3], ['c2', 1]] };
export const FAKE_UNREAD_COUNTS_RESULT = { entries: [['c1', 3], ['c2', 1]] };

/** 都要被拒絕的未讀數。 */
export const FAKE_INVALID_UNREAD_COUNTS: readonly unknown[] = [
  { entries: [['c1', 3], ['c1', 1]] },
  { entries: [['c1', 0]] },
  { entries: [['c1', -1]] },
  { entries: [], other: 1 },
];
