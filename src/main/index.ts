import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron';
import { AudioStreamServer } from './audio-server.js';
import { registerIpcHandlers, type MainIpcServices } from './ipc-handlers.js';
import { SettingsStore } from './settings-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const previewCacheDir = path.join(
  os.tmpdir(),
  `burmasub-studio-preview-${process.pid}`,
);

let mainWindow: BrowserWindow | null = null;
const audioServer = new AudioStreamServer();
const settingsStore = new SettingsStore();
let ipcServices: MainIpcServices | null = null;

let isShuttingDown = false;
let shutdownComplete = false;

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../build/icon.png'),
    path.resolve(app.getAppPath(), 'build/icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function setupApplicationMenu(): void {
  if (process.platform === 'darwin') {
    const template: MenuItemConstructorOptions[] = [
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Window',
        submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    return;
  }

  // Crisp native titlebar on Windows/Linux without redundant menu bar chrome.
  Menu.setApplicationMenu(null);
}

async function createMainWindow(): Promise<BrowserWindow> {
  const iconPath = process.platform === 'darwin' ? undefined : resolveAppIconPath();

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'BurmaSub Studio',
    backgroundColor: '#F5F7FA',
    show: false,
    autoHideMenuBar: process.platform !== 'darwin',
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && targetUrl.startsWith(devUrl)) {
      return;
    }
    if (targetUrl.startsWith('file://')) {
      return;
    }
    event.preventDefault();
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;

  const devServerUrl = process.env.VITE_DEV_SERVER_URL?.trim();
  if (devServerUrl) {
    await win.loadURL(devServerUrl);
  } else {
    await win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

async function cleanupResources(): Promise<void> {
  try {
    if (ipcServices) {
      await ipcServices.dispose();
      ipcServices = null;
    }
  } catch {
    // Best-effort worker shutdown.
  }

  try {
    await audioServer.close();
  } catch {
    // Best-effort HTTP server shutdown.
  }

  try {
    await fsp.rm(previewCacheDir, { recursive: true, force: true });
  } catch {
    // Best-effort temp WAV cache cleanup.
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    await fsp.mkdir(previewCacheDir, { recursive: true });
    await settingsStore.load();
    await audioServer.ensureStarted();

    setupApplicationMenu();
    ipcServices = registerIpcHandlers({
      getMainWindow: () => mainWindow,
      audioServer,
      settingsStore,
      previewCacheDir,
    });

    await createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  }).catch((err: unknown) => {
    console.error('Failed to initialize BurmaSub Studio:', err);
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (shutdownComplete) return;
    event.preventDefault();
    if (isShuttingDown) return;
    isShuttingDown = true;

    void cleanupResources().finally(() => {
      shutdownComplete = true;
      app.quit();
    });
  });
}
