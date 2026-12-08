// T4.4「清除所有資料」（SPEC §4、F6）。LineBridge 新寫。
// 執行中的程式不能刪除整個資料目錄：Electron 自己的快取（userData）也在裡面，執行時檔案是開著的。所以分成兩段：
// 1. 使用者確認後：寫入一次性 token 到請求檔（資料目錄外面），用 app.relaunch 帶 token 參數，再結束程式。
//    結束流程（src/main/index.ts 的 will-quit）先停止 MCP 與 bridge，再關閉 DB。
// 2. 重新啟動時，在建立資料目錄、log、Electron userData 之前呼叫 consumeClearDataRequest：
//    參數的 token 和請求檔相同才刪除資料目錄；請求檔不論結果都刪除（只能用一次）。之後照常啟動，重新做初次匯入。
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AppPaths } from './paths.js';

export const CLEAR_DATA_ARG_PREFIX = '--linebridge-clear-data=';

/** 清除資料的錯誤代碼（`<元件>_<原因>`）。 */
export const DATA_RESET_ERROR_CODES = [
  /** 有清除參數，但沒有請求檔（不刪除）。 */
  'data_reset_request_missing',
  /** 參數的 token 和請求檔不同（不刪除）。 */
  'data_reset_token_mismatch',
  /** 刪除資料目錄失敗（重試後仍失敗）；cause 是下層代碼。 */
  'data_reset_delete_failed',
] as const;
export type DataResetErrorCode = (typeof DATA_RESET_ERROR_CODES)[number];

export type ClearDataOutcome =
  | { kind: 'none' }
  | { kind: 'cleared' }
  | { kind: 'failed'; code: DataResetErrorCode; cause: string | null };

const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Windows 上剛結束的程序可能還沒放開檔案：rmSync 遇到 EBUSY／EPERM 等會重試。 */
const DELETE_RETRY = { maxRetries: 20, retryDelay: 250 } as const;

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

/** 第 2 段：啟動時呼叫。沒有清除參數時什麼都不做。 */
export function consumeClearDataRequest(paths: Pick<AppPaths, 'dataDir' | 'clearRequestFile'>, argv: readonly string[]): ClearDataOutcome {
  const arg = argv.find((value) => value.startsWith(CLEAR_DATA_ARG_PREFIX));
  if (arg === undefined) return { kind: 'none' };
  const token = arg.slice(CLEAR_DATA_ARG_PREFIX.length);
  let stored: string;
  try {
    stored = readFileSync(paths.clearRequestFile, 'utf8').trim();
  } catch {
    return { kind: 'failed', code: 'data_reset_request_missing', cause: null };
  }
  rmSync(paths.clearRequestFile, { force: true });
  if (!TOKEN_PATTERN.test(token) || stored !== token) return { kind: 'failed', code: 'data_reset_token_mismatch', cause: null };
  try {
    rmSync(paths.dataDir, { recursive: true, force: true, ...DELETE_RETRY });
  } catch (error) {
    return { kind: 'failed', code: 'data_reset_delete_failed', cause: errnoCode(error) };
  }
  return { kind: 'cleared' };
}

/** 確認視窗列出的項目名稱（資料目錄底下）。 */
export function clearDataItems(paths: Pick<AppPaths, 'dataDir' | 'database' | 'attachmentsDir' | 'logsDir' | 'settingsFile' | 'electronDir'>): string[] {
  const prefix = paths.dataDir.length + 1;
  return [paths.database, paths.attachmentsDir, paths.logsDir, paths.settingsFile, paths.electronDir].map((value) => value.slice(prefix));
}
