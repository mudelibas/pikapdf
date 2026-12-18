const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { gsForTests } = require('./helpers');

const gs = gsForTests();

test('bundled Ghostscript reports a 10.x version', { skip: !gs && 'no Ghostscript binary' }, () => {
  // On macOS, run with a bare environment to prove nothing from Homebrew is needed.
  const env = process.platform === 'darwin' ? { PATH: '/usr/bin:/bin' } : process.env;
  const v = execFileSync(gs, ['--version'], { encoding: 'utf8', env }).trim();
  assert.match(v, /^10\.\d+\.\d+$/);
});

test('macOS binary links only system libraries', { skip: (!gs || process.platform !== 'darwin') && 'macOS only' }, () => {
  const libs = execFileSync('otool', ['-L', gs], { encoding: 'utf8' }).split('\n').slice(1).map((l) => l.trim()).filter(Boolean);
  for (const l of libs) assert.match(l, /^\/(usr\/lib|System)\//, l);
});
