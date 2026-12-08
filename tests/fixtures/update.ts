// T8.3 新版提示的假資料：假的發佈資料夾、版本檔內容與預期結果。不含任何真實路徑以外的使用者資料。
import type { UpdateCheckConfig, UpdateCheckResult } from '../../src/main/update/index.ts';
import type { UpdateStatus } from '../../src/shared/ipc-contract.ts';

export const FAKE_UPDATE_FOLDER = 'C:\\FakeRelease\\LineBridge-S';
export const FAKE_UPDATE_MANIFEST_PATH = 'C:\\FakeRelease\\LineBridge-S\\latest.json';

export const FAKE_UPDATE_CONFIG: UpdateCheckConfig = {
  folder: FAKE_UPDATE_FOLDER,
  manifestName: 'latest.json',
  currentVersion: '0.1.0',
  timeoutMs: 50,
  maxBytes: 256,
};

export const FAKE_NEWER_MANIFEST = '{"version":"0.2.0","file":"LineBridge-0.2.0-win.zip"}';
/** 比目前版本新的版本檔（含 UTF-8 BOM 的寫法也接受）。 */
export const FAKE_NEWER_MANIFESTS: readonly string[] = [
  FAKE_NEWER_MANIFEST,
  '\ufeff{ "file": "LineBridge-0.2.0-win.zip", "version": "0.2.0" }\n',
];
export const EXPECTED_NEWER_RESULT: UpdateCheckResult = {
  ok: true, state: 'available', currentVersion: '0.1.0', latestVersion: '0.2.0', file: 'LineBridge-0.2.0-win.zip',
  folder: FAKE_UPDATE_FOLDER,
};

/** 版本相同或比較舊：不提示。 */
export const FAKE_NOT_NEWER_MANIFESTS: readonly string[] = [
  '{"version":"0.1.0","file":"LineBridge-0.1.0-win.zip"}',
  '{"version":"0.0.9","file":"LineBridge-0.0.9-win.zip"}',
];
export const EXPECTED_NONE_RESULT: UpdateCheckResult = { ok: true, state: 'none' };

/** 格式錯誤的版本檔：不是 JSON、陣列、缺欄位、多欄位、版本格式不符、檔名含路徑或不是 zip。 */
export const FAKE_INVALID_MANIFESTS: readonly string[] = [
  'not json',
  '["0.2.0"]',
  '{"version":"0.2.0"}',
  '{"version":"0.2.0","file":"LineBridge-0.2.0-win.zip","url":"https://example.invalid/"}',
  '{"version":"0.2","file":"LineBridge-0.2-win.zip"}',
  '{"version":"v0.2.0","file":"LineBridge-0.2.0-win.zip"}',
  '{"version":"0.02.0","file":"LineBridge-0.2.0-win.zip"}',
  '{"version":"0.2.0-beta","file":"LineBridge-0.2.0-win.zip"}',
  '{"version":"0.2.0","file":"..\\\\LineBridge-0.2.0-win.zip"}',
  '{"version":"0.2.0","file":"sub/LineBridge-0.2.0-win.zip"}',
  '{"version":"0.2.0","file":"LineBridge-0.2.0-win.exe"}',
  '{"version":"0.2.0","file":".zip"}',
  '{"version":"0.2.0","file":"C:LineBridge.zip"}',
  '{"version":"0.2.0","file":"Line?Bridge.zip"}',
  '{"version":"0.2.0","file":"CON.zip"}',
  '{"version":"0.2.0","file":"NUL .zip"}',
  '{"version":"0.2.0","file":"aux.tar.zip"}',
  '{"version":"0.2.0","file":"COM¹.zip"}',
  '{"version":"0.2.0","file":"LPT².zip"}',
  '{"version":"0.2.0","file":"COM0.zip"}',
  '{"version":"0.2.0","file":"CONIN$.zip"}',
  '{"version":"0.2.0","file":"Line\\u0001Bridge.zip"}',
  '{"version":2,"file":"LineBridge-0.2.0-win.zip"}',
];
/** 其他合法的 zip 檔名（空白、中文、大寫副檔名、點開頭）：比目前版本新時回 available，file 原樣保留。 */
export const FAKE_OTHER_VALID_FILES: readonly string[] = ['LineBridge 0.2.0.zip', '新版.zip', 'LineBridge-0.2.0-win.ZIP', '.hidden.zip', 'CONSOLE.zip',
  'COM10.zip'];
export const fakeManifestWithFile = (file: string): string => JSON.stringify({ version: '0.2.0', file });
export const expectedNewerWithFile = (file: string): UpdateCheckResult => ({ ...EXPECTED_NEWER_RESULT, file } as UpdateCheckResult);

export const EXPECTED_INVALID_RESULT: UpdateCheckResult = { ok: false, code: 'update_manifest_invalid', cause: null };

/** 超過大小上限（FAKE_UPDATE_CONFIG.maxBytes）的版本檔。 */
export const FAKE_TOO_LARGE_MANIFEST = `{"version":"0.2.0","file":"LineBridge-0.2.0-win.zip","pad":"${'x'.repeat(300)}"}`;
export const EXPECTED_TOO_LARGE_RESULT: UpdateCheckResult = { ok: false, code: 'update_manifest_too_large', cause: null };

/** 讀不到版本檔時的假 errno 與預期結果。 */
export const FAKE_UNREADABLE_ERRNO = 'ENOENT';
export const EXPECTED_UNREADABLE_RESULT: UpdateCheckResult = { ok: false, code: 'update_manifest_unreadable', cause: 'ENOENT' };
export const EXPECTED_UNREADABLE_NO_ERRNO_RESULT: UpdateCheckResult = { ok: false, code: 'update_manifest_unreadable', cause: null };
/** 目前程式版本格式不符。 */
export const FAKE_BAD_CURRENT_VERSION = '0.1.0-dev';
export const EXPECTED_BAD_CURRENT_RESULT: UpdateCheckResult = { ok: false, code: 'update_current_version_invalid', cause: null };

/** compareVersions 的輸入與預期。 */
export const FAKE_VERSION_COMPARISONS: readonly { a: string; b: string; expected: -1 | 0 | 1 | null }[] = [
  { a: '0.2.0', b: '0.1.0', expected: 1 },
  { a: '0.1.10', b: '0.1.9', expected: 1 },
  { a: '1.0.0', b: '0.99.99', expected: 1 },
  { a: '0.1.0', b: '0.1.0', expected: 0 },
  { a: '0.1.0', b: '0.2.0', expected: -1 },
  { a: '0.1', b: '0.1.0', expected: null },
  { a: '0.1.0', b: 'x', expected: null },
];

/** IPC 的假狀態與預期回應。 */
export const FAKE_AVAILABLE_STATUS: UpdateStatus = {
  state: 'available', currentVersion: '0.1.0', latestVersion: '0.2.0', file: 'LineBridge-0.2.0-win.zip',
};
export const FAKE_NONE_STATUS: UpdateStatus = { state: 'none' };
export const EXPECTED_IPC_AVAILABLE = { ok: true, value: FAKE_AVAILABLE_STATUS } as const;
export const EXPECTED_IPC_NONE = { ok: true, value: FAKE_NONE_STATUS } as const;
export const EXPECTED_IPC_OPEN_OK = { ok: true, value: null } as const;
export const EXPECTED_IPC_OPEN_UNAVAILABLE = { ok: false, code: 'dashboard_update_unavailable', cause: null } as const;
export const EXPECTED_IPC_OPEN_FAILED = { ok: false, code: 'dashboard_open_folder_failed', cause: null } as const;
/** openFolder 拋出帶 errno 的例外時，保留 errno。 */
export const FAKE_OPEN_ERRNO = 'EACCES';
export const EXPECTED_IPC_OPEN_FAILED_ERRNO = { ok: false, code: 'dashboard_open_folder_failed', cause: 'EACCES' } as const;
/** 假的檔案系統裡只有 FAKE_UPDATE_MANIFEST_PATH；其他路徑讀不到（ENOENT）。 */
export const FAKE_OTHER_FOLDER_CONFIG: UpdateCheckConfig = { ...FAKE_UPDATE_CONFIG, folder: 'C:\\FakeRelease\\Other' };
/** shell.openPath 失敗時回的自由文字（不外傳）。 */
export const FAKE_OPEN_FAILURE_MESSAGE = 'Fake free text error';
/** shell.openPath 成功時回空字串。 */
export const FAKE_OPEN_SUCCESS = '';
