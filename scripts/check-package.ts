// T8.5 發佈包檢查（docs/todo/M8.md〈T8.5〉）：讀 zip 的檔案清單與其中 app.asar 的檔頭，照 package-rules.ts 的白名單與黑名單檢查。
// 用法：npm run check:package [-- <zip 路徑>]；沒有給路徑時用 release/LineBridge-<package.json version>-win.zip。
// 只讀 zip，不解壓縮到磁碟：zip 的中央目錄自己解析（含 ZIP64）；app.asar 只讀檔頭（stored 直接讀，deflate 逐段解壓到夠長為止）。
// 結果：通過時 exit 0；不通過時列出不合格、缺少、禁止、不在白名單的檔案並 exit 1；zip 讀不到或格式不對時印錯誤代碼並 exit 2。
import { open, readFile, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { constants as zlibConstants, inflateRawSync } from 'node:zlib';
import { asarHeaderSize, checkPackage, endOfCentralDirectoryCandidates, listAsarHeader, selectZipDirectory,
  type ZipDirectoryReading } from './package-rules.ts';

interface ZipEntry { name: string; method: number; compressedSize: number; size: number; localOffset: number }

/** app.asar 檔頭的長度上限（目前約 1 KiB；超過就當成格式不對，不讀進記憶體）。 */
const MAX_ASAR_HEADER_BYTES = 16 * 1024 * 1024;
/** 解壓 app.asar 前段時的輸出上限（超過就當成格式不對）。 */
const MAX_INFLATE_BYTES = 256 * 1024 * 1024;
/** 中央目錄的長度上限。 */
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024;

function invalidZip(): Error {
  return new Error('package_zip_invalid');
}

async function readExactly(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const out = Buffer.alloc(length);
  const { bytesRead } = await handle.read(out, 0, length, position);
  if (bytesRead !== length) throw invalidZip();
  return out;
}

type Reading = ZipDirectoryReading<ZipEntry>;

/** 只把 `package_zip_invalid` 當成「這種讀法不成立」；其他錯誤（讀檔失敗）照樣拋出。 */
async function attempt(read: () => Promise<Reading>): Promise<Reading | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof Error && err.message === 'package_zip_invalid') return null;
    throw err;
  }
}

/**
 * 讀中央目錄：每個 EOCD 候選都完整解析（先試 ZIP64 讀法，不成立再用一般讀法），解析成功的交給 selectZipDirectory 選。
 * 全部失敗時回 `package_zip_invalid`。
 */
async function readZipDirectory(handle: FileHandle): Promise<readonly ZipEntry[]> {
  const { size } = await handle.stat();
  if (size < 22) throw invalidZip();
  const tailLength = Math.min(size, 22 + 65_535);
  const tailOffset = size - tailLength;
  const tail = await readExactly(handle, tailLength, tailOffset);
  const readings: Reading[] = [];
  for (const eocd of endOfCentralDirectoryCandidates(tail)) {
    const eocdAt = tailOffset + eocd;
    const reading = await attempt(() => readZip64DirectoryAt(handle, eocdAt))
      ?? await attempt(() => readPlainDirectoryAt(handle, tail, eocdAt, eocd));
    if (reading) readings.push(reading);
  }
  return selectZipDirectory(readings);
}

/**
 * ZIP64 讀法：EOCD 前 20 bytes 是 ZIP64 locator，而且它指向的 ZIP64 end of central directory record 讀得通時，
 * 真正的值在 record 裡（PKWARE APPNOTE 4.3.14～4.3.15；沒有 sentinel 也可能有）。用檔案中的絕對位置讀
 * （註解很長時 locator 可能不在 tail 裡）。中央目錄必須在 ZIP64 record 之前結束。
 * 中央目錄項目的註解剛好是 locator 簽章時這個讀法會失敗，由一般讀法處理。
 */
async function readZip64DirectoryAt(handle: FileHandle, eocdAt: number): Promise<Reading> {
  const locatorAt = eocdAt - 20;
  if (locatorAt < 0) throw invalidZip();
  const locator = await readExactly(handle, 20, locatorAt);
  if (locator.readUInt32LE(0) !== 0x07064b50) throw invalidZip();
  const zip64Offset = Number(locator.readBigUInt64LE(8));
  if (zip64Offset + 56 > locatorAt) throw invalidZip();
  const record = await readExactly(handle, 56, zip64Offset);
  if (record.readUInt32LE(0) !== 0x06064b50) throw invalidZip();
  return readDirectory(handle, eocdAt, Number(record.readBigUInt64LE(32)), Number(record.readBigUInt64LE(40)),
    Number(record.readBigUInt64LE(48)), zip64Offset);
}

/** 一般讀法：用 EOCD 的值；有 sentinel（值放不下，必須用 ZIP64）時不成立。中央目錄必須在 EOCD 之前結束。 */
async function readPlainDirectoryAt(handle: FileHandle, tail: Buffer, eocdAt: number, eocd: number): Promise<Reading> {
  const count = tail.readUInt16LE(eocd + 10);
  const dirSize = tail.readUInt32LE(eocd + 12);
  const dirOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) throw invalidZip();
  return readDirectory(handle, eocdAt, count, dirSize, dirOffset, eocdAt);
}

async function readDirectory(handle: FileHandle, eocdAt: number, count: number, dirSize: number, dirOffset: number,
  dirLimit: number): Promise<Reading> {
  if (dirSize > MAX_DIRECTORY_BYTES || dirOffset + dirSize > dirLimit || count * 46 > dirSize) throw invalidZip();
  const dir = await readExactly(handle, dirSize, dirOffset);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw invalidZip();
    const method = dir.readUInt16LE(at + 10);
    let compressedSize = dir.readUInt32LE(at + 20);
    let entrySize = dir.readUInt32LE(at + 24);
    const nameLength = dir.readUInt16LE(at + 28);
    const extraLength = dir.readUInt16LE(at + 30);
    const commentLength = dir.readUInt16LE(at + 32);
    let localOffset = dir.readUInt32LE(at + 42);
    const extraStart = at + 46 + nameLength;
    const extraEnd = extraStart + extraLength;
    if (extraEnd + commentLength > dir.length) throw invalidZip();
    const name = dir.toString('utf8', at + 46, extraStart);
    // ZIP64 extra field（0x0001）：依序是 size、compressed size、local offset 中值為 sentinel 的那幾個。
    let extra = extraStart;
    while (extra + 4 <= extraEnd) {
      const id = dir.readUInt16LE(extra);
      const length = dir.readUInt16LE(extra + 2);
      const fieldEnd = extra + 4 + length;
      if (fieldEnd > extraEnd) throw invalidZip();
      if (id === 0x0001) {
        let field = extra + 4;
        const next = (): number => {
          if (field + 8 > fieldEnd) throw invalidZip();
          const value = Number(dir.readBigUInt64LE(field));
          field += 8;
          return value;
        };
        if (entrySize === 0xffffffff) entrySize = next();
        if (compressedSize === 0xffffffff) compressedSize = next();
        if (localOffset === 0xffffffff) localOffset = next();
      }
      extra = fieldEnd;
    }
    // 檔案資料都在中央目錄之前。
    if (localOffset + 30 + compressedSize > dirOffset) throw invalidZip();
    entries.push({ name, method, compressedSize, size: entrySize, localOffset });
    at = extraEnd + commentLength;
  }
  // 中央目錄的大小要剛好是這些項目。
  if (at !== dir.length) throw invalidZip();
  return { at: eocdAt, dirStart: dirOffset, dirEnd: dirOffset + dirSize, entries };
}

/** 讀出 zip 裡某個檔案的前 `length` bytes（stored 直接讀；deflate 每次讀 64 KiB 壓縮資料解壓，夠長或資料讀完就停）。 */
async function readEntryPrefix(handle: FileHandle, entry: ZipEntry, length: number): Promise<Buffer> {
  const local = await readExactly(handle, 30, entry.localOffset);
  if (local.readUInt32LE(0) !== 0x04034b50) throw invalidZip();
  const dataStart = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const want = Math.min(length, entry.size);
  if (entry.method === 0) return readExactly(handle, want, dataStart);
  if (entry.method !== 8) throw new Error('package_zip_method_unsupported');
  // 每次多讀 64 KiB 壓縮資料，對已讀的部分做同步解壓（Z_SYNC_FLUSH：資料還沒讀完不算錯）；解出的長度夠了或資料讀完就停。
  // 壓縮資料損壞時 zlib 同步拋出錯誤，轉成 package_asar_invalid。輸出量上限 MAX_INFLATE_BYTES。
  const parts: Buffer[] = [];
  for (let read = 0; read < entry.compressedSize;) {
    const step = Math.min(65_536, entry.compressedSize - read);
    parts.push(await readExactly(handle, step, dataStart + read));
    read += step;
    let inflated: Buffer;
    try {
      inflated = inflateRawSync(Buffer.concat(parts), { finishFlush: zlibConstants.Z_SYNC_FLUSH, maxOutputLength: MAX_INFLATE_BYTES });
    } catch {
      throw new Error('package_asar_invalid');
    }
    if (inflated.length >= want) return inflated.subarray(0, want);
  }
  throw new Error('package_asar_invalid');
}

async function defaultZipPath(): Promise<string> {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  return path.join('release', `LineBridge-${pkg.version}-win.zip`);
}

async function main(): Promise<number> {
  const zipPath = process.argv[2] ?? await defaultZipPath();
  const handle = await open(zipPath, 'r');
  try {
    const entries = await readZipDirectory(handle);
    // 同名的 app.asar 不只一個時 checkPackage 會列為 invalid；這裡讀第一個的清單。
    const asarEntry = entries.find((entry) => entry.name === 'resources/app.asar');
    let asarFiles: string[] = [];
    if (asarEntry) {
      const headerSize = asarHeaderSize(await readEntryPrefix(handle, asarEntry, 8));
      if (headerSize > MAX_ASAR_HEADER_BYTES) throw new Error('package_asar_invalid');
      asarFiles = listAsarHeader(await readEntryPrefix(handle, asarEntry, headerSize));
    }
    const result = checkPackage(entries.map((entry) => entry.name), asarFiles);
    console.log(`zip: ${zipPath}`);
    console.log(`files: zip ${entries.filter((e) => !e.name.endsWith('/')).length}, asar ${asarFiles.length}`);
    const lists = [['invalid', result.invalid], ['missing', result.missing], ['forbidden', result.forbidden],
      ['unexpected', result.unexpected]] as const;
    for (const [label, list] of lists) {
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
