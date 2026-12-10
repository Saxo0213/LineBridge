// F3〈刪除訊息〉delete_message 的測試資料。全部是假資料（假的聊天室、發話者、訊息）。

const VERSION = '26.6.0.4004';

/** parseDeleteMessageArgs：參數 → 結果。 */
export const PARSE_DELETE_CASES: Array<[Record<string, unknown>, unknown]> = [
  [{ title: 'Fake Community', chatType: 'community', chatId: 'c-fake-1', messageId: 'm-fake-1' },
    { ok: true, value: { title: 'Fake Community', chatType: 'community', chatId: 'c-fake-1', messageId: 'm-fake-1' } }],
  [{ title: 'Fake Group', chatType: 'group', chatId: 'g-fake-1', messageId: 'm-fake-1' }, { ok: false, code: 'delete_chat_type_unsupported' }],
  [{ title: 'Fake Person', chatType: 'direct', chatId: 'u-fake-1', messageId: 'm-fake-1' }, { ok: false, code: 'delete_chat_type_unsupported' }],
  [{ title: '  ', chatType: 'community', chatId: 'c-fake-1', messageId: 'm-fake-1' }, { ok: false, code: 'delete_invalid_input' }],
  [{ title: 'Fake Community', chatType: 'community', chatId: 'c-fake-1' }, { ok: false, code: 'delete_invalid_input' }],
  [{ title: 'Fake Community', chatType: 'community', chatId: 'c-fake-1', messageId: 'm-fake-1', extra: 1 }, { ok: false, code: 'delete_invalid_input' }],
];

export const DELETE_LOG_TEXT_CASE = { messageId: 'm-fake-9', expected: 'delete:m-fake-9' };

/** deleteActionCode：LineUia 或 uia-client 的代碼 → 刪除工具的代碼。 */
export const DELETE_ACTION_CODE_CASES: Array<[string, string]> = [
  ['uia_delete_message_not_found', 'delete_action_failed'],
  ['uia_delete_menu_mismatch', 'delete_action_failed'],
  ['uia_delete_dialog_mismatch', 'delete_action_failed'],
  ['uia_delete_unsupported', 'delete_action_failed'],
  ['uia_client_spawn_failed', 'delete_action_failed'],
  ['uia_delete_confirm_mismatch', 'delete_action_unknown'],
  ['uia_delete_result_unknown', 'delete_action_unknown'],
  ['uia_client_timeout', 'delete_action_unknown'],
  ['uia_client_bad_response', 'delete_action_unknown'],
];

/** isChatTabInactive：找聊天室窗的失敗 → 是否為「不在聊天分頁」。 */
export const CHAT_TAB_INACTIVE_CASES: Array<[{ code: string; cause?: string }, boolean]> = [
  [{ code: 'chat_window_find_failed', cause: 'uia_chat_tab_not_active' }, true],
  [{ code: 'uia_chat_tab_not_active' }, true],
  [{ code: 'chat_window_find_failed', cause: 'uia_chat_not_found' }, false],
  [{ code: 'chat_window_content_mismatch' }, false],
];

/** deleteSearchQuery：[訊息原文, 最大長度, 預期搜尋字]。 */
export const DELETE_SEARCH_QUERY_CASES: Array<[string, number, string | null]> = [
  ['fake one line', 100, 'fake one line'],
  ['\n  fake first line  \nfake second line', 100, 'fake first line'],
  ['fake long text', 4, 'fake'],
  ['假的中文訊息', 3, '假的中'],
  ['   \n \n', 100, null],
];

/** decidePermission 的 delete 動作：[等級, 聊天室類型, 全域停送, 預期]。 */
export const DELETE_POLICY = { unsendableChatTypes: ['community', 'thread'] as const, deletableChatTypes: ['community'] as const };
export const DELETE_PERMISSION_CASES: Array<['hidden' | 'read' | 'confirm' | 'auto', 'direct' | 'group' | 'community' | 'thread', boolean, unknown]> = [
  ['auto', 'community', false, { outcome: 'allow' }],
  ['confirm', 'community', false, { outcome: 'needs_approval' }],
  ['read', 'community', false, { outcome: 'deny', code: 'permission_read_only' }],
  ['hidden', 'community', false, { outcome: 'deny', code: 'permission_hidden' }],
  ['auto', 'community', true, { outcome: 'deny', code: 'permission_send_stopped' }],
  ['auto', 'group', false, { outcome: 'deny', code: 'permission_chat_type_not_deletable' }],
  ['auto', 'direct', false, { outcome: 'deny', code: 'permission_chat_type_not_deletable' }],
  ['auto', 'thread', false, { outcome: 'deny', code: 'permission_chat_type_not_deletable' }],
];
/** 沒有設定 deletableChatTypes 時，社群也不能刪除。 */
export const DELETE_NO_CONFIG_CASE = {
  input: { level: 'auto', action: 'delete', chatType: 'community', sendStopped: false } as const,
  policy: { unsendableChatTypes: [] as const },
  expected: { outcome: 'deny', code: 'permission_chat_type_not_deletable' },
};

/** pendingItemsView：delete 項目。 */
export const PENDING_DELETE_ITEMS_CASE = {
  items: [
    { type: 'delete', messageId: 'm-fake-1', senderName: 'Fake Member B', text: 'fake invite code' },
    { type: 'delete', messageId: 'm-fake-2', senderName: null, text: 'fake own text' },
    { type: 'delete', messageId: 'm-fake-3', senderName: 3, text: 'x' },
  ],
  expected: [
    { kind: 'delete', senderName: 'Fake Member B', text: 'fake invite code' },
    { kind: 'delete', senderName: null, text: 'fake own text' },
    { kind: 'unknown' },
  ],
};

/** LineUia --pure decide_delete_match、decide_delete_menu。 */
export const DELETE_PURE_REQUESTS = [
  { command: 'decide_delete_match', version: VERSION, names: ['fake own, 下午 9:01'],
    items: ['Fake A, fake own, 下午 8:59', 'fake own, 下午 9:01, 已讀 3', 'Fake B, fake own, 下午 9:02'] },
  { command: 'decide_delete_match', version: VERSION, names: ['fake own, 下午 9:01'], items: ['fake own, 下午 9:01, 已讀'] },
  { command: 'decide_delete_match', version: VERSION, names: ['Fake A, x, 下午 8:59'], items: ['Fake A, x, 下午 8:59', 'Fake A, x, 下午 8:59'] },
  { command: 'decide_delete_match', version: VERSION, names: ['Fake A, y, 下午 8:59'], items: ['Fake A, x, 下午 8:59'] },
  { command: 'decide_delete_menu', version: VERSION, own: false, items: ['回覆', '複製', '刪除', '檢舉'] },
  { command: 'decide_delete_menu', version: VERSION, own: true, items: ['回覆', '收回', '刪除'] },
  { command: 'decide_delete_menu', version: VERSION, own: true, items: ['回覆', '刪除', '檢舉'] },
  { command: 'decide_delete_menu', version: VERSION, own: false, items: ['回覆', '檢舉'] },
  { command: 'decide_delete_match', version: VERSION, names: [], items: [] },
];
export const DELETE_PURE_EXPECTED = [
  { ok: true, index: 1, ambiguous: false },
  { ok: true, index: 0, ambiguous: false },
  { ok: true, index: null, ambiguous: true },
  { ok: true, index: null, ambiguous: false },
  { ok: true, menuOk: true },
  { ok: true, menuOk: true },
  { ok: true, menuOk: false },
  { ok: true, menuOk: false },
  { ok: false, code: 'uia_argument_invalid', argument: 'names' },
];
