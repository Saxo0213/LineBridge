// T2.6 驗收腳本：印出一則訊息在 messages、message_revisions、attachments 的狀態（收回、編輯的人工驗收用）。
// 用法：npm run inspect:message -- <message_id>
// 只讀開啟目前帳號資料夾的 linebridge.db（M12：%LOCALAPPDATA%\LineBridge\accounts\<accounts.json 的 active>\），
// 只輸出到本機終端機，不寫入任何檔案。輸出含訊息原文，不要貼到別處或存檔。
import { readRegistry } from '../src/main/accounts/index.js';
import { inspectMessage, openDatabaseReadOnly } from '../src/main/db/index.js';
import { resolveAppPaths } from '../src/main/paths.js';

function main(argv: readonly string[]): number {
  const messageId = argv[0];
  if (!messageId) {
    console.error('usage: npm run inspect:message -- <message_id>');
    return 2;
  }
  const base = process.env['LOCALAPPDATA'];
  if (!base) {
    console.error('LOCALAPPDATA is not set');
    return 2;
  }
  const registry = readRegistry(resolveAppPaths(base).accountsFile);
  if (!registry.ok || !registry.registry) {
    console.error('accounts.json is missing or invalid');
    return 2;
  }
  const db = openDatabaseReadOnly(resolveAppPaths(base, registry.registry.active).database);
  try {
    const result = inspectMessage(db, messageId);
    console.log(JSON.stringify(result, null, 2));
    return result.message ? 0 : 1;
  } finally {
    db.close();
  }
}

process.exitCode = main(process.argv.slice(2));
