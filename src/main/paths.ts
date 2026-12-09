import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface AppPaths {
  /** %LOCALAPPDATA%\LineBridge */
  dataDir: string;
  /** M12：每個 LINE 帳號一個資料夾，放在這裡底下（accounts\a1、accounts\a2…）。 */
  accountsDir: string;
  /** M12：帳號與資料夾的對照表（accounts\accounts.json）。 */
  accountsFile: string;
  /** 目前帳號資料夾裡的資料庫。 */
  database: string;
  /** 目前帳號資料夾裡的附件。 */
  attachmentsDir: string;
  logsDir: string;
  settingsFile: string;
  /** Electron 自己的快取（userData），也放在資料目錄底下。 */
  electronDir: string;
  /** T4.4「清除所有資料」的請求檔（一次性 token）。放在資料目錄外面，因為整個資料目錄會被刪除。 */
  clearRequestFile: string;
}

/** 0.1.21 以前的資料庫與附件位置（資料目錄最上層），只給 M12 的搬移使用。 */
export const LEGACY_DATA_ITEMS = ['linebridge.db', 'linebridge.db-wal', 'linebridge.db-shm', 'attachments'] as const;

/** 帳號資料夾還沒決定時（第一次啟動、讀對照表之前）使用的資料夾。 */
export const DEFAULT_ACCOUNT_FOLDER = 'a1';

export function resolveAppPaths(localAppData: string | undefined, accountFolder: string = DEFAULT_ACCOUNT_FOLDER): AppPaths {
  if (!localAppData) {
    throw new Error('LOCALAPPDATA is not set');
  }
  const dataDir = join(localAppData, 'LineBridge');
  const accountsDir = join(dataDir, 'accounts');
  const accountDir = join(accountsDir, accountFolder);
  return {
    dataDir,
    accountsDir,
    accountsFile: join(accountsDir, 'accounts.json'),
    database: join(accountDir, 'linebridge.db'),
    attachmentsDir: join(accountDir, 'attachments'),
    logsDir: join(dataDir, 'logs'),
    settingsFile: join(dataDir, 'settings.json'),
    electronDir: join(dataDir, 'electron'),
    clearRequestFile: join(localAppData, 'LineBridge.clear-request'),
  };
}

export function ensureAppDirs(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.accountsDir, paths.logsDir, paths.electronDir]) {
    mkdirSync(dir, { recursive: true });
  }
}

/** 目前帳號資料夾與它的附件資料夾。 */
export function ensureAccountDirs(paths: AppPaths): void {
  mkdirSync(paths.attachmentsDir, { recursive: true });
}
