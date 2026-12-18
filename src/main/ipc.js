'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeSettings } = require('./settings');
const { targetPathFor } = require('./save');

const COMPRESSION_KEYS = ['dpi', 'grayscale', 'stripMetadata'];
const EMPTY_ADD = Object.freeze({ added: 0, ignored: 0, truncated: false });

/**
 * On Windows/Linux, asking for files *and* folders shows a folder-only picker,
 * so there the dialog picks files only (folders can still be dropped).
 */
function openDialogProperties(platform) {
  return platform === 'darwin'
    ? ['openFile', 'openDirectory', 'multiSelections']
    : ['openFile', 'multiSelections'];
}

const samePath = (a, b, platform) => {
  const norm = (p) => path.resolve(p);
  // macOS (default APFS) and Windows file systems are case-insensitive.
  return platform === 'linux' ? norm(a) === norm(b) : norm(a).toLowerCase() === norm(b).toLowerCase();
};

/**
 * Wires the renderer API to the main-process modules. Every Electron/OS
 * dependency comes in through `deps` so the handlers can be tested.
 * The renderer refers to work only by job id; it never names a path to
 * write or delete.
 */
function registerIpc(deps) {
  const {
    ipcMain, queue, getWindow, settingsStore, saveOutput, confirmOverwrite,
    removeDir, collectPdfs, dialog, shell, clipboard, appInfo,
    platform = process.platform,
  } = deps;
  // One save at a time: two overlapping saves of the same job could trash an original twice.
  let saving = false;

  const send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed?.()) win.webContents.send(channel, payload);
  };
  queue.on('update', (view) => send('job:update', view));
  queue.on('removed', (id) => send('job:removed', id));

  const jobFor = (id) => (typeof id === 'string' ? queue.get(id) : undefined);

  async function addPaths(paths) {
    if (!Array.isArray(paths)) return { ...EMPTY_ADD };
    const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
    if (clean.length === 0) return { ...EMPTY_ADD };
    const { files, ignored, truncated } = await collectPdfs(clean);
    const added = queue.add(files);
    return { added: added.length, ignored, truncated };
  }

  function updateSettings(partial) {
    const before = settingsStore.get();
    const next = { ...before, ...sanitizeSettings(partial) };
    settingsStore.set(next);
    if (COMPRESSION_KEYS.some((k) => before[k] !== next[k])) {
      queue.setSettings({ dpi: next.dpi, grayscale: next.grayscale, stripMetadata: next.stripMetadata });
    }
    return next;
  }

  ipcMain.handle('files:add', (_e, paths) => addPaths(paths));

  ipcMain.handle('files:pick', async () => {
    const res = await dialog.showOpenDialog(getWindow(), {
      properties: openDialogProperties(platform),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled) return { ...EMPTY_ADD };
    return addPaths(res.filePaths);
  });

  ipcMain.handle('jobs:list', () => queue.list());
  ipcMain.handle('job:remove', (_e, id) => { if (jobFor(id)) queue.remove(id); });
  ipcMain.handle('jobs:clear', () => queue.clear());

  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:set', (_e, partial) => updateSettings(partial));
  ipcMain.handle('settings:pick-folder', async () => {
    const res = await dialog.showOpenDialog(getWindow(), { properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || !res.filePaths[0]) return null;
    updateSettings({ saveMode: 'folder', saveFolder: res.filePaths[0] });
    return res.filePaths[0];
  });

  ipcMain.handle('save:all', async () => {
    if (saving) return { saved: 0, skippedOptimized: 0, failed: [], busy: true };
    saving = true;
    try {
      return await saveAll();
    } finally {
      saving = false;
    }
  });

  async function saveAll() {
    const settings = settingsStore.get();
    const jobs = queue.list().map((v) => queue.get(v.id));
    const toSave = jobs.filter((j) => j.status === 'done' && !j.savedPath && j.outputPath);
    const skippedOptimized = jobs.filter((j) => j.status === 'optimized').length;
    const result = { saved: 0, skippedOptimized, failed: [] };

    if (settings.saveMode === 'overwrite' && toSave.length > 0 && !settings.overwriteConfirmed) {
      if (!(await confirmOverwrite())) return { ...result, skippedOptimized: 0, cancelled: true };
      updateSettings({ overwriteConfirmed: true });
    }
    let folder = settings.saveFolder;
    if (settings.saveMode === 'folder' && !folder && toSave.length > 0) {
      const res = await dialog.showOpenDialog(getWindow(), { properties: ['openDirectory', 'createDirectory'] });
      if (res.canceled || !res.filePaths[0]) return { ...result, skippedOptimized: 0, cancelled: true };
      folder = res.filePaths[0];
      updateSettings({ saveFolder: folder });
    }

    for (const job of toSave) {
      try {
        const savedPath = await saveOutput({
          outputPath: job.outputPath, inputPath: job.inputPath, mode: settings.saveMode, folder,
          trashItem: (p) => shell.trashItem(p),
        });
        const tempDir = job.tempDir;
        queue.markSaved(job.id, savedPath);
        if (tempDir) removeDir(tempDir);
        result.saved += 1;
      } catch (err) {
        result.failed.push({ id: job.id, name: job.name, message: err && err.message ? err.message : String(err) });
      }
    }
    return result;
  }

  ipcMain.handle('save:one-as', async (_e, id) => {
    if (saving) return { saved: false, busy: true };
    const job = jobFor(id);
    if (!job || job.status !== 'done' || !job.outputPath) return { saved: false };
    saving = true;
    try {
      const res = await dialog.showSaveDialog(getWindow(), {
        defaultPath: targetPathFor(job.inputPath, 'beside', null),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (res.canceled || !res.filePath) return { saved: false };
      // The job may have been removed or re-run while the dialog was open.
      if (jobFor(id) !== job || job.status !== 'done' || !job.outputPath) return { saved: false };
      let savedPath = res.filePath;
      if (samePath(res.filePath, job.inputPath, platform)) {
        // Replacing the original: same trash-first path as "Replace the originals".
        savedPath = await saveOutput({ outputPath: job.outputPath, inputPath: job.inputPath, mode: 'overwrite',
          folder: null, trashItem: (p) => shell.trashItem(p) });
      } else {
        // Another path the user chose in the system dialog, which already asked about replacing it.
        await fs.promises.copyFile(job.outputPath, res.filePath);
      }
      const tempDir = job.tempDir;
      queue.markSaved(job.id, savedPath);
      if (tempDir) removeDir(tempDir);
      return { saved: true, filePath: savedPath };
    } finally {
      saving = false;
    }
  });

  ipcMain.handle('job:reveal', (_e, id) => {
    const job = jobFor(id);
    if (job && job.savedPath) shell.showItemInFolder(job.savedPath);
  });

  ipcMain.handle('job:copy-error', (_e, id) => {
    const job = jobFor(id);
    if (job && job.errorDetail) clipboard.writeText(job.errorDetail);
  });

  ipcMain.handle('app:info', () => appInfo());

  ipcMain.handle('app:open-source', async () => {
    const { sourceUrl } = await appInfo();
    if (typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')) await shell.openExternal(sourceUrl);
  });

  return { addPaths };
}

module.exports = { registerIpc, openDialogProperties };
