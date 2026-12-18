'use strict';
const path = require('node:path');

/** Folder that holds the per-platform Ghostscript binaries. */
function gsBaseDir({ isPackaged, resourcesPath, appRoot }) {
  return isPackaged
    ? path.join(resourcesPath, 'ghostscript')
    : path.join(appRoot, 'ghostscript');
}

/** Absolute path of the Ghostscript CLI for the given platform/arch. */
function gsExecutablePath({ platform, arch, baseDir }) {
  if (platform === 'darwin') {
    return path.join(baseDir, arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64', 'gs');
  }
  if (platform === 'win32') {
    return path.join(baseDir, 'win32-x64', 'gswin64c.exe');
  }
  throw new Error(`Unsupported platform: ${platform}`);
}

module.exports = { gsBaseDir, gsExecutablePath };
