// T8.3 新版提示（SPEC〈發佈方式〉）：讀發佈資料夾裡的 latest.json，和目前版本比較。LineBridge 新寫。
// 只讀一個小檔案，不連網路、不下載；讀取有期限與大小上限（發佈資料夾可能在沒有連上的網路磁碟）。
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { UpdateCheckConfig, UpdateCheckResult, UpdateManifestReader } from './index.js';

const VERSION_PATTERN = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
/** 同一個資料夾裡的 Windows 合法 zip 檔名：不含路徑分隔字元與 Windows 不允許的字元，副檔名 .zip（不分大小寫），主檔名至少一個字元。 */
// eslint-disable-next-line no-control-regex
const FILE_PATTERN = /^[^\\/:*?"<>|\u0000-\u001f]{1,251}\.zip$/i;
/** Windows 保留裝置名稱（含上標數字 ¹²³ 與 0）：比對第一個點之前、去掉結尾空白的部分（`NUL .zip`、`COM¹.zip` 也算）。 */
const RESERVED_NAME = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

function isZipFileName(value: string): boolean {
  const base = (value.split('.')[0] ?? '').trimEnd();
  return FILE_PATTERN.test(value) && !RESERVED_NAME.test(base);
}

function parseVersion(value: string): [number, number, number] | null {
  const match = VERSION_PATTERN.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** 比較兩個三段數字版本：a 比較新回 1，相同回 0，比較舊回 -1；格式不符回 null。 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (const [index, part] of left.entries()) {
    const other = right[index] ?? 0;
    if (part !== other) return part > other ? 1 : -1;
  }
  return 0;
}

/** 解析 latest.json：`{ version, file }`，不能有其他欄位；格式不符回 null。 */
export function parseUpdateManifest(text: string): { version: string; file: string } | null {
  let raw: unknown;
  try {
    // 用記事本或 PowerShell 5.1 存檔時，開頭可能有 UTF-8 BOM。
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const keys = Object.keys(raw).sort();
  if (keys.length !== 2 || keys[0] !== 'file' || keys[1] !== 'version') return null;
  const { version, file } = raw as Record<string, unknown>;
  if (typeof version !== 'string' || !parseVersion(version)) return null;
  if (typeof file !== 'string' || !isZipFileName(file)) return null;
  return { version, file };
}

/** 預設的讀檔方式：最多讀 maxBytes + 1 個位元組。 */
export const readManifestFile: UpdateManifestReader = async (path, maxBytes) => {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const TIMEOUT = Symbol('timeout');

function errnoCause(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : null;
}

/** 讀版本檔並和目前版本比較。不會拋出：失敗時回錯誤代碼。 */
export async function checkForUpdate(config: UpdateCheckConfig, read: UpdateManifestReader = readManifestFile): Promise<UpdateCheckResult> {
  if (!parseVersion(config.currentVersion)) return { ok: false, code: 'update_current_version_invalid', cause: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), config.timeoutMs);
    timer.unref?.();
  });
  let content: Buffer | typeof TIMEOUT;
  try {
    content = await Promise.race([read(join(config.folder, config.manifestName), config.maxBytes), timeout]);
  } catch (err) {
    return { ok: false, code: 'update_manifest_unreadable', cause: errnoCause(err) };
  } finally {
    clearTimeout(timer);
  }
  if (content === TIMEOUT) return { ok: false, code: 'update_manifest_timeout', cause: null };
  if (content.length > config.maxBytes) return { ok: false, code: 'update_manifest_too_large', cause: null };
  const manifest = parseUpdateManifest(content.toString('utf8'));
  if (!manifest) return { ok: false, code: 'update_manifest_invalid', cause: null };
  if (compareVersions(manifest.version, config.currentVersion) !== 1) return { ok: true, state: 'none' };
  return { ok: true, state: 'available', currentVersion: config.currentVersion, latestVersion: manifest.version, file: manifest.file,
    folder: config.folder };
}
