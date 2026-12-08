// send_to_target 測試的假資料：聊天室名稱、訊息文字、假的 UIA 結果與錯誤、預期回應與 send_log 資料列。不含任何真實使用者資料。
import type { PermissionLevel } from '../../src/main/db/repositories/permissions.ts';
import type { SendMediaPorts, SendTextPorts } from '../../src/main/mcp/index.ts';
import { FAKE_GUARD_CONFIG } from './permissions.ts';
import { FAKE_SEND_FILES, type FakeFileOutcome } from './send-file.ts';

/** 測試用聊天室名稱；OTHER 是「送出時 DB 名稱已變」的另一個名稱。 */
export const SEND_TITLE = 'Fake Group B';
export const SEND_OTHER_TITLE = 'Another Fake Name';

/** 訊息文字：文字決定假 UIA 元件的結果（SEND_TEXT_OUTCOMES）。 */
export const SEND_TEXT = {
  sent1: 'Fake sent 1',
  sent2: 'Fake sent 2',
  fillFailed: 'Fake fill failed',
  enterLost: 'Fake enter lost',
  enterRefused: 'Fake enter refused',
  failed: 'Fake failed',
  unknown: 'Fake unknown',
};

export type FakeTextOutcome = 'sent' | 'fill_failed' | 'enter_lost' | 'enter_refused' | 'failed' | 'unknown';

/** 假的 UIA 結果：文字決定那一項的結果。 */
export const SEND_TEXT_OUTCOMES: Record<string, FakeTextOutcome> = {
  [SEND_TEXT.sent1]: 'sent',
  [SEND_TEXT.sent2]: 'sent',
  [SEND_TEXT.fillFailed]: 'fill_failed',
  [SEND_TEXT.enterLost]: 'enter_lost',
  [SEND_TEXT.enterRefused]: 'enter_refused',
  [SEND_TEXT.failed]: 'failed',
  [SEND_TEXT.unknown]: 'unknown',
};

/** 檔案項目的路徑（結果由 tests/fixtures/send-file.ts 的 FAKE_SEND_FILES 決定）。 */
export const SEND_PATH = {
  sentPng: 'C:\\Fake\\sent.png',
  sentPdf: 'C:\\Fake\\sent.pdf',
  dialogStuck: 'C:\\Fake\\dialog stuck.pdf',
};

/** 送鍵前的訊息清單快照。 */
export const FAKE_BEFORE = { count: 3, last: 'Fake Person A, 早安, 上午 9:00', tail: ['Fake Person A, 早安, 上午 9:00'] };

/** 假的 UIA 元件失敗回應。 */
export const FAKE_UIA_FAILURES = {
  fillFailed: { ok: false, code: 'uia_text_set_failed' },
  enterLost: { ok: false, code: 'uia_client_timeout', mayHaveSent: true },
  enterRefused: { ok: false, code: 'uia_send_target_changed', mayHaveSent: false },
  pasteFailed: { ok: false, code: 'clipboard_paste_failed', cause: 'uia_paste_mismatch' },
  imageEnterLost: { ok: false, code: 'send_action_failed', cause: 'uia_client_timeout', mayHaveSent: true },
  dialogRefused: { ok: false, code: 'file_dialog_not_verified', cause: 'uia_file_dialog_button_mismatch', mayHaveSent: false },
  dialogStuck: { ok: false, code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck', mayHaveSent: true },
  fileInvalid: { ok: false, code: 'send_file_invalid' },
} as const;

/** 紀錄元件寫入失敗的回應。 */
export const FAKE_LOG_FAILURE = { ok: false, code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR' } as const;

/** 找聊天室窗的假回應：開啟成功（沒有同名聊天室／有同名聊天室、用訊息內容確認過），或失敗。 */
export type FakeWindowResult = { ok: true; contentVerified: boolean } | { ok: false; code: string; cause?: string };
export const FAKE_WINDOW_FOUND: FakeWindowResult = { ok: true, contentVerified: false };
export const FAKE_WINDOW_SAME_NAME: FakeWindowResult = { ok: true, contentVerified: true };
export const FAKE_WINDOW_AMBIGUOUS: FakeWindowResult = { ok: false, code: 'chat_window_ambiguous', cause: 'uia_find_ambiguous' };
export const FAKE_WINDOW_NOT_FOUND: FakeWindowResult = { ok: false, code: 'chat_window_not_found' };

/** 核准元件的固定結果。 */
export const FAKE_APPROVAL_STORE_ERROR = { outcome: 'error', code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' } as const;
export const FAKE_APPROVAL_REJECTED = { outcome: 'rejected', code: 'approval_rejected' } as const;

/** 項目數上限的輸入：11 項會被擋，10 項可送。 */
export const TOO_MANY_TEXTS = Array.from({ length: 11 }, () => SEND_TEXT.sent1);
export const MAX_TEXTS = Array.from({ length: 10 }, () => SEND_TEXT.sent1);

/** 不合法的參數：texts 組出基本參數，override 覆蓋欄位。 */
export const INVALID_SEND_INPUTS: { texts: string[]; override: Record<string, unknown> }[] = [
  { texts: [], override: { items: [] } },
  { texts: ['Fake\nline'], override: {} },
  { texts: ['   '], override: {} },
  { texts: [SEND_TEXT.sent1], override: { items: [{ type: 'image', path: 'C:\\Fake\\sent.png' }] } },
  { texts: [SEND_TEXT.sent1], override: { items: [{ type: 'file', path: 'C:\\Fake\\a\nb.pdf' }] } },
  { texts: [SEND_TEXT.sent1], override: { items: [{ type: 'file', path: '' }] } },
  { texts: [SEND_TEXT.sent1], override: { items: [{ type: 'file', text: 'C:\\Fake\\sent.pdf' }] } },
  { texts: [SEND_TEXT.sent1], override: { extra: 1 } },
  { texts: [SEND_TEXT.sent1], override: { title: '' } },
];

/** dispatcher 的 PERMISSION_DENIED 回應。 */
export function deniedResponse(code: string) {
  return { httpStatus: 403, body: { jsonrpc: '2.0', id: 5, error: { code: -32003, message: code, data: { code: 'PERMISSION_DENIED' } } } };
}

/** dispatcher 的 INVALID_INPUT 回應。 */
export function invalidResponse(code: string) {
  return { httpStatus: 400, body: { jsonrpc: '2.0', id: 5, error: { code: -32602, message: code, data: { code: 'INVALID_INPUT' } } } };
}

/** 各測試的預期結果（structuredContent 或工具回傳）與 send_log 資料列 [文字, 狀態, error]。 */
export const EXPECTED = {
  deniedLogRows: [
    ['Fake sent 1', 'denied', 'permission_read_only'], ['Fake sent 2', 'denied', 'permission_read_only'],
    ['Fake sent 1', 'denied', 'permission_read_only'],
    ['Fake sent 1', 'denied', 'permission_hidden'],
  ],
  stoppedLogRows: [['Fake sent 1', 'denied', 'permission_send_stopped'], ['Fake sent 1', 'denied', 'permission_send_stopped']],
  notSendableLogRows: [
    ['Fake sent 1', 'denied', 'permission_chat_type_not_sendable'], ['Fake sent 1', 'denied', 'permission_chat_type_not_sendable'],
  ],
  autoSent: { isError: false, structuredContent: { results: [{ index: 0, state: 'sent' }, { index: 1, state: 'sent' }] } },
  autoSentLogRows: [
    ['Fake sent 1', 'queued', null], ['Fake sent 2', 'queued', null],
    ['Fake sent 1', 'sent', null], ['Fake sent 2', 'sent', null],
  ],
  unknownSkip: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'sent' },
    { index: 1, state: 'unknown', code: 'send_result_unknown' },
    { index: 2, state: 'skipped', code: 'send_queue_skipped' },
  ] } },
  unknownSkipLogRows: [
    ['Fake sent 1', 'sent', null], ['Fake unknown', 'unknown', 'send_result_unknown'], ['Fake sent 2', 'skipped', 'send_queue_skipped'],
  ],
  windowFailed: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'failed', code: 'chat_window_ambiguous', cause: 'uia_find_ambiguous' },
    { index: 1, state: 'skipped', code: 'send_queue_skipped' },
  ] } },
  windowFailedLogRows: [
    ['Fake sent 1', 'failed', 'chat_window_ambiguous:uia_find_ambiguous'], ['Fake sent 2', 'skipped', 'send_queue_skipped'],
  ],
  approvalRequired: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'failed', code: 'permission_approval_required' },
    { index: 1, state: 'skipped', code: 'send_queue_skipped' },
  ] } },
  oneSent: { results: [{ index: 0, state: 'sent' }] },
  readOnlyAtSend: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'failed', code: 'permission_read_only' },
  ] } },
  queuedLogFailed: { error: {
    code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [
      { index: 0, state: 'failed', code: 'send_log_write_failed' }, { index: 1, state: 'failed', code: 'send_log_write_failed' },
    ] } },
  sentLogFailed: { error: { code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [{ index: 0, state: 'sent' }] } },
  sentLogFailedLogRows: [['Fake sent 1', 'queued', null]],
  sameNameSingle: { error: {
    code: 'send_incomplete', results: [
      { index: 0, state: 'sent' },
      { index: 1, state: 'skipped', code: 'send_same_name_single_item' },
      { index: 2, state: 'skipped', code: 'send_same_name_single_item' },
    ] } },
  sameNameSingleLogRows: [
    ['Fake sent 1', 'sent', null], ['Fake sent 2', 'skipped', 'send_same_name_single_item'], ['Fake sent 1', 'skipped', 'send_same_name_single_item'],
  ],
  sameNameUnknown: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'unknown', code: 'send_result_unknown' },
    { index: 1, state: 'skipped', code: 'send_queue_skipped' },
  ] } },
  targetMismatch: { error: { code: 'send_target_mismatch', results: [{ index: 0, state: 'failed', code: 'send_target_mismatch' }] } },
  targetMismatchLogRows: [['Fake sent 1', 'failed', 'send_target_mismatch']],
  targetMismatchUnlogged: { error: {
    code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [{ index: 0, state: 'failed', code: 'send_target_mismatch' }] } },
  approvedLogRows: [['Fake sent 1', 'queued', null], ['Fake sent 1', 'sent', null]],
  rejectedLogRows: [['Fake sent 1', 'rejected', 'approval_rejected'], ['Fake sent 2', 'rejected', 'approval_rejected']],
  stoppedAtSend: { error: { code: 'send_incomplete', results: [
    { index: 0, state: 'failed', code: 'permission_send_stopped' },
    { index: 1, state: 'skipped', code: 'send_queue_skipped' },
  ] } },
  approvalStoreFailedLogRows: [['Fake sent 1', 'failed', 'approval_store_failed:ERR_SQLITE_ERROR']],
  mediaSent: { isError: false, structuredContent: { results: [
    { index: 0, state: 'sent' }, { index: 1, state: 'sent' }, { index: 2, state: 'sent' },
  ] } },
  mediaSentLogRows: [
    ['Fake sent 1', 'sent', null], ['C:\\Fake\\sent.png', 'sent', null], ['C:\\Fake\\sent.pdf', 'sent', null],
  ],
  fileDeniedLogRows: [['C:\\Fake\\sent.pdf', 'denied', 'permission_read_only']],
  dialogStuck: { error: {
    code: 'send_incomplete', results: [
      { index: 0, state: 'unknown', code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } },
};

/** 檔案檢查不通過：路徑、預期回應與 send_log 資料列（跳過的第二項是 Fake sent 1）。 */
export const FILE_CHECK_FAILURE_CASES: { path: string; expected: unknown; logRows: unknown[] }[] =
  ([['C:\\Fake\\blocked.exe', 'send_file_blocked'], ['C:\\Fake\\huge.zip', 'send_file_too_large'], ['C:\\Fake\\missing.pdf', 'send_file_invalid']] as [string, string][])
    .map(([path, code]) => ({
      path,
      expected: { error: { code: 'send_incomplete', results: [
        { index: 0, state: 'failed', code }, { index: 1, state: 'skipped', code: 'send_queue_skipped' },
      ] } },
      logRows: [[path, 'failed', code], ['Fake sent 1', 'skipped', 'send_queue_skipped']],
    }));

/** sendMedia：路徑、媒體類型、預期的項目狀態。 */
export const SEND_MEDIA_CASES: Array<[string, 'image' | 'file', unknown]> = [
  ['C:\\Fake\\sent.png', 'image', { state: 'sent' }],
  ['C:\\Fake\\sent.pdf', 'file', { state: 'sent' }],
  ['C:\\Fake\\paste failed.png', 'image', { state: 'failed', code: 'clipboard_paste_failed', cause: 'uia_paste_mismatch' }],
  ['C:\\Fake\\enter lost.png', 'image', { state: 'unknown', code: 'send_action_failed', cause: 'uia_client_timeout' }],
  ['C:\\Fake\\dialog refused.pdf', 'file', { state: 'failed', code: 'file_dialog_not_verified', cause: 'uia_file_dialog_button_mismatch' }],
  ['C:\\Fake\\dialog stuck.pdf', 'file', { state: 'unknown', code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck' }],
  ['C:\\Fake\\alert.pdf', 'file', { state: 'failed', code: 'send_result_failed' }],
  ['C:\\Fake\\unknown.png', 'image', { state: 'unknown', code: 'send_result_unknown' }],
];

/** sendText：文字、預期的項目狀態。 */
export const SEND_TEXT_CASES: Array<[string, unknown]> = [
  ['Fake sent 1', { state: 'sent' }],
  ['Fake fill failed', { state: 'failed', code: 'uia_text_set_failed' }],
  ['Fake enter refused', { state: 'failed', code: 'uia_send_target_changed' }],
  ['Fake enter lost', { state: 'unknown', code: 'uia_client_timeout' }],
  ['Fake failed', { state: 'failed', code: 'send_result_failed' }],
  ['Fake unknown', { state: 'unknown', code: 'send_result_unknown' }],
];

// ── 測試環境的組成：工具名稱、權限判斷設定、各元件的設定 ──

export const SEND_TOOL_NAME = 'send_to_target';
/** 權限判斷設定：send_to_target 是送出動作。 */
export const SEND_GUARD_CONFIG = { ...FAKE_GUARD_CONFIG, toolActions: { ...FAKE_GUARD_CONFIG.toolActions, [SEND_TOOL_NAME]: 'send' as const } };
/** 核准元件設定（計時器是假的，不會到期）。 */
export const FAKE_APPROVAL_CONFIG = { timeoutMs: 600_000 };
/** 假計時器回傳的 id。 */
export const FAKE_TIMER_ID = 0;
/** 佇列間隔為 0，失敗後略過同一批的其餘項目。 */
export const FAKE_SEND_QUEUE_CONFIG = { minIntervalMs: 0, maxIntervalMs: 0, skipAfterFailure: true };
/** dispatcher 的速率限制（測試不會碰到）。 */
export const FAKE_SEND_RATE_LIMIT = { limit: 1000, windowMs: 60_000 };
/** 權限判斷要求核准時的代碼。 */
export const APPROVAL_REQUIRED_CODE = 'permission_approval_required';
/** 讀回 send_log 的筆數上限。 */
export const SEND_LOG_QUERY_LIMIT = 100;
/** 沒有 send_log 列、沒有等待中的送出。 */
export const EXPECTED_NO_ROWS: readonly unknown[] = [];
/** 名稱不是該聊天室時，expectations 替身回 null。 */
export const FAKE_NO_EXPECTATION = null;
/** 假的圖片、檔案元件：還沒有貼上或選檔時的路徑。 */
export const FAKE_NO_CURRENT_PATH = '';

// ── 假的 UIA 元件回應 ──

type TextFill = Awaited<ReturnType<SendTextPorts['fillText']>>;
type TextEnter = Awaited<ReturnType<SendTextPorts['pressEnter']>>;
type TextCheck = Awaited<ReturnType<SendTextPorts['checkResult']>>;
type MediaPaste = Awaited<ReturnType<SendMediaPorts['pasteImage']>>;
type MediaEnter = Awaited<ReturnType<SendMediaPorts['pressImageEnter']>>;
type MediaCheck = Awaited<ReturnType<SendMediaPorts['checkMedia']>>;

/** 元件成功（狀態檢查、填入文字、貼上圖片）。 */
export const FAKE_UIA_OK = { ok: true } as const;
/** 送鍵或選檔成功：帶送出前的訊息清單快照。 */
const FAKE_UIA_ENTERED = { ok: true as const, before: FAKE_BEFORE };
/** 結果檢查的三種結果。 */
const FAKE_UIA_RESULT = {
  sent: { ok: true, result: 'sent' },
  failed: { ok: true, result: 'failed' },
  unknown: { ok: true, result: 'unknown' },
} as const;

/** 文字結果 → 填入、送鍵、結果檢查的假回應。 */
const FAKE_TEXT_PORT_RESPONSES: Record<FakeTextOutcome, { fill: TextFill; enter: TextEnter; check: TextCheck }> = {
  sent: { fill: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.sent },
  fill_failed: { fill: FAKE_UIA_FAILURES.fillFailed, enter: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.sent },
  enter_lost: { fill: FAKE_UIA_OK, enter: FAKE_UIA_FAILURES.enterLost, check: FAKE_UIA_RESULT.sent },
  enter_refused: { fill: FAKE_UIA_OK, enter: FAKE_UIA_FAILURES.enterRefused, check: FAKE_UIA_RESULT.sent },
  failed: { fill: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.failed },
  unknown: { fill: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.unknown },
};

/** 這段文字的假回應（不在 SEND_TEXT_OUTCOMES 的文字當作送出成功）。 */
export function textPortResponses(text: string) {
  return FAKE_TEXT_PORT_RESPONSES[SEND_TEXT_OUTCOMES[text] ?? 'sent'];
}

/** 檔案結果 → 貼上、圖片送鍵、選檔、結果檢查的假回應。 */
const FAKE_MEDIA_PORT_RESPONSES: Record<FakeFileOutcome, { paste: MediaPaste; enter: MediaEnter; dialog: MediaEnter; check: MediaCheck }> = {
  sent: { paste: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.sent },
  paste_failed: { paste: FAKE_UIA_FAILURES.pasteFailed, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.sent },
  enter_lost: { paste: FAKE_UIA_OK, enter: FAKE_UIA_FAILURES.imageEnterLost, dialog: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.sent },
  dialog_refused: { paste: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_FAILURES.dialogRefused, check: FAKE_UIA_RESULT.sent },
  dialog_stuck: { paste: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_FAILURES.dialogStuck, check: FAKE_UIA_RESULT.sent },
  alert: { paste: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.failed },
  unknown: { paste: FAKE_UIA_OK, enter: FAKE_UIA_ENTERED, dialog: FAKE_UIA_ENTERED, check: FAKE_UIA_RESULT.unknown },
};

/** 這個路徑的假回應（FAKE_SEND_FILES 沒有結果的路徑當作送出成功）。 */
export function mediaPortResponses(path: string) {
  return FAKE_MEDIA_PORT_RESPONSES[FAKE_SEND_FILES[path]?.outcome ?? 'sent'];
}

/** 本機路徑開頭的是檔案項目，其餘是文字項目。 */
export function sendItems(texts: string[]) {
  return texts.map((text) => (text.startsWith('C:\\') ? { type: 'file', path: text } : { type: 'text', text }));
}

// ── 每個測試案例的輸入（權限等級、核准、全域停送、測試環境選項）與預期結果 ──

/** 測試環境的選項。 */
export interface SendSetupOptions {
  /** 找聊天室窗的回應（預設 FAKE_WINDOW_FOUND）。 */
  window?: FakeWindowResult;
  /** 預期內容只對這個名稱成立（預設 SEND_TITLE）。 */
  matchTitle?: string;
  /** 寫這個狀態的 send_log 時，紀錄元件回報失敗（資料列不寫入）。 */
  failLogState?: string;
  /** 核准元件的固定結果（沒有給時用真的 approval broker）。 */
  approvalOutcome?: { outcome: 'rejected' | 'expired' | 'cancelled' | 'error'; code: string; cause?: string };
}

const LEVEL = { hidden: 'hidden', read: 'read', confirm: 'confirm', auto: 'auto' } as const satisfies Record<string, PermissionLevel>;
const NO_OPTIONS: SendSetupOptions = {};

export const SEND_CASES = {
  readDenied: {
    options: NO_OPTIONS,
    unsetExpected: deniedResponse('permission_read_only'),
    readLevel: LEVEL.read, readExpected: deniedResponse('permission_read_only'),
    hiddenLevel: LEVEL.hidden, hiddenExpected: deniedResponse('permission_hidden'),
    logRows: EXPECTED.deniedLogRows,
  },
  stopped: {
    options: NO_OPTIONS, stopped: true, levels: [LEVEL.auto, LEVEL.confirm],
    expected: deniedResponse('permission_send_stopped'), logRows: EXPECTED.stoppedLogRows,
  },
  notSendable: {
    options: NO_OPTIONS, level: LEVEL.auto, expected: deniedResponse('permission_chat_type_not_sendable'), logRows: EXPECTED.notSendableLogRows,
  },
  tooMany: { options: NO_OPTIONS, confirmLevel: LEVEL.confirm, autoLevel: LEVEL.auto, expected: invalidResponse('send_too_many_items'),
    maxTextsIsError: false },
  invalidInput: { options: NO_OPTIONS, level: LEVEL.auto, expected: invalidResponse('send_invalid_input') },
  autoSent: { options: NO_OPTIONS, level: LEVEL.auto, expected: EXPECTED.autoSent, logRows: EXPECTED.autoSentLogRows },
  unknownSkip: { options: NO_OPTIONS, level: LEVEL.auto, expected: EXPECTED.unknownSkip, logRows: EXPECTED.unknownSkipLogRows },
  windowFailed: {
    options: { window: FAKE_WINDOW_AMBIGUOUS }, level: LEVEL.auto, expected: EXPECTED.windowFailed, logRows: EXPECTED.windowFailedLogRows,
  },
  confirmAtSend: {
    options: NO_OPTIONS, level: LEVEL.confirm,
    unapproved: false, unapprovedExpected: EXPECTED.approvalRequired,
    approved: true, approvedExpected: EXPECTED.oneSent,
  },
  readAtSend: { options: NO_OPTIONS, level: LEVEL.read, approved: true, expected: EXPECTED.readOnlyAtSend },
  queuedLogFailed: { options: { failLogState: 'queued' }, level: LEVEL.auto, expected: EXPECTED.queuedLogFailed },
  sentLogFailed: {
    options: { failLogState: 'sent' }, level: LEVEL.auto, expected: EXPECTED.sentLogFailed, logRows: EXPECTED.sentLogFailedLogRows,
  },
  sameNameSingle: {
    options: { window: FAKE_WINDOW_SAME_NAME }, level: LEVEL.auto, expected: EXPECTED.sameNameSingle, logRows: EXPECTED.sameNameSingleLogRows,
  },
  sameNameUnknown: { options: { window: FAKE_WINDOW_SAME_NAME }, level: LEVEL.auto, expected: EXPECTED.sameNameUnknown },
  sameNameOne: { options: { window: FAKE_WINDOW_SAME_NAME }, level: LEVEL.auto, expected: EXPECTED.oneSent },
  targetChangedAtSend: {
    options: { matchTitle: SEND_OTHER_TITLE }, level: LEVEL.auto, approved: false,
    expected: EXPECTED.targetMismatch, logRows: EXPECTED.targetMismatchLogRows,
    unloggedOptions: { matchTitle: SEND_OTHER_TITLE, failLogState: 'failed' }, unloggedExpected: EXPECTED.targetMismatchUnlogged,
  },
  targetMismatch: { options: { matchTitle: SEND_OTHER_TITLE }, level: LEVEL.confirm, expected: invalidResponse('send_target_mismatch') },
  approved: { options: NO_OPTIONS, level: LEVEL.confirm, expected: EXPECTED.oneSent, logRows: EXPECTED.approvedLogRows },
  rejected: { options: NO_OPTIONS, level: LEVEL.confirm, expected: deniedResponse('approval_rejected'), logRows: EXPECTED.rejectedLogRows },
  stoppedAtSend: { options: NO_OPTIONS, level: LEVEL.confirm, stopped: true, approved: true, expected: EXPECTED.stoppedAtSend },
  approvalStoreFailed: {
    options: { approvalOutcome: FAKE_APPROVAL_STORE_ERROR }, level: LEVEL.confirm,
    expected: deniedResponse('approval_store_failed:ERR_SQLITE_ERROR'), logRows: EXPECTED.approvalStoreFailedLogRows,
  },
  rejectionUnlogged: {
    options: { approvalOutcome: FAKE_APPROVAL_REJECTED, failLogState: 'rejected' }, level: LEVEL.confirm,
    expected: deniedResponse('send_log_write_failed:ERR_SQLITE_ERROR'),
  },
  mediaSent: { options: NO_OPTIONS, level: LEVEL.auto, expected: EXPECTED.mediaSent, logRows: EXPECTED.mediaSentLogRows },
  fileCheckFailure: { options: { window: FAKE_WINDOW_NOT_FOUND }, level: LEVEL.auto },
  fileDenied: { options: NO_OPTIONS, expected: deniedResponse('permission_read_only'), logRows: EXPECTED.fileDeniedLogRows },
  dialogStuck: { options: NO_OPTIONS, level: LEVEL.auto, expected: EXPECTED.dialogStuck },
} satisfies Record<string, { options: SendSetupOptions } & Record<string, unknown>>;
