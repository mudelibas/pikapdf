const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGsArgs, levelForDpi, LEVEL_DPI } = require('../src/main/gs-args');

const base = { inputPath: '/in/a b.pdf', outputPath: '/t/o.pdf', dpi: 150, grayscale: false, stripMetadata: false };

test('LEVEL_DPI maps levels to spec values', () => {
  assert.deepEqual(LEVEL_DPI, { light: 300, balanced: 150, strong: 72 });
});

test('core pdfwrite args, no -dQUIET', () => {
  const a = buildGsArgs(base);
  for (const x of ['-sDEVICE=pdfwrite', '-dSAFER', '-dBATCH', '-dNOPAUSE']) assert.ok(a.includes(x), x);
  assert.ok(!a.includes('-dQUIET'));
  assert.ok(a.includes('-sOutputFile=/t/o.pdf'));
});

test('explicit downsampling for color and gray, mono = max(dpi*2, 300)', () => {
  const a = buildGsArgs(base);
  for (const k of ['Color', 'Gray']) {
    assert.ok(a.includes(`-dDownsample${k}Images=true`));
    assert.ok(a.includes(`-d${k}ImageResolution=150`));
    assert.ok(a.includes(`-d${k}ImageDownsampleType=/Bicubic`));
  }
  assert.ok(a.includes('-dDownsampleMonoImages=true'));
  assert.ok(a.includes('-dMonoImageResolution=300'));
  assert.ok(buildGsArgs({ ...base, dpi: 300 }).includes('-dMonoImageResolution=600'));
});

test('input path is the last single argument when not stripping metadata', () => {
  const a = buildGsArgs(base);
  assert.equal(a.at(-1), '/in/a b.pdf');
  assert.equal(a.at(-2), '-f');
});

test('grayscale conversion', () => {
  const g = buildGsArgs({ ...base, grayscale: true });
  assert.ok(g.includes('-sColorConversionStrategy=Gray'));
  assert.ok(g.includes('-dProcessColorModel=/DeviceGray'));
  assert.ok(!buildGsArgs(base).includes('-sColorConversionStrategy=Gray'));
});

test('strip metadata adds DOCINFO pdfmark after input and omits XMP', () => {
  const m = buildGsArgs({ ...base, stripMetadata: true });
  const fi = m.indexOf('-f');
  assert.equal(m[fi + 1], '/in/a b.pdf');
  assert.equal(m[fi + 2], '-c');
  assert.match(m[fi + 3], /\/Title \(\) .*\/Producer \(\) \/DOCINFO pdfmark/);
  assert.ok(m.includes('-dOmitXMP=true'));
  assert.ok(!buildGsArgs(base).includes('-dOmitXMP=true'));
});

test('rejects dpi outside 72/150/300', () => {
  assert.throws(() => buildGsArgs({ ...base, dpi: 96 }), /dpi/);
});

test('rejects non-absolute paths', () => {
  assert.throws(() => buildGsArgs({ ...base, inputPath: '-x.pdf' }), /absolute/);
  assert.throws(() => buildGsArgs({ ...base, outputPath: 'o.pdf' }), /absolute/);
});

test('levelForDpi', () => {
  assert.equal(levelForDpi(300), 'light');
  assert.equal(levelForDpi(150), 'balanced');
  assert.equal(levelForDpi(72), 'strong');
});
