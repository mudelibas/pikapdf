const test = require('node:test');
const assert = require('node:assert/strict');
const { createProgressParser } = require('../src/main/gs-progress');

test('parses total and pages across chunk boundaries', () => {
  const p = createProgressParser();
  assert.deepEqual(p.feed('GPL Ghostscript 10.0\nProcessing pages 1 thr'), []);
  assert.deepEqual(p.feed('ough 14.\nPage 1\nPa'), [{ type: 'total', total: 14 }, { type: 'page', page: 1 }]);
  assert.deepEqual(p.feed('ge 2\r\n'), [{ type: 'page', page: 2 }]);
  assert.deepEqual(p.feed('Some warning\n'), []);
});

test('total counts a partial range', () => {
  const p = createProgressParser();
  assert.deepEqual(p.feed('Processing pages 3 through 5.\n'), [{ type: 'total', total: 3 }]);
});
