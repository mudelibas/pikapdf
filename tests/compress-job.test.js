const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runCompression, getGsVersion, CompressionError } = require('../src/main/compress-job');
const { gsForTests, FIXTURES } = require('./helpers');

const gsPath = gsForTests();
const skip = !gsPath && 'no Ghostscript binary';
const S = { dpi: 72, grayscale: false, stripMetadata: false };
const fx = (n) => path.join(FIXTURES, n);

test('compresses a photo-heavy PDF with page progress', { skip }, async () => {
  const events = [];
  const r = await runCompression({ gsPath, inputPath: fx('photo-heavy.pdf'), settings: S, onProgress: (e) => events.push(e) });
  assert.ok(fs.existsSync(r.outputPath));
  assert.ok(r.size < fs.statSync(fx('photo-heavy.pdf')).size);
  assert.equal(r.size, fs.statSync(r.outputPath).size);
  assert.ok(events.some((e) => e.total === 3));
  assert.equal(events.at(-1).page, 3);
  fs.rmSync(r.tempDir, { recursive: true, force: true });
});

test("handles spaces, quotes and Turkish characters in the path", { skip }, async () => {
  const r = await runCompression({ gsPath, inputPath: fx("Müşteri 'A'/rapor (1).pdf"), settings: S });
  assert.ok(r.size > 0);
  fs.rmSync(r.tempDir, { recursive: true, force: true });
});

test('grayscale + strip metadata produce a valid PDF without XMP', { skip }, async () => {
  const r = await runCompression({ gsPath, inputPath: fx('photo-heavy.pdf'), settings: { dpi: 150, grayscale: true, stripMetadata: true } });
  const buf = fs.readFileSync(r.outputPath, 'latin1');
  assert.ok(buf.startsWith('%PDF-'));
  assert.ok(!buf.includes('<x:xmpmeta'));
  fs.rmSync(r.tempDir, { recursive: true, force: true });
});

async function rejectsWith(code, inputPath, extra = {}) {
  let tempDirs = fs.readdirSync(require('node:os').tmpdir()).filter((d) => d.startsWith('pikapdf-')).length;
  await assert.rejects(runCompression({ gsPath, inputPath, settings: S, ...extra }), (e) => {
    assert.ok(e instanceof CompressionError, String(e));
    assert.equal(e.code, code, e.detail);
    return true;
  });
  const after = fs.readdirSync(require('node:os').tmpdir()).filter((d) => d.startsWith('pikapdf-')).length;
  assert.ok(after <= tempDirs, 'temp dir cleaned up');
}

test('corrupt PDF → INVALID_PDF', { skip }, () => rejectsWith('INVALID_PDF', fx('corrupt.pdf')));
test('encrypted PDF → ENCRYPTED', { skip }, () => rejectsWith('ENCRYPTED', fx('encrypted.pdf')));
test('missing binary → GS_MISSING', () => rejectsWith('GS_MISSING', fx('photo-heavy.pdf'), { gsPath: '/nope/gs' }));

test('abort kills Ghostscript → ABORTED', { skip }, async () => {
  const ac = new AbortController();
  await assert.rejects(
    runCompression({ gsPath, inputPath: fx('photo-heavy.pdf'), settings: S, signal: ac.signal,
      onProgress: (e) => { if (e.page) ac.abort(); } }),
    (e) => e.code === 'ABORTED'
  );
});

test('already-aborted signal rejects immediately', { skip }, async () => {
  const ac = new AbortController(); ac.abort();
  await assert.rejects(runCompression({ gsPath, inputPath: fx('photo-heavy.pdf'), settings: S, signal: ac.signal }), (e) => e.code === 'ABORTED');
});

test('getGsVersion', { skip }, async () => {
  assert.match(await getGsVersion(gsPath), /^10\./);
});
