import { DatabaseSync } from 'node:sqlite';

export interface CapabilityResult {
  name: 'wal' | 'fts5' | 'json_extract' | 'read_bigints' | 'defensive_default';
  pass: boolean;
  detail: string;
}

const BIG = 9007199254740993n; // 2^53 + 1，超出 Number 的安全整數範圍

function run(name: CapabilityResult['name'], check: () => [boolean, string]): CapabilityResult {
  try {
    const [pass, detail] = check();
    return { name, pass, detail };
  } catch (err) {
    return { name, pass: false, detail: `error: ${(err as Error).message}` };
  }
}

/**
 * 確認 Electron 內建的 node:sqlite 具備 LineBridge 需要的能力（F2〈存取套件〉）。
 * dbFile 必須是暫存檔路徑；呼叫端負責清除。
 */
export function checkSqliteCapabilities(dbFile: string): { sqliteVersion: string; results: CapabilityResult[] } {
  // 不傳 options，才能檢查 defensive 的預設值。
  const db = new DatabaseSync(dbFile);
  try {
    const version = db.prepare('select sqlite_version() as v').get() as { v: string };

    const results = [
      run('wal', () => {
        const row = db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string };
        return [row.journal_mode === 'wal', `journal_mode=${row.journal_mode}`];
      }),
      run('fts5', () => {
        db.exec("CREATE VIRTUAL TABLE fts_probe USING fts5(body); INSERT INTO fts_probe(body) VALUES ('alpha beta'), ('gamma');");
        const rows = db.prepare("SELECT body FROM fts_probe WHERE fts_probe MATCH 'beta'").all() as { body: string }[];
        return [rows.length === 1 && rows[0]?.body === 'alpha beta', `match rows=${rows.length}`];
      }),
      run('json_extract', () => {
        const row = db.prepare(`SELECT json_extract('{"a":{"b":42}}', '$.a.b') AS v`).get() as { v: number };
        return [row.v === 42, `value=${row.v}`];
      }),
      run('read_bigints', () => {
        db.exec('CREATE TABLE bigint_probe (v INTEGER NOT NULL)');
        db.prepare('INSERT INTO bigint_probe (v) VALUES (?)').run(BIG);
        const stmt = db.prepare('SELECT v FROM bigint_probe');
        stmt.setReadBigInts(true);
        const row = stmt.get() as { v: unknown };
        return [row.v === BIG, `type=${typeof row.v} value=${String(row.v)}`];
      }),
      run('defensive_default', () => {
        // defensive 開啟時，即使 writable_schema=ON 也不能直接改 sqlite_master。
        db.exec('PRAGMA writable_schema = ON');
        try {
          db.exec("UPDATE sqlite_master SET sql = sql WHERE name = 'bigint_probe'");
          return [false, 'sqlite_master was writable (defensive is off)'];
        } catch (err) {
          return [true, `blocked: ${(err as Error).message}`];
        } finally {
          db.exec('PRAGMA writable_schema = OFF');
        }
      }),
    ];
    return { sqliteVersion: version.v, results };
  } finally {
    db.close();
  }
}
