'use strict';
const fsp = require('node:fs/promises');
const path = require('node:path');

const isHidden = (name) => name.startsWith('.');
const isPdf = (name) => name.toLowerCase().endsWith('.pdf');

/**
 * Expands dropped/picked paths (files and folders, recursively) into PDF files.
 * Hidden entries are skipped silently; non-PDF files and missing paths count as ignored.
 * Symlinked folders are not followed.
 */
async function collectPdfs(paths, { limit = 500 } = {}) {
  const files = [];
  const seen = new Set();
  let ignored = 0;
  let truncated = false;

  const addFile = (p) => {
    const abs = path.resolve(p);
    if (seen.has(abs)) return;
    if (files.length >= limit) { truncated = true; return; }
    seen.add(abs);
    files.push(abs);
  };

  async function walk(dir) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (truncated) return;
      if (isHidden(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && isPdf(e.name)) addFile(full);
      else if (e.isFile()) ignored += 1;
    }
  }

  for (const p of paths) {
    if (truncated) break;
    let st;
    try { st = await fsp.lstat(p); } catch { ignored += 1; continue; }
    if (st.isDirectory()) await walk(p);
    else if (st.isFile() && isPdf(p)) addFile(p);
    else ignored += 1;
  }
  return { files, ignored, truncated };
}

module.exports = { collectPdfs };
