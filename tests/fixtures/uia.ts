// T5.1 LineUia.exe 測試的假資料：假的聊天清單項目 Name、假標題、白名單路徑。不含任何真實聊天室名稱或訊息。
import { fileURLToPath } from 'node:url';

export const LINE_UIA_EXE = fileURLToPath(new URL('../../resources/bin/LineUia.exe', import.meta.url));
/** 正式白名單（native/uia/uia-whitelist.json，建置時複製到 resources/bin）。 */
export const REAL_WHITELIST = fileURLToPath(new URL('../../native/uia/uia-whitelist.json', import.meta.url));
/** 只列出假版本 99.0.0.1 的白名單：實測版本 26.6.0.4004 不在裡面。 */
export const OTHER_VERSION_WHITELIST = fileURLToPath(new URL('./uia-whitelist-other-version.json', import.meta.url));

export const MEASURED_VERSION = '26.6.0.4004';
export const UNKNOWN_VERSION = '26.7.0.9999';

/** T5.2 F3〈同名聊天室〉的顯示格式（和 src/main/index.ts 的 UIA_CONFIG 相同的值）。 */
export const FAKE_CONTENT_FORMAT = {
  separator: ', ',
  unreadCount: /^\d+$/,
  memberCount: /^\d+人$/,
  dateLabel: /^(\d{4})年(\d{1,2})月(\d{1,2})日$/,
  am: '上午',
  pm: '下午',
  read: '已讀',
};

/** 本機時區的時間（測試不依賴執行環境的時區）：2026-12-08 hh:mm。 */
export const localIso = (hours: number, minutes: number, day = 8): string => new Date(2026, 11, day, hours, minutes).toISOString();
export const FAKE_DATE_LABEL = '2026年12月8日';

/** LineUia.cs 的錯誤代碼清單（與 docs/review/evidence/T5.1.md 相同）。 */
export const UIA_ERROR_CODES = [
  'uia_request_invalid',
  'uia_command_unknown',
  'uia_argument_invalid',
  'uia_whitelist_unreadable',
  'uia_whitelist_invalid',
  'uia_line_not_running',
  'uia_line_version_unreadable',
  'uia_line_version_ambiguous',
  'uia_version_unsupported',
  'uia_main_window_not_found',
  'uia_main_window_ambiguous',
  'uia_structure_mismatch',
  'uia_chat_tab_not_active',
  'uia_filter_not_found',
  'uia_filter_switch_failed',
  'uia_chat_not_found',
  'uia_candidate_changed',
  'uia_candidate_name_mismatch',
  'uia_open_title_preexisting',
  'uia_open_title_unknown',
  'uia_invoke_unavailable',
  'uia_invoke_failed',
  'uia_open_title_mismatch',
  'uia_open_title_ambiguous',
  'uia_chat_kind_mismatch',
  'uia_chat_not_open',
  'uia_title_not_found',
  'uia_message_chat_not_found',
  'uia_message_list_not_found',
  'uia_state_chat_not_found',
  'uia_state_not_chat_tab',
  'uia_state_input_not_found',
  'uia_state_draft_present',
  'uia_text_set_failed',
  'uia_text_mismatch',
  'uia_send_input_mismatch',
  'uia_send_focus_failed',
  'uia_send_window_invalid',
  'uia_send_target_changed',
  'uia_send_post_failed',
  // T6.3 送圖片、送檔案
  'uia_alert_preexisting',
  'uia_alert_close_failed',
  'uia_file_unreadable',
  'uia_image_unreadable',
  'uia_clipboard_busy',
  'uia_clipboard_changed',
  'uia_paste_focus_failed',
  'uia_paste_mismatch',
  'uia_paste_alert',
  'uia_file_button_not_found',
  'uia_file_dialog_preexisting',
  'uia_file_dialog_not_found',
  'uia_file_dialog_ambiguous',
  'uia_file_dialog_mismatch',
  'uia_file_dialog_button_mismatch',
  'uia_file_dialog_edit_not_found',
  'uia_file_dialog_text_mismatch',
  'uia_file_dialog_navigate_failed',
  'uia_file_dialog_open_failed',
  'uia_file_dialog_stuck',
  'uia_file_dialog_close_failed',
  'uia_element_unavailable',
  'uia_internal',
];

const NO_INFO = { exactName: false, isGroup: false, memberCount: null, unreadCount: null, dateLabel: null };

/**
 * 聊天清單項目 Name（uia-components.md §4 的格式；群組格式依 T5.1 同名實測：具名群組＝「名稱, N人, …」，
 * 未命名群組＝「成員1, 成員2, …, N人, …」）與預期的解析結果。chatName = title（沒有「N人」欄，或「N人」欄緊接在 title 後面）；「N人」欄前面還有其他欄位時名稱邊界不確定，chatName 為 null，那些欄位不回傳。
 */
export const CHAT_ITEM_CASES: { label: string; title: string; name: string; expected: Record<string, unknown> }[] = [
  {
    label: 'name only (no messages yet)',
    title: 'Fake Person A',
    name: 'Fake Person A',
    expected: { candidate: true, ...NO_INFO, exactName: true, chatName: 'Fake Person A' },
  },
  {
    label: '1:1 without unread',
    title: 'Fake Person A',
    name: 'Fake Person A, fake preview text, 2026年12月8日',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Person A', dateLabel: '2026年12月8日' },
  },
  {
    label: '1:1 with unread count',
    title: 'Fake Person A',
    name: 'Fake Person A, 2, fake preview text, 上午 9:41',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Person A', unreadCount: 2, dateLabel: '上午 9:41' },
  },
  {
    label: 'preview made of digits is not an unread count when only two fields follow',
    title: 'Fake Person A',
    name: 'Fake Person A, 123, 昨天',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Person A', dateLabel: '昨天' },
  },
  {
    label: 'digit-only preview after an unread count is parsed by field position',
    title: 'Fake Person A',
    name: 'Fake Person A, 2, 987654, 2026年12月8日',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Person A', unreadCount: 2, dateLabel: '2026年12月8日' },
  },
  {
    label: 'named group: N人 right after the name',
    title: 'Fake Group B',
    name: 'Fake Group B, 3人, fake preview, 2026年12月7日',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Group B', isGroup: true, memberCount: 3, dateLabel: '2026年12月7日' },
  },
  {
    label: 'named group without messages ends with N人',
    title: 'Fake Group B',
    name: 'Fake Group B, 12人',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake Group B', isGroup: true, memberCount: 12 },
  },
  {
    label: 'unnamed group searched by its full member list',
    title: 'Fake Member 1, Fake Member 2, Fake Member 3',
    name: 'Fake Member 1, Fake Member 2, Fake Member 3, 3人, fake preview, 2026年12月7日',
    expected: {
      candidate: true,
      ...NO_INFO,
      chatName: 'Fake Member 1, Fake Member 2, Fake Member 3',
      isGroup: true,
      memberCount: 3,
      dateLabel: '2026年12月7日',
    },
  },
  {
    label: 'unnamed group whose first member has the title is a candidate whose name is uncertain (chatName null)',
    title: 'Fake Person A',
    name: 'Fake Person A, Fake Person A, Fake Member 2, 3人, fake preview, 2026年12月7日',
    expected: { candidate: true, ...NO_INFO, chatName: null, isGroup: true, memberCount: 3, dateLabel: '2026年12月7日' },
  },
  {
    label: '1:1 preview containing the separator and an N人 field is not returned as part of a name',
    title: 'Fake Person A',
    name: 'Fake Person A, fake private preview, 3人, 昨天',
    expected: { candidate: true, ...NO_INFO, chatName: null, isGroup: true, memberCount: 3, dateLabel: '昨天' },
  },
  {
    label: 'title that itself contains the separator',
    title: 'Fake, Comma Room',
    name: 'Fake, Comma Room, fake preview, 2026年12月6日',
    expected: { candidate: true, ...NO_INFO, chatName: 'Fake, Comma Room', dateLabel: '2026年12月6日' },
  },
  {
    label: 'longer name with the same prefix is not a candidate',
    title: 'Fake Person A',
    name: 'Fake Person AB, fake preview, 2026年12月8日',
    expected: { candidate: false },
  },
  {
    label: 'title appearing later in the name is not a candidate',
    title: 'Fake Person A',
    name: 'Fake Group C, Fake Person A, 2人',
    expected: { candidate: false },
  },
];

/** 標題列通話鈕 Name → 聊天室類型（research-filter-group.md B；LINE 介面文字，不是聊天室名稱）。 */
export const CHAT_KIND_CASES: { name: string; chatKind: string }[] = [
  { name: '撥號', chatKind: 'one_to_one' },
  { name: '開始通話', chatKind: 'group' },
  { name: '', chatKind: 'unknown' },
  { name: 'Fake Person A', chatKind: 'unknown' },
];

/** 目前聊天室標題比對（F3〈元素路徑〉；群組標題 = 名稱, N人）。 */
export const TITLE_CASES: { current: string; expected: string; match: string }[] = [
  { current: 'Fake Person A', expected: 'Fake Person A', match: 'exact' },
  { current: 'Fake Member 1, Fake Member 2, 3人', expected: 'Fake Member 1, Fake Member 2', match: 'group_suffix' },
  { current: 'Fake Group B, 5人', expected: 'Fake Group B', match: 'group_suffix' },
  { current: 'Fake Group B, extra, 5人', expected: 'Fake Group B', match: 'none' },
  { current: 'Fake Group B, not a count', expected: 'Fake Group B', match: 'none' },
  { current: 'Fake Person AB', expected: 'Fake Person A', match: 'none' },
];
