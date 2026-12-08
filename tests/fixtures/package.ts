// T8.5 發佈包檢查的假清單：zip 與 app.asar 的檔案路徑（不含任何真實資料）。
import type { PackageCheckResult } from '../../scripts/package-rules.ts';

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

/** zip 檔尾（End of Central Directory 在最後 22＋註解長度 bytes）。註解可以包含 EOCD 簽章。 */
export function fakeZipTail(comment: Uint8Array, leading = 10): Uint8Array {
  const out = new Uint8Array(leading + 22 + comment.length);
  const view = new DataView(out.buffer);
  view.setUint32(leading, 0x06054b50, true);
  view.setUint16(leading + 20, comment.length, true);
  out.set(comment, leading + 22);
  return out;
}
/** 註解裡放了一個 EOCD 簽章（PK\x05\x06）與 22 bytes 的填充。 */
export const FAKE_TRICKY_COMMENT = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(22).fill(0)]);
export const FAKE_ZIP_TAIL_CASES: readonly [string, Uint8Array, unknown][] = [
  ['no comment', fakeZipTail(new Uint8Array(0)), { ok: true, value: 10 }],
  ['a comment holding the EOCD signature', fakeZipTail(FAKE_TRICKY_COMMENT), { ok: true, value: 10 }],
  ['no EOCD', new Uint8Array(40), { ok: false, code: 'package_zip_invalid' }],
  ['a comment length past the end', (() => { const t = fakeZipTail(new Uint8Array(0)); new DataView(t.buffer).setUint16(30, 5, true); return t; })(),
    { ok: false, code: 'package_zip_invalid' }],
];
