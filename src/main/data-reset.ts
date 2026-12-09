// T4.4「清除所有資料」（SPEC §4、F6）。LineBridge 新寫。
// 執行中的程式不能刪除整個資料目錄：Electron 自己的快取（userData）也在裡面，執行時檔案是開著的。所以分成兩段：
// 1. 使用者確認後：寫入一次性 token 到請求檔（資料目錄外面），用 app.relaunch 帶 token 參數，再結束程式。
//    結束流程（src/main/index.ts 的 will-quit）先停止 MCP 與 bridge，再關閉 DB。
// 2. 重新啟動時：先取得單一執行個體鎖（審查第 1 輪 P1：其他程序不會同時開啟資料目錄），
//    再呼叫 consumeClearDataRequest，參數的 token 和請求檔相同才刪除資料目錄的內容。請求檔不論結果都先刪除（只能用一次）。
//    單一執行個體鎖的鎖檔（userData 的 lockfile）由這個程序開著，不能刪除，所以保留；其他全部刪除。之後照常啟動，重新做初次匯入。
// 這裡不拋例外：所有失敗都回代碼與下層 cause（審查第 1 輪 P2；第 2 輪 P2：request_missing 也保留 ENOENT）。
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppPaths } from './paths.js';

export const CLEAR_DATA_ARG_PREFIX = '--linebridge-clear-data=';
/** Chromium 單一執行個體鎖在 userData 底下的鎖檔（ProcessSingleton 的 kLockFileName）。 */
export const ELECTRON_LOCK_FILE = 'lockfile';

/** 清除資料的錯誤代碼（`<元件>_<原因>`）。 */
export const DATA_RESET_ERROR_CODES = [
  /** 有清除參數，但沒有請求檔（不刪除）；cause 是 ENOENT。 */
  'data_reset_request_missing',
  /** 請求檔存在但讀不到（不刪除）；cause 是下層代碼。 */
  'data_reset_request_unreadable',
  /** 刪除請求檔失敗（不刪除資料，避免 token 被重複使用）；cause 是下層代碼。 */
  'data_reset_request_consume_failed',
  /** 參數的 token 和請求檔不同（不刪除）。 */
  'data_reset_token_mismatch',
  /** 刪除資料目錄失敗（重試後仍失敗；可能只刪除了一部分）；cause 是下層代碼。 */
  'data_reset_delete_failed',
] as const;
export type DataResetErrorCode = (typeof DATA_RESET_ERROR_CODES)[number];

export type ClearDataOutcome =
  | { kind: 'none' }
  | { kind: 'cleared' }
  | { kind: 'failed'; code: DataResetErrorCode; cause: string | null };

const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Windows 上剛結束的程序可能還沒放開檔案：rmSync 遇到 EBUSY／EPERM 等會重試。 */
const DELETE_OPTIONS = { recursive: true, force: true, maxRetries: 20, retryDelay: 250 } as const;

function errnoCode(error: unknown): string | null {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : null;
}

/** 純函式：重新啟動用的參數（去掉舊的清除參數，加上這次的）。 */
export function clearDataRelaunchArgs(argv: readonly string[], token: string): string[] {
  return [...argv.filter((arg) => !arg.startsWith(CLEAR_DATA_ARG_PREFIX)), `${CLEAR_DATA_ARG_PREFIX}${token}`];
}

/** 第 1 段：寫入請求檔，回傳 token。 */
export function writeClearDataRequest(paths: Pick<AppPaths, 'clearRequestFile'>): string {
  const token = randomUUID();
  writeFileSync(paths.clearRequestFile, token, 'utf8');
  return token;
}

/** 資料夾裡的項目；資料夾不存在時是空陣列。 */
function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return [];
    throw error;
  }
}

/** 刪除資料目錄的內容；Electron userData 只保留單一執行個體的鎖檔。 */
function deleteDataDir(paths: Pick<AppPaths, 'dataDir' | 'electronDir'>): void {
  for (const name of entriesOf(paths.dataDir)) {
    const full = join(paths.dataDir, name);
    if (full !== paths.electronDir) rmSync(full, DELETE_OPTIONS);
  }
  for (const name of entriesOf(paths.electronDir)) {
    if (name !== ELECTRON_LOCK_FILE) rmSync(join(paths.electronDir, name), DELETE_OPTIONS);
  }
}

/** 第 2 段：取得單一執行個體鎖之後呼叫。沒有清除參數時什麼都不做。 */
export function consumeClearDataRequest(paths: Pick<AppPaths, 'dataDir' | 'electronDir' | 'clearRequestFile'>,
  argv: readonly string[]): ClearDataOutcome {
  const arg = argv.find((value) => value.startsWith(CLEAR_DATA_ARG_PREFIX));
  if (arg === undefined) return { kind: 'none' };
  const token = arg.slice(CLEAR_DATA_ARG_PREFIX.length);
  let stored: string;
  try {
    stored = readFileSync(paths.clearRequestFile, 'utf8').trim();
  } catch (error) {
    const cause = errnoCode(error);
    return { kind: 'failed', code: cause === 'ENOENT' ? 'data_reset_request_missing' : 'data_reset_request_unreadable', cause };
  }
  try {
    rmSync(paths.clearRequestFile, { force: true });
  } catch (error) {
    return { kind: 'failed', code: 'data_reset_request_consume_failed', cause: errnoCode(error) };
  }
  if (!TOKEN_PATTERN.test(token) || stored !== token) return { kind: 'failed', code: 'data_reset_token_mismatch', cause: null };
  try {
    deleteDataDir(paths);
  } catch (error) {
    return { kind: 'failed', code: 'data_reset_delete_failed', cause: errnoCode(error) };
  }
  return { kind: 'cleared' };
}

/** 確認視窗列出的項目名稱（資料目錄底下）。 */
export function clearDataItems(paths: Pick<AppPaths, 'dataDir' | 'accountsDir' | 'logsDir' | 'settingsFile' | 'electronDir'>): string[] {
  const prefix = paths.dataDir.length + 1;
  // M12：資料庫與附件都在 accounts\ 底下（每個 LINE 帳號一個資料夾）。
  return [paths.accountsDir, paths.logsDir, paths.settingsFile, paths.electronDir].map((value) => value.slice(prefix));
}
