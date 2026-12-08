// T8.5 發佈包內容規則：給定 zip 與 app.asar 的檔案清單（假清單），斷言檢查結果；給定假 asar 檔頭與 zip 檔尾，斷言解析結果。
import { describe, expect, it } from 'vitest';
import {
  asarHeaderSize, checkPackage, checkPackageWithHidden, endOfCentralDirectoryCandidates, listAsarHeader, selectZipDirectory,
} from '../../scripts/package-rules.ts';
import {
  BACKSLASH_ZIP_ENTRIES, BAD_ASAR_HEADERS, EXPECTED_ASAR_FILES, EXPECTED_ASAR_HEADER_SIZE, EXPECTED_ASAR_INVALID, EXPECTED_FORBIDDEN_RESULT,
  EXPECTED_GOOD_RESULT, EXPECTED_INVALID_RESULT, EXPECTED_MISSING_RESULT, EXPECTED_UNEXPECTED_RESULT, FAKE_ASAR_TREE, FAKE_DIRECTORY_SELECTION_CASES, FAKE_ZIP_TAIL_CASES,
  EXPECTED_HIDDEN_RESULT, HIDDEN_ASAR_EXTRA, HIDDEN_FILLS_MISSING_ASAR, HIDDEN_FILLS_MISSING_ZIP, HIDDEN_SAME_ASAR, HIDDEN_SAME_ZIP, HIDDEN_ZIP_EXTRA,
  FORBIDDEN_ASAR_EXTRA, FORBIDDEN_ZIP_EXTRA, GOOD_ASAR_ENTRIES, GOOD_ZIP_ENTRIES, INVALID_ASAR_EXTRA, INVALID_ZIP_EXTRA, MISSING_ASAR_ENTRIES,
  MISSING_ZIP_ENTRIES, UNEXPECTED_ASAR_EXTRA, UNEXPECTED_ZIP_EXTRA, fakeAsarHeader,
} from '../fixtures/package.ts';

/** 把「回傳值或拋出的錯誤代碼」轉成資料，用 toEqual 比對。 */
function outcome<T>(run: () => T): { ok: true; value: T } | { ok: false; code: string } {
  try {
    return { ok: true, value: run() };
  } catch (err) {
    return { ok: false, code: (err as Error).message };
  }
}

describe('checkPackage', () => {
  it('passes a package with the required files and Electron runtime files only', () => {
    expect(checkPackage(GOOD_ZIP_ENTRIES, GOOD_ASAR_ENTRIES)).toEqual(EXPECTED_GOOD_RESULT);
  });

  it('normalizes Windows separators and a leading ./', () => {
    expect(checkPackage(BACKSLASH_ZIP_ENTRIES, GOOD_ASAR_ENTRIES)).toEqual(EXPECTED_GOOD_RESULT);
  });

  it('lists missing required files in the zip and in app.asar', () => {
    expect(checkPackage(MISSING_ZIP_ENTRIES, MISSING_ASAR_ENTRIES)).toEqual(EXPECTED_MISSING_RESULT);
  });

  it('lists source, tests, .map, node_modules and .env as forbidden', () => {
    expect(checkPackage([...GOOD_ZIP_ENTRIES, ...FORBIDDEN_ZIP_EXTRA], [...GOOD_ASAR_ENTRIES, ...FORBIDDEN_ASAR_EXTRA]))
      .toEqual(EXPECTED_FORBIDDEN_RESULT);
  });

  it('lists files outside the whitelist as unexpected', () => {
    expect(checkPackage([...GOOD_ZIP_ENTRIES, ...UNEXPECTED_ZIP_EXTRA], [...GOOD_ASAR_ENTRIES, ...UNEXPECTED_ASAR_EXTRA]))
      .toEqual(EXPECTED_UNEXPECTED_RESULT);
  });

  it('lists duplicated paths and paths with ., .., : or empty parts as invalid', () => {
    expect(checkPackage([...GOOD_ZIP_ENTRIES, ...INVALID_ZIP_EXTRA], [...GOOD_ASAR_ENTRIES, ...INVALID_ASAR_EXTRA]))
      .toEqual(EXPECTED_INVALID_RESULT);
  });
});

describe('checkPackageWithHidden', () => {
  it('passes when other readings show the same files', () => {
    expect(checkPackageWithHidden(GOOD_ZIP_ENTRIES, GOOD_ASAR_ENTRIES, HIDDEN_SAME_ZIP, HIDDEN_SAME_ASAR)).toEqual(EXPECTED_GOOD_RESULT);
  });

  it('lists forbidden and unexpected files that only other readings show', () => {
    expect(checkPackageWithHidden(GOOD_ZIP_ENTRIES, GOOD_ASAR_ENTRIES, HIDDEN_ZIP_EXTRA, HIDDEN_ASAR_EXTRA)).toEqual(EXPECTED_HIDDEN_RESULT);
  });

  it('still lists files missing from the chosen directory when only other readings have them', () => {
    expect(checkPackageWithHidden(MISSING_ZIP_ENTRIES, MISSING_ASAR_ENTRIES, HIDDEN_FILLS_MISSING_ZIP, HIDDEN_FILLS_MISSING_ASAR))
      .toEqual(EXPECTED_MISSING_RESULT);
  });
});

describe('app.asar header', () => {
  it('reads the header size and lists the files', () => {
    const header = fakeAsarHeader(FAKE_ASAR_TREE);
    expect(asarHeaderSize(header.subarray(0, 8))).toEqual(EXPECTED_ASAR_HEADER_SIZE);
    expect(listAsarHeader(header)).toEqual(EXPECTED_ASAR_FILES);
  });

  it.each(BAD_ASAR_HEADERS)('rejects %s', (_name, header) => {
    expect(outcome(() => listAsarHeader(header))).toEqual(EXPECTED_ASAR_INVALID);
  });
});

describe('zip end of central directory candidates', () => {
  it.each(FAKE_ZIP_TAIL_CASES)('lists them with %s', (_name, tail, expected) => {
    expect(outcome(() => endOfCentralDirectoryCandidates(tail))).toEqual(expected);
  });
});

describe('zip central directory selection', () => {
  it.each(FAKE_DIRECTORY_SELECTION_CASES)('selects with %s', (_name, parsed, expected) => {
    expect(outcome(() => selectZipDirectory(parsed))).toEqual(expected);
  });
});
