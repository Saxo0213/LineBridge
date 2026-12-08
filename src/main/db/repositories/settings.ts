// F5 settings 表（key → value 文字）：全域設定，例如全域停送開關（F2〈LineBridge 自有表〉、F5〈規則〉）。LineBridge 新寫。
// 只有 IPC（儀表板）會修改；MCP 沒有修改設定的工具。
import type { DatabaseSync } from '../sqlite.js';

export const SETTINGS_KEYS = Object.freeze({
  /** 全域停送開關：'true' 表示打開（所有聊天室都不能送出），'false' 表示關閉。 */
  sendStopped: 'send_stopped',
});

const TRUE_TEXT = 'true';
const FALSE_TEXT = 'false';

export class SettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  private get(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  private set(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  /** 全域停送開關是否打開。沒有記錄時為關閉；記錄的值不是 'false' 時視為打開（無法判斷時寧可停送）。 */
  isSendStopped(): boolean {
    const value = this.get(SETTINGS_KEYS.sendStopped);
    return value !== null && value !== FALSE_TEXT;
  }

  /** 設定全域停送開關（IPC 專用）。 */
  setSendStopped(stopped: boolean): void {
    this.set(SETTINGS_KEYS.sendStopped, stopped ? TRUE_TEXT : FALSE_TEXT);
  }
}
