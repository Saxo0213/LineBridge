// T8.5 發佈包檢查的假清單：zip 與 app.asar 的檔案路徑（不含任何真實資料）。
import type { PackageCheckResult, ZipDirectoryReading } from '../../scripts/package-rules.ts';

/** 合格的 zip 清單（含資料夾項目，檢查時略過）。 */
export const GOOD_ZIP_ENTRIES: readonly string[] = [
  'LineBridge.exe',
  'ffmpeg.dll',
  'resources.pak',
  'icudtl.dat',
  'v8_context_snapshot.bin',
  'vk_swiftshader_icd.json',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
  'locales/',
  'locales/en-US.pak',
  'resources/',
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

/** 合格的 app.asar 清單。 */
export const GOOD_ASAR_ENTRIES: readonly string[] = [
  'package.json',
  'out/main/index.js',
  'out/main/mcp-stdio-bridge.mjs',
  'out/preload/index.cjs',
  'out/renderer/index.html',
  'node_modules/ws/package.json',
  'out/renderer/assets/index-fake.js',
];

export const EXPECTED_GOOD_RESULT: PackageCheckResult = { ok: true, invalid: [], missing: [], forbidden: [], unexpected: [] };

/** 重複的路徑（第二個 app.asar、大小寫不同的同一個檔）與含 `..`、`.`、`:`、空路徑段的路徑。 */
export const INVALID_ZIP_EXTRA: readonly string[] = ['resources/app.asar', 'LINEBRIDGE.EXE', 'resources/bin/../../secret.dll',
  'resources/./bin/x.dll', 'C:/evil.dll', 'resources//icons/icon.ico'];
export const INVALID_ASAR_EXTRA: readonly string[] = ['out/main/../../secret.js', 'out/main/a.js:stream'];
export const EXPECTED_INVALID_RESULT: PackageCheckResult = {
  ok: false,
  invalid: ['zip:resources/app.asar', 'zip:LINEBRIDGE.EXE', 'zip:resources/bin/../../secret.dll', 'zip:resources/./bin/x.dll',
    'zip:C:/evil.dll', 'zip:resources//icons/icon.ico', 'asar:out/main/../../secret.js', 'asar:out/main/a.js:stream'],
  missing: [],
  forbidden: [],
  unexpected: [],
};

/** 用 Windows 分隔符號與開頭 `./` 寫的同一份清單，正規化後要一樣合格。 */
export const BACKSLASH_ZIP_ENTRIES: readonly string[] = GOOD_ZIP_ENTRIES.map((entry) => `./${entry.replace(/\//g, '\\')}`);

/** 少了 LineUia.exe 與 asar 的 renderer。 */
export const MISSING_ZIP_ENTRIES: readonly string[] = GOOD_ZIP_ENTRIES.filter((entry) => entry !== 'resources/bin/LineUia.exe');
export const MISSING_ASAR_ENTRIES: readonly string[] = GOOD_ASAR_ENTRIES.filter((entry) => entry !== 'out/renderer/index.html');
export const EXPECTED_MISSING_RESULT: PackageCheckResult = {
  ok: false, invalid: [], missing: ['zip:resources/bin/LineUia.exe', 'asar:out/renderer/index.html'], forbidden: [], unexpected: [],
};

/** 夾帶原始碼、測試、.map、node_modules、.env。 */
export const FORBIDDEN_ZIP_EXTRA: readonly string[] = ['resources/bin/LineUia.cs', 'tests/unit/fake.test.ts', 'resources/.env'];
export const FORBIDDEN_ASAR_EXTRA: readonly string[] = ['out/main/index.js.map', 'src/main/index.ts', 'node_modules/zod/index.js',
  'out/renderer/App.tsx', 'out/main/foo.test.js', 'out/main/bar.spec.mjs', 'out/main/__tests__/a.js'];
export const EXPECTED_FORBIDDEN_RESULT: PackageCheckResult = {
  ok: false,
  invalid: [],
  missing: [],
  forbidden: ['zip:resources/bin/LineUia.cs', 'zip:tests/unit/fake.test.ts', 'zip:resources/.env', 'asar:out/main/index.js.map',
    'asar:src/main/index.ts', 'asar:node_modules/zod/index.js', 'asar:out/renderer/App.tsx', 'asar:out/main/foo.test.js',
    'asar:out/main/bar.spec.mjs', 'asar:out/main/__tests__/a.js'],
  unexpected: [],
};

/** 不在白名單的檔案。 */
export const UNEXPECTED_ZIP_EXTRA: readonly string[] = ['README.md', 'resources/bin/extra.exe'];
export const UNEXPECTED_ASAR_EXTRA: readonly string[] = ['assets/logo.png'];
export const EXPECTED_UNEXPECTED_RESULT: PackageCheckResult = {
  ok: false, invalid: [], missing: [], forbidden: [], unexpected: ['zip:README.md', 'zip:resources/bin/extra.exe', 'asar:assets/logo.png'],
};

/**
 * checkPackageWithHidden：其他讀法（別的 EOCD 候選、本地檔頭掃描、別的 app.asar）看得到的檔名。
 * 和選出的目錄同名的不重複列；只有其他讀法看得到的禁止檔與白名單外檔案照樣列出。
 */
export const HIDDEN_SAME_ZIP: readonly string[] = [...GOOD_ZIP_ENTRIES];
export const HIDDEN_SAME_ASAR: readonly string[] = [...GOOD_ASAR_ENTRIES];
export const HIDDEN_ZIP_EXTRA: readonly string[] = [...GOOD_ZIP_ENTRIES.slice(0, 3), 'secret.ts', 'README.md'];
export const HIDDEN_ASAR_EXTRA: readonly string[] = ['src/main/index.ts'];
export const EXPECTED_HIDDEN_RESULT: PackageCheckResult = {
  ok: false, invalid: [], missing: [], forbidden: ['zip:secret.ts', 'asar:src/main/index.ts'], unexpected: ['zip:README.md'],
};
/** 選出的目錄缺少必要檔、hidden 裡有：仍算缺少（同 EXPECTED_MISSING_RESULT）。 */
export const HIDDEN_FILLS_MISSING_ZIP: readonly string[] = [...GOOD_ZIP_ENTRIES];
export const HIDDEN_FILLS_MISSING_ASAR: readonly string[] = [...GOOD_ASAR_ENTRIES];

/** 假的 asar 檔頭：前 8 bytes 是 pickle 大小與檔頭大小，接著是檔頭 pickle（payload 大小、JSON 長度、JSON）。 */
export function fakeAsarHeader(tree: unknown): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(tree));
  const padded = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(16 + padded);
  const view = new DataView(out.buffer);
  view.setUint32(0, 4, true);
  view.setUint32(4, 8 + padded, true);
  view.setUint32(8, 4 + padded, true);
  view.setUint32(12, json.length, true);
  out.set(json, 16);
  return out;
}

export const FAKE_ASAR_TREE = {
  files: {
    'package.json': { size: 10, offset: '0' },
    out: { files: { main: { files: { 'index.js': { size: 20, offset: '10' } } }, renderer: { files: {} } } },
  },
};
export const EXPECTED_ASAR_FILES: readonly string[] = ['package.json', 'out/main/index.js'];
/**
 * fakeAsarHeader(FAKE_ASAR_TREE) 的檔頭總長度（asarHeaderSize 的預期值）：
 * FAKE_ASAR_TREE 序列化後是 149 bytes，補齊到 4 的倍數是 152，加上 16 bytes 的 pickle 標頭。
 */
export const EXPECTED_ASAR_HEADER_SIZE = 168;

/** 格式不對的 asar 檔頭：太短、JSON 長度超出、JSON 壞掉、沒有 files。 */
export const BAD_ASAR_HEADERS: readonly [string, Uint8Array][] = [
  ['too short', new Uint8Array(8)],
  ['a JSON length past the end', (() => { const h = fakeAsarHeader(FAKE_ASAR_TREE); new DataView(h.buffer).setUint32(12, 1_000_000, true); return h; })()],
  ['broken JSON', (() => { const h = fakeAsarHeader(FAKE_ASAR_TREE); h[16] = 0x7d; return h; })()],
  ['no files', fakeAsarHeader({ size: 1 })],
];
export const EXPECTED_ASAR_INVALID = { ok: false, code: 'package_asar_invalid' } as const;

/** 假的 zip 中 tail 開始的位置（前面有 1000 bytes 的檔案資料；只用來組 EOCD 的中央目錄位置）。 */
const FAKE_TAIL_OFFSET = 1000;
/** 中央目錄的假大小：tail 的前 10 bytes 是中央目錄的最後一段，EOCD 在 tail 的第 10 byte。 */
const FAKE_DIR_SIZE = 100;

/**
 * zip 檔尾：EOCD（中央目錄緊接在它前面：位置＋大小＝EOCD 的位置）＋註解。
 * `dirOffset` 傳入時改用那個值（用來做「中央目錄不在 EOCD 前面」的假 EOCD）。
 */
export function fakeZipTail(comment: Uint8Array, options: { dirOffset?: number; entries?: number } = {}): Uint8Array {
  const leading = 10;
  const out = new Uint8Array(leading + 22 + comment.length);
  const view = new DataView(out.buffer);
  view.setUint32(leading, 0x06054b50, true);
  view.setUint16(leading + 8, options.entries ?? 3, true);
  view.setUint16(leading + 10, options.entries ?? 3, true);
  view.setUint32(leading + 12, FAKE_DIR_SIZE, true);
  view.setUint32(leading + 16, options.dirOffset ?? FAKE_TAIL_OFFSET + leading - FAKE_DIR_SIZE, true);
  view.setUint16(leading + 20, comment.length, true);
  out.set(comment, leading + 22);
  return out;
}
/** 註解是一個完整的假 EOCD：簽章＋18 個 0（註解長度欄位是 0，剛好到檔尾）。 */
export const FAKE_TRICKY_COMMENT = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);
/** ZIP64 的 EOCD：數量、大小、位置都是 sentinel。 */
function fakeZip64Tail(): Uint8Array {
  const tail = fakeZipTail(new Uint8Array(0), { entries: 0xffff });
  const view = new DataView(tail.buffer);
  view.setUint32(22, 0xffffffff, true);
  view.setUint32(26, 0xffffffff, true);
  return tail;
}
/** 兩個磁碟的 EOCD（磁碟編號不是 0）：不支援，不算候選。 */
function fakeMultiDiskTail(): Uint8Array {
  const tail = fakeZipTail(new Uint8Array(0));
  new DataView(tail.buffer).setUint16(14, 1, true);
  return tail;
}
/** 候選由前到後；註解裡的假 EOCD 也列出（排在真的後面），由呼叫端解析中央目錄決定。 */
export const FAKE_ZIP_TAIL_CASES: readonly [string, Uint8Array, unknown][] = [
  ['no comment', fakeZipTail(new Uint8Array(0)), { ok: true, value: [10] }],
  ['a comment holding a whole fake EOCD', fakeZipTail(FAKE_TRICKY_COMMENT), { ok: true, value: [10, 32] }],
  ['ZIP64 sentinels', fakeZip64Tail(), { ok: true, value: [10] }],
  ['a central directory position that does not match (still a candidate)', fakeZipTail(new Uint8Array(0), { dirOffset: 0 }),
    { ok: true, value: [10] }],
  ['a multi-disk EOCD', fakeMultiDiskTail(), { ok: false, code: 'package_zip_invalid' }],
  ['no EOCD', new Uint8Array(40), { ok: false, code: 'package_zip_invalid' }],
  ['a comment length past the end', (() => { const t = fakeZipTail(new Uint8Array(0)); new DataView(t.buffer).setUint16(30, 5, true); return t; })(),
    { ok: false, code: 'package_zip_invalid' }],
];

/** 中央目錄解析結果（假項目名稱）。真的中央目錄在 [5000, 5200)，真的 EOCD 在 5200。 */
const FAKE_DIRECTORY = ['LineBridge.exe', 'resources/app.asar'];
const FAKE_FIRST_ENTRY = ['LineBridge.exe'];
const REAL_READING = { at: 5200, dirStart: 5000, dirEnd: 5200, entries: FAKE_DIRECTORY };
/**
 * selectZipDirectory：輸入是各 EOCD 候選解析成功的目錄。
 * 假 EOCD 在最後一筆中央目錄項目的註解裡時位置在 [5000, 5200) 內；在 zip 註解裡時位置在 5222 之後。
 */
export const FAKE_DIRECTORY_SELECTION_CASES: readonly [string, ZipDirectoryReading<string>[], unknown][] = [
  ['one directory', [REAL_READING], { ok: true, value: FAKE_DIRECTORY }],
  ['a fake empty directory inside the real central directory',
    [{ at: 5178, dirStart: 5178, dirEnd: 5178, entries: [] }, REAL_READING], { ok: true, value: FAKE_DIRECTORY }],
  ['a fake directory of the first entry only, inside the real central directory',
    [{ at: 5178, dirStart: 5000, dirEnd: 5104, entries: FAKE_FIRST_ENTRY }, REAL_READING], { ok: true, value: FAKE_DIRECTORY }],
  ['a fake empty directory in the zip comment', [REAL_READING, { at: 5222, dirStart: 5222, dirEnd: 5222, entries: [] }],
    { ok: true, value: FAKE_DIRECTORY }],
  ['a fake directory of the first entry only, in the zip comment',
    [REAL_READING, { at: 5222, dirStart: 5000, dirEnd: 5104, entries: FAKE_FIRST_ENTRY }], { ok: true, value: FAKE_DIRECTORY }],
  ['an empty zip', [{ at: 0, dirStart: 0, dirEnd: 0, entries: [] }], { ok: true, value: [] }],
  ['nothing parsed', [], { ok: false, code: 'package_zip_invalid' }],
];
