'use strict';
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const path = require('node:path');

/**
 * @typedef {'queued'|'running'|'done'|'optimized'|'error'} JobStatus
 * @typedef {{ id: string, name: string, inputPath: string, status: JobStatus,
 *   page: number, totalPages: number|null, originalSize: number,
 *   compressedSize: number|null, savedPath: string|null,
 *   errorCode: string|null, errorDetail: string|null }} JobView
 */

const VIEW_KEYS = ['id', 'name', 'inputPath', 'status', 'page', 'totalPages', 'originalSize',
  'compressedSize', 'savedPath', 'errorCode', 'errorDetail'];

class JobQueue extends EventEmitter {
  /**
   * @param {{ concurrency: number,
   *   run: (inputPath: string, settings: object, onProgress: Function, signal: AbortSignal) => Promise<{outputPath: string, tempDir: string, size: number}>,
   *   statSize: (p: string) => number, removeDir: (dir: string) => void }} deps
   */
  constructor({ concurrency, run, statSize, removeDir }) {
    super();
    this.concurrency = Math.max(1, concurrency);
    this._run = run;
    this._statSize = statSize;
    this._removeDir = removeDir;
    /** @type {Map<string, any>} */
    this._jobs = new Map();
    this._settings = null;
  }

  setSettings(settings) {
    this._settings = { ...settings };
    for (const job of this._jobs.values()) {
      if (job.savedPath) continue;
      this._reset(job);
    }
    this._pump();
  }

  /** @returns {JobView[]} the newly created jobs */
  add(paths) {
    const known = new Set([...this._jobs.values()].map((j) => j.inputPath));
    const created = [];
    for (const p of paths) {
      if (known.has(p)) continue;
      known.add(p);
      let originalSize = 0;
      try { originalSize = this._statSize(p); } catch { /* reported by the runner */ }
      const job = {
        id: crypto.randomUUID(), name: path.basename(p), inputPath: p, status: 'queued',
        page: 0, totalPages: null, originalSize, compressedSize: null, savedPath: null,
        errorCode: null, errorDetail: null,
        outputPath: null, tempDir: null, abort: null, gen: 0, runPromise: null,
      };
      this._jobs.set(job.id, job);
      created.push(this._view(job));
      this._emit(job);
    }
    this._pump();
    return created;
  }

  remove(id) {
    const job = this._jobs.get(id);
    if (!job) return;
    this._discard(job);
    this._jobs.delete(id);
    this.emit('removed', id);
    this._pump();
  }

  clear() {
    for (const id of [...this._jobs.keys()]) this.remove(id);
  }

  /**
   * Stops everything: kills running Ghostscript processes, waits (up to
   * `timeoutMs`) for them to exit so their temp dirs are gone, removes the rest.
   */
  async dispose(timeoutMs = 3000) {
    const inFlight = [];
    for (const job of this._jobs.values()) {
      if (job.runPromise) inFlight.push(job.runPromise);
      this._discard(job);
    }
    this._jobs.clear();
    if (inFlight.length === 0) return;
    let timer;
    await Promise.race([
      Promise.allSettled(inFlight),
      new Promise((r) => { timer = setTimeout(r, timeoutMs); }),
    ]);
    clearTimeout(timer);
  }

  markSaved(id, savedPath) {
    const job = this._jobs.get(id);
    if (!job) return;
    job.savedPath = savedPath;
    job.outputPath = null;
    job.tempDir = null;
    this._emit(job);
  }

  get(id) { return this._jobs.get(id); }

  /** @returns {JobView[]} */
  list() { return [...this._jobs.values()].map((j) => this._view(j)); }

  // ── internals ──────────────────────────────────────────────

  /** Abort in-flight work and drop any output; bumps the generation. */
  _discard(job) {
    job.gen += 1;
    if (job.abort) job.abort.abort();
    job.abort = null;
    if (job.tempDir) this._removeDir(job.tempDir);
    job.tempDir = null;
    job.outputPath = null;
  }

  _reset(job) {
    this._discard(job);
    Object.assign(job, { status: 'queued', page: 0, totalPages: null, compressedSize: null,
      errorCode: null, errorDetail: null });
    this._emit(job);
  }

  _pump() {
    if (!this._settings) return;
    let running = [...this._jobs.values()].filter((j) => j.status === 'running').length;
    for (const job of this._jobs.values()) {
      if (running >= this.concurrency) break;
      if (job.status !== 'queued') continue;
      running += 1;
      this._start(job);
    }
  }

  _start(job) {
    const gen = job.gen;
    const controller = new AbortController();
    job.abort = controller;
    job.status = 'running';
    this._emit(job);
    const current = () => this._jobs.get(job.id) === job && job.gen === gen;

    const onProgress = ({ page, total }) => {
      if (!current()) return;
      if (typeof total === 'number') job.totalPages = total;
      if (typeof page === 'number') job.page = page;
      this._emit(job);
    };

    const run = this._run(job.inputPath, { ...this._settings }, onProgress, controller.signal);
    job.runPromise = run;
    run.finally(() => { if (job.runPromise === run) job.runPromise = null; }).catch(() => {});
    run.then(
      (res) => {
        if (!current()) {
          if (res && res.tempDir) this._removeDir(res.tempDir);
          return;
        }
        job.abort = null;
        if (res.size >= job.originalSize) {
          this._removeDir(res.tempDir);
          Object.assign(job, { status: 'optimized', outputPath: null, tempDir: null, compressedSize: res.size });
        } else {
          Object.assign(job, { status: 'done', outputPath: res.outputPath, tempDir: res.tempDir, compressedSize: res.size });
        }
        if (job.totalPages) job.page = job.totalPages;
        this._emit(job);
        this._pump();
      },
      (err) => {
        if (!current()) return;
        job.abort = null;
        Object.assign(job, {
          status: 'error',
          errorCode: (err && err.code) || 'GS_FAILED',
          errorDetail: (err && (err.detail || err.message)) || String(err),
        });
        this._emit(job);
        this._pump();
      }
    );
  }

  _view(job) {
    const v = {};
    for (const k of VIEW_KEYS) v[k] = job[k];
    return v;
  }

  _emit(job) { this.emit('update', this._view(job)); }
}

module.exports = { JobQueue };
