const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sweepStaleTempDirs } = require('../src/main/compress-job');

test('sweepStaleTempDirs removes only pikapdf-* folders', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-sweep-'));
  fs.mkdirSync(path.join(root, 'pikapdf-abc'));
  fs.writeFileSync(path.join(root, 'pikapdf-abc', 'out.pdf'), 'x');
  fs.mkdirSync(path.join(root, 'other-dir'));
  sweepStaleTempDirs(root);
  assert.deepEqual(fs.readdirSync(root), ['other-dir']);
});
