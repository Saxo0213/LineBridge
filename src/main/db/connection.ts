import { DatabaseSync } from './sqlite.js';

/**
 * 開啟 LineBridge 的 SQLite 資料庫（F2〈型別轉換規則〉〈存取套件〉）。
 * - readBigInts：INTEGER 一律讀成 BigInt，避免超過 2^53 的值失真。
 * - foreign_keys=ON：沒開的話所有 FK 都不會生效。
 * - journal_mode=WAL：檔案 DB 才有效，:memory: 會維持 memory。
 * - 註冊 lb_lower（registerSqlFunctions）。
 */
export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { readBigInts: true });
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  registerSqlFunctions(db);
  return db;
}

/** 唯讀開啟（T2.6 驗收腳本）：不改 PRAGMA、不寫入；App 執行中（WAL）也能讀。 */
export function openDatabaseReadOnly(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { readOnly: true, readBigInts: true });
  registerSqlFunctions(db);
  return db;
}

/**
 * LineBridge 自訂的 SQL 函式（T3.3 第 1 輪審查）：
 * - lb_lower(x)：Unicode 小寫，對應 PostgreSQL lower()。SQLite 內建 lower() 只轉 ASCII（例如 'ÉCOLE' 轉不成 'école'）。
 *   NULL 回 NULL；非文字值先轉成文字。deterministic，可用在索引以外的任何查詢。
 */
export function registerSqlFunctions(db: DatabaseSync): void {
  db.function('lb_lower', { deterministic: true }, (value) => {
    if (value === null || value === undefined) return null;
    return (typeof value === 'string' ? value : String(value)).toLowerCase();
  });
}

export interface TransactionOptions {
  /** 在這次 transaction 內延後 FK 檢查到 COMMIT（PRAGMA defer_foreign_keys，只在當次 transaction 有效）。 */
  deferForeignKeys?: boolean;
}

/** 在一個 transaction 裡執行 fn；fn 拋錯時 rollback 並把錯誤往外丟。不支援巢狀。 */
export function transaction<T>(db: DatabaseSync, fn: () => T, options: TransactionOptions = {}): T {
  if (db.isTransaction) throw new Error('NESTED_TRANSACTION');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (options.deferForeignKeys) db.exec('PRAGMA defer_foreign_keys = ON');
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}
