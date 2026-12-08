// T8.3 新版提示：版本檔的讀取與比較（注入假的讀檔函式）、IPC handler（注入假的狀態與開啟動作）。只斷言輸入輸出。
import { describe, expect, it } from 'vitest';
import { checkForUpdate, compareVersions, type UpdateManifestReader } from '../../src/main/update/index.ts';
import { createUpdateIpcHandlers } from '../../src/main/ipc/index.ts';
import type { DashboardIpcErrorCode, UpdateStatus } from '../../src/shared/ipc-contract.ts';
import { fakeCodedError } from '../fixtures/errors.ts';
import { EXPECTED_BAD_CURRENT_RESULT, EXPECTED_INVALID_RESULT, EXPECTED_IPC_AVAILABLE, EXPECTED_IPC_NONE, EXPECTED_IPC_OPEN_FAILED,
  EXPECTED_IPC_OPEN_OK, EXPECTED_IPC_OPEN_UNAVAILABLE, EXPECTED_NEWER_RESULT, EXPECTED_NONE_RESULT, EXPECTED_TIMEOUT_RESULT,
  EXPECTED_TOO_LARGE_RESULT, EXPECTED_UNREADABLE_NO_ERRNO_RESULT, EXPECTED_UNREADABLE_RESULT, FAKE_AVAILABLE_STATUS,
  FAKE_BAD_CURRENT_VERSION, FAKE_INVALID_MANIFESTS, FAKE_NEWER_MANIFEST, FAKE_NEWER_MANIFESTS, FAKE_NONE_STATUS, FAKE_NOT_NEWER_MANIFESTS,
  FAKE_OPEN_FAILURE_MESSAGE, FAKE_TOO_LARGE_MANIFEST, FAKE_UNREADABLE_ERRNO, FAKE_UPDATE_CONFIG,
  FAKE_UPDATE_MANIFEST_PATH, FAKE_VERSION_COMPARISONS } from '../fixtures/update.ts';

/** 假的讀檔：記下讀的路徑與上限，照 readManifestFile 的約定最多回 maxBytes + 1 個位元組。 */
function fakeReader(content: string, calls: { path: string; maxBytes: number }[] = []): UpdateManifestReader {
  return (path, maxBytes) => {
    calls.push({ path, maxBytes });
    return Promise.resolve(Buffer.from(content, 'utf8').subarray(0, maxBytes + 1));
  };
}

describe('checkForUpdate', () => {
  it('reports a newer version from the manifest in the release folder', async () => {
    for (const manifest of FAKE_NEWER_MANIFESTS) {
      const calls: { path: string; maxBytes: number }[] = [];
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeReader(manifest, calls))).toEqual(EXPECTED_NEWER_RESULT);
      expect(calls).toEqual([{ path: FAKE_UPDATE_MANIFEST_PATH, maxBytes: FAKE_UPDATE_CONFIG.maxBytes }]);
    }
  });

  it('reports none when the manifest version is the same or older', async () => {
    for (const manifest of FAKE_NOT_NEWER_MANIFESTS) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeReader(manifest))).toEqual(EXPECTED_NONE_RESULT);
    }
  });

  it('rejects a manifest with a bad format', async () => {
    for (const manifest of FAKE_INVALID_MANIFESTS) {
      expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeReader(manifest))).toEqual(EXPECTED_INVALID_RESULT);
    }
  });

  it('rejects a manifest over the size limit', async () => {
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, fakeReader(FAKE_TOO_LARGE_MANIFEST))).toEqual(EXPECTED_TOO_LARGE_RESULT);
  });

  it('keeps the errno code when the manifest cannot be read', async () => {
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, () => Promise.reject(fakeCodedError(FAKE_UNREADABLE_ERRNO))))
      .toEqual(EXPECTED_UNREADABLE_RESULT);
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, () => Promise.reject(fakeCodedError()))).toEqual(EXPECTED_UNREADABLE_NO_ERRNO_RESULT);
  });

  it('stops waiting after the timeout', async () => {
    expect(await checkForUpdate(FAKE_UPDATE_CONFIG, () => new Promise<Buffer>(() => undefined))).toEqual(EXPECTED_TIMEOUT_RESULT);
  });

  it('does not read the manifest when the current version cannot be compared', async () => {
    const calls: { path: string; maxBytes: number }[] = [];
    expect(await checkForUpdate({ ...FAKE_UPDATE_CONFIG, currentVersion: FAKE_BAD_CURRENT_VERSION }, fakeReader(FAKE_NEWER_MANIFEST, calls)))
      .toEqual(EXPECTED_BAD_CURRENT_RESULT);
    expect(calls).toEqual([]);
  });
});

describe('compareVersions', () => {
  it('compares three-part numeric versions', () => {
    for (const { a, b, expected } of FAKE_VERSION_COMPARISONS) expect(compareVersions(a, b)).toEqual(expected);
  });
});

describe('update IPC', () => {
  function fakeHandlers(status: UpdateStatus, openResult: Promise<string>) {
    const opened: number[] = [];
    const errors: DashboardIpcErrorCode[] = [];
    const handlers = createUpdateIpcHandlers({
      getStatus: () => Promise.resolve(status),
      openFolder: () => { opened.push(1); return openResult; },
    }, { onError: (code) => { errors.push(code); } });
    return { handlers, opened, errors };
  }

  it('returns the check result', async () => {
    expect(await fakeHandlers(FAKE_AVAILABLE_STATUS, Promise.resolve('')).handlers.getStatus()).toEqual(EXPECTED_IPC_AVAILABLE);
    expect(await fakeHandlers(FAKE_NONE_STATUS, Promise.resolve('')).handlers.getStatus()).toEqual(EXPECTED_IPC_NONE);
  });

  it('opens the release folder only when a newer version is available', async () => {
    const available = fakeHandlers(FAKE_AVAILABLE_STATUS, Promise.resolve(''));
    expect(await available.handlers.openDownload()).toEqual(EXPECTED_IPC_OPEN_OK);
    expect(available.opened).toEqual([1]);
    const none = fakeHandlers(FAKE_NONE_STATUS, Promise.resolve(''));
    expect(await none.handlers.openDownload()).toEqual(EXPECTED_IPC_OPEN_UNAVAILABLE);
    expect(none.opened).toEqual([]);
    expect(none.errors).toEqual(['dashboard_update_unavailable']);
  });

  it('reports only a code when the folder cannot be opened', async () => {
    const failing = fakeHandlers(FAKE_AVAILABLE_STATUS, Promise.resolve(FAKE_OPEN_FAILURE_MESSAGE));
    expect(await failing.handlers.openDownload()).toEqual(EXPECTED_IPC_OPEN_FAILED);
    const throwing = fakeHandlers(FAKE_AVAILABLE_STATUS, Promise.reject(fakeCodedError()));
    expect(await throwing.handlers.openDownload()).toEqual(EXPECTED_IPC_OPEN_FAILED);
    expect([...failing.errors, ...throwing.errors]).toEqual(['dashboard_open_folder_failed', 'dashboard_open_folder_failed']);
  });
});
