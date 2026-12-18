const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectPdfs } = require('../src/main/collect-pdfs');

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-collect-'));
  const w = (rel) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); return p; };
  const single = w('dosya.pdf');
  w('klasör/a.PDF'); w('klasör/b.txt'); w('klasör/.gizli.pdf'); w('klasör/alt/c.pdf'); w('klasör/.git/d.pdf');
  return { root, single, folder: path.join(root, 'klasör') };
}

test('expands files and folders recursively, skipping hidden and non-PDF', async () => {
  const { root, single, folder } = tree();
  const r = await collectPdfs([single, folder]);
  assert.deepEqual(r.files.map((f) => path.relative(root, f)).sort(),
    ['dosya.pdf', path.join('klasör', 'a.PDF'), path.join('klasör', 'alt', 'c.pdf')].sort());
  assert.equal(r.ignored, 1);
  assert.equal(r.truncated, false);
});

test('duplicate inputs appear once', async () => {
  const { single } = tree();
  const r = await collectPdfs([single, single]);
  assert.equal(r.files.length, 1);
});

test('limit truncates', async () => {
  const { folder } = tree();
  const r = await collectPdfs([folder], { limit: 1 });
  assert.equal(r.files.length, 1);
  assert.equal(r.truncated, true);
});

test('a dropped non-PDF file counts as ignored; missing paths are ignored', async () => {
  const { folder } = tree();
  const r = await collectPdfs([path.join(folder, 'b.txt'), path.join(folder, 'nope.pdf')]);
  assert.deepEqual(r.files, []);
  assert.equal(r.ignored, 2);
});
