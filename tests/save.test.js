const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { targetPathFor, uniquePath, saveOutput } = require('../src/main/save');

test('targetPathFor', () => {
  assert.equal(targetPathFor('/d/rapor.pdf', 'beside', null), path.join('/d', 'rapor-pikapdf.pdf'));
  assert.equal(targetPathFor('/d/rapor.pdf', 'folder', '/out'), path.join('/out', 'rapor-pikapdf.pdf'));
  assert.equal(targetPathFor('/d/rapor.pdf', 'overwrite', null), '/d/rapor.pdf');
  assert.equal(targetPathFor('/d/Rapor.PDF', 'beside', null), path.join('/d', 'Rapor-pikapdf.pdf'));
});

test('uniquePath numbers collisions', () => {
  const taken = new Set([path.join('/d', 'r-pikapdf.pdf'), path.join('/d', 'r-pikapdf 2.pdf')]);
  assert.equal(uniquePath(path.join('/d', 'r-pikapdf.pdf'), (p) => taken.has(p)), path.join('/d', 'r-pikapdf 3.pdf'));
  assert.equal(uniquePath('/d/free.pdf', () => false), '/d/free.pdf');
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-save Müşteri 'A' "));
  const inputPath = path.join(dir, 'rapor (1).pdf');
  fs.writeFileSync(inputPath, 'ORIGINAL');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-out-'));
  const outputPath = path.join(tmp, 'out.pdf');
  fs.writeFileSync(outputPath, 'COMPRESSED');
  return { dir, inputPath, outputPath };
}
const noTrash = async () => { throw new Error('must not trash'); };

test('beside: writes -pikapdf file, never overwrites an existing one', async () => {
  const { dir, inputPath, outputPath } = setup();
  fs.writeFileSync(path.join(dir, 'rapor (1)-pikapdf.pdf'), 'EXISTING');
  const saved = await saveOutput({ outputPath, inputPath, mode: 'beside', folder: null, trashItem: noTrash });
  assert.equal(saved, path.join(dir, 'rapor (1)-pikapdf 2.pdf'));
  assert.equal(fs.readFileSync(saved, 'utf8'), 'COMPRESSED');
  assert.equal(fs.readFileSync(path.join(dir, 'rapor (1)-pikapdf.pdf'), 'utf8'), 'EXISTING');
  assert.equal(fs.readFileSync(inputPath, 'utf8'), 'ORIGINAL');
});

test('folder: writes into the chosen folder', async () => {
  const { inputPath, outputPath } = setup();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-folder-'));
  const saved = await saveOutput({ outputPath, inputPath, mode: 'folder', folder: out, trashItem: noTrash });
  assert.equal(saved, path.join(out, 'rapor (1)-pikapdf.pdf'));
});

test('overwrite: original goes to trash, compressed takes its place, no temp left', async () => {
  const { dir, inputPath, outputPath } = setup();
  const trashed = [];
  const trashItem = async (p) => { trashed.push(p); fs.renameSync(p, p + '.trashed'); };
  const saved = await saveOutput({ outputPath, inputPath, mode: 'overwrite', folder: null, trashItem });
  assert.equal(saved, inputPath);
  assert.deepEqual(trashed, [inputPath]);
  assert.equal(fs.readFileSync(inputPath, 'utf8'), 'COMPRESSED');
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.pikapdf-tmp')));
});

test('overwrite: failing trash leaves original untouched', async () => {
  const { dir, inputPath, outputPath } = setup();
  await assert.rejects(saveOutput({ outputPath, inputPath, mode: 'overwrite', folder: null,
    trashItem: async () => { throw new Error('trash failed'); } }), /trash failed/);
  assert.equal(fs.readFileSync(inputPath, 'utf8'), 'ORIGINAL');
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.pikapdf-tmp')));
});

test('overwrite: original deleted meanwhile → rejects', async () => {
  const { inputPath, outputPath } = setup();
  fs.rmSync(inputPath);
  await assert.rejects(saveOutput({ outputPath, inputPath, mode: 'overwrite', folder: null, trashItem: noTrash }), /no longer exists/);
});

test('unwritable target folder → rejects and keeps the compressed output', { skip: process.platform === 'win32' }, async () => {
  const { inputPath, outputPath } = setup();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-ro-'));
  fs.chmodSync(out, 0o555);
  try {
    await assert.rejects(saveOutput({ outputPath, inputPath, mode: 'folder', folder: out, trashItem: noTrash }));
    assert.ok(fs.existsSync(outputPath));
  } finally { fs.chmodSync(out, 0o755); }
});
