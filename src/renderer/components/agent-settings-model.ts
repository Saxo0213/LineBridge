// F9「來電與 agent」分頁的純函式：表單 ↔ 設定、確認視窗列出的值。
import { AGENT_EVENT_OPTIONS, AGENT_TOOL_KIND_OPTIONS, type AgentConfigField, type AgentConfigView } from '../../shared/ipc-contract.js';

export interface AgentForm {
  command: string;
  /** 一行一個參數。 */
  argsText: string;
  cwd: string;
  permissionAllow: AgentConfigView['permissionAllow'];
  idleMinutes: string;
  turnTimeoutMinutes: string;
  events: AgentConfigView['events'];
  enabled: boolean;
}

export const EMPTY_AGENT_FORM: AgentForm = { command: '', argsText: '', cwd: '', permissionAllow: [], idleMinutes: '30',
  turnTimeoutMinutes: '10', events: [], enabled: false };

export function formFromConfig(config: AgentConfigView | null): AgentForm {
  if (!config) return EMPTY_AGENT_FORM;
  return { command: config.command, argsText: config.args.join('\n'), cwd: config.cwd, permissionAllow: [...config.permissionAllow],
    idleMinutes: String(config.idleMinutes), turnTimeoutMinutes: String(config.turnTimeoutMinutes), events: [...config.events],
    enabled: config.enabled };
}

/** 表單 → 設定（格式由 main 檢查）。參數去掉每行頭尾的 \r，空行不算；數字欄不是整數時送 NaN 讓 main 回欄位名稱。 */
export function configFromForm(form: AgentForm): AgentConfigView {
  const number = (value: string): number => /^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return {
    command: form.command.trim(),
    args: form.argsText.split('\n').map((line) => line.replace(/\r$/, '')).filter((line) => line.length > 0),
    cwd: form.cwd.trim(),
    permissionAllow: AGENT_TOOL_KIND_OPTIONS.filter((kind) => form.permissionAllow.includes(kind)),
    idleMinutes: number(form.idleMinutes),
    turnTimeoutMinutes: number(form.turnTimeoutMinutes),
    events: AGENT_EVENT_OPTIONS.filter((name) => form.events.includes(name)),
    enabled: form.enabled,
  };
}

/** 確認視窗的值：陣列用「、」連接，空的是「—」；布林值交給呼叫端換成開／關。 */
export function fieldValue(config: AgentConfigView | null, field: AgentConfigField): string | boolean {
  if (!config) return '—';
  const value = config[field];
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.length > 0 ? value.join('、') : '—';
  return String(value) || '—';
}

/** 勾選清單切換一項（保持原本的順序由 configFromForm 處理）。 */
export function toggleItem<T>(items: readonly T[], item: T): T[] {
  return items.includes(item) ? items.filter((value) => value !== item) : [...items, item];
}
