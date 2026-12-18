'use strict';
const nodeFs = require('node:fs');
const path = require('node:path');

const SUFFIX = '-pikapdf';

function targetPathFor(inputPath, mode, folder) {
  if (mode === 'overwrite') return inputPath;
  const stem = path.basename(inputPath, path.extname(inputPath));
  const dir = mode === 'folder' && folder ? folder : path.dirname(inputPath);
  return path.join(dir, `${stem}${SUFFIX}.pdf`);
}

/** "a.pdf" → "a 2.pdf" → "a 3.pdf" … until `exists` says it is free. */
function uniquePath(desired, exists) {
  if (!exists(desired)) return desired;
  const dir = path.dirname(desired);
  const ext = path.extname(desired);
  const stem = path.basename(desired, ext);
  for (let n = 2; ; n++) {
    const candidate = path.join(dir, `${stem} ${n}${ext}`);
    if (!exists(candidate)) return candidate;
  }
}

/**
 * Copies a compressed output to its destination. Never overwrites an existing file,
 * except in 'overwrite' mode, where the original is moved to the trash first.
 * Does not delete `outputPath`; the caller removes the temp dir after success.
 * @returns {Promise<string>} the saved path
 */
async function saveOutput({ outputPath, inputPath, mode, folder, trashItem, fs = nodeFs }) {
  if (mode !== 'overwrite') {
    const target = uniquePath(targetPathFor(inputPath, mode, folder), (p) => fs.existsSync(p));
    // COPYFILE_EXCL: fail instead of clobbering if something appeared meanwhile.
    await fs.promises.copyFile(outputPath, target, fs.constants.COPYFILE_EXCL);
    return target;
  }

  if (!fs.existsSync(inputPath)) throw new Error('Original file no longer exists');
  const staging = `${inputPath}.pikapdf-tmp`;
  await fs.promises.copyFile(outputPath, staging);
  try {
    await trashItem(inputPath);
  } catch (err) {
    await fs.promises.rm(staging, { force: true });
    throw err;
  }
  await fs.promises.rename(staging, inputPath);
  return inputPath;
}

module.exports = { targetPathFor, uniquePath, saveOutput };
