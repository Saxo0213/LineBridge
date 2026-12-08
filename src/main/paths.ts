import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface AppPaths {
  /** %LOCALAPPDATA%\LineBridge */
  dataDir: string;
  database: string;
  attachmentsDir: string;
  logsDir: string;
  settingsFile: string;
  /** Electron 自己的快取（userData），也放在資料目錄底下。 */
  electronDir: string;
  /** T4.4「清除所有資料」的請求檔（一次性 token）。放在資料目錄外面，因為整個資料目錄會被刪除。 */
  clearRequestFile: string;
}

export function resolveAppPaths(localAppData: string | undefined): AppPaths {
  if (!localAppData) {
    throw new Error('LOCALAPPDATA is not set');
  }
  const dataDir = join(localAppData, 'LineBridge');
  return {
    dataDir,
    database: join(dataDir, 'linebridge.db'),
    attachmentsDir: join(dataDir, 'attachments'),
    logsDir: join(dataDir, 'logs'),
    settingsFile: join(dataDir, 'settings.json'),
    electronDir: join(dataDir, 'electron'),
    clearRequestFile: join(localAppData, 'LineBridge.clear-request'),
  };
}

export function ensureAppDirs(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.attachmentsDir, paths.logsDir, paths.electronDir]) {
    mkdirSync(dir, { recursive: true });
  }
}
