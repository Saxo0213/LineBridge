// 在記憶體裡打包並執行一支本機腳本（scripts/*.ts），不寫出任何檔案。
// 用法：node scripts/run-ts.mjs scripts/inspect-message.ts <args...>
// 打包用專案已有的 rolldown（同 native/build-reader.mjs）；`?raw`（db/migrations 的 .sql）照 Vite 的行為轉成字串。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { rolldown } from 'rolldown';

const [entry, ...args] = process.argv.slice(2);
if (!entry) {
  console.error('usage: node scripts/run-ts.mjs <script.ts> [args...]');
  process.exit(2);
}

const rawText = {
  name: 'raw-text',
  resolveId(source, importer) {
    if (!source.endsWith('?raw') || !importer) return null;
    return `${path.resolve(path.dirname(importer), source.slice(0, -4))}?raw`;
  },
  async load(id) {
    if (!id.endsWith('?raw')) return null;
    return `export default ${JSON.stringify(await readFile(id.slice(0, -4), 'utf8'))};`;
  },
};

const bundle = await rolldown({ input: path.resolve(entry), platform: 'node', external: [/^node:/], plugins: [rawText] });
const { output } = await bundle.generate({ format: 'esm' });
await bundle.close();
process.argv = [process.argv[0], path.resolve(entry), ...args];
await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
