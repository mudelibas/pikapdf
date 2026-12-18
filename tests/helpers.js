'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { gsExecutablePath } = require('../src/main/gs-path');

const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');

/** Ghostscript binary for this machine, or null (throws when PIKAPDF_REQUIRE_GS=1). */
function gsForTests() {
  let p = null;
  try {
    p = gsExecutablePath({ platform: process.platform, arch: process.arch, baseDir: path.join(ROOT, 'ghostscript') });
  } catch { /* unsupported platform */ }
  if (p && fs.existsSync(p)) return p;
  if (process.env.PIKAPDF_REQUIRE_GS === '1') throw new Error(`Ghostscript binary required but missing: ${p}`);
  return null;
}

module.exports = { gsForTests, FIXTURES, ROOT };
