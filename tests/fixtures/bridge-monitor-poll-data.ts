// bridge-monitor-poll 測試的假資料：假的 monitor page、cursor、ImportRow、未讀數，以及預期的 poll 輸入與 SQLite 資料列。不含任何真實使用者資料。
import type { DirectMonitorPage } from '../../src/main/bridge/protocol.ts';
import { FAKE_BASE_TIME, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SOURCE_ID, fakeImportRow, fakeMessageId } from './external-monitor.ts';

/** 第 n 則假訊息的 cursor。 */
export const fakePollCursor = (n: number) => ({ createdTime: String(FAKE_BASE_TIME + n * 1000), id: fakeMessageId(n) });

/** 預設欄位都是空的 monitor page，extra 覆寫。 */
export const fakeMonitorPage = (extra: Partial<DirectMonitorPage>): DirectMonitorPage =>
  ({ pageNumber: 1, batchDigest: 'b'.repeat(64), rows: [], tailRows: [], lastCursor: null, hasMore: false, ...extra });

/** 各案例用到的 cursor：前一次 checkpoint、forward rows 的最後一則、沒有 forward rows 時沿用的 checkpoint。 */
export const FAKE_CURSOR_PREVIOUS = fakePollCursor(1);
export const FAKE_CURSOR_FORWARD_LAST = fakePollCursor(2);
export const FAKE_CURSOR_IDLE = fakePollCursor(3);
/** forward rows 的 page 還有下一頁。 */
export const FAKE_PAGE_HAS_MORE = true;
/** 空的 checkpoint 與它換成的 cursor。 */
export const FAKE_EMPTY_CHECKPOINT = {};
/** 沒有任何覆寫值的頁面（沒有 forward rows）。 */
export const FAKE_EMPTY_PAGE_EXTRA = {};
/** 第一次 poll：沒有先前的 checkpoint。 */
export const FAKE_NO_EXPECTED_CHECKPOINT = null;
export const EXPECTED_EMPTY_CURSOR = {};

/** 每次 poll 共用的來源欄位。 */
export const FAKE_POLL_BASE = { sourceId: FAKE_SOURCE_ID, generation: 1, batchId: 'direct-fake-1' };

export const FAKE_FORWARD_ROWS = [fakeImportRow(2, 'fake two')];
export const FAKE_TAIL_ROWS = [fakeImportRow(1, 'fake one')];

/** checkpoint 多出的欄位（cursor 不帶它）。 */
export const FAKE_CHECKPOINT_EXTRA = { extra: 'x' };

export const FAKE_POLL_TAIL_WINDOW = { upper: fakePollCursor(2), lower: null, complete: true as const, ids: [fakeMessageId(1), fakeMessageId(2)] };
export const FAKE_POLL_TAIL_WINDOW_RESULT = { upper: fakePollCursor(2), lower: null, ids: [fakeMessageId(1), fakeMessageId(2)] };
export const FAKE_POLL_UNREAD_COUNTS = { entries: [[FAKE_GROUP_CHAT, 3], [FAKE_DIRECT_CHAT, 1]] as const };
export const FAKE_POLL_UNREAD_COUNTS_RESULT = { entries: [[FAKE_GROUP_CHAT, 3], [FAKE_DIRECT_CHAT, 1]] };

/** round trip：一則帶 mention 的訊息與群組未讀數。 */
export const FAKE_MENTION_TARGET = 'ufake-target';
export const FAKE_MENTION_RANGES = [{ start: 0, end: 2, userId: FAKE_MENTION_TARGET }];
export const FAKE_MENTION_TEXT = '@x fake';
export const FAKE_MENTION_ROWS = [fakeImportRow(1, FAKE_MENTION_TEXT, { mentionRanges: FAKE_MENTION_RANGES })];
export const FAKE_ROUND_TRIP_UNREAD = { entries: [[FAKE_GROUP_CHAT, 4]] as [string, number][] };
export const FAKE_ROUND_TRIP_COMMIT_RESULT = { projected: 1, replayed: false, unreadChanged: 1,
  changedMessages: [{ chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: fakeMessageId(1) }] };
export const FAKE_ROUND_TRIP_MESSAGE_ID = fakeMessageId(1);
export const FAKE_ROUND_TRIP_MESSAGE_ROW = { text_content: FAKE_MENTION_TEXT, mention_ranges: JSON.stringify(FAKE_MENTION_RANGES),
  mention_ids: JSON.stringify([FAKE_MENTION_TARGET]) };
export const FAKE_ROUND_TRIP_CHAT_ID = FAKE_GROUP_CHAT;
export const FAKE_ROUND_TRIP_LAST_CURSOR = fakePollCursor(1);
export const FAKE_ROUND_TRIP_UNREAD_ROW = { unread_count: 4n };
