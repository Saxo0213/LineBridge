// permissions-repository 測試的假資料：寫入的權限等級、預期讀回的列、無效的等級與 settings 表的假值。不含任何真實使用者資料。
import { FAKE_DIRECT, FAKE_GROUP } from './permissions.ts';

/** 依序寫入的權限等級：[聊天室, 等級]。同一個群組寫兩次，第二次覆蓋。 */
export const FAKE_LEVEL_WRITES = [
  [FAKE_DIRECT, 'hidden'],
  [FAKE_GROUP, 'confirm'],
  [FAKE_GROUP, 'auto'],
] as const;
/** 寫入後預期讀回的等級。 */
export const EXPECTED_DIRECT_LEVEL = 'hidden';
export const EXPECTED_GROUP_LEVEL = 'auto';
/** 與 FAKE_DIRECT 同一個 chatId、但 chatType 不同的聊天室。 */
export const FAKE_OTHER_TYPE_SAME_ID = { chatType: 'group', chatId: FAKE_DIRECT.chatId } as const;
/** 寫入後預期的列表（不含 updatedAt）。 */
export const EXPECTED_PERMISSION_ROWS = [
  { chatType: 'direct', chatId: FAKE_DIRECT.chatId, level: 'hidden' },
  { chatType: 'group', chatId: FAKE_GROUP.chatId, level: 'auto' },
];
/** 沒設定過時，政策採用的等級。 */
export const EXPECTED_DEFAULT_LEVEL = 'read';
/** 沒有任何權限設定列。 */
export const EXPECTED_NO_PERMISSION_ROWS: readonly unknown[] = [];

/** 無效的等級與預期錯誤。 */
export const FAKE_INVALID_LEVEL = 'admin';
export const EXPECTED_INVALID_LEVEL_ERROR = 'permission_invalid_level';
/** 繞過 repository 直接寫入無效等級的 SQL（應被資料表的 CHECK 擋下）。 */
export const FAKE_INVALID_LEVEL_INSERT = "INSERT INTO permissions(chat_type, chat_id, level) VALUES ('direct', 'x', 'admin')";

/** 停送開關的寫入值：打開、關閉。 */
export const FAKE_SEND_STOPPED_ON = true;
export const FAKE_SEND_STOPPED_OFF = false;
/** 讀出 send_stopped 原始值的 SQL 與預期值。 */
export const SELECT_SEND_STOPPED = "SELECT value FROM settings WHERE key = 'send_stopped'";
export const EXPECTED_SEND_STOPPED_ON = { value: 'true' };
export const EXPECTED_SEND_STOPPED_OFF = { value: 'false' };
/** 寫入無法辨識的 send_stopped 值的 SQL。 */
export const FAKE_GARBAGE_SEND_STOPPED_INSERT = "INSERT INTO settings(key, value) VALUES ('send_stopped', 'garbage')";
/** isSendStopped 的預期回傳：沒存過時關閉；寫入開／關後讀回相同的值；無法辨識的值當作開啟。 */
export const EXPECTED_SEND_STOPPED_DEFAULT = false;
export const EXPECTED_SEND_STOPPED_AFTER_ON = true;
export const EXPECTED_SEND_STOPPED_AFTER_OFF = false;
export const EXPECTED_SEND_STOPPED_FOR_GARBAGE = true;

/** 預設權限等級：沒有設定時、寫入後、存的值不合法時（fail-closed）；清除個別設定後的 level。 */
export const EXPECTED_INITIAL_DEFAULT_PERMISSION = 'read';
export const FAKE_DEFAULT_PERMISSION_WRITE = 'confirm';
export const EXPECTED_DEFAULT_PERMISSION_AFTER_WRITE = 'confirm';
export const FAKE_GARBAGE_DEFAULT_PERMISSION_INSERT = "INSERT INTO settings(key, value) VALUES ('default_permission_level', 'garbage')";
export const EXPECTED_DEFAULT_PERMISSION_FOR_GARBAGE = 'hidden';
export const EXPECTED_LEVEL_AFTER_CLEAR = null;
/** 每一列的 updatedAt 都是正的安全整數。 */
export const EXPECTED_UPDATED_AT_VALID = true;
