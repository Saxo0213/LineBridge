// T8.5 發佈包檢查（docs/todo/M8.md〈T8.5〉）：讀 zip 的檔案清單與其中 app.asar 的檔頭，照 package-rules.ts 的白名單與黑名單檢查。
// 用法：npm run check:package [-- <zip 路徑>]；沒有給路徑時用 release/LineBridge-<package.json version>-win.zip。
// 只讀 zip，不解壓縮到磁碟：zip 的中央目錄自己解析；app.asar 只讀檔頭（stored 直接讀，deflate 用 zlib 解出前段）。
// 結果：通過時 exit 0；不通過時列出缺少、禁止、不在白名單的檔案並 exit 1；zip 讀不到或格式不對時印錯誤代碼並 exit 2。
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { constants as zlibConstants, inflateRawSync } from 'node:zlib';
import { asarHeaderSize, checkPackage, listAsarHeader } from './package-rules.ts';

interface ZipEntry { name: string; method: number; compressedSize: number; size: number; localOffset: number }

async function readZipDirectory(file: string): Promise<{ entries: ZipEntry[]; handle: Awaited<ReturnType<typeof open>> }> {
  const handle = await open(file, 'r');
  const { size } = await handle.stat();
  const tailLength = Math.min(size, 65_557);
  const tail = Buffer.alloc(tailLength);
  await handle.read(tail, 0, tailLength, size - tailLength);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('package_zip_invalid');
  let count = tail.readUInt16LE(eocd + 10);
  let dirSize = tail.readUInt32LE(eocd + 12);
  let dirOffset = tail.readUInt32LE(eocd + 16);
  // ZIP64：中央目錄的位置與數量放在 ZIP64 end of central directory。
  if (dirOffset === 0xffffffff || count === 0xffff) {
    const locator = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), eocd);
    if (locator < 0) throw new Error('package_zip_invalid');
    const zip64Offset = Number(tail.readBigUInt64LE(locator + 8));
    const record = Buffer.alloc(56);
    await handle.read(record, 0, 56, zip64Offset);
    if (record.readUInt32LE(0) !== 0x06064b50) throw new Error('package_zip_invalid');
    count = Number(record.readBigUInt64LE(32));
    dirSize = Number(record.readBigUInt64LE(40));
    dirOffset = Number(record.readBigUInt64LE(48));
  }
  const dir = Buffer.alloc(dirSize);
  await handle.read(dir, 0, dirSize, dirOffset);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    if (dir.readUInt32LE(at) !== 0x02014b50) throw new Error('package_zip_invalid');
    const method = dir.readUInt16LE(at + 10);
    let compressedSize = dir.readUInt32LE(at + 20);
    let entrySize = dir.readUInt32LE(at + 24);
    const nameLength = dir.readUInt16LE(at + 28);
    const extraLength = dir.readUInt16LE(at + 30);
    const commentLength = dir.readUInt16LE(at + 32);
    let localOffset = dir.readUInt32LE(at + 42);
    const name = dir.toString('utf8', at + 46, at + 46 + nameLength);
    // ZIP64 extra field（0x0001）：依序是 size、compressed size、local offset 中值為 0xffffffff 的那幾個。
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = dir.readUInt16LE(extra);
      const length = dir.readUInt16LE(extra + 2);
      if (id === 0x0001) {
        let field = extra + 4;
        if (entrySize === 0xffffffff) { entrySize = Number(dir.readBigUInt64LE(field)); field += 8; }
        if (compressedSize === 0xffffffff) { compressedSize = Number(dir.readBigUInt64LE(field)); field += 8; }
        if (localOffset === 0xffffffff) { localOffset = Number(dir.readBigUInt64LE(field)); }
      }
      extra += 4 + length;
    }
    entries.push({ name, method, compressedSize, size: entrySize, localOffset });
    at = extraEnd + commentLength;
  }
  return { entries, handle };
}

/** 讀出 zip 裡某個檔案的前 `length` bytes（stored 或 deflate）。 */
async function readEntryPrefix(handle: Awaited<ReturnType<typeof open>>, entry: ZipEntry, length: number): Promise<Buffer> {
  const local = Buffer.alloc(30);
  await handle.read(local, 0, 30, entry.localOffset);
  if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('package_zip_invalid');
  const dataStart = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const want = Math.min(length, entry.size);
  if (entry.method === 0) {
    const out = Buffer.alloc(want);
    await handle.read(out, 0, want, dataStart);
    return out;
  }
  if (entry.method !== 8) throw new Error('package_zip_method_unsupported');
  // deflate 壓縮後不會比原文大太多（stored block 每 64 KiB 多 5 bytes），讀原文長度再加 64 KiB 的壓縮資料就足夠解出前 want bytes。
  const readLength = Math.min(entry.compressedSize, want + 65_536);
  const compressed = Buffer.alloc(readLength);
  await handle.read(compressed, 0, readLength, dataStart);
  const inflated = inflateRawSync(compressed, { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  if (inflated.length < want) throw new Error('package_asar_invalid');
  return inflated.subarray(0, want);
}

async function defaultZipPath(): Promise<string> {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  return path.join('release', `LineBridge-${pkg.version}-win.zip`);
}

async function main(): Promise<number> {
  const zipPath = process.argv[2] ?? await defaultZipPath();
  const { entries, handle } = await readZipDirectory(zipPath);
  try {
    const asarEntry = entries.find((entry) => entry.name === 'resources/app.asar');
    const asarFiles = asarEntry
      ? listAsarHeader(await readEntryPrefix(handle, asarEntry, asarHeaderSize(await readEntryPrefix(handle, asarEntry, 8))))
      : [];
    const result = checkPackage(entries.map((entry) => entry.name), asarFiles);
    console.log(`zip: ${zipPath}`);
    console.log(`files: zip ${entries.filter((e) => !e.name.endsWith('/')).length}, asar ${asarFiles.length}`);
    for (const [label, list] of [['missing', result.missing], ['forbidden', result.forbidden], ['unexpected', result.unexpected]] as const) {
      for (const item of list) console.log(`${label}: ${item}`);
    }
    console.log(result.ok ? 'check-package: PASS' : 'check-package: FAIL');
    return result.ok ? 0 : 1;
  } finally {
    await handle.close();
  }
}

main().then((code) => { process.exitCode = code; }, (err: unknown) => {
  const code = err instanceof Error && /^package_[a-z_]+$/.test(err.message) ? err.message : `package_read_failed:${(err as NodeJS.ErrnoException).code ?? 'unknown'}`;
  console.error(code);
  process.exitCode = 2;
});
