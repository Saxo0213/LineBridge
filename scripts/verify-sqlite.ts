// 用 Electron 執行：npm run verify:sqlite
// 在 Electron main process 裡確認 node:sqlite 的能力，結果以 JSON 輸出到 stdout。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSqliteCapabilities } from '../src/main/db/sqlite-capabilities.ts';

function main(): number {
  const dir = mkdtempSync(join(tmpdir(), 'linebridge-verify-'));
  try {
    const { sqliteVersion, results } = checkSqliteCapabilities(join(dir, 'verify.db'));
    const pass = results.every((r) => r.pass);
    const report = {
      electron: process.versions['electron'] ?? null,
      node: process.versions.node,
      sqlite: sqliteVersion,
      pass,
      results,
    };
    console.log(JSON.stringify(report, null, 2));
    return pass ? 0 : 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

process.exit(main());
