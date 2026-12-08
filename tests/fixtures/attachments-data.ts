// attachments 測試的假資料：附件 id、檔名、時間、路徑、狀態寫入的輸入與預期結果。不含任何真實使用者資料。
import { createHash } from 'node:crypto';
import type { ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import { FAKE_ACCOUNT_MID, FAKE_PNG_BYTES, fakeImageObservation } from './attachments.ts';
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_SENDER, fakeMessageId } from './external-monitor.ts';

export const HOUR_MS = 60 * 60 * 1000;
export const FAKE_BATCH_ID = 'batch-1';
export const FAKE_BATCH_CURSOR = { createdTime: '1', id: fakeMessageId(99) };
export const FAKE_TEMP_DIR_PREFIX = 'linebridge-t24-';
export const FAKE_EXTERNAL_ATTACHMENT_ID = 'fake-attachment-1';
export const FAKE_OCCURRED_AT = '2026-03-04T05:06:07.000Z';
/** direct 路徑中由 FAKE_OCCURRED_AT 產生的年、月兩段。 */
export const FAKE_OCCURRED_YEAR_MONTH = ['2026', '03'];
export const FAKE_PHOTO_NAME = 'fake-photo.png';
export const FAKE_SAVED_PHOTO_NAME = 'fake-saved.png';
export const FAKE_SENDER_DISPLAY_NAME = 'Fake Sender';
export const FAKE_UNSAFE_FILE_NAME = 'fake<a>|b?.png';
export const FAKE_SANITIZED_FILE_NAME = 'fake_a__b_.png';
export const FAKE_REJECTED_FILE_NAMES = ['con.txt', '..', 'a/b.png', 'a:b.png', 'name.', ''];
export const FAKE_GROUP_PATH_SEGMENT_COUNT = 8;

/** 路徑規則測試的附件識別資料（chatType 由各案例補上）。 */
export const FAKE_ATTACHMENT_IDENTITY = { accountId: FAKE_ACCOUNT_MID, chatId: FAKE_DIRECT_CHAT,
  messageId: fakeMessageId(1), externalAttachmentId: FAKE_EXTERNAL_ATTACHMENT_ID };
export const FAKE_GROUP_SENDER = { id: FAKE_SENDER, displayName: FAKE_SENDER_DISPLAY_NAME };

/** 選取查詢：這次改變的訊息編號。 */
export const FAKE_CHANGED_MESSAGE_NUMBERS = [1, 3];
export const FAKE_CHANGED_CHAT = { chatType: 'group', chatId: FAKE_GROUP_CHAT };
export const FAKE_SWEEP_MESSAGE_NUMBERS = [1, 2, 3, 4];
export const FAKE_SWEEP_PAGE_SIZE_ALL = 100;
export const FAKE_SWEEP_PAGE_SIZE = 2;
export const SQL_MARK_FAILED = "UPDATE attachments SET status = 'failed' WHERE attachment_id = ?";
export const SQL_MARK_EXPIRED = "UPDATE attachments SET status = 'expired' WHERE attachment_id = ?";
export const SQL_MARK_READY = "UPDATE attachments SET status = 'ready', relative_path = 'x', sha256 = 'y' WHERE attachment_id = ?";

/** getAttachment：超過 7 天的外部附件。 */
export const FAKE_EXPIRED_AGE_MS = 8 * 24 * HOUR_MS;
export const FAKE_EXPIRED_ATTACHMENT_EXPECTED = { status: 'expired', externalSource: true, kind: 'image', chatId: FAKE_GROUP_CHAT,
  messageId: fakeMessageId(1), senderId: FAKE_SENDER, sizeBytes: FAKE_PNG_BYTES.length };

/** markAttachmentRecoveredFromLocal 的輸入（attachmentId 與 sha256 由測試補上）與預期列。 */
export const FAKE_RECOVERED_RELATIVE_PATH = 'accounts/fake/a.png';
export const FAKE_RECOVERED_OTHER_PATH = 'other';
export const FAKE_RECOVERED_SIZE = 26;
export const FAKE_RECOVERED_ROW = { status: 'ready', relative_path: FAKE_RECOVERED_RELATIVE_PATH, size_bytes: 26n, error: null };

/** external_attachment_sources 的輸入與預期結果。 */
export const FAKE_ORIGINAL_CACHE_PATH = 'acct/chat/m/a/fake.eimg';
export const FAKE_THUMB_RELATIVE_PATH = 'p/fake.thumb.png';
export const FAKE_THUMB_SHA256 = 'a'.repeat(64);
export const FAKE_SOURCE_ORIGINAL = { originalCachePath: FAKE_ORIGINAL_CACHE_PATH, sourceKind: 'original', sourceStatus: 'ready' } as const;
export const FAKE_PREVIEW_INPUT = { sourceKind: 'thumbnail', relativePath: FAKE_THUMB_RELATIVE_PATH, sha256: FAKE_THUMB_SHA256 } as const;
export const FAKE_SOURCE_AFTER_PREVIEW = { originalCachePath: FAKE_ORIGINAL_CACHE_PATH, sourceKind: 'thumbnail',
  sourceStatus: 'thumb_ready', thumbnailRelativePath: FAKE_THUMB_RELATIVE_PATH, thumbnailSha256: FAKE_THUMB_SHA256 };
export const FAKE_SOURCE_NOT_CACHED = { sourceKind: null, sourceStatus: 'not_cached', clearPreview: true } as const;
export const FAKE_SOURCE_AFTER_CLEAR = { originalCachePath: FAKE_ORIGINAL_CACHE_PATH, sourceKind: null,
  sourceStatus: 'not_cached', thumbnailRelativePath: null, thumbnailSha256: null };

/** 官方快取收集的預期結果。 */
export const EXPECTED_SAVED_SOURCES = [{ source_kind: 'saved', source_status: 'ready' }];
export const EXPECTED_NOT_CACHED_SOURCES = [{ source_kind: null, source_status: 'not_cached' }];
export const EXPECTED_NOT_CACHED_ROW = { status: 'queued', relative_path: null, sha256: null };

/** 假 PNG 的 sha256 與大小（寫入受管目錄、官方已存檔的預期值）。 */
export const FAKE_PNG_SHA256 = createHash('sha256').update(FAKE_PNG_BYTES).digest('hex');
export const EXPECTED_STORED_PNG = { sha256: FAKE_PNG_SHA256, size: FAKE_PNG_BYTES.length };
export const EXPECTED_SAVED_ROW = { status: 'ready', sha256: FAKE_PNG_SHA256, size_bytes: BigInt(FAKE_PNG_BYTES.length), error: null };
export const EXPECTED_RECOVERED_ROW = { ...FAKE_RECOVERED_ROW, sha256: FAKE_PNG_SHA256 };

/** listNewExternalAttachments：訊息編號與距今多久（毫秒）；只有第 1 則是這次改變、而且不早於期限。 */
export const FAKE_NEW_ATTACHMENT_CASES: readonly { n: number; ageMs: number }[] = [
  { n: 1, ageMs: 60_000 },
  { n: 2, ageMs: 60_000 },
  { n: 3, ageMs: 2 * HOUR_MS },
];
export const EXPECTED_NEW_ATTACHMENT_NUMBERS: readonly number[] = [1];
export const EXPECTED_MESSAGE_KEPT = { n: 1n };

/** 寫入批次的 generation。 */
export const FAKE_GENERATION = 1;

/** 測試用受管存放（testStore）：direct 的 chatType、沒有發言人時的預設發言人、存放逾時。 */
export const DIRECT_CHAT_TYPE = 'direct';
export const FAKE_UNKNOWN_SENDER = { id: 'unknown', displayName: null };
export const FAKE_STORE_TIMEOUT_MS = 60_000;

/** 路徑規則：direct 與 group 的附件識別資料。 */
export const FAKE_DIRECT_IDENTITY = { ...FAKE_ATTACHMENT_IDENTITY, chatType: 'direct' as const };
export const FAKE_GROUP_IDENTITY = { ...FAKE_ATTACHMENT_IDENTITY, chatId: FAKE_GROUP_CHAT, chatType: 'group' as const };

/** 路徑段的 id 編碼：`id-` 加 UTF-8 hex（和 attachment-store 相同）。 */
const hexSegment = (value: string): string => `id-${Buffer.from(value, 'utf8').toString('hex')}`;
const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

/** direct：accounts/<帳號>/direct/<聊天室>/<年>/<月>/<訊息>/<附件 sha256>/<檔名>。 */
export const EXPECTED_DIRECT_RELATIVE_PATH = ['accounts', hexSegment(FAKE_ACCOUNT_MID), 'direct', hexSegment(FAKE_DIRECT_CHAT),
  ...FAKE_OCCURRED_YEAR_MONTH, hexSegment(fakeMessageId(1)), sha256Hex(FAKE_EXTERNAL_ATTACHMENT_ID), FAKE_PHOTO_NAME].join('/');
/** group：前四段、第五段（發言人名稱加 id 雜湊前 12 碼）、第六段（本機時間加訊息 id）的格式。 */
export const EXPECTED_GROUP_PREFIX_SEGMENTS = ['accounts', hexSegment(FAKE_ACCOUNT_MID), 'group', hexSegment(FAKE_GROUP_CHAT)];
export const EXPECTED_GROUP_SENDER_SEGMENT = `${FAKE_SENDER_DISPLAY_NAME}-${sha256Hex(FAKE_SENDER).slice(0, 12)}`;
export const EXPECTED_GROUP_TIME_SEGMENT_PATTERN = new RegExp(`^\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}_${hexSegment(fakeMessageId(1))}$`);

/** 只有一則訊息的案例用的訊息編號，以及它的 queued 圖片 observation（沒有 _contentInfo）。 */
export const FAKE_MESSAGE_NUMBER = 1;
export const fakeQueuedImage = (occurredAt: number): ExternalObservation =>
  fakeImageObservation({ n: FAKE_MESSAGE_NUMBER, contentInfo: null, occurredAt });
/** 官方已存檔（_contentInfo.downloadedPath）的圖片 observation。 */
export const fakeSavedImage = (downloadedPath: string, occurredAt: number): ExternalObservation =>
  fakeImageObservation({ n: FAKE_MESSAGE_NUMBER, contentInfo: { downloadedPath }, occurredAt, name: FAKE_PHOTO_NAME });
export const FAKE_MESSAGE_ID = fakeMessageId(FAKE_MESSAGE_NUMBER);

/** sweep：FAKE_SWEEP_MESSAGE_NUMBERS 中應列入的（queued、failed、expired），以及第二頁 cursor 在預期清單中的位置。 */
export const FAKE_SWEEP_CANDIDATE_NUMBERS = [1, 2, 3];
export const FAKE_SWEEP_CURSOR_INDEX = 1;

/** getAttachment 讀成 expired 時，表內的狀態。 */
export const EXPECTED_STORED_STATUS_QUEUED = 'queued';

/** 官方快取收集：受管目錄與快取目錄的資料夾名稱、collectFromOfficialCache 的結果代碼。 */
export const FAKE_ATTACHMENTS_DIR_NAME = 'attachments';
export const FAKE_CACHE_DIR_NAME = 'cache';
export const EXPECTED_COLLECT_READY = 'LOCAL_CACHE_READY';
export const EXPECTED_COLLECT_NOT_CACHED = 'LOCAL_CACHE_NOT_CACHED';

/** 選取查詢的圖片 observation 沒有 `_contentInfo`（null 表示沒有這一欄）。 */
export const FAKE_NO_CONTENT_INFO = null;
/** 第一次寫入批次：沒有先前的 checkpoint。 */
export const FAKE_NO_CHECKPOINT = null;
/** sweep 第一頁：沒有 cursor。 */
export const FAKE_FIRST_PAGE_CURSOR = null;
/** 沒有任何改變的訊息時，listNewExternalAttachments 回空清單。 */
export const FAKE_NO_CHANGED_MESSAGES: readonly { chatType: string; chatId: string; messageId: string }[] = [];
export const EXPECTED_NO_ATTACHMENT_IDS: readonly string[] = [];
/** Vitest 在 Windows 上改用可攜路徑寫入（不經 native broker）。 */
export const FAKE_PORTABLE_STORE_OPTIONS = { unsafeAllowPortableFilesystemOnWindowsForTests: true } as const;
/** direct 與 group 的受管路徑都是主要附件路徑。 */
export const EXPECTED_IS_PRIMARY_ATTACHMENT_PATH = true;
/** markAttachmentRecoveredFromLocal：queued 時改成功，已 ready 時不再改。 */
export const EXPECTED_RECOVERED_FROM_QUEUED = true;
export const EXPECTED_RECOVERED_WHEN_READY = false;
