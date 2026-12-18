const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_SETTINGS, loadSettings, saveSettings, sanitizeSettings } = require('../src/main/settings');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pk-set-')), 'settings.json');

test('defaults', () => {
  assert.deepEqual(DEFAULT_SETTINGS, { dpi: 150, grayscale: false, stripMetadata: false, saveMode: 'beside', saveFolder: null, overwriteConfirmed: false });
});

test('missing file → defaults', () => assert.deepEqual(loadSettings(file()), DEFAULT_SETTINGS));

test('invalid values fall back, valid ones kept', () => {
  const f = file();
  fs.writeFileSync(f, JSON.stringify({ dpi: 96, saveMode: 'x', grayscale: true }));
  const s = loadSettings(f);
  assert.equal(s.dpi, 150);
  assert.equal(s.saveMode, 'beside');
  assert.equal(s.grayscale, true);
});

test('corrupt JSON → defaults', () => {
  const f = file();
  fs.writeFileSync(f, '{nope');
  assert.deepEqual(loadSettings(f), DEFAULT_SETTINGS);
});

test('save then load round-trips', () => {
  const f = file();
  const s = { ...DEFAULT_SETTINGS, dpi: 72, saveMode: 'folder', saveFolder: '/out' };
  saveSettings(f, s);
  assert.deepEqual(loadSettings(f), s);
});

test('sanitizeSettings drops unknown keys and bad types', () => {
  assert.deepEqual(sanitizeSettings({ dpi: 300, foo: 1, grayscale: 'yes', saveFolder: 5, saveMode: 'overwrite' }), { dpi: 300, saveMode: 'overwrite' });
  assert.deepEqual(sanitizeSettings({ saveFolder: '/x', overwriteConfirmed: true }), { saveFolder: '/x', overwriteConfirmed: true });
});
