// db-connection 測試的假資料：假的父子表、寫入的假 id、預期的查詢結果、假錯誤與假 migration。不含任何真實使用者資料。

/** 交易測試用的假父子表（child.parent_id 參照 parent.id）。 */
export const PARENT_CHILD_TABLES_SQL = `CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent (id));`;

/** openDatabase 的 PRAGMA 與 BigInt 讀取：輸入值與預期結果。 */
export const OPEN_DATABASE_CASE = {
  expectedForeignKeys: { foreign_keys: 1n },
  expectedJournalMode: { journal_mode: 'wal' },
  bigIntegerSql: 'SELECT 9007199254740993 AS v',
  expectedBigInteger: { v: 9007199254740993n },
} as const;

export type FakeChildRow = { id: number; parentId: number };

/** fn 成功時 commit。 */
export const COMMIT_CASE = {
  parentIds: [1],
  result: 'ok',
  expectedParents: [{ id: 1n }],
} as const;

/** fn 中途拋錯時 rollback。 */
export const THROW_ROLLBACK_CASE = {
  existingParentId: 1,
  parentIdInTransaction: 2,
  childInTransaction: { id: 1, parentId: 1 } satisfies FakeChildRow,
  errorMessage: 'boom',
  expectedParents: [{ id: 1n }],
  expectedChildCount: { n: 0n },
} as const;

/** 測試替身丟出的假錯誤。 */
export function fakeTransactionError(): Error {
  return new Error(THROW_ROLLBACK_CASE.errorMessage);
}

/** SQL 錯誤（FK 違規）也會 rollback。 */
export const SQL_ERROR_ROLLBACK_CASE = {
  parentId: 5,
  childWithMissingParent: { id: 1, parentId: 999 } satisfies FakeChildRow,
  expectedParentCount: { n: 0n },
} as const;

/** transaction 的選項：COMMIT 時才檢查 foreign key。 */
export const DEFER_FOREIGN_KEYS_OPTIONS = { deferForeignKeys: true } as const;

/** deferForeignKeys：先寫子表再寫父表。 */
export const DEFER_FOREIGN_KEYS_CASE = {
  deferred: { child: { id: 1, parentId: 7 } satisfies FakeChildRow, parentId: 7 },
  expectedParentIds: [{ parent_id: 7n }],
  notDeferred: { child: { id: 2, parentId: 8 } satisfies FakeChildRow, parentId: 8 },
  expectedChildCount: { n: 1n },
} as const;

/** deferForeignKeys：COMMIT 時仍違反 FK。 */
export const DEFER_COMMIT_VIOLATION_CASE = {
  parentId: 1,
  childWithMissingParent: { id: 1, parentId: 99 } satisfies FakeChildRow,
  expectedParentCount: { n: 0n },
} as const;

/** 巢狀交易被拒絕。 */
export const NESTED_TRANSACTION_CASE = {
  parentId: 1,
  expectedParentCount: { n: 0n },
} as const;

/** 預期的錯誤訊息。 */
export const EXPECTED_DB_ERRORS = {
  foreignKey: /FOREIGN KEY/,
  nestedTransaction: 'NESTED_TRANSACTION',
  schemaTooNew: 'SCHEMA_TOO_NEW',
} as const;

/** migrate：重跑不重做、資料保留。 */
export const MIGRATE_RERUN_CASE = {
  setting: { key: 'k', value: 'v' },
  expectedFirstRun: { from: 0, to: 6, applied: [1, 2, 3, 4, 5, 6] },
  expectedSecondRun: { from: 6, to: 6, applied: [] },
  expectedSchemaVersion: { value: '6' },
  expectedSettingValue: { value: 'v' },
} as const;

/** migrate：第 2 份 migration 是壞的 SQL，整份 rollback。 */
export const BROKEN_MIGRATIONS = [
  { version: 1, sql: `CREATE TABLE meta (key text NOT NULL PRIMARY KEY, value text NOT NULL); CREATE TABLE a (x int);` },
  { version: 2, sql: `CREATE TABLE b (x int); THIS IS NOT SQL;` },
];
export const BROKEN_MIGRATION_EXPECTED = {
  schemaVersion: 1,
  probeTables: ['a', 'b'],
  existingTables: [{ name: 'a' }],
} as const;

/** 比程式認得的版本新的假 schema_version。 */
export const TOO_NEW_SCHEMA_VERSION = '9';

/** lb_lower：輸入的非 ASCII 字串與預期結果。 */
export const LB_LOWER_CASE = {
  input: 'ÉCOLE Ünïcode ΣΑΣ',
  expectedRow: { v: 'école ünïcode σας', ascii: 'École Ünïcode ΣΑΣ', n: null },
  search: 'école',
  expectedHit: { hit: 1n },
} as const;

/** rollback 之後連線不再處於 transaction 中。 */
export const EXPECTED_IN_TRANSACTION_AFTER_ROLLBACK = false;
