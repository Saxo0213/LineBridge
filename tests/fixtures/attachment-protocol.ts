// T7.2 lb-attachment:// 與開啟／在資料夾中顯示的測試資料。DB 與存放目錄來自 mcp-read.ts 的 seedReadFixture（全部是假資料）。
import { ATT_HIDDEN, ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_FILE_BYTES } from './mcp-read.ts';

export { ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_FILE_BYTES };

/** 不存在的 attachment_id（UUID 形狀）。 */
export const ATT_UNKNOWN = '00000000-0000-4000-8000-0000000000ff';

/** 測試用 `new Request(url, { method })` 建立真正的 Request（URL 會先正規化，和 Chromium 交給 protocol.handle 的一樣）。 */
export interface FakeProtocolRequest { method: string; url: string }
export const get = (url: string): FakeProtocolRequest => ({ method: 'GET', url });

/** Chromium 對 standard scheme 送來的 URL（補上結尾 `/`）。 */
export const FAKE_READY_URL = `lb-attachment://${ATT_READY}/`;
/** 不是圖片的附件（測試裡改成 ready 的檔案）。 */
export const FAKE_QUEUED_URL = `lb-attachment://${ATT_QUEUED}/`;
/** attachmentUrl(ATT_READY) 產生的 URL。 */
export const FAKE_BUILT_URL = `lb-attachment://${ATT_READY}`;
/** 成功：standard scheme 補上的結尾 `/`、沒有 `/`、大寫 id 都可以。 */
export const FAKE_SERVED_URLS: string[] = [
  FAKE_READY_URL,
  FAKE_BUILT_URL,
  `lb-attachment://${ATT_READY.toUpperCase()}/`,
];
/**
 * 路徑段 `.`、`..`（含 `%2e%2e`）在 Request 建立時就被移除，正規化後就是 FAKE_READY_URL：回同一張圖，不會讀到別的檔案。
 * 檔案位置只由 attachment_id 查 DB 決定。
 */
export const FAKE_NORMALIZED_TO_READY_URLS: string[] = [
  `lb-attachment://${ATT_READY}/..`,
  `lb-attachment://${ATT_READY}/%2e%2e`,
  `lb-attachment://${ATT_READY}/./`,
  `lb-attachment://${ATT_READY}/../..`,
];
export const FAKE_SERVED_RESPONSE = {
  status: 200,
  headers: { 'content-type': 'image/png', 'content-length': String(FAKE_FILE_BYTES.length), 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff' },
  body: FAKE_FILE_BYTES,
} as const;

/** 一律 404 的請求：格式錯、路徑穿越、正規化後仍有路徑、查詢字串、fragment、不存在、不是 ready、別的 scheme、不是 GET。 */
export const FAKE_REJECTED_REQUESTS: FakeProtocolRequest[] = [
  get('lb-attachment://../attachments/'),
  get('lb-attachment://..%5C..%5Cwindows/'),
  get(`lb-attachment://${ATT_READY}/..%5C..%5Cwindows`),
  get(`lb-attachment://${ATT_READY}/%2e%2e%5c`),
  get(`lb-attachment://${ATT_READY}/../${ATT_READY}`),
  get(`lb-attachment://${ATT_READY}/extra`),
  get(`lb-attachment://${ATT_READY}?`),
  get(`lb-attachment://${ATT_READY}?download=1`),
  get(`lb-attachment://${ATT_READY}#x`),
  get('lb-attachment://not-an-id/'),
  get(`lb-attachment://${ATT_UNKNOWN}/`),
  get(`lb-attachment://${ATT_QUEUED}/`),
  get(`lb-attachment://${ATT_HIDDEN}/`),
  get(`file:///C:/${ATT_READY}`),
  { method: 'POST', url: `lb-attachment://${ATT_READY}/` },
];
export const FAKE_NOT_FOUND_RESPONSE = { status: 404, headers: { 'cache-control': 'no-store' }, body: null } as const;

/** DB 的 relative_path 被改成跑出存放目錄或不合規則時，protocol 回 404、開啟回 viewer_attachment_unavailable。 */
export const FAKE_UNSAFE_RELATIVE_PATHS: string[] = [
  '../outside.png',
  'fake-chat/../../outside.png',
  'fake-chat\\fake-image-0001.png',
  '/fake-chat/fake-image-0001.png',
  'fake-chat//fake-image-0001.png',
  './fake-chat/fake-image-0001.png',
  'fake-chat/missing.png',
];

/**
 * 存放目錄內的 junction 指向目錄外（另一個暫存資料夾）：relative_path 本身合規則，但 realpath 跑出存放目錄，要被拒絕。
 * 檔案內容與記錄的大小、SHA-256 相同，確認擋下的是路徑檢查而不是完整性檢查。
 */
export const FAKE_JUNCTION = { link: 'fake-link', file: 'outside.png', relativePath: 'fake-link/outside.png', bytes: FAKE_FILE_BYTES } as const;

/** 檔案被改過（大小相同、SHA-256 不同）時回 404。 */
export const FAKE_TAMPERED_FILE_BYTES = Buffer.from('fake-attachment-bytes-9999', 'utf8');

/** DB 記錄的 mime_type → 回應的 Content-Type。 */
export const FAKE_MIME_CASES: Array<{ stored: string | null; served: string }> = [
  { stored: 'image/png', served: 'image/png' },
  { stored: 'IMAGE/JPEG', served: 'image/jpeg' },
  { stored: 'image/svg+xml', served: 'application/octet-stream' },
  { stored: 'text/html', served: 'application/octet-stream' },
  { stored: 'image/png\r\nx-injected: 1', served: 'application/octet-stream' },
  { stored: null, served: 'application/octet-stream' },
];

/** 開啟、顯示的 IPC 輸入。 */
export const FAKE_ATTACHMENT_INPUT = { attachmentId: ATT_READY } as const;
export const FAKE_INVALID_ATTACHMENT_INPUTS: unknown[] = [
  null,
  {},
  { attachmentId: '' },
  { attachmentId: ATT_READY.toUpperCase() },
  { attachmentId: `../${ATT_READY}` },
  { attachmentId: 'C:\\Windows\\notepad.exe' },
  { attachmentId: ATT_READY, path: 'C:\\Windows' },
];
/** 存在但不能開啟的附件（不存在、不是 ready）。 */
export const FAKE_UNAVAILABLE_ATTACHMENT_INPUTS = [{ attachmentId: ATT_UNKNOWN }, { attachmentId: ATT_QUEUED }] as const;
/** 拒絕的輸入不能走到 shell：替身被呼叫時丟出這個代碼，結果就會變成 viewer_open_failed。 */
export const FAKE_SHELL_CALLED_CODE = 'FAKE_SHELL_CALLED';
export const FAKE_SHELL_CALLED_RESULT = { ok: false, code: 'viewer_open_failed', cause: FAKE_SHELL_CALLED_CODE } as const;
/** shell.openPath 失敗時回傳的訊息（自由文字，不外傳）。 */
export const FAKE_OPEN_ERROR_MESSAGE = 'fake: no application is associated';
/** shell.openPath 成功時回傳空字串。 */
export const FAKE_OPEN_SUCCESS = '';
/** retry 不在 T7.2 的範圍：替身回 null。 */
export const FAKE_RETRY_RESULT = null;
/** 測試不需要 viewer store 時，傳給 createViewerIpcHandlers 的 store。 */
export const FAKE_NO_STORE = null;

export const FAKE_OK_NULL = { ok: true, value: null } as const;
export const FAKE_INVALID_INPUT = { ok: false, code: 'viewer_invalid_input', cause: null } as const;
export const FAKE_UNAVAILABLE = { ok: false, code: 'viewer_attachment_unavailable', cause: null } as const;
export const FAKE_OPEN_FAILED = { ok: false, code: 'viewer_open_failed', cause: null } as const;
export const FAKE_RESOLVE_FAILED = { ok: false, code: 'viewer_read_failed', cause: 'ERR_SQLITE_ERROR' } as const;
export const FAKE_SQLITE_ERROR_CODE = 'ERR_SQLITE_ERROR';
/** 測試裡把不是圖片的附件改成這個狀態（綁成 SQL 參數）。 */
export const FAKE_READY_STATUS = 'ready';
