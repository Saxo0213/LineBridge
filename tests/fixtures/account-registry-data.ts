// M12 帳號資料夾的假資料。帳號鍵是假的 16 位 hex，MID 是假的字串。
import type { AccountDecision, AccountRegistry } from '../../src/main/accounts/index.ts';

export const FAKE_MID = 'u00000000000000000000000000000fake';
/** sha256('u00000000000000000000000000000fake') 前 16 個 hex。 */
export const EXPECTED_FAKE_MID_KEY = '736440f028df6e3b';

const KEY_A = 'aaaaaaaaaaaaaaaa';
const KEY_B = 'bbbbbbbbbbbbbbbb';
const KEY_C = 'cccccccccccccccc';

export const PARSE_REGISTRY_CASES: Array<{ name: string; text: string; expected: AccountRegistry | null }> = [
  { name: 'valid', text: JSON.stringify({ active: 'a2', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2' } }),
    expected: { active: 'a2', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2' } } },
  { name: 'BOM', text: `${String.fromCharCode(0xfeff)}${JSON.stringify({ active: 'a1', accounts: {} })}`, expected: { active: 'a1', accounts: {} } },
  { name: 'not JSON', text: '{', expected: null },
  { name: 'bad active folder', text: JSON.stringify({ active: '..\\x', accounts: {} }), expected: null },
  { name: 'bad key', text: JSON.stringify({ active: 'a1', accounts: { 'u1234': 'a1' } }), expected: null },
  { name: 'bad folder value', text: JSON.stringify({ active: 'a1', accounts: { [KEY_A]: 'a0' } }), expected: null },
  { name: 'accounts is an array', text: JSON.stringify({ active: 'a1', accounts: [] }), expected: null },
];

export const NEXT_FOLDER_CASES: Array<{ name: string; registry: AccountRegistry; existing: string[]; expected: string }> = [
  { name: 'first new folder', registry: { active: 'a1', accounts: {} }, existing: [], expected: 'a2' },
  { name: 'skips folders on disk', registry: { active: 'a1', accounts: { [KEY_A]: 'a1' } }, existing: ['a1', 'a3', 'tmp'], expected: 'a4' },
  { name: 'uses mapped folders', registry: { active: 'a1', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a7' } }, existing: [], expected: 'a8' },
];

export const DECIDE_CASES: Array<{ name: string; registry: AccountRegistry; key: string; databaseKey: string | null; existing: string[];
  expected: AccountDecision; expectedRegistry: AccountRegistry }> = [
  { name: 'same account in the active folder', registry: { active: 'a1', accounts: { [KEY_A]: 'a1' } }, key: KEY_A, databaseKey: KEY_A,
    existing: ['a1'], expected: { action: 'ok' }, expectedRegistry: { active: 'a1', accounts: { [KEY_A]: 'a1' } } },
  { name: 'fresh folder binds the first account', registry: { active: 'a1', accounts: {} }, key: KEY_A, databaseKey: null,
    existing: ['a1'], expected: { action: 'bind' }, expectedRegistry: { active: 'a1', accounts: { [KEY_A]: 'a1' } } },
  { name: 'moved legacy database of the same account binds', registry: { active: 'a1', accounts: {} }, key: KEY_A, databaseKey: KEY_A,
    existing: ['a1'], expected: { action: 'bind' }, expectedRegistry: { active: 'a1', accounts: { [KEY_A]: 'a1' } } },
  { name: 'moved legacy database of another account switches to a new folder', registry: { active: 'a1', accounts: {} }, key: KEY_B,
    databaseKey: KEY_A, existing: ['a1'], expected: { action: 'switch', folder: 'a2', created: true },
    expectedRegistry: { active: 'a2', accounts: { [KEY_B]: 'a2' } } },
  { name: 'known account in another folder switches back', registry: { active: 'a2', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2' } }, key: KEY_A,
    databaseKey: KEY_B, existing: ['a1', 'a2'], expected: { action: 'switch', folder: 'a1', created: false },
    expectedRegistry: { active: 'a1', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2' } } },
  { name: 'new account while the active folder is mapped to another', registry: { active: 'a2', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2' } },
    key: KEY_C, databaseKey: null, existing: ['a1', 'a2'], expected: { action: 'switch', folder: 'a3', created: true },
    expectedRegistry: { active: 'a3', accounts: { [KEY_A]: 'a1', [KEY_B]: 'a2', [KEY_C]: 'a3' } } },
];

/** moveLegacyData：資料目錄最上層的舊檔案（相對路徑 → 內容）。 */
export const FAKE_LEGACY_FILES: Record<string, string> = {
  'linebridge.db': 'fake db',
  'linebridge.db-wal': 'fake wal',
  'attachments/x/1.bin': 'fake attachment',
};
export const LEGACY_ITEMS = ['linebridge.db', 'linebridge.db-wal', 'linebridge.db-shm', 'attachments'];
export const EXPECTED_LEGACY_MOVE = { moved: ['linebridge.db', 'linebridge.db-wal', 'attachments'], failed: [] };
export const EXPECTED_ACCOUNT_DIR_AFTER_MOVE = ['attachments', 'linebridge.db', 'linebridge.db-wal'];
export const EXPECTED_ROOT_AFTER_MOVE = ['accounts'];
/** 目的地已有資料庫：不搬資料庫，其他照搬。 */
export const EXPECTED_LEGACY_MOVE_TARGET_EXISTS = { moved: ['linebridge.db-wal', 'attachments'], failed: [] };
export const EXPECTED_ROOT_AFTER_TARGET_EXISTS = ['accounts', 'linebridge.db'];
export const FAKE_EXISTING_TARGET_DB = 'fake existing db';
export const EXPECTED_NOTHING_TO_MOVE = { moved: [], failed: [] };
