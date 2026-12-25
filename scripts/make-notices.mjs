// Writes src-tauri/licenses/THIRD-PARTY-NOTICES.txt: the licences of everything inside the app.
// Needs the Ghostscript source tree (scripts/build-ghostscript-mac.sh) and cargo.
// Usage: node scripts/make-notices.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const gs = path.join(root, '.cache/ghostscript/build-arm64');
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim();
const gsVersion = /^GS_VERSION="?([0-9.]+)/m.exec(read(path.join(root, 'scripts/build-ghostscript-mac.sh')))[1];
const section = (title, text) => `\n\n${'='.repeat(80)}\n${title}\n${'='.repeat(80)}\n\n${text}`;

// Rust packages that end up in the Mac or Windows app (build tools and tests are left out).
const crates = new Map();
for (const target of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-gnu']) {
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--filter-platform', target],
    { cwd: path.join(root, 'src-tauri'), maxBuffer: 1 << 28 }));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const pkgs = new Map(meta.packages.map((p) => [p.id, p]));
  const queue = [meta.resolve.root];
  const seen = new Set(queue);
  while (queue.length) {
    const id = queue.pop();
    const p = pkgs.get(id);
    if (id !== meta.resolve.root) crates.set(`${p.name} ${p.version}`, p);
    for (const d of nodes.get(id).deps) {
      const isProcMacro = pkgs.get(d.pkg).targets.some((t) => t.kind.includes('proc-macro'));
      if (!seen.has(d.pkg) && !isProcMacro && d.dep_kinds.some((k) => k.kind === null)) { seen.add(d.pkg); queue.push(d.pkg); }
    }
  }
}
const texts = new Map(); // licence text → packages that use it
const withoutFile = [];
for (const [name, p] of [...crates].sort()) {
  const dir = path.dirname(p.manifest_path);
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|copyright)/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
  if (!files.length) withoutFile.push(`${name} (${p.license}) ${p.authors.join(', ')} ${p.repository ?? ''}`.trim());
  for (const f of files) {
    const text = read(path.join(dir, f));
    texts.set(text, [...(texts.get(text) ?? []), name]);
  }
}

let out = `PikaPDF: licences and notices

PikaPDF is Copyright (C) 2026 Gray Mars LLC.
It is free software: you can redistribute it and/or modify it under the terms of
the GNU Affero General Public License, version 3, as published by the Free
Software Foundation. It is distributed WITHOUT ANY WARRANTY; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

Complete source code, including the scripts that build the bundled Ghostscript:
https://github.com/mudelibas/pikapdf

Bundled software:
  Ghostscript ${gsVersion}, Copyright (C) Artifex Software, Inc., GNU AGPL v3. Unmodified.
    Source: https://github.com/ArtifexSoftware/ghostpdl-downloads/releases
    It includes FreeType, the Independent JPEG Group's software, Little CMS,
    OpenJPEG, libpng, zlib, LibTIFF, jbig2dec, extract and Brotli (below).
  Tauri and other Rust packages (listed at the end).
  Windows only: Microsoft Visual C++ Runtime and WebView2 Loader, Copyright (C) Microsoft
    Corporation, redistributed unmodified under Microsoft's licence terms.

This software is based in part on the work of the Independent JPEG Group.
Portions of this software are copyright The FreeType Project
(https://freetype.org). All rights reserved.`;
out += section('GNU Affero General Public License v3 (PikaPDF, Ghostscript, jbig2dec, extract)', read(path.join(root, 'LICENSE')));
for (const [title, file] of [['Ghostscript', 'LICENSE'], ['jbig2dec', 'jbig2dec/LICENSE'], ['FreeType', 'freetype/docs/FTL.TXT'],
  ["Independent JPEG Group's software", 'jpeg/README'], ['Little CMS', 'lcms2mt/COPYING'], ['OpenJPEG', 'openjpeg/LICENSE'],
  ['libpng', 'libpng/LICENSE'], ['zlib', 'zlib/LICENSE'], ['LibTIFF', 'tiff/LICENSE.md'], ['Brotli', 'brotli/LICENSE']]) {
  out += section(title, read(path.join(gs, file)));
}
for (const [text, names] of texts) out += section(names.join(', '), text);
out += section('Rust packages that name their licence without including its text', withoutFile.join('\n'));
fs.writeFileSync(path.join(root, 'src-tauri/licenses/THIRD-PARTY-NOTICES.txt'), `${out}\n`);
console.log(`${crates.size} Rust packages, ${texts.size} texts, ${withoutFile.length} without a licence file`);
console.log([...new Set([...crates.values()].map((p) => p.license))].join(' | '));
