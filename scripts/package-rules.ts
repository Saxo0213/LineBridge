// T8.5 發佈包內容規則（SPEC〈發佈方式〉、docs/todo/M8.md〈T8.5〉）。純函式：輸入 zip 與 app.asar 的檔案清單，回傳檢查結果。
// - 必要檔：exe、native 執行檔與 DLL、白名單、stdio bridge、圖示、app.asar。
// - 白名單：zip 只能有必要檔、Electron runtime 的檔案；asar 只能有 out/ 的建置產物、package.json。
// - 黑名單（優先於白名單）：原始碼（.ts／.tsx／.cs）、測試、fixtures、.map、node_modules。

/** zip 裡一定要有的檔案（路徑用 `/`）。 */
export const REQUIRED_ZIP_FILES: readonly string[] = [
  'LineBridge.exe',
  'resources/app.asar',
  'resources/app.asar.unpacked/out/main/mcp-stdio-bridge.mjs',
  'resources/bin/LineUia.exe',
  'resources/bin/AttachmentBroker.exe',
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
const ASAR_ALLOWED: readonly RegExp[] = [/^package\.json$/, /^out\/(main|preload|renderer)\/.+$/];

/** 不能出現的檔案（zip 和 asar 都檢查）。 */
const FORBIDDEN: readonly RegExp[] = [
  /\.map$/i,
  /\.(ts|tsx|mts|cts|cs)$/i,
  /(^|\/)(src|tests|test|fixtures|node_modules|native|scripts|docs)\//i,
  /(^|\/)\.env/i,
];

export interface PackageCheckResult {
  ok: boolean;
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

export function checkPackage(zipEntries: readonly string[], asarEntries: readonly string[]): PackageCheckResult {
  const zip = normalizeEntries(zipEntries);
  const asar = normalizeEntries(asarEntries);
  const zipSet = new Set(zip);
  const asarSet = new Set(asar);
  const required = new Set(REQUIRED_ZIP_FILES);
  const missing = [
    ...REQUIRED_ZIP_FILES.filter((file) => !zipSet.has(file)).map((file) => `zip:${file}`),
    ...REQUIRED_ASAR_FILES.filter((file) => !asarSet.has(file)).map((file) => `asar:${file}`),
  ];
  const forbidden: string[] = [];
  const unexpected: string[] = [];
  const classify = (prefix: string, entries: string[], allowed: (entry: string) => boolean): void => {
    for (const entry of entries) {
      if (FORBIDDEN.some((rule) => rule.test(entry))) forbidden.push(`${prefix}${entry}`);
      else if (!allowed(entry)) unexpected.push(`${prefix}${entry}`);
    }
  };
  classify('zip:', zip, (entry) => required.has(entry) || ZIP_ALLOWED.some((rule) => rule.test(entry)));
  classify('asar:', asar, (entry) => ASAR_ALLOWED.some((rule) => rule.test(entry)));
  return { ok: missing.length === 0 && forbidden.length === 0 && unexpected.length === 0, missing, forbidden, unexpected };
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

/** asar 檔頭需要讀的長度：offset 4 的 uint32 LE 是檔頭 pickle 的大小，加上前 8 bytes。 */
export function asarHeaderSize(prefix: Uint8Array): number {
  if (prefix.byteLength < 8) throw new Error('package_asar_invalid');
  return 8 + new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(4, true);
}
