// 來源：D:\LINEJS\apps\desktop\scripts\build-js-external-reader.mjs 的後半段（controller.mjs 打包與 manifest.json）。
// 差異：csc 編譯與 DLL 複製由 native/build.ps1 負責；打包工具用專案已有的 rolldown 取代 esbuild（同樣 bundle、node、esm）；
// 輸出目錄改為 resources/js-external-reader/v1（LINEJS 為 dist/js-external-reader/v1）。manifest 格式不變，供 bridge/resources.ts 驗證。
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The JS external reader bridge requires Windows x64.');

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(appRoot, 'resources', 'js-external-reader', 'v1');
const bridgeOutput = path.join(outputRoot, 'ExternalReaderBridge.exe');
const sqliteOutput = path.join(outputRoot, 'sqlite3mc_x64.dll');
const controllerOutput = path.join(outputRoot, 'controller.mjs');

await Promise.all(['controller.mjs.map', 'SqliteFixtureHarness.exe'].map((name) => rm(path.join(outputRoot, name), { force: true })));
await build({
  input: path.join(appRoot, 'src', 'main', 'bridge', 'entry.ts'),
  platform: 'node',
  external: ['electron'],
  output: { file: controllerOutput, format: 'esm', sourcemap: false },
});

const files = {};
for (const filename of [bridgeOutput, controllerOutput, sqliteOutput]) {
  const bytes = await readFile(filename);
  files[path.basename(filename)] = { bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
}
await writeFile(path.join(outputRoot, 'manifest.json'), `${JSON.stringify({ schemaVersion: 1, candidateVersion: 'v1', capability: 'readonly_source_verify_candidate', files }, null, 2)}\n`, { flag: 'w' });
process.stdout.write('Built controller.mjs and manifest.json for the JS external reader.\n');
