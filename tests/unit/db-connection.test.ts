import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, openDatabaseReadOnly, transaction } from '../../src/main/db/connection.ts';
import { migrate, readSchemaVersion } from '../../src/main/db/migrate.ts';
import type { DatabaseSync } from '../../src/main/db/sqlite.ts';
import {
  BROKEN_MIGRATION_EXPECTED, BROKEN_MIGRATIONS, COMMIT_CASE, DEFER_FOREIGN_KEYS_OPTIONS, DEFER_COMMIT_VIOLATION_CASE, DEFER_FOREIGN_KEYS_CASE, EXPECTED_DB_ERRORS,
  LB_LOWER_CASE, MIGRATE_RERUN_CASE, NESTED_TRANSACTION_CASE, OPEN_DATABASE_CASE, PARENT_CHILD_TABLES_SQL, SQL_ERROR_ROLLBACK_CASE,
  THROW_ROLLBACK_CASE, TOO_NEW_SCHEMA_VERSION, fakeTransactionError, type FakeChildRow, EXPECTED_IN_TRANSACTION_AFTER_ROLLBACK,
} from '../fixtures/db-connection-data.ts';

const dirs: string[] = [];
function tempDbFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lb-db-'));
  dirs.push(dir);
  return join(dir, 'linebridge.db');
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setupTables(file = ':memory:') {
  const db = openDatabase(file);
  db.exec(PARENT_CHILD_TABLES_SQL);
  return db;
}

function insertParent(db: DatabaseSync, id: number): void {
  db.prepare('INSERT INTO parent (id) VALUES (?)').run(id);
}

function insertChild(db: DatabaseSync, child: FakeChildRow): void {
  db.prepare('INSERT INTO child (id, parent_id) VALUES (?, ?)').run(child.id, child.parentId);
}

describe('openDatabase', () => {
  it('foreign_keys 開啟、檔案 DB 為 WAL、整數讀成 BigInt', () => {
    const db = openDatabase(tempDbFile());
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual(OPEN_DATABASE_CASE.expectedForeignKeys);
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual(OPEN_DATABASE_CASE.expectedJournalMode);
    expect(db.prepare(OPEN_DATABASE_CASE.bigIntegerSql).get()).toEqual(OPEN_DATABASE_CASE.expectedBigInteger);
    db.close();
  });
});

describe('transaction', () => {
  it('fn 成功時 commit，回傳 fn 的結果', () => {
    const db = setupTables();
    const result = transaction(db, () => {
      for (const id of COMMIT_CASE.parentIds) insertParent(db, id);
      return COMMIT_CASE.result;
    });
    expect(result).toBe(COMMIT_CASE.result);
    expect(db.prepare('SELECT id FROM parent').all()).toEqual(COMMIT_CASE.expectedParents);
  });

  it('fn 中途拋錯時 rollback，前面寫入的資料不存在，錯誤原樣丟出', () => {
    const db = setupTables();
    insertParent(db, THROW_ROLLBACK_CASE.existingParentId);
    expect(() => transaction(db, () => {
      insertParent(db, THROW_ROLLBACK_CASE.parentIdInTransaction);
      insertChild(db, THROW_ROLLBACK_CASE.childInTransaction);
      throw fakeTransactionError();
    })).toThrow(THROW_ROLLBACK_CASE.errorMessage);
    expect(db.prepare('SELECT id FROM parent').all()).toEqual(THROW_ROLLBACK_CASE.expectedParents);
    expect(db.prepare('SELECT count(*) AS n FROM child').get()).toEqual(THROW_ROLLBACK_CASE.expectedChildCount);
    expect(db.isTransaction).toBe(EXPECTED_IN_TRANSACTION_AFTER_ROLLBACK);
  });

  it('SQL 錯誤也會 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      insertParent(db, SQL_ERROR_ROLLBACK_CASE.parentId);
      insertChild(db, SQL_ERROR_ROLLBACK_CASE.childWithMissingParent);
    })).toThrow(EXPECTED_DB_ERRORS.foreignKey);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual(SQL_ERROR_ROLLBACK_CASE.expectedParentCount);
  });

  it('deferForeignKeys：先寫子表再寫父表可以 commit；沒開時第一筆就被擋', () => {
    const db = setupTables();
    const { deferred, notDeferred } = DEFER_FOREIGN_KEYS_CASE;
    transaction(db, () => {
      insertChild(db, deferred.child);
      insertParent(db, deferred.parentId);
    }, DEFER_FOREIGN_KEYS_OPTIONS);
    expect(db.prepare('SELECT parent_id FROM child').all()).toEqual(DEFER_FOREIGN_KEYS_CASE.expectedParentIds);

    expect(() => transaction(db, () => {
      insertChild(db, notDeferred.child);
      insertParent(db, notDeferred.parentId);
    })).toThrow(EXPECTED_DB_ERRORS.foreignKey);
    expect(db.prepare('SELECT count(*) AS n FROM child').get()).toEqual(DEFER_FOREIGN_KEYS_CASE.expectedChildCount);
  });

  it('deferForeignKeys：COMMIT 時仍違反 FK 就整筆 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      insertParent(db, DEFER_COMMIT_VIOLATION_CASE.parentId);
      insertChild(db, DEFER_COMMIT_VIOLATION_CASE.childWithMissingParent);
    }, DEFER_FOREIGN_KEYS_OPTIONS)).toThrow(EXPECTED_DB_ERRORS.foreignKey);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual(DEFER_COMMIT_VIOLATION_CASE.expectedParentCount);
    expect(db.isTransaction).toBe(EXPECTED_IN_TRANSACTION_AFTER_ROLLBACK);
  });

  it('巢狀呼叫被拒絕，外層 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      insertParent(db, NESTED_TRANSACTION_CASE.parentId);
      transaction(db, () => undefined);
    })).toThrow(EXPECTED_DB_ERRORS.nestedTransaction);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual(NESTED_TRANSACTION_CASE.expectedParentCount);
  });
});

describe('migrate', () => {
  it('空 DB 套用 001，schema_version = 1；再跑一次不重跑、資料保留', () => {
    const file = tempDbFile();
    const first = openDatabase(file);
    expect(migrate(first)).toEqual(MIGRATE_RERUN_CASE.expectedFirstRun);
    first.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(MIGRATE_RERUN_CASE.setting.key, MIGRATE_RERUN_CASE.setting.value);
    first.close();

    const second = openDatabase(file);
    expect(migrate(second)).toEqual(MIGRATE_RERUN_CASE.expectedSecondRun);
    expect(second.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get()).toEqual(MIGRATE_RERUN_CASE.expectedSchemaVersion);
    expect(second.prepare('SELECT value FROM settings WHERE key = ?').get(MIGRATE_RERUN_CASE.setting.key))
      .toEqual(MIGRATE_RERUN_CASE.expectedSettingValue);
    second.close();
  });

  it('migration 中途失敗時整份 rollback，版本號不變', () => {
    const db = openDatabase(':memory:');
    expect(() => migrate(db, BROKEN_MIGRATIONS)).toThrow();
    expect(readSchemaVersion(db)).toBe(BROKEN_MIGRATION_EXPECTED.schemaVersion);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?) ORDER BY name`)
      .all(...BROKEN_MIGRATION_EXPECTED.probeTables)).toEqual(BROKEN_MIGRATION_EXPECTED.existingTables);
  });

  it('DB 版本比程式認得的新時拒絕執行', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    db.prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`).run(TOO_NEW_SCHEMA_VERSION);
    expect(() => migrate(db)).toThrow(EXPECTED_DB_ERRORS.schemaTooNew);
  });
});

describe('lb_lower', () => {
  it('lowercases non-ASCII letters like PostgreSQL lower(), in read-write and read-only connections', () => {
    const file = tempDbFile();
    const db = openDatabase(file);
    db.exec('CREATE TABLE t (v TEXT)');
    db.prepare('INSERT INTO t VALUES (?)').run(LB_LOWER_CASE.input);
    expect(db.prepare('SELECT lb_lower(v) AS v, lower(v) AS ascii, lb_lower(NULL) AS n FROM t').get())
      .toEqual(LB_LOWER_CASE.expectedRow);
    db.close();
    const readOnly = openDatabaseReadOnly(file);
    expect(readOnly.prepare('SELECT instr(lb_lower(v), lb_lower(?)) > 0 AS hit FROM t').get(LB_LOWER_CASE.search))
      .toEqual(LB_LOWER_CASE.expectedHit);
    readOnly.close();
  });
});
