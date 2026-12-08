// T8.3 新版提示：版本檔的讀取與比較（注入假的檔案系統）、IPC handler（注入假的狀態與開啟結果）。只斷言輸入輸出。
import { describe, expect, it } from 'vitest';
import { checkForUpdate, compareVersions, type UpdateManifestReader } from '../../src/main/update/index.ts';
import { createUpdateIpcHandlers } from '../../src/main/ipc/index.ts';
import type { UpdateStatus } from '../../src/shared/ipc-contract.ts';
import { fakeCodedError } from '../fixtures/errors.ts';
import { EXPECTED_BAD_CURRENT_RESULT, EXPECTED_INVALID_RESULT, EXPECTED_IPC_AVAILABLE, EXPECTED_IPC_NONE, EXPECTED_IPC_OPEN_FAILED,
  EXPECTED_IPC_OPEN_FAILED_ERRNO, EXPECTED_IPC_OPEN_OK, EXPECTED_IPC_OPEN_UNAVAILABLE, EXPECTED_NEWER_RESULT, EXPECTED_NONE_RESULT,
  EXPECTED_TOO_LARGE_RESULT, EXPECTED_UNREADABLE_NO_ERRNO_RESULT, EXPECTED_UNREADABLE_RESULT, FAKE_AVAILABLE_STATUS,
  FAKE_BAD_CURRENT_VERSION, FAKE_INVALID_MANIFESTS, FAKE_NEWER_MANIFEST, FAKE_NEWER_MANIFESTS, FAKE_NONE_STATUS, FAKE_NOT_NEWER_MANIFESTS,
  FAKE_OPEN_ERRNO, FAKE_OPEN_FAILURE_MESSAGE, FAKE_OPEN_SUCCESS, FAKE_OTHER_FOLDER_CONFIG, FAKE_TOO_LARGE_MANIFEST, FAKE_UNREADABLE_ERRNO, FAKE_UPDATE_CONFIG,
  FAKE_UPDATE_MANIFEST_PATH, FAKE_VERSION_COMPARISONS, FAKE_OTHER_VALID_FILES, expectedNewerWithFile,
  fakeManifestWithFile } from '../fixtures/update.ts';

/** 假的檔案系統：只有 FAKE_UPDATE_MANIFEST_PATH 這個檔案；照 readManifestFile 的約定最多回 maxBytes + 1 個位元組。 */
function fakeFiles(content: string): UpdateManifestReader {
  return (path, maxBytes) => path === FAKE_UPDATE_MANIFEST_PATH
    ? Promise.resolve(Buffer.from(content, 'utf8').subarray(0, maxBytes + 1))
    : Promise.reject(fakeCodedError(FAKE_UNREADABLE_ERRNO));
}

describe('checkForUpdate', () => {
  it('reports a newer version from the manifest in the release folder', async () => {
    for (const manifest of FAKE_NEWER_MANIFESTS) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeFiles(manifest))).toEqual(EXPECTED_NEWER_RESULT);
    }
  });

  it('accepts other valid Windows zip file names', async () => {
    for (const file of FAKE_OTHER_VALID_FILES) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeFiles(fakeManifestWithFile(file)))).toEqual(expectedNewerWithFile(file));
    }
  });

  it('reports none when the manifest version is the same or older', async () => {
    for (const manifest of FAKE_NOT_NEWER_MANIFESTS) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeFiles(manifest))).toEqual(EXPECTED_NONE_RESULT);
    }
  });

  it('rejects a manifest with a bad format', async () => {
    for (const manifest of FAKE_INVALID_MANIFESTS) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeFiles(manifest))).toEqual(EXPECTED_INVALID_RESULT);
    }
  });

  it('rejects a manifest over the size limit', async () => {
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeFiles(FAKE_TOO_LARGE_MANIFEST))).toEqual(EXPECTED_TOO_LARGE_RESULT);
  });

  it('keeps the errno code when the manifest cannot be read', async () => {
    expect(await checkForUpdate(FAKE_OTHER_FOLDER_CONFIG, fakeFiles(FAKE_NEWER_MANIFEST))).toEqual(EXPECTED_UNREADABLE_RESULT);
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, () => Promise.reject(fakeCodedError()))).toEqual(EXPECTED_UNREADABLE_NO_ERRNO_RESULT);
  });

  it('rejects a current version that cannot be compared', async () => {
    expect(await checkForUpdate({ ...FAKE_UPDATE_CONFIG, currentVersion: FAKE_BAD_CURRENT_VERSION }, fakeFiles(FAKE_NEWER_MANIFEST)))
      .toEqual(EXPECTED_BAD_CURRENT_RESULT);
  });
});

describe('compareVersions', () => {
  it('compares three-part numeric versions', () => {
    for (const { a, b, expected } of FAKE_VERSION_COMPARISONS) expect(compareVersions(a, b)).toEqual(expected);
  });
});

describe('update IPC', () => {
  const handlers = (status: UpdateStatus, openFolder: () => Promise<string>) =>
    createUpdateIpcHandlers({ getStatus: () => Promise.resolve(status), openFolder });

  it('returns the check result', async () => {
    expect(await handlers(FAKE_AVAILABLE_STATUS, () => Promise.resolve(FAKE_OPEN_SUCCESS)).getStatus()).toEqual(EXPECTED_IPC_AVAILABLE);
    expect(await handlers(FAKE_NONE_STATUS, () => Promise.resolve(FAKE_OPEN_SUCCESS)).getStatus()).toEqual(EXPECTED_IPC_NONE);
  });

  it('opens the release folder only when a newer version is available', async () => {
    expect(await handlers(FAKE_AVAILABLE_STATUS, () => Promise.resolve(FAKE_OPEN_SUCCESS)).openDownload()).toEqual(EXPECTED_IPC_OPEN_OK);
    expect(await handlers(FAKE_NONE_STATUS, () => Promise.resolve(FAKE_OPEN_SUCCESS)).openDownload()).toEqual(EXPECTED_IPC_OPEN_UNAVAILABLE);
  });

  it('reports a code without free text, and keeps the errno code', async () => {
    expect(await handlers(FAKE_AVAILABLE_STATUS, () => Promise.resolve(FAKE_OPEN_FAILURE_MESSAGE)).openDownload())
      .toEqual(EXPECTED_IPC_OPEN_FAILED);
    expect(await handlers(FAKE_AVAILABLE_STATUS, () => Promise.reject(fakeCodedError(FAKE_OPEN_ERRNO))).openDownload())
      .toEqual(EXPECTED_IPC_OPEN_FAILED_ERRNO);
    expect(await handlers(FAKE_AVAILABLE_STATUS, () => Promise.reject(fakeCodedError())).openDownload()).toEqual(EXPECTED_IPC_OPEN_FAILED);
  });
});
