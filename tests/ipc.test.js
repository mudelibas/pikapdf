const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { registerIpc } = require('../src/main/ipc');
const { DEFAULT_SETTINGS } = require('../src/main/settings');

function fakeIpcMain() {
  const handlers = new Map();
  return {
    handlers,
    handle: (ch, fn) => handlers.set(ch, fn),
    on: (ch, fn) => handlers.set(ch, fn),
    invoke: (ch, ...args) => handlers.get(ch)({ sender: {} }, ...args),
  };
}

function fakeQueue(jobs) {
  const q = new EventEmitter();
  q.jobs = new Map(jobs.map((j) => [j.id, { savedPath: null, outputPath: `/tmp/${j.id}/out.pdf`, tempDir: `/tmp/${j.id}`, ...j }]));
  q.saved = [];
  q.settingsCalls = [];
  q.removed = [];
  q.get = (id) => q.jobs.get(id);
  q.list = () => [...q.jobs.values()];
  q.markSaved = (id, p) => { q.saved.push([id, p]); q.jobs.get(id).savedPath = p; };
  q.setSettings = (s) => q.settingsCalls.push(s);
  q.remove = (id) => q.removed.push(id);
  q.add = () => [];
  return q;
}

function setup({ jobs = [], settings = {}, confirm = true, saveImpl } = {}) {
  const ipcMain = fakeIpcMain();
  const queue = fakeQueue(jobs);
  const persisted = [];
  const removedDirs = [];
  const confirmCalls = [];
  const state = { settings: { ...DEFAULT_SETTINGS, ...settings } };
  registerIpc({
    ipcMain,
    queue,
    getWindow: () => ({ webContents: { send() {} } }),
    settingsStore: { get: () => state.settings, set: (s) => { state.settings = s; persisted.push(s); } },
    saveOutput: saveImpl || (async ({ inputPath }) => `${inputPath}.saved`),
    confirmOverwrite: async () => { confirmCalls.push(1); return confirm; },
    removeDir: (d) => removedDirs.push(d),
    collectPdfs: async (paths) => ({ files: paths, ignored: 0, truncated: false }),
    dialog: {}, shell: { trashItem: async () => {} }, clipboard: { writeText() {} },
    appInfo: async () => ({}),
  });
  return { ipcMain, queue, persisted, removedDirs, confirmCalls, state };
}

const done = (id) => ({ id, name: `${id}.pdf`, inputPath: `/d/${id}.pdf`, status: 'done' });

test('saveAll saves done+unsaved jobs, counts optimized, continues after a failure', async () => {
  const { ipcMain, queue, removedDirs } = setup({
    jobs: [done('a'), { ...done('b'), status: 'optimized' }, done('c'), { ...done('d'), savedPath: '/x' }, { ...done('e'), status: 'running' }],
    saveImpl: async ({ inputPath }) => { if (inputPath === '/d/c.pdf') throw new Error('disk full'); return `${inputPath}.saved`; },
  });
  const r = await ipcMain.invoke('save:all');
  assert.equal(r.saved, 1);
  assert.equal(r.skippedOptimized, 1);
  assert.deepEqual(r.failed, [{ id: 'c', name: 'c.pdf', message: 'disk full' }]);
  assert.deepEqual(queue.saved, [['a', '/d/a.pdf.saved']]);
  assert.deepEqual(removedDirs, ['/tmp/a'], 'temp removed only after a successful save');
});

test('overwrite mode asks once; cancel saves nothing', async () => {
  const { ipcMain, queue, confirmCalls } = setup({ jobs: [done('a')], settings: { saveMode: 'overwrite' }, confirm: false });
  const r = await ipcMain.invoke('save:all');
  assert.deepEqual(r, { saved: 0, skippedOptimized: 0, failed: [], cancelled: true });
  assert.equal(confirmCalls.length, 1);
  assert.deepEqual(queue.saved, []);
});

test('overwrite confirmation is persisted', async () => {
  const { ipcMain, state, confirmCalls } = setup({ jobs: [done('a'), done('b')], settings: { saveMode: 'overwrite' } });
  await ipcMain.invoke('save:all');
  assert.equal(state.settings.overwriteConfirmed, true);
  await ipcMain.invoke('save:all');
  assert.equal(confirmCalls.length, 1);
});

test('setSettings sanitizes, persists and restarts the queue', async () => {
  const { ipcMain, queue, persisted } = setup();
  const s = await ipcMain.invoke('settings:set', { dpi: 72, bogus: 1, saveMode: 'nope' });
  assert.equal(s.dpi, 72);
  assert.equal(s.saveMode, 'beside');
  assert.equal(s.bogus, undefined);
  assert.equal(persisted.length, 1);
  assert.equal(queue.settingsCalls.at(-1).dpi, 72);
});

test('changing only the save location does not restart compression', async () => {
  const { ipcMain, queue } = setup();
  await ipcMain.invoke('settings:set', { saveMode: 'folder', saveFolder: '/out' });
  assert.equal(queue.settingsCalls.length, 0);
});

test('job:remove ignores unknown ids and non-strings', async () => {
  const { ipcMain, queue } = setup({ jobs: [done('a')] });
  await ipcMain.invoke('job:remove', 'zzz');
  await ipcMain.invoke('job:remove', { id: 'a' });
  assert.deepEqual(queue.removed, []);
  await ipcMain.invoke('job:remove', 'a');
  assert.deepEqual(queue.removed, ['a']);
});

test('files:add rejects non-array / non-string input', async () => {
  const { ipcMain } = setup();
  assert.deepEqual(await ipcMain.invoke('files:add', 'not-an-array'), { added: 0, ignored: 0, truncated: false });
  assert.deepEqual(await ipcMain.invoke('files:add', [1, null]), { added: 0, ignored: 0, truncated: false });
});

test('a second save:all while one is running is refused (no double save)', { timeout: 3000 }, async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const calls = [];
  const { ipcMain } = setup({
    jobs: [done('a'), done('b')],
    saveImpl: async ({ inputPath }) => { calls.push(inputPath); await gate; return `${inputPath}.saved`; },
  });
  const first = ipcMain.invoke('save:all');
  const second = await ipcMain.invoke('save:all');
  assert.equal(second.busy, true);
  assert.equal(second.saved, 0);
  release();
  const r = await first;
  assert.equal(r.saved, 2);
  assert.deepEqual(calls, ['/d/a.pdf', '/d/b.pdf']);
});

test('open dialog lets Windows users pick files (no folder-only picker)', () => {
  const { openDialogProperties } = require('../src/main/ipc');
  assert.deepEqual(openDialogProperties('win32'), ['openFile', 'multiSelections']);
  assert.deepEqual(openDialogProperties('darwin'), ['openFile', 'openDirectory', 'multiSelections']);
});

test('Save As onto the original goes through the trash-first overwrite path', async () => {
  const seen = [];
  const { ipcMain, queue } = setup({
    jobs: [done('a')],
    saveImpl: async (args) => { seen.push(args.mode); return args.inputPath; },
  });
  const deps = ipcMain; // dialog is injected through setup's deps below
  ipcMain.handlers.clear();
  const { registerIpc: reg } = require('../src/main/ipc');
  reg({
    ipcMain, queue, getWindow: () => null,
    settingsStore: { get: () => ({ ...DEFAULT_SETTINGS }), set() {} },
    saveOutput: async (args) => { seen.push(args.mode); return args.inputPath; },
    confirmOverwrite: async () => true, removeDir() {}, collectPdfs: async () => ({ files: [], ignored: 0, truncated: false }),
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: '/d/a.pdf' }) },
    shell: { trashItem: async () => {} }, clipboard: { writeText() {} }, appInfo: async () => ({}),
  });
  const r = await deps.invoke('save:one-as', 'a');
  assert.deepEqual(r, { saved: true, filePath: '/d/a.pdf' });
  assert.deepEqual(seen, ['overwrite']);
});
