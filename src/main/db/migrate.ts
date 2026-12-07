import type { DatabaseSync } from './sqlite.js';
import { transaction } from './connection.js';
import { MIGRATIONS, type Migration } from './migrations/index.js';

export interface MigrateResult {
  from: number;
  to: number;
  applied: number[];
}

/** 讀 meta.schema_version；meta 表還不存在（空 DB）時視為 0。 */
export function readSchemaVersion(db: DatabaseSync): number {
  const hasMeta = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).get();
  if (!hasMeta) return 0;
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get();
  return row ? Number(row['value']) : 0;
}

/**
 * 依 meta.schema_version 執行尚未套用的 migration。每一份 migration 和版本號寫入在同一個 transaction，
 * 中途失敗就整份 rollback，版本號不變。DB 版本比程式認得的新時拒絕執行，避免舊版程式寫壞新版資料。
 */
export function migrate(db: DatabaseSync, migrations: readonly Migration[] = MIGRATIONS): MigrateResult {
  const from = readSchemaVersion(db);
  const latest = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  if (from > latest) throw new Error(`SCHEMA_TOO_NEW: db=${from} app=${latest}`);

  const applied: number[] = [];
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (migration.version <= from) continue;
    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(String(migration.version));
    });
    applied.push(migration.version);
  }
  return { from, to: readSchemaVersion(db), applied };
}
