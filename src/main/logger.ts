import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

/**
 * 只記錄狀態、計數、錯誤碼這類資料。
 * 不得傳入聊天內容、聯絡人名稱或附件路徑。
 */
export type LogFields = Record<string, string | number | boolean | null>;

export interface Logger {
  info(scope: string, message: string, fields?: LogFields): void;
  warn(scope: string, message: string, fields?: LogFields): void;
  error(scope: string, message: string, fields?: LogFields): void;
}

function logFileName(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `linebridge-${y}-${m}-${d}.log`;
}

export function createLogger(logsDir: string): Logger {
  const write = (level: LogLevel, scope: string, message: string, fields?: LogFields): void => {
    const now = new Date();
    const line = JSON.stringify({ time: now.toISOString(), level, scope, message, ...fields });
    try {
      // 依日期換檔：每天一個檔案。
      appendFileSync(join(logsDir, logFileName(now)), `${line}\n`, 'utf8');
    } catch {
      // 寫 log 失敗時不影響主流程。
    }
  };
  return {
    info: (scope, message, fields) => write('info', scope, message, fields),
    warn: (scope, message, fields) => write('warn', scope, message, fields),
    error: (scope, message, fields) => write('error', scope, message, fields),
  };
}
