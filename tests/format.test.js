const test = require('node:test');
const assert = require('node:assert/strict');
const { formatBytes, savingsPercent } = require('../ui/format');

test('formatBytes uses 1024 and the locale decimal separator', () => {
  assert.equal(formatBytes(12_400_000, 'tr'), '11,8 MB');
  assert.equal(formatBytes(12_400_000, 'en'), '11.8 MB');
  assert.equal(formatBytes(900, 'en'), '900 B');
  assert.equal(formatBytes(2048, 'tr'), '2,0 KB');
  assert.equal(formatBytes(2048, 'fr'), '2,0 Ko');
  assert.equal(formatBytes(2048, 'ru'), '2,0 КБ');
});

test('savingsPercent', () => {
  assert.equal(savingsPercent(100, 25), 75);
  assert.equal(savingsPercent(3, 2), 33);
  assert.equal(savingsPercent(0, 0), 0);
});
