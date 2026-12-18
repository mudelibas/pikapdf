/**
 * @typedef {{
 *   selectPdf: () => Promise<string|null>,
 *   getPathForFile: (file: File) => string,
 *   compressPdf: (path: string, level: string) => Promise<{ originalSize: number, compressedSize: number, tempOutputPath: string, tempDir: string }>,
 *   saveCompressedAs: (tempOutputPath: string, originalPath: string) => Promise<{ saved: boolean, filePath?: string }>,
 *   overwriteOriginal: (tempOutputPath: string, originalPath: string) => Promise<{ saved: boolean, filePath?: string }>,
 *   discardTemp: (p: string) => Promise<void>
 * }} Api
 */

/**
 * @typedef {{
 *   inputPath: string | null,
 *   tempOutputPath: string | null,
 *   compressing: boolean
 * }} AppState
 */

function init() {
  /** @type {Api | undefined} */
  const api = window.api;
  if (!api) {
    const statusEl = document.getElementById('status');
    if (statusEl) {
      statusEl.textContent =
        'Application bridge unavailable. Restart the app or check preload configuration.';
    }
    return;
  }

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const fileRow = document.getElementById('file-row');
  const fileNameEl = document.getElementById('file-name');
  const levelsFieldset = document.getElementById('levels');
  const btnCompress = document.getElementById('btn-compress');
  const statusEl = document.getElementById('status');
  const resultSection = document.getElementById('result');
  const sizeBefore = document.getElementById('size-before');
  const sizeAfter = document.getElementById('size-after');
  const btnOverwrite = document.getElementById('btn-overwrite');
  const btnSaveAs = document.getElementById('btn-save-as');
  const btnNew = document.getElementById('btn-new');

  if (
    !dropzone ||
    !fileInput ||
    !fileRow ||
    !fileNameEl ||
    !levelsFieldset ||
    !btnCompress ||
    !statusEl ||
    !resultSection ||
    !sizeBefore ||
    !sizeAfter ||
    !btnOverwrite ||
    !btnSaveAs ||
    !btnNew
  ) {
    return;
  }

  /** @type {AppState} */
  const state = {
    inputPath: null,
    tempOutputPath: null,
    compressing: false
  };

  function formatBytes(n) {
    if (n < 1024) return `${n} B`;
    const kb = n / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    return `${mb.toFixed(2)} MB`;
  }

  function setStatus(msg) {
    statusEl.textContent = msg || '';
  }

  /**
   * Radios stay enabled whenever the levels block is shown; only compressing
   * disables them temporarily.
   */
  function setCompressingUi(active) {
    state.compressing = active;
    dropzone.classList.toggle('disabled', active);
    levelsFieldset.disabled = active;
    btnCompress.disabled = active || !state.inputPath;
    btnOverwrite.disabled = active || !state.tempOutputPath;
    btnSaveAs.disabled = active || !state.tempOutputPath;
  }

  function syncResultButtons() {
    const hasOutput = Boolean(state.tempOutputPath);
    btnOverwrite.disabled = state.compressing || !hasOutput;
    btnSaveAs.disabled = state.compressing || !hasOutput;
  }

  function getSelectedLevel() {
    const checked = levelsFieldset.querySelector(
      'input[name="level"]:checked'
    );
    return checked ? checked.value : 'medium';
  }

  function clearTempOutput() {
    if (state.tempOutputPath) {
      api.discardTemp(state.tempOutputPath);
      state.tempOutputPath = null;
    }
    sizeBefore.textContent = '';
    sizeAfter.textContent = '';
    resultSection.classList.add('hidden');
    syncResultButtons();
  }

  /**
   * Called when picking a new PDF or replacing the current file.
   */
  function assignInput(filePath, label) {
    clearTempOutput();
    state.inputPath = filePath;
    fileNameEl.textContent = label || filePath;
    fileRow.classList.remove('hidden');
    levelsFieldset.classList.remove('hidden');
    levelsFieldset.disabled = false;
    btnCompress.classList.remove('hidden');
    btnCompress.disabled = state.compressing || !state.inputPath;
    setStatus('');
  }

  /** @param {File} file */
  function isPdfFile(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.pdf')) return true;
    return file.type === 'application/pdf';
  }

  /**
   * @param {File} file
   * @returns {string | null}
   */
  function resolvePdfPath(file) {
    if (!file || !isPdfFile(file)) return null;
    try {
      const fromBridge =
        typeof api.getPathForFile === 'function'
          ? api.getPathForFile(file)
          : '';
      if (fromBridge) return fromBridge;
    } catch {
      /* ignore */
    }
    const legacy = /** @type {{ path?: string }} */ (file).path;
    return legacy || null;
  }

  function resetSession() {
    clearTempOutput();
    state.inputPath = null;
    fileRow.classList.add('hidden');
    levelsFieldset.classList.add('hidden');
    levelsFieldset.disabled = false;
    btnCompress.classList.add('hidden');
    btnCompress.disabled = true;
    setStatus('');
    syncResultButtons();
  }

  document.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
  });

  dropzone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    if (
      e.relatedTarget instanceof Node &&
      dropzone.contains(e.relatedTarget)
    ) {
      return;
    }
    dropzone.classList.remove('dragover');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    if (!isPdfFile(f)) {
      setStatus('Please drop a PDF file.');
      return;
    }
    const p = resolvePdfPath(f);
    if (!p) {
      setStatus(
        'Could not read that file path. Try clicking the drop zone to pick a file.'
      );
      return;
    }
    assignInput(p, f.name);
  });

  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    if (!isPdfFile(f)) {
      setStatus('Please choose a PDF file.');
      return;
    }
    const p = resolvePdfPath(f);
    if (!p) {
      setStatus('Could not read that file path.');
      return;
    }
    assignInput(p, f.name);
  });

  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  btnCompress.addEventListener('click', async () => {
    if (!state.inputPath || state.compressing) return;
    clearTempOutput();
    setCompressingUi(true);
    setStatus('Compressing…');
    try {
      const level = getSelectedLevel();
      const out = await api.compressPdf(state.inputPath, level);
      state.tempOutputPath = out.tempOutputPath;
      sizeBefore.textContent = formatBytes(out.originalSize);
      sizeAfter.textContent = formatBytes(out.compressedSize);
      resultSection.classList.remove('hidden');
      syncResultButtons();
      const saved =
        out.compressedSize <= out.originalSize ? 'smaller' : 'larger';
      setStatus(
        saved === 'smaller'
          ? 'Done. Choose how to save your compressed PDF.'
          : 'Done. Output can be larger for some PDFs; you can still save it.'
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setCompressingUi(false);
    }
  });

  btnOverwrite.addEventListener('click', async () => {
    if (!state.tempOutputPath || !state.inputPath || state.compressing) return;
    try {
      const res = await api.overwriteOriginal(
        state.tempOutputPath,
        state.inputPath
      );
      if (res.saved && res.filePath) {
        state.tempOutputPath = null;
        resultSection.classList.add('hidden');
        syncResultButtons();
        setStatus(`Replaced original file: ${res.filePath}`);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  });

  btnSaveAs.addEventListener('click', async () => {
    if (!state.tempOutputPath || !state.inputPath || state.compressing) return;
    try {
      const res = await api.saveCompressedAs(
        state.tempOutputPath,
        state.inputPath
      );
      if (res.saved && res.filePath) {
        state.tempOutputPath = null;
        resultSection.classList.add('hidden');
        syncResultButtons();
        setStatus(`Saved to ${res.filePath}`);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  });

  btnNew.addEventListener('click', () => {
    resetSession();
  });

  syncResultButtons();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
