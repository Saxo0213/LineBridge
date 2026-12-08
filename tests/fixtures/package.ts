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

export const EXPECTED_GOOD_RESULT: PackageCheckResult = { ok: true, missing: [], forbidden: [], unexpected: [] };

/** 用 Windows 分隔符號與開頭 `./` 寫的同一份清單，正規化後要一樣合格。 */
export const BACKSLASH_ZIP_ENTRIES: readonly string[] = GOOD_ZIP_ENTRIES.map((entry) => `./${entry.replace(/\//g, '\\')}`);

/** 少了 LineUia.exe 與 asar 的 renderer。 */
export const MISSING_ZIP_ENTRIES: readonly string[] = GOOD_ZIP_ENTRIES.filter((entry) => entry !== 'resources/bin/LineUia.exe');
export const MISSING_ASAR_ENTRIES: readonly string[] = GOOD_ASAR_ENTRIES.filter((entry) => entry !== 'out/renderer/index.html');
export const EXPECTED_MISSING_RESULT: PackageCheckResult = {
  ok: false, missing: ['zip:resources/bin/LineUia.exe', 'asar:out/renderer/index.html'], forbidden: [], unexpected: [],
};

/** 夾帶原始碼、測試、.map、node_modules、.env。 */
export const FORBIDDEN_ZIP_EXTRA: readonly string[] = ['resources/bin/LineUia.cs', 'tests/unit/fake.test.ts', 'resources/.env'];
export const FORBIDDEN_ASAR_EXTRA: readonly string[] = ['out/main/index.js.map', 'src/main/index.ts', 'node_modules/zod/index.js',
  'out/renderer/App.tsx'];
export const EXPECTED_FORBIDDEN_RESULT: PackageCheckResult = {
  ok: false,
  missing: [],
  forbidden: ['zip:resources/bin/LineUia.cs', 'zip:tests/unit/fake.test.ts', 'zip:resources/.env', 'asar:out/main/index.js.map',
    'asar:src/main/index.ts', 'asar:node_modules/zod/index.js', 'asar:out/renderer/App.tsx'],
  unexpected: [],
};

/** 不在白名單的檔案。 */
export const UNEXPECTED_ZIP_EXTRA: readonly string[] = ['README.md', 'resources/bin/extra.exe'];
export const UNEXPECTED_ASAR_EXTRA: readonly string[] = ['assets/logo.png'];
export const EXPECTED_UNEXPECTED_RESULT: PackageCheckResult = {
  ok: false, missing: [], forbidden: [], unexpected: ['zip:README.md', 'zip:resources/bin/extra.exe', 'asar:assets/logo.png'],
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
/** fakeAsarHeader(FAKE_ASAR_TREE) 的檔頭總長度（asarHeaderSize 的預期值）。 */
export function expectedAsarHeaderSize(header: Uint8Array): number {
  return header.byteLength;
}

/** 格式不對的 asar 檔頭：太短、JSON 長度超出、JSON 壞掉、沒有 files。 */
export const BAD_ASAR_HEADERS: readonly [string, Uint8Array][] = [
  ['too short', new Uint8Array(8)],
  ['a JSON length past the end', (() => { const h = fakeAsarHeader(FAKE_ASAR_TREE); new DataView(h.buffer).setUint32(12, 1_000_000, true); return h; })()],
  ['broken JSON', (() => { const h = fakeAsarHeader(FAKE_ASAR_TREE); h[16] = 0x7d; return h; })()],
  ['no files', fakeAsarHeader({ size: 1 })],
];
export const EXPECTED_ASAR_INVALID = 'package_asar_invalid';
