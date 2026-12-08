// T2.6 驗收腳本：印出一則訊息在 messages、message_revisions、attachments 的狀態（收回、編輯的人工驗收用）。
// 用法：npm run inspect:message -- <message_id>
// 只讀開啟 %LOCALAPPDATA%\LineBridge\linebridge.db，只輸出到本機終端機，不寫入任何檔案。輸出含訊息原文，不要貼到別處或存檔。
import { join } from 'node:path';
import { inspectMessage, openDatabaseReadOnly } from '../src/main/db/index.js';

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
  const db = openDatabaseReadOnly(join(base, 'LineBridge', 'linebridge.db'));
  try {
    const result = inspectMessage(db, messageId);
    console.log(JSON.stringify(result, null, 2));
    return result.message ? 0 : 1;
  } finally {
    db.close();
  }
}

process.exitCode = main(process.argv.slice(2));
