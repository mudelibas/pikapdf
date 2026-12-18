const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * Real filesystem path for a dropped or chosen file (required when sandboxing;
 * `File.path` is often undefined in the renderer).
 * @param {File} file
 */
function getPathForFile(file) {
  if (!file) return '';
  if (typeof webUtils?.getPathForFile === 'function') {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      /* fall through */
    }
  }
  return /** @type {{ path?: string }} */ (file).path || '';
}

contextBridge.exposeInMainWorld('api', {
  selectPdf: () => ipcRenderer.invoke('select-pdf'),
  getPathForFile,
  compressPdf: (inputPath, level) =>
    ipcRenderer.invoke('compress-pdf', { inputPath, level }),
  saveCompressedAs: (tempOutputPath, originalPath) =>
    ipcRenderer.invoke('save-compressed-as', {
      tempOutputPath,
      originalPath
    }),
  overwriteOriginal: (tempOutputPath, originalPath) =>
    ipcRenderer.invoke('overwrite-original', {
      tempOutputPath,
      originalPath
    }),
  discardTemp: (tempOutputPath) =>
    ipcRenderer.invoke('discard-temp', tempOutputPath)
});
