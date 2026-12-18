'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, nativeTheme } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { gsBaseDir, gsExecutablePath } = require('./gs-path');
const { runCompression, getGsVersion, sweepStaleTempDirs } = require('./compress-job');
const { JobQueue } = require('./job-queue');
const { collectPdfs } = require('./collect-pdfs');
const { saveOutput } = require('./save');
const { loadSettings, saveSettings } = require('./settings');
const { registerIpc } = require('./ipc');
const pkg = require('../../package.json');

const APP_ROOT = path.join(__dirname, '..', '..');
const locale = () => (app.getLocale().toLowerCase().startsWith('tr') ? 'tr' : 'en');

const MENU_TEXT = {
  tr: { file: 'Dosya', open: 'Aç…', saveAll: 'Tümünü kaydet', about: 'PikaPDF Hakkında',
    confirmTitle: 'Orijinallerin yerine yazılsın mı?',
    confirmBody: 'Sıkıştırılmış dosyalar orijinallerin yerini alacak. Orijinaller Çöp Kutusu’na taşınır.',
    confirmOk: 'Yerine yaz', cancel: 'Vazgeç' },
  en: { file: 'File', open: 'Open…', saveAll: 'Save all', about: 'About PikaPDF',
    confirmTitle: 'Replace the original files?',
    confirmBody: 'The compressed files will replace the originals. The originals are moved to the Trash.',
    confirmOk: 'Replace', cancel: 'Cancel' },
};

/** @type {BrowserWindow | null} */
let mainWindow = null;
const pendingPaths = [];
let ipcApi = null;
let gsVersionCache = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function pdfArgs(argv) {
  return argv.filter((a) => typeof a === 'string' && a.toLowerCase().endsWith('.pdf') && fs.existsSync(a));
}

function openPaths(paths) {
  if (paths.length === 0) return;
  if (ipcApi) ipcApi.addPaths(paths);
  else pendingPaths.push(...paths);
}

function start() {
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    openPaths([filePath]);
  });

  app.on('second-instance', (_e, argv) => {
    openPaths(pdfArgs(argv.slice(1)));
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const gsPath = gsExecutablePath({
      platform: process.platform,
      arch: process.arch,
      baseDir: gsBaseDir({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT }),
    });

    const settingsFile = path.join(app.getPath('userData'), 'settings.json');
    let settings = loadSettings(settingsFile);
    const settingsStore = {
      get: () => settings,
      set: (s) => { settings = s; saveSettings(settingsFile, s); },
    };

    sweepStaleTempDirs();
    const removeDir = (dir) => {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    };
    const queue = new JobQueue({
      concurrency: Math.min(3, Math.max(1, os.cpus().length - 1)),
      run: (inputPath, s, onProgress, signal) => runCompression({ gsPath, inputPath, settings: s, onProgress, signal }),
      statSize: (p) => fs.statSync(p).size,
      removeDir,
    });
    queue.setSettings({ dpi: settings.dpi, grayscale: settings.grayscale, stripMetadata: settings.stripMetadata });

    const t = MENU_TEXT[locale()];
    ipcApi = registerIpc({
      ipcMain, queue, getWindow: () => mainWindow, settingsStore, saveOutput, removeDir, collectPdfs,
      dialog, shell, clipboard,
      confirmOverwrite: async () => {
        const r = await dialog.showMessageBox(mainWindow, {
          type: 'warning', message: t.confirmTitle, detail: t.confirmBody,
          buttons: [t.confirmOk, t.cancel], defaultId: 1, cancelId: 1,
        });
        return r.response === 0;
      },
      appInfo: async () => {
        if (gsVersionCache === null) gsVersionCache = await getGsVersion(gsPath).catch(() => '');
        return { version: app.getVersion(), gsVersion: gsVersionCache, locale: locale(), sourceUrl: pkg.pikapdf?.sourceUrl || '' };
      },
    });

    buildMenu(t);
    createWindow();
    openPaths([...pendingPaths.splice(0), ...pdfArgs(process.argv.slice(1))]);

    // Kill Ghostscript and wait for it before exiting, so no compressed copies stay in the temp folder.
    let quitting = false;
    app.on('before-quit', (event) => {
      if (quitting) return;
      quitting = true;
      event.preventDefault();
      queue.dispose(3000).finally(() => app.exit(0));
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

function sendMenu(command) {
  if (mainWindow) mainWindow.webContents.send('menu:command', command);
}

function buildMenu(t) {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { label: t.about, click: () => sendMenu('about') },
        { type: 'separator' }, { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ],
    }] : []),
    {
      label: t.file,
      submenu: [
        { label: t.open, accelerator: 'CmdOrCtrl+O', click: () => sendMenu('open') },
        { label: t.saveAll, accelerator: 'CmdOrCtrl+S', click: () => sendMenu('saveAll') },
        ...(isMac ? [] : [{ type: 'separator' }, { label: t.about, click: () => sendMenu('about') }, { role: 'quit' }]),
        ...(isMac ? [{ type: 'separator' }, { role: 'close' }] : []),
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 560,
    height: 620,
    minWidth: 460,
    minHeight: 480,
    title: 'PikaPDF',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1917' : '#fafaf9',
    webPreferences: {
      preload: path.join(APP_ROOT, 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow && mainWindow.show());
  mainWindow.loadFile(path.join(APP_ROOT, 'src', 'renderer', 'index.html'));
  // Keep navigation inside the app; external links go through app:open-source only.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWindow.on('closed', () => { mainWindow = null; });
}
