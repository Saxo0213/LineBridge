// 附件存放目錄中的檔案：路徑檢查與完整性檢查。read_message_attachment（F4）與 lb-attachment://、開啟、在資料夾中顯示（F8）共用。
// 來源（T3.3 移入，邏輯不變）：
// - resolveReadyPath：D:\LINEJS\apps\desktop\src\main\services\attachment-service.ts resolveReadyPath（相對路徑檢查、realpath、不能跑出存放目錄）。
// - verifyStoredFile：D:\LINEJS\apps\desktop\src\main\services\agent-attachments.ts copyReadyFile（約第 139–160 行）的大小與 SHA-256 檢查
//   （DB 記錄的 size_bytes 必須是非負安全整數、sha256 必須有值；讀出的位元組數與 SHA-256 必須相同，SHA-256 比對小寫）。
//   LINEJS 檢查複本；LineBridge 沒有複本，檢查存放的檔案本身。LineBridge 新增：通過時回傳讀出的位元組（lb-attachment:// 直接回應，不再讀一次）。
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** 只接受 ready 的列，相對路徑不能有 `\`、`..`、`.`、空段，實際路徑（realpath）必須在存放目錄內。 */
export async function resolveReadyPath(root: string, item: { status: string; relativePath: string | null }): Promise<string | null> {
  if (item.status !== 'ready' || !item.relativePath || item.relativePath.includes('\\')
    || item.relativePath.startsWith('/') || item.relativePath.split('/').some((part) => !part || part === '..' || part === '.')) return null;
  const realRoot = await realpath(root);
  const target = await realpath(resolve(realRoot, ...item.relativePath.split('/')));
  const rel = relative(realRoot, target);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return target;
}

/** 檔案的位元組數與 SHA-256（小寫 hex）和記錄相同時回傳內容；不同或讀不到時回 null（LINEJS 的 catch → fail）。 */
export async function readVerifiedFile(path: string, row: { sizeBytes: number | null; sha256: string | null }): Promise<Buffer | null> {
  const expectedSize = Number(row.sizeBytes);
  if (row.sizeBytes === null || !Number.isSafeInteger(expectedSize) || expectedSize < 0 || !row.sha256) return null;
  const expectedHash = row.sha256.toLowerCase();
  try {
    const stored = await readFile(path);
    return stored.byteLength === expectedSize && createHash('sha256').update(stored).digest('hex') === expectedHash ? stored : null;
  } catch { return null; }
}
