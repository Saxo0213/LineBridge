// T8.5 發佈包內容規則（SPEC〈發佈方式〉、docs/todo/M8.md〈T8.5〉）。純函式：輸入 zip 與 app.asar 的檔案清單，回傳檢查結果。
// - 必要檔：exe、native 執行檔與 DLL、白名單、stdio bridge、圖示、app.asar。
// - 白名單：zip 只能有必要檔、Electron runtime 的檔案；asar 只能有 out/ 的建置產物、package.json。
// - 黑名單（優先於白名單）：原始碼（.ts／.tsx／.cs）、測試、fixtures、.map、非 ws 的 node_modules。

/** zip 裡一定要有的檔案（路徑用 `/`）。 */
export const REQUIRED_ZIP_FILES: readonly string[] = [
  'LineBridge.exe',
  'resources/app.asar',
  'resources/app.asar.unpacked/out/main/mcp-stdio-bridge.mjs',
  'resources/bin/LineUia.exe',
  'resources/bin/AttachmentBroker.exe',
  'resources/bin/LineMedia.exe',
  'resources/bin/uia-whitelist.json',
  'resources/js-external-reader/v1/ExternalReaderBridge.exe',
  'resources/js-external-reader/v1/controller.mjs',
  'resources/js-external-reader/v1/manifest.json',
  'resources/js-external-reader/v1/sqlite3mc_x64.dll',
  'resources/icons/icon.ico',
  'resources/icons/tray-16.png',
  'resources/icons/tray-32.png',
];

/** app.asar 裡一定要有的檔案。 */
export const REQUIRED_ASAR_FILES: readonly string[] = [
  'package.json',
  'out/main/index.js',
  'out/preload/index.cjs',
  'out/renderer/index.html',
  'node_modules/ws/package.json',
];

/** zip 允許的其他檔案：Electron runtime（根目錄的 dll／pak／bin／dat、locales、授權檔）。 */
const ZIP_ALLOWED: readonly RegExp[] = [
  /^[^/]+\.(dll|pak|bin|dat)$/,
  /^vk_swiftshader_icd\.json$/,
  /^LICENSE[^/]*$/,
  /^LICENSES\.chromium\.html$/,
  /^locales\/[^/]+\.pak$/,
];

/** app.asar 允許的檔案：建置產物與 package.json。 */
const ASAR_ALLOWED: readonly RegExp[] = [/^package\.json$/, /^out\/(main|preload|renderer)\/.+$/, /^node_modules\/ws\/.+$/];

/** 不能出現的檔案（zip 和 asar 都檢查）。 */
const FORBIDDEN: readonly RegExp[] = [
  /\.map$/i,
  /\.(ts|tsx|mts|cts|cs)$/i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)(src|tests|test|__tests__|fixtures|native|scripts|docs)\//i,
  /(^|\/)\.env/i,
];

export interface PackageCheckResult {
  ok: boolean;
  /** 路徑不合格（含 `.`、`..`、空的路徑段、`:`），或同一個路徑出現不只一次（不分大小寫）。 */
  invalid: string[];
  /** 缺少的必要檔（`zip:` 或 `asar:` 開頭）。 */
  missing: string[];
  /** 符合黑名單的檔案。 */
  forbidden: string[];
  /** 不在白名單的檔案。 */
  unexpected: string[];
}

/** 清單正規化：`\` 改 `/`、去掉開頭的 `/` 與 `./`、略過資料夾（結尾 `/`）與空字串。 */
export function normalizeEntries(entries: readonly string[]): string[] {
  return entries
    .map((entry) => entry.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, ''))
    .filter((entry) => entry.length > 0 && !entry.endsWith('/'));
}

/** 路徑段不能是空的、`.`、`..`，也不能有 `:`（磁碟代號、NTFS 資料流）。白名單只比對字首，所以先擋掉這些寫法。 */
function isPlainPath(entry: string): boolean {
  return entry.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..' && !part.includes(':'));
}

export function checkPackage(zipEntries: readonly string[], asarEntries: readonly string[]): PackageCheckResult {
  const invalid: string[] = [];
  const forbidden: string[] = [];
  const unexpected: string[] = [];
  /** 不合格與重複的路徑列進 invalid，其餘回傳給白名單與黑名單檢查。 */
  const plain = (prefix: string, entries: string[]): string[] => {
    const seen = new Set<string>();
    const kept: string[] = [];
    for (const entry of entries) {
      const key = entry.toLowerCase();
      if (!isPlainPath(entry) || seen.has(key)) invalid.push(`${prefix}${entry}`);
      else kept.push(entry);
      seen.add(key);
    }
    return kept;
  };
  const zip = plain('zip:', normalizeEntries(zipEntries));
  const asar = plain('asar:', normalizeEntries(asarEntries));
  const zipSet = new Set(zip);
  const asarSet = new Set(asar);
  const required = new Set(REQUIRED_ZIP_FILES);
  const missing = [
    ...REQUIRED_ZIP_FILES.filter((file) => !zipSet.has(file)).map((file) => `zip:${file}`),
    ...REQUIRED_ASAR_FILES.filter((file) => !asarSet.has(file)).map((file) => `asar:${file}`),
  ];
  const classify = (prefix: string, entries: string[], allowed: (entry: string) => boolean): void => {
    for (const entry of entries) {
      const disallowedModule = entry.includes('/node_modules/')
        || (entry.startsWith('node_modules/') && (prefix !== 'asar:' || !entry.startsWith('node_modules/ws/')));
      if (disallowedModule || FORBIDDEN.some((rule) => rule.test(entry))) forbidden.push(`${prefix}${entry}`);
      else if (!allowed(entry)) unexpected.push(`${prefix}${entry}`);
    }
  };
  classify('zip:', zip, (entry) => required.has(entry) || ZIP_ALLOWED.some((rule) => rule.test(entry)));
  classify('asar:', asar, (entry) => ASAR_ALLOWED.some((rule) => rule.test(entry)));
  const ok = invalid.length === 0 && missing.length === 0 && forbidden.length === 0 && unexpected.length === 0;
  return { ok, invalid, missing, forbidden, unexpected };
}

/**
 * app.asar 的檔頭（Chromium Pickle）：offset 12 是 JSON 長度（uint32 LE），JSON 從 offset 16 開始。
 * 回傳檔案路徑清單（`/` 分隔）。格式不對時拋出 `package_asar_invalid`。
 */
export function listAsarHeader(head: Uint8Array): string[] {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.byteLength < 16) throw new Error('package_asar_invalid');
  const length = view.getUint32(12, true);
  if (16 + length > head.byteLength) throw new Error('package_asar_invalid');
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(head.subarray(16, 16 + length)));
  } catch {
    throw new Error('package_asar_invalid');
  }
  const files: string[] = [];
  const walk = (node: unknown, prefix: string): void => {
    const children = (node as { files?: Record<string, unknown> } | null)?.files;
    if (!children || typeof children !== 'object') throw new Error('package_asar_invalid');
    for (const [name, child] of Object.entries(children)) {
      const path = prefix ? `${prefix}/${name}` : name;
      if ((child as { files?: unknown } | null)?.files !== undefined) walk(child, path);
      else files.push(path);
    }
  };
  walk(header, '');
  return files;
}

/**
 * zip 檔尾裡所有可能的 End of Central Directory（EOCD）位置，由前到後（在 tail 中的位置）。
 * 候選：簽章 `PK\x05\x06`、「固定 22 bytes ＋ 註解長度」剛好到檔尾、只有一個磁碟（兩個磁碟編號都是 0，本磁碟項目數＝總項目數）。
 * 註解裡可以放一份看起來完整的假 EOCD，所以這裡不選；呼叫端逐一完整解析中央目錄，再用 selectZipDirectory 選。
 * 一個都沒有時拋出 `package_zip_invalid`。
 */
export function endOfCentralDirectoryCandidates(tail: Uint8Array): number[] {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const found: number[] = [];
  for (let at = 0; at + 22 <= tail.byteLength; at += 1) {
    if (view.getUint32(at, true) !== 0x06054b50) continue;
    if (at + 22 + view.getUint16(at + 20, true) !== tail.byteLength) continue;
    if (view.getUint16(at + 4, true) !== 0 || view.getUint16(at + 6, true) !== 0) continue;
    if (view.getUint16(at + 8, true) !== view.getUint16(at + 10, true)) continue;
    found.push(at);
  }
  if (found.length === 0) throw new Error('package_zip_invalid');
  return found;
}

/**
 * 檢查選出的中央目錄，另外把「其他讀法才看得到的檔案」也列入禁止與白名單檢查。
 * 選中央目錄只靠 zip 檔尾判斷，偽造的 EOCD／中央目錄可能讓真的目錄沒被選上；把其他 EOCD 候選讀出的目錄、
 * 依序掃描本地檔頭讀到的檔名、其他 app.asar 的清單都放進 `hidden`，任何解壓工具可能看到的檔案都會被檢查到，不會誤判 PASS。
 * 缺少檔案只看選出的目錄（hidden 裡的必要檔不能補上缺少）。與選出的目錄同名的 hidden 檔名不重複列。
 */
export function checkPackageWithHidden(
  zipEntries: readonly string[], asarEntries: readonly string[], hiddenZip: readonly string[], hiddenAsar: readonly string[],
): PackageCheckResult {
  const extra = (shown: readonly string[], hidden: readonly string[]): string[] => {
    const known = new Set(shown);
    return [...new Set(hidden)].filter((entry) => !known.has(entry));
  };
  const combined = checkPackage([...zipEntries, ...extra(zipEntries, hiddenZip)], [...asarEntries, ...extra(asarEntries, hiddenAsar)]);
  // 缺少：只看選出的目錄（hidden 裡的必要檔不能補上選出目錄缺少的檔案）。
  const { missing } = checkPackage(zipEntries, asarEntries);
  const { invalid, forbidden, unexpected } = combined;
  const ok = invalid.length === 0 && missing.length === 0 && forbidden.length === 0 && unexpected.length === 0;
  return { ok, invalid, missing, forbidden, unexpected };
}

/** 一個 EOCD 候選解析成功的中央目錄：EOCD 的檔案位置、中央目錄的範圍 [dirStart, dirEnd)、項目。 */
export interface ZipDirectoryReading<T> {
  at: number;
  dirStart: number;
  dirEnd: number;
  entries: readonly T[];
}

/**
 * 從各 EOCD 候選解析成功的中央目錄選出一份。假 EOCD 只能藏在註解裡：
 * - 中央目錄項目的註解（在真的 EOCD 前面）：位置落在另一個候選解析出的中央目錄範圍內。真的 EOCD 不會在中央目錄裡，先排除這些。
 * - zip 註解（在真的 EOCD 後面）：剩下的候選裡，後面的都在最前面那個的註解裡（每個候選的註解都到檔尾）。所以取位置最前面的。
 * 一份都沒有時拋出 `package_zip_invalid`。
 */
export function selectZipDirectory<T>(readings: readonly ZipDirectoryReading<T>[]): readonly T[] {
  let chosen: ZipDirectoryReading<T> | undefined;
  for (const reading of readings) {
    const insideDirectory = readings.some((other) => other.at !== reading.at && reading.at >= other.dirStart && reading.at < other.dirEnd);
    if (!insideDirectory && (chosen === undefined || reading.at < chosen.at)) chosen = reading;
  }
  if (chosen === undefined) throw new Error('package_zip_invalid');
  return chosen.entries;
}

/** asar 檔頭需要讀的長度：offset 4 的 uint32 LE 是檔頭 pickle 的大小，加上前 8 bytes。 */
export function asarHeaderSize(prefix: Uint8Array): number {
  if (prefix.byteLength < 8) throw new Error('package_asar_invalid');
  return 8 + new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(4, true);
}
