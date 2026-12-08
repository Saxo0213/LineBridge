// T8.5 發佈包內容規則：給定 zip 與 app.asar 的檔案清單（假清單），斷言檢查結果；給定假 asar 檔頭，斷言解析出的檔案清單。
import { describe, expect, it } from 'vitest';
import { asarHeaderSize, checkPackage, listAsarHeader } from '../../scripts/package-rules.ts';
import {
  BACKSLASH_ZIP_ENTRIES, BAD_ASAR_HEADERS, EXPECTED_ASAR_FILES, EXPECTED_ASAR_INVALID, EXPECTED_FORBIDDEN_RESULT, EXPECTED_GOOD_RESULT,
  EXPECTED_MISSING_RESULT, EXPECTED_UNEXPECTED_RESULT, FAKE_ASAR_TREE, FORBIDDEN_ASAR_EXTRA, FORBIDDEN_ZIP_EXTRA, GOOD_ASAR_ENTRIES,
  GOOD_ZIP_ENTRIES, MISSING_ASAR_ENTRIES, MISSING_ZIP_ENTRIES, UNEXPECTED_ASAR_EXTRA, UNEXPECTED_ZIP_EXTRA, expectedAsarHeaderSize,
  fakeAsarHeader,
} from '../fixtures/package.ts';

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
});

describe('app.asar header', () => {
  it('reads the header size and lists the files', () => {
    const header = fakeAsarHeader(FAKE_ASAR_TREE);
    expect(asarHeaderSize(header.subarray(0, 8))).toBe(expectedAsarHeaderSize(header));
    expect(listAsarHeader(header)).toEqual(EXPECTED_ASAR_FILES);
  });

  it.each(BAD_ASAR_HEADERS)('rejects %s', (_name, header) => {
    expect(() => listAsarHeader(header)).toThrow(EXPECTED_ASAR_INVALID);
  });
});
