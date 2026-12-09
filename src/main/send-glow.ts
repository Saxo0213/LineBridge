// 送出中的光暈（0.1.36）：LineBridge 操作 LINE 的期間，在看得到的 LINE 視窗外圍畫一圈光暈，提醒使用者先別在 LINE 打字。
// 光暈視窗不取得焦點（focusable false、showInactive），滑鼠點得穿過（setIgnoreMouseEvents），不在工作列；
// 被它蓋住的 LINE 照常可以操作。光暈只是提醒，不會擋住使用者的輸入。
import { BrowserWindow, screen } from 'electron';
import type { LineWindowRect } from './uia/index.js';

export interface GlowRect { x: number; y: number; width: number; height: number }

/** 光暈畫在 LINE 視窗外圍：視窗矩形往外擴 margin（DIP）。 */
export const GLOW_MARGIN = 10;

/** 純函式：LINE 視窗的 DIP 矩形 → 光暈視窗的矩形（四邊各往外 margin）。 */
export function glowBounds(rect: GlowRect, margin: number): GlowRect {
  return { x: rect.x - margin, y: rect.y - margin, width: rect.width + 2 * margin, height: rect.height + 2 * margin };
}

const GLOW_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.glow{position:absolute;inset:${GLOW_MARGIN - 4}px;border:3px solid rgba(255,153,51,.95);border-radius:0;
box-shadow:0 0 12px 4px rgba(255,153,51,.75),inset 0 0 10px 2px rgba(255,153,51,.45);animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:.55}50%{opacity:1}}
</style></head><body><div class="glow"></div></body></html>`;

export interface SendGlowDeps {
  /** LINE 看得到的頂層視窗（實體像素）；讀不到回 null（保持目前的光暈）。 */
  readWindows(signal: AbortSignal): Promise<LineWindowRect[] | null>;
  /** 重新讀位置的間隔（LINE 視窗移動、聊天室改開在個別視窗時跟上）。 */
  pollMs: number;
}

/** 送出的關鍵時段（填字到 Enter、貼圖、選檔）改成紅色，提醒使用者這時別碰 LINE。 */
// insertCSS 插入的樣式排在頁面樣式之前（0.1.38 測試電腦實測一直是橘色），所以每一項都要 !important。
const ALERT_CSS = `.glow{border-color:rgba(235,40,40,.98)!important;
box-shadow:0 0 14px 5px rgba(235,40,40,.8),inset 0 0 10px 2px rgba(235,40,40,.5)!important;animation-duration:.6s!important}`;

export interface SendGlow {
  start(): void;
  /** true：紅色（關鍵時段）；false：回到橘色。 */
  setAlert(alert: boolean): void;
  stop(): void;
}

export function createSendGlow(deps: SendGlowDeps): SendGlow {
  let windows: BrowserWindow[] = [];
  let active: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let alert = false;
  const alertKeys = new Map<BrowserWindow, string>();

  const paint = (win: BrowserWindow): void => {
    if (win.isDestroyed()) return;
    const key = alertKeys.get(win);
    if (alert && key === undefined) {
      alertKeys.set(win, '');
      void win.webContents.insertCSS(ALERT_CSS).then((inserted) => {
        if (win.isDestroyed()) return;
        if (alert && alertKeys.get(win) === '') alertKeys.set(win, inserted);
        else void win.webContents.removeInsertedCSS(inserted).catch(() => undefined);
      }, () => { alertKeys.delete(win); });
    } else if (!alert && key !== undefined) {
      alertKeys.delete(win);
      if (key !== '') void win.webContents.removeInsertedCSS(key).catch(() => undefined);
    }
  };

  const createGlowWindow = (): BrowserWindow => {
    const win = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, fullscreenable: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    win.setIgnoreMouseEvents(true);
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(GLOW_HTML)}`).then(() => paint(win), () => undefined);
    return win;
  };

  const apply = (rects: readonly LineWindowRect[]): void => {
    const bounds = rects.map((rect) => glowBounds(screen.screenToDipRect(null, rect), GLOW_MARGIN));
    while (windows.length > bounds.length) {
      const removed = windows.pop();
      if (removed) { alertKeys.delete(removed); removed.destroy(); }
    }
    while (windows.length < bounds.length) windows.push(createGlowWindow());
    bounds.forEach((b, i) => {
      const win = windows[i];
      const rect = rects[i];
      if (!win || win.isDestroyed() || !rect) return;
      win.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
      if (!win.isVisible()) win.showInactive();
      // 0.1.39：不設最上層，排在 LINE 視窗正上方：蓋住 LINE 的視窗也會蓋住光暈（0.1.38 測試電腦：光暈畫在別的視窗上面）。
      try { win.moveAbove(`window:${rect.hwnd}:0`); } catch { /* LINE 視窗剛好關掉：下一輪再排 */ }
    });
  };

  const poll = async (controller: AbortController): Promise<void> => {
    const rects = await deps.readWindows(controller.signal).catch(() => null);
    if (active !== controller) return;
    if (rects) apply(rects);
    timer = setTimeout(() => { void poll(controller); }, deps.pollMs);
  };

  const clear = (): void => {
    active?.abort();
    active = null;
    if (timer) clearTimeout(timer);
    timer = null;
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    windows = [];
    alertKeys.clear();
    alert = false;
  };

  return {
    start() {
      clear();
      const controller = new AbortController();
      active = controller;
      void poll(controller);
    },
    setAlert(next) {
      alert = next;
      for (const win of windows) paint(win);
    },
    stop: clear,
  };
}
