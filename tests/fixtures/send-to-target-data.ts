// send_to_target 測試的假資料：聊天室名稱、訊息文字、假的 UIA 結果與錯誤、預期回應與 send_log 資料列。不含任何真實使用者資料。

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

/** 找聊天室窗失敗。 */
export const FAKE_WINDOW_AMBIGUOUS = { code: 'chat_window_ambiguous', cause: 'uia_find_ambiguous' };
export const FAKE_WINDOW_NOT_FOUND = { code: 'chat_window_not_found' };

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
