import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureAppDirs, resolveAppPaths } from './paths.js';
import { createLogger } from './logger.js';
import { readSettings, writeSettings, type AppSettings } from './app-settings.js';

const outDir = fileURLToPath(new URL('..', import.meta.url));

// 所有資料都放在 %LOCALAPPDATA%\LineBridge，程式資料夾不寫入任何東西（SPEC §4）。
const paths = resolveAppPaths(process.env['LOCALAPPDATA']);
ensureAppDirs(paths);
app.setPath('userData', paths.electronDir);
const logger = createLogger(paths.logsDir);
let settings: AppSettings = readSettings(paths.settingsFile);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function createTrayIcon(): Electron.NativeImage {
  // 16x16 單色 BGRA 圖示，避免額外的圖檔資源。
  const size = 16;
  const bitmap = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    bitmap.writeUInt32BE(0x55c706ff, i * 4); // B=0x55 G=0xC7 R=0x06 A=0xFF
  }
  return nativeImage.createFromBitmap(bitmap, { width: size, height: size });
}

function saveWindowBounds(win: BrowserWindow): void {
  settings = { ...settings, window: win.getNormalBounds() };
  try {
    writeSettings(paths.settingsFile, settings);
  } catch (err) {
    logger.warn('settings', 'write failed', { code: (err as NodeJS.ErrnoException).code ?? null });
  }
}

function createWindow(): BrowserWindow {
  const bounds = settings.window;
  const win = new BrowserWindow({
    width: bounds?.width ?? 1100,
    height: bounds?.height ?? 720,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    show: false,
    title: 'LineBridge',
    webPreferences: {
      preload: join(outDir, 'preload', 'index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // 關閉視窗時縮到系統匣，程式不結束（F6〈形式〉）。
  win.on('close', (event) => {
    saveWindowBounds(win);
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(outDir, 'renderer', 'index.html'));
  }
  return win;
}

function showWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray(): Tray {
  const t = new Tray(createTrayIcon());
  t.setToolTip('LineBridge');
  t.setContextMenu(
    Menu.buildFromTemplate([
      { label: '開啟 LineBridge', click: showWindow },
      { type: 'separator' },
      {
        label: '結束',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  t.on('click', showWindow);
  return t;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  // 視窗都關閉時仍留在系統匣，只有從系統匣選單結束。
  app.on('window-all-closed', () => undefined);

  void app.whenReady().then(() => {
    logger.info('app', 'started', { version: app.getVersion() });
    mainWindow = createWindow();
    tray = createTray();
  });
}

export { tray };
