'use strict';
const path = require('node:path');

/** Compression level → image resolution (dpi). */
const LEVEL_DPI = Object.freeze({ light: 300, balanced: 150, strong: 72 });
const ALLOWED_DPI = new Set(Object.values(LEVEL_DPI));

function levelForDpi(dpi) {
  const hit = Object.entries(LEVEL_DPI).find(([, v]) => v === dpi);
  if (!hit) throw new Error(`Unsupported dpi: ${dpi}`);
  return hit[0];
}

const STRIP_INFO_PDFMARK =
  '[ /Title () /Author () /Subject () /Keywords () /Creator () /Producer () /DOCINFO pdfmark';

/**
 * Ghostscript arguments for one compression.
 * Paths are passed as separate argv entries (spawn, no shell), so spaces and
 * quotes need no escaping; they must be absolute so they can never be read as options.
 */
function buildGsArgs({ inputPath, outputPath, dpi, grayscale, stripMetadata }) {
  if (!path.isAbsolute(inputPath) || !path.isAbsolute(outputPath)) {
    throw new Error('Input and output paths must be absolute');
  }
  if (!ALLOWED_DPI.has(dpi)) throw new Error(`Unsupported dpi: ${dpi}`);

  const mono = Math.max(dpi * 2, 300);
  const args = [
    '-sDEVICE=pdfwrite',
    '-dSAFER',
    '-dNOPAUSE',
    '-dBATCH',
    '-dCompatibilityLevel=1.5',
    '-dDetectDuplicateImages=true',
    '-dCompressFonts=true',
    '-dSubsetFonts=true',
    '-dAutoRotatePages=/None',
  ];
  for (const k of ['Color', 'Gray']) {
    args.push(
      `-dDownsample${k}Images=true`,
      `-d${k}ImageResolution=${dpi}`,
      `-d${k}ImageDownsampleType=/Bicubic`,
      `-d${k}ImageDownsampleThreshold=1.0`
    );
  }
  args.push(
    '-dDownsampleMonoImages=true',
    `-dMonoImageResolution=${mono}`,
    '-dMonoImageDownsampleType=/Subsample'
  );
  if (grayscale) {
    args.push('-sColorConversionStrategy=Gray', '-dProcessColorModel=/DeviceGray');
  }
  if (stripMetadata) args.push('-dOmitXMP=true');
  args.push(`-sOutputFile=${outputPath}`, '-f', inputPath);
  if (stripMetadata) args.push('-c', STRIP_INFO_PDFMARK);
  return args;
}

module.exports = { LEVEL_DPI, levelForDpi, buildGsArgs };
