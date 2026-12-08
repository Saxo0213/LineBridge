// update 模組對外介面（ARCHITECTURE〈模組化介面〉）：T8.3 新版提示（SPEC〈發佈方式〉）。LineBridge 新寫。
// 程式啟動時讀一次發佈資料夾裡的 latest.json；不連網路，不自動下載。

/**
 * 錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。失敗時不顯示提示，組裝點只記代碼。
 * - update_manifest_unreadable：版本檔不存在或讀不到（例如沒有連上發佈資料夾的磁碟）；`cause` 是 errno 代碼（沒有時為 null）。
 * - update_manifest_timeout：讀取超過期限。
 * - update_manifest_too_large：版本檔超過大小上限。
 * - update_manifest_invalid：不是 JSON，或欄位不符合格式（version 三段數字、file 是不含路徑的 .zip 檔名）。
 * - update_current_version_invalid：目前程式的版本號不是三段數字，無法比較。
 */
export const UPDATE_ERROR_CODES = ['update_manifest_unreadable', 'update_manifest_timeout', 'update_manifest_too_large',
  'update_manifest_invalid', 'update_current_version_invalid'] as const;
export type UpdateErrorCode = (typeof UPDATE_ERROR_CODES)[number];

/** 檢查結果：有新版本時帶版本號、zip 檔名與發佈資料夾。 */
export type UpdateCheckResult =
  | { ok: true; state: 'none' }
  | { ok: true; state: 'available'; currentVersion: string; latestVersion: string; file: string; folder: string }
  | { ok: false; code: UpdateErrorCode; cause: string | null };

/** 讀版本檔：回傳最多 `maxBytes + 1` 個位元組的內容（超過上限的判斷由檢查元件做）。讀不到時拋出（帶 errno code）。 */
export type UpdateManifestReader = (path: string, maxBytes: number) => Promise<Buffer>;

export interface UpdateCheckConfig {
  /** 發佈資料夾（SPEC〈發佈方式〉）。 */
  folder: string;
  /** 版本檔名（latest.json）。 */
  manifestName: string;
  /** 目前程式的版本（app.getVersion()）。 */
  currentVersion: string;
  /** 讀取期限（毫秒）。 */
  timeoutMs: number;
  /** 版本檔大小上限（位元組）。 */
  maxBytes: number;
}

export { checkForUpdate, compareVersions, parseUpdateManifest, readManifestFile } from './update-check.js';
