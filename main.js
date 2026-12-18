const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

/** @type {BrowserWindow | null} */
let mainWindow = null;

function ghostscriptBaseDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'ghostscript');
  }
  return path.join(__dirname, 'ghostscript');
}

function ghostscriptExecutablePath() {
  const base = ghostscriptBaseDir();
  if (process.platform === 'darwin') {
    const dir = process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
    return path.join(base, dir, 'gs');
  }
  if (process.platform === 'win32') {
    return path.join(base, 'win32-x64', 'gswin64c.exe');
  }
  throw new Error(`Unsupported platform: ${process.platform}`);
}

/** Maps UI level to Ghostscript PDFSETTINGS */
const PDFSETTINGS = {
  low: '/printer',
  medium: '/ebook',
  high: '/screen'
};

function formatGsError(stderr, code) {
  const tail = (stderr || '').trim().split('\n').slice(-8).join('\n');
  return tail || `Ghostscript exited with code ${code}`;
}

function runGhostscript(inputPath, outputPath, level) {
  const gsPath = ghostscriptExecutablePath();
  if (!fs.existsSync(gsPath)) {
    return Promise.reject(
      new Error(
        `Ghostscript not found at ${gsPath}. Add the binary for this platform under ghostscript/ — see ghostscript/README.md.`
      )
    );
  }

  const pdfsettings = PDFSETTINGS[level] || PDFSETTINGS.medium;
  const args = [
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    `-dPDFSETTINGS=${pdfsettings}`,
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    `-sOutputFile=${outputPath}`,
    inputPath
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(gsPath, args, { windowsHide: true });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(formatGsError(stderr, code)));
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 520,
    height: 560,
    minWidth: 440,
    minHeight: 480,
    show: false,
    titleBarStyle: 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('select-pdf', async () => {
  const parent =
    BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(parent ?? undefined, {
    title: 'Choose PDF',
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.handle('compress-pdf', async (_event, payload) => {
  const { inputPath, level } = payload || {};
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Invalid input path');
  }
  if (!fs.existsSync(inputPath)) {
    throw new Error('File not found');
  }

  const originalStat = fs.statSync(inputPath);
  const originalSize = originalStat.size;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-compress-'));
  const outputPath = path.join(tmpDir, 'compressed.pdf');

  try {
    await runGhostscript(inputPath, outputPath, level);
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  if (!fs.existsSync(outputPath)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Compression produced no output file');
  }

  const compressedSize = fs.statSync(outputPath).size;
  return {
    originalSize,
    compressedSize,
    tempOutputPath: outputPath,
    tempDir: tmpDir
  };
});

function defaultCompressedSavePath(originalPath) {
  if (!originalPath || typeof originalPath !== 'string') {
    return 'compressed.pdf';
  }
  const dir = path.dirname(originalPath);
  const stem = path.basename(originalPath, path.extname(originalPath));
  return path.join(dir, `${stem}-compressed.pdf`);
}

ipcMain.handle(
  'save-compressed-as',
  async (_event, payload) => {
    const { tempOutputPath, originalPath } = payload || {};
    if (!tempOutputPath || !fs.existsSync(tempOutputPath)) {
      throw new Error('Nothing to save');
    }
    const parent =
      BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const { canceled, filePath } = await dialog.showSaveDialog(
      parent ?? undefined,
      {
        title: 'Save compressed PDF',
        defaultPath: defaultCompressedSavePath(originalPath),
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      }
    );
    if (canceled || !filePath) return { saved: false };

    fs.copyFileSync(tempOutputPath, filePath);
    const dir = path.dirname(tempOutputPath);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    return { saved: true, filePath };
  }
);

ipcMain.handle('overwrite-original', async (_event, payload) => {
  const { tempOutputPath, originalPath } = payload || {};
  if (!tempOutputPath || !fs.existsSync(tempOutputPath)) {
    throw new Error('Nothing to save');
  }
  if (!originalPath || typeof originalPath !== 'string') {
    throw new Error('Original path missing');
  }
  if (!fs.existsSync(originalPath)) {
    throw new Error('Original file no longer exists');
  }

  fs.copyFileSync(tempOutputPath, originalPath);
  const dir = path.dirname(tempOutputPath);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  return { saved: true, filePath: originalPath };
});

ipcMain.handle('discard-temp', (_event, tempOutputPath) => {
  if (!tempOutputPath) return;
  try {
    const dir = path.dirname(tempOutputPath);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
