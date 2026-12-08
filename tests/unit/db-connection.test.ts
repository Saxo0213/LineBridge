import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, openDatabaseReadOnly, transaction } from '../../src/main/db/connection.ts';
import { migrate, readSchemaVersion } from '../../src/main/db/migrate.ts';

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
  db.exec(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent (id));`);
  return db;
}

describe('openDatabase', () => {
  it('foreign_keys 開啟、檔案 DB 為 WAL、整數讀成 BigInt', () => {
    const db = openDatabase(tempDbFile());
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1n });
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(db.prepare('SELECT 9007199254740993 AS v').get()).toEqual({ v: 9007199254740993n });
    db.close();
  });
});

describe('transaction', () => {
  it('fn 成功時 commit，回傳 fn 的結果', () => {
    const db = setupTables();
    const result = transaction(db, () => {
      db.exec('INSERT INTO parent (id) VALUES (1)');
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(db.prepare('SELECT id FROM parent').all()).toEqual([{ id: 1n }]);
  });

  it('fn 中途拋錯時 rollback，前面寫入的資料不存在，錯誤原樣丟出', () => {
    const db = setupTables();
    db.exec('INSERT INTO parent (id) VALUES (1)');
    expect(() => transaction(db, () => {
      db.exec('INSERT INTO parent (id) VALUES (2)');
      db.exec('INSERT INTO child (id, parent_id) VALUES (1, 1)');
      throw new Error('boom');
    })).toThrow('boom');
    expect(db.prepare('SELECT id FROM parent').all()).toEqual([{ id: 1n }]);
    expect(db.prepare('SELECT count(*) AS n FROM child').get()).toEqual({ n: 0n });
    expect(db.isTransaction).toBe(false);
  });

  it('SQL 錯誤也會 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      db.exec('INSERT INTO parent (id) VALUES (5)');
      db.exec('INSERT INTO child (id, parent_id) VALUES (1, 999)');
    })).toThrow(/FOREIGN KEY/);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 0n });
  });

  it('deferForeignKeys：先寫子表再寫父表可以 commit；沒開時第一筆就被擋', () => {
    const db = setupTables();
    transaction(db, () => {
      db.exec('INSERT INTO child (id, parent_id) VALUES (1, 7)');
      db.exec('INSERT INTO parent (id) VALUES (7)');
    }, { deferForeignKeys: true });
    expect(db.prepare('SELECT parent_id FROM child').all()).toEqual([{ parent_id: 7n }]);

    expect(() => transaction(db, () => {
      db.exec('INSERT INTO child (id, parent_id) VALUES (2, 8)');
      db.exec('INSERT INTO parent (id) VALUES (8)');
    })).toThrow(/FOREIGN KEY/);
    expect(db.prepare('SELECT count(*) AS n FROM child').get()).toEqual({ n: 1n });
  });

  it('deferForeignKeys：COMMIT 時仍違反 FK 就整筆 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      db.exec('INSERT INTO parent (id) VALUES (1)');
      db.exec('INSERT INTO child (id, parent_id) VALUES (1, 99)');
    }, { deferForeignKeys: true })).toThrow(/FOREIGN KEY/);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 0n });
    expect(db.isTransaction).toBe(false);
  });

  it('巢狀呼叫被拒絕，外層 rollback', () => {
    const db = setupTables();
    expect(() => transaction(db, () => {
      db.exec('INSERT INTO parent (id) VALUES (1)');
      transaction(db, () => undefined);
    })).toThrow('NESTED_TRANSACTION');
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 0n });
  });
});

describe('migrate', () => {
  it('空 DB 套用 001，schema_version = 1；再跑一次不重跑、資料保留', () => {
    const file = tempDbFile();
    const first = openDatabase(file);
    expect(migrate(first)).toEqual({ from: 0, to: 1, applied: [1] });
    first.exec(`INSERT INTO settings (key, value) VALUES ('k', 'v')`);
    first.close();

    const second = openDatabase(file);
    expect(migrate(second)).toEqual({ from: 1, to: 1, applied: [] });
    expect(second.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get()).toEqual({ value: '1' });
    expect(second.prepare(`SELECT value FROM settings WHERE key = 'k'`).get()).toEqual({ value: 'v' });
    second.close();
  });

  it('migration 中途失敗時整份 rollback，版本號不變', () => {
    const db = openDatabase(':memory:');
    const broken = [
      { version: 1, sql: `CREATE TABLE meta (key text NOT NULL PRIMARY KEY, value text NOT NULL); CREATE TABLE a (x int);` },
      { version: 2, sql: `CREATE TABLE b (x int); THIS IS NOT SQL;` },
    ];
    expect(() => migrate(db, broken)).toThrow();
    expect(readSchemaVersion(db)).toBe(1);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b') ORDER BY name`).all())
      .toEqual([{ name: 'a' }]);
  });

  it('DB 版本比程式認得的新時拒絕執行', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    db.exec(`UPDATE meta SET value = '9' WHERE key = 'schema_version'`);
    expect(() => migrate(db)).toThrow('SCHEMA_TOO_NEW');
  });
});

describe('lb_lower', () => {
  it('lowercases non-ASCII letters like PostgreSQL lower(), in read-write and read-only connections', () => {
    const file = tempDbFile();
    const db = openDatabase(file);
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('ÉCOLE Ünïcode ΣΑΣ');");
    expect(db.prepare('SELECT lb_lower(v) AS v, lower(v) AS ascii, lb_lower(NULL) AS n FROM t').get())
      .toEqual({ v: 'école ünïcode σας', ascii: 'École Ünïcode ΣΑΣ', n: null });
    db.close();
    const readOnly = openDatabaseReadOnly(file);
    expect(readOnly.prepare("SELECT instr(lb_lower(v), lb_lower('école')) > 0 AS hit FROM t").get()).toEqual({ hit: 1n });
    readOnly.close();
  });
});
