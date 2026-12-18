const test = require('node:test');
const assert = require('node:assert/strict');
const { STRINGS, t } = require('../src/renderer/i18n');

test('tr and en define the same keys', () => {
  assert.deepEqual(Object.keys(STRINGS.tr).sort(), Object.keys(STRINGS.en).sort());
});

test('interpolates variables', () => {
  assert.equal(t('tr', 'pageProgress', { page: 8, total: 14 }), 'sayfa 8/14');
  assert.equal(t('en', 'pageProgress', { page: 8, total: 14 }), 'page 8/14');
});

test('unknown key returns the key; unknown locale falls back to English', () => {
  assert.equal(t('tr', 'nope.key'), 'nope.key');
  assert.equal(t('de', 'saveAll'), STRINGS.en.saveAll);
});
