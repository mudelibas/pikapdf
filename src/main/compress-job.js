'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { buildGsArgs } = require('./gs-args');
const { createProgressParser } = require('./gs-progress');

class CompressionError extends Error {
  /** @param {'ENCRYPTED'|'INVALID_PDF'|'GS_FAILED'|'ABORTED'|'GS_MISSING'} code */
  constructor(code, detail = '') {
    super(code);
    this.name = 'CompressionError';
    this.code = code;
    this.detail = detail;
  }
}

const tail = (text, n = 20) => text.trim().split(/\r?\n/).slice(-n).join('\n');

/**
 * Classifies a finished Ghostscript run. Ghostscript often exits 0 even when it
 * could not read the input, so the output text decides.
 */
function classify({ code, text, sawPages, outputSize }) {
  // Owner-password-only PDFs open fine; only a missing user password blocks reading.
  if (/requires a password/i.test(text) || (!sawPages && /password|encrypt/i.test(text))) return 'ENCRYPTED';
  if (!sawPages || /Couldn't initiali[sz]e file|No pages will be processed/i.test(text)) return 'INVALID_PDF';
  if (code !== 0) return 'GS_FAILED';
  if (!outputSize) return 'INVALID_PDF';
  return null;
}

/**
 * Runs one Ghostscript compression into a fresh temp dir.
 * @returns {Promise<{ outputPath: string, tempDir: string, size: number }>}
 */
async function runCompression({ gsPath, inputPath, settings, onProgress, signal }) {
  if (signal && signal.aborted) throw new CompressionError('ABORTED');
  if (!fs.existsSync(gsPath)) throw new CompressionError('GS_MISSING', gsPath);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pikapdf-'));
  const outputPath = path.join(tempDir, 'out.pdf');
  const cleanup = () => fs.rmSync(tempDir, { recursive: true, force: true });

  let args;
  try {
    args = buildGsArgs({ inputPath, outputPath, ...settings });
  } catch (err) {
    cleanup();
    throw new CompressionError('GS_FAILED', err.message);
  }

  return new Promise((resolve, reject) => {
    const parser = createProgressParser();
    let text = '';
    let sawPages = false;
    let aborted = false;
    const child = spawn(gsPath, args, { windowsHide: true });

    const onAbort = () => {
      aborted = true;
      child.kill();
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      text += chunk;
      for (const e of parser.feed(chunk)) {
        if (e.type === 'total') { sawPages = true; onProgress && onProgress({ total: e.total }); }
        else if (e.type === 'page') { sawPages = true; onProgress && onProgress({ page: e.page }); }
      }
    });
    child.stderr.on('data', (chunk) => { text += chunk; });

    const finish = (err, value) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) { cleanup(); reject(err); } else resolve(value);
    };

    child.on('error', (err) => finish(new CompressionError('GS_FAILED', err.message)));
    child.on('close', (code) => {
      if (aborted) return finish(new CompressionError('ABORTED'));
      let size = 0;
      try { size = fs.statSync(outputPath).size; } catch { /* no output */ }
      const failure = classify({ code, text, sawPages, outputSize: size });
      if (failure) return finish(new CompressionError(failure, tail(text)));
      finish(null, { outputPath, tempDir, size });
    });
  });
}

/** Removes temp folders left by a crash or an interrupted quit. */
function sweepStaleTempDirs(root = os.tmpdir()) {
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!name.startsWith('pikapdf-')) continue;
    try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch { /* in use */ }
  }
}

function getGsVersion(gsPath) {
  return new Promise((resolve, reject) => {
    execFile(gsPath, ['--version'], { windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(stdout.trim()));
  });
}

module.exports = { runCompression, getGsVersion, sweepStaleTempDirs, CompressionError };
