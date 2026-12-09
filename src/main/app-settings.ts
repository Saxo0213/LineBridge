import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isLocale, type Locale } from '../shared/i18n/index.js';

/** settings.json 只存非敏感設定。 */
export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppSettings {
  window: WindowBounds | null;
  mcpPort: number;
  /** null 表示還沒決定，第一次啟動時依 Windows UI 語言決定（F7）。 */
  locale: Locale | null;
}

/**
 * 〔補強〕（0.1.14，2026-12-09）：原本照 LINEJS 用 38471，但開發電腦上 LINEJS 也聽 38471，LineBridge 每次都退到隨機 port，
 * 重啟後 port 會變。改成 LineBridge 自己的固定 port。
 */
export const DEFAULT_MCP_PORT = 38571;
/** 0.1.13 以前的預設值。settings.json 存的是它，代表使用者沒改過 port，改讀成新的預設值。 */
export const LEGACY_DEFAULT_MCP_PORT = 38471;

export function defaultSettings(): AppSettings {
  return { window: null, mcpPort: DEFAULT_MCP_PORT, locale: null };
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function parseWindow(value: unknown): WindowBounds | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const { x, y, width, height } = v;
  if (isInt(x) && isInt(y) && isInt(width) && isInt(height) && width > 0 && height > 0) {
    return { x, y, width, height };
  }
  return null;
}

/** 視窗至少有 100x50 像素落在某個螢幕的工作區內，才算看得到。 */
export function isBoundsVisible(bounds: WindowBounds, workAreas: readonly WindowBounds[]): boolean {
  return workAreas.some((area) => {
    const w = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const h = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return w >= 100 && h >= 50;
  });
}

/** 主視窗的最小寬度（F6〈形式〉）。 */
export const MIN_WINDOW_WIDTH = 800;
/** 沒有可用的記錄時，主視窗的大小。 */
export const DEFAULT_WINDOW_SIZE = { width: 1100, height: 720 } as const;

export interface OpeningBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

/**
 * 主視窗開啟時的位置與大小。記錄的位置不在任何螢幕的工作區內（例如拔掉外接螢幕）時，改用預設位置與大小；
 * 記錄的寬度小於最小寬度時，以最小寬度開啟（F6〈形式〉）。
 */
export function openingBounds(saved: WindowBounds | null, workAreas: readonly WindowBounds[]): OpeningBounds {
  if (!saved || !isBoundsVisible(saved, workAreas)) return { ...DEFAULT_WINDOW_SIZE };
  return { x: saved.x, y: saved.y, width: Math.max(MIN_WINDOW_WIDTH, saved.width), height: saved.height };
}

/** 解析 settings.json 的內容；無效或缺少的欄位改用預設值。 */
export function parseSettings(text: string): AppSettings {
  const defaults = defaultSettings();
  let raw: unknown;
  try {
    // 用 Windows 記事本或 PowerShell 5.1 存檔時，開頭可能有 UTF-8 BOM。
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return defaults;
  }
  if (typeof raw !== 'object' || raw === null) return defaults;
  const r = raw as Record<string, unknown>;
  const port = r['mcpPort'];
  const locale = r['locale'];
  return {
    window: parseWindow(r['window']),
    mcpPort: isInt(port) && port >= 1024 && port <= 65535 && port !== LEGACY_DEFAULT_MCP_PORT ? port : defaults.mcpPort,
    locale: isLocale(locale) ? locale : null,
  };
}

export function readSettings(file: string): AppSettings {
  try {
    return parseSettings(readFileSync(file, 'utf8'));
  } catch {
    return defaultSettings();
  }
}

export function writeSettings(file: string, settings: AppSettings): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
}
