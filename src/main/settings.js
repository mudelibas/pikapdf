'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = Object.freeze({
  dpi: 150,
  grayscale: false,
  stripMetadata: false,
  saveMode: 'beside',
  saveFolder: null,
  overwriteConfirmed: false,
});

const VALIDATORS = {
  dpi: (v) => v === 72 || v === 150 || v === 300,
  grayscale: (v) => typeof v === 'boolean',
  stripMetadata: (v) => typeof v === 'boolean',
  saveMode: (v) => v === 'beside' || v === 'folder' || v === 'overwrite',
  saveFolder: (v) => v === null || (typeof v === 'string' && path.isAbsolute(v)),
  overwriteConfirmed: (v) => typeof v === 'boolean',
};

/** Keeps only known keys with valid values. */
function sanitizeSettings(partial) {
  const out = {};
  if (!partial || typeof partial !== 'object') return out;
  for (const [k, ok] of Object.entries(VALIDATORS)) {
    if (Object.prototype.hasOwnProperty.call(partial, k) && ok(partial[k])) out[k] = partial[k];
  }
  return out;
}

function loadSettings(file) {
  try {
    return { ...DEFAULT_SETTINGS, ...sanitizeSettings(JSON.parse(fs.readFileSync(file, 'utf8'))) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file);
}

module.exports = { DEFAULT_SETTINGS, loadSettings, saveSettings, sanitizeSettings };
