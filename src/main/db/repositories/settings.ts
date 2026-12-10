// F5 settings 表（key → value 文字）：全域設定，例如全域停送開關（F2〈LineBridge 自有表〉、F5〈規則〉）。LineBridge 新寫。
// 只有 IPC（儀表板）會修改；MCP 沒有修改設定的工具。
import type { DatabaseSync } from '../sqlite.js';
import { isPermissionLevel, type PermissionLevel } from './permissions.js';

export const SETTINGS_KEYS = Object.freeze({
  /** 全域停送開關：'true' 表示打開（所有聊天室都不能送出），'false' 表示關閉。 */
  sendStopped: 'send_stopped',
  /** 預設權限等級（F5〈權限等級〉）：沒有個別設定的聊天室用這個等級。 */
  defaultPermissionLevel: 'default_permission_level',
  /** F9 agent 設定（JSON 文字；格式由 agent/agent-config.ts 檢查）。 */
  agentConfig: 'agent_config',
  /** F9 媒體裝置 A（錄音）的裝置 id。 */
  callCaptureDevice: 'call_capture_device',
  /** F9 接聽權限預設值：'true' 可接聽；沒有記錄或其他值都是不可接聽。 */
  defaultCallAnswer: 'default_call_answer',
});

/** 沒有設定過預設權限時的等級（F5〈權限等級〉）。 */
export const INITIAL_DEFAULT_PERMISSION_LEVEL: PermissionLevel = 'read';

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

  /** 預設權限等級。沒有記錄時是 read；記錄的值不是合法等級時視為 hidden（無法判斷時寧可不給看）。 */
  getDefaultPermissionLevel(): PermissionLevel {
    const value = this.get(SETTINGS_KEYS.defaultPermissionLevel);
    if (value === null) return INITIAL_DEFAULT_PERMISSION_LEVEL;
    return isPermissionLevel(value) ? value : 'hidden';
  }

  /** 設定預設權限等級（IPC 專用）。等級不合法時拋出。 */
  setDefaultPermissionLevel(level: PermissionLevel): void {
    if (!isPermissionLevel(level)) throw new Error('permission_invalid_level');
    this.set(SETTINGS_KEYS.defaultPermissionLevel, level);
  }

  /** F9 接聽權限預設值。只有記錄是 'true' 時可接聽（無法判斷時寧可不接）。 */
  getDefaultCallAnswer(): boolean {
    return this.get(SETTINGS_KEYS.defaultCallAnswer) === TRUE_TEXT;
  }

  /** 設定接聽權限預設值（IPC 專用）。 */
  setDefaultCallAnswer(on: boolean): void {
    this.set(SETTINGS_KEYS.defaultCallAnswer, on ? TRUE_TEXT : FALSE_TEXT);
  }

  /** F9：存起來的文字（agent 設定 JSON、裝置 id）；沒有時回 null。檢查格式是呼叫端的事。 */
  getText(key: typeof SETTINGS_KEYS.agentConfig | typeof SETTINGS_KEYS.callCaptureDevice): string | null {
    return this.get(key);
  }

  /** F9：寫入文字（IPC 專用）。 */
  setText(key: typeof SETTINGS_KEYS.agentConfig | typeof SETTINGS_KEYS.callCaptureDevice, value: string): void {
    this.set(key, value);
  }
}
