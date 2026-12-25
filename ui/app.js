'use strict';
/* global PikaFormat */

(async function main() {
  const api = window.api;
  const { formatBytes, savingsPercent } = PikaFormat;
  const $ = (sel) => document.querySelector(sel);
  const isMac = navigator.platform.toLowerCase().includes('mac');

  let info = await api.getAppInfo();
  let locale = info.locale;
  const t = (key, vars = {}) => (info.strings[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m));
  function renderTexts() {
    document.documentElement.lang = locale;
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    $('#gear').setAttribute('aria-label', t('settings'));
    $('#gear').title = t('settings');
    $('#levels').setAttribute('aria-label', t('levelGroup'));
  }
  renderTexts();

  /** @type {Map<string, any>} */
  const jobs = new Map();
  /** @type {Map<string, HTMLElement>} */
  const rows = new Map();
  let settings = await api.getSettings();
  let saving = false;

  const list = $('#list');
  const tpl = /** @type {HTMLTemplateElement} */ ($('#row-tpl'));
  const statusEl = $('#status');
  const setStatus = (parts) => { statusEl.textContent = parts.filter(Boolean).join(' · '); };

  // ── Rendering ───────────────────────────────────────────────

  function renderRow(job) {
    let li = rows.get(job.id);
    if (!li) {
      li = /** @type {HTMLElement} */ (tpl.content.firstElementChild.cloneNode(true));
      li.dataset.id = job.id;
      li.querySelector('.row-name').textContent = job.name;
      li.title = job.inputPath;
      rows.set(job.id, li);
      list.appendChild(li);
    }
    li.className = `row ${job.status}`;
    li.querySelector('.more').setAttribute('aria-label', t('rowMenu'));
    const meta = li.querySelector('.row-meta');
    const track = li.querySelector('.bar-track');
    const bar = track.querySelector('i');
    const pct = li.querySelector('.pct');
    const badge = li.querySelector('.badge');

    track.hidden = job.status !== 'running';
    pct.textContent = '';
    badge.hidden = true;

    switch (job.status) {
      case 'queued':
        meta.textContent = t('queued');
        break;
      case 'running':
        if (job.totalPages) {
          meta.textContent = t('pageProgress', { page: job.page, total: job.totalPages });
          track.classList.remove('indeterminate');
          bar.style.width = `${Math.round((job.page / job.totalPages) * 100)}%`;
        } else {
          meta.textContent = t('working');
          track.classList.add('indeterminate');
        }
        break;
      case 'done':
        meta.textContent = `${formatBytes(job.originalSize, locale)} → ${formatBytes(job.compressedSize, locale)}`;
        pct.textContent = `−${savingsPercent(job.originalSize, job.compressedSize)}%`;
        if (job.savedPath) { badge.hidden = false; badge.textContent = t('saved'); }
        break;
      case 'optimized':
        meta.textContent = `${t('optimized')} · ${formatBytes(job.originalSize, locale)}`;
        break;
      case 'error':
        meta.textContent = t(`err${job.errorCode}`);
        break;
    }
  }

  function renderSummary() {
    const all = [...jobs.values()];
    document.body.classList.toggle('empty', all.length === 0);
    const finished = all.filter((j) => j.status === 'done' || j.status === 'optimized');
    if (finished.length === 0) {
      $('#summary').textContent = '';
    } else {
      const before = finished.reduce((s, j) => s + j.originalSize, 0);
      const after = finished.reduce((s, j) => s + (j.status === 'done' ? j.compressedSize : j.originalSize), 0);
      const p = savingsPercent(before, after);
      $('#summary').textContent =
        `${t(all.length === 1 ? 'summaryOne' : 'summary', { count: all.length, before: formatBytes(before, locale), after: formatBytes(after, locale) })}${p > 0 ? ` · −${p}%` : ''}`;
    }
    $('#save-all').disabled = saving || !all.some((j) => j.status === 'done' && !j.savedPath);
  }

  function upsert(job) {
    jobs.set(job.id, job);
    renderRow(job);
    renderSummary();
  }

  function drop(id) {
    jobs.delete(id);
    const li = rows.get(id);
    if (li) li.remove();
    rows.delete(id);
    renderSummary();
  }

  await Promise.all([api.onJobUpdate(upsert), api.onJobRemoved(drop)]);
  for (const job of await api.listJobs()) upsert(job);
  renderSummary();

  // ── Adding files ────────────────────────────────────────────

  function reportAdd(res) {
    setStatus([
      res.ignored ? t('statusIgnored', { n: res.ignored }) : '',
      res.truncated ? t('statusTruncated') : '',
    ]);
  }

  async function pick() { reportAdd(await api.pickFiles()); }
  $('#drop').addEventListener('click', pick);

  // Dropped files go straight to the app; the page never sees their paths.
  api.onDrag((over) => document.body.classList.toggle('dragging', over));
  api.onFilesAdded(reportAdd);
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // ── Levels & settings ──────────────────────────────────────

  function renderSettings() {
    for (const b of document.querySelectorAll('#levels button, #dpi button')) {
      b.setAttribute('aria-checked', String(Number(b.dataset.dpi) === settings.dpi));
    }
    $('#grayscale').checked = settings.grayscale;
    $('#strip').checked = settings.stripMetadata;
    for (const r of document.querySelectorAll('input[name="saveMode"]')) r.checked = r.value === settings.saveMode;
    $('#folder-row').hidden = !(settings.saveMode === 'folder' && settings.saveFolder);
    $('#folder-name').textContent = settings.saveFolder ? `\u200e${settings.saveFolder}` : '';
    $('#folder-name').title = settings.saveFolder || '';
    $('#language').value = settings.language;
  }

  async function update(partial) {
    settings = await api.setSettings(partial);
    renderSettings();
  }

  for (const b of document.querySelectorAll('#levels button, #dpi button')) {
    b.addEventListener('click', () => update({ dpi: Number(b.dataset.dpi) }));
  }
  $('#grayscale').addEventListener('change', (e) => update({ grayscale: e.target.checked }));
  $('#language').addEventListener('change', async (e) => {
    await update({ language: e.target.value });
    info = await api.getAppInfo();
    locale = info.locale;
    renderTexts();
    setStatus([]);
    for (const job of jobs.values()) renderRow(job);
    renderSummary();
  });
  $('#strip').addEventListener('change', (e) => update({ stripMetadata: e.target.checked }));
  for (const r of document.querySelectorAll('input[name="saveMode"]')) {
    r.addEventListener('change', async () => {
      if (r.value === 'folder' && !settings.saveFolder) {
        const folder = await api.pickSaveFolder();
        if (!folder) { renderSettings(); return; }
        settings = await api.getSettings();
        renderSettings();
        return;
      }
      update({ saveMode: r.value });
    });
  }
  $('#folder-change').addEventListener('click', async () => {
    if (await api.pickSaveFolder()) { settings = await api.getSettings(); renderSettings(); }
  });
  renderSettings();

  // ── Popovers ───────────────────────────────────────────────

  const popover = $('#settings');
  const gear = $('#gear');
  const menu = $('#row-menu');
  let menuJobId = null;

  function closeAll() {
    popover.hidden = true;
    gear.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    menuJobId = null;
  }

  gear.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = popover.hidden;
    closeAll();
    popover.hidden = !open;
    gear.setAttribute('aria-expanded', String(open));
  });
  popover.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

  function openRowMenu(id, anchor) {
    closeAll();
    const job = jobs.get(id);
    if (!job) return;
    menuJobId = id;
    const item = (a) => menu.querySelector(`[data-action="${a}"]`);
    item('saveAs').hidden = !(job.status === 'done' && !job.savedPath);
    item('reveal').hidden = !job.savedPath;
    item('reveal').textContent = t(isMac ? 'menuRevealMac' : 'menuRevealWin');
    item('copyError').hidden = job.status !== 'error';
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.right - m.width, window.innerWidth - m.width - 8))}px`;
    const below = r.bottom + 4;
    menu.style.top = `${below + m.height > window.innerHeight - 8 ? r.top - m.height - 4 : below}px`;
    menu.querySelector('button:not([hidden])')?.focus();
  }

  list.addEventListener('click', (e) => {
    const more = e.target.closest('.more');
    if (!more) return;
    e.stopPropagation();
    openRowMenu(more.closest('.row').dataset.id, more);
  });
  list.addEventListener('keydown', (e) => {
    const row = e.target.closest('.row');
    if (!row) return;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      const next = row.nextElementSibling || row.previousElementSibling;
      api.removeJob(row.dataset.id);
      if (next) next.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      (e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling)?.focus();
    } else if (e.key === 'Enter') {
      openRowMenu(row.dataset.id, row.querySelector('.more'));
    }
  });

  menu.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || !menuJobId) return;
    e.stopPropagation();
    const id = menuJobId;
    closeAll();
    switch (btn.dataset.action) {
      case 'saveAs': {
        const res = await api.saveOneAs(id);
        if (res.saved) setStatus([t('statusSavedOne', { path: res.filePath })]);
        else if (res.message) setStatus([t('statusFailed', { n: 1 }), res.message]);
        break;
      }
      case 'reveal': api.reveal(id); break;
      case 'copyError': api.copyErrorDetail(id); break;
      case 'remove': api.removeJob(id); break;
    }
  });

  $('#clear').addEventListener('click', () => { api.clearJobs(); setStatus([]); });

  // ── Saving ─────────────────────────────────────────────────

  async function saveAll() {
    if (saving) return;
    if ($('#save-all').disabled) { setStatus([t('statusNothingToSave')]); return; }
    saving = true;
    $('#save-all').disabled = true;
    try {
      const r = await api.saveAll();
      if (r.cancelled || r.busy) return;
      setStatus([
        r.saved ? t('statusSaved', { n: r.saved }) : '',
        r.skippedOptimized ? t('statusOptimized', { n: r.skippedOptimized }) : '',
        r.failed.length ? t('statusFailed', { n: r.failed.length }) : '',
        r.failed.length ? t('statusFailedDetail', r.failed[0]) : '',
      ]);
    } finally {
      saving = false;
      settings = await api.getSettings();
      renderSettings();
      renderSummary();
    }
  }
  $('#save-all').addEventListener('click', saveAll);

  // ── About & menu commands ──────────────────────────────────

  const about = /** @type {HTMLDialogElement} */ ($('#about'));
  $('#about-gs').textContent = info.gsVersion ? `Ghostscript ${info.gsVersion}` : '';
  $('#about-company').textContent = `© 2026 ${info.company.name}`;
  $('#about-country').textContent = info.company.country;
  for (const btn of about.querySelectorAll('[data-link]')) {
    btn.addEventListener('click', () => api.openLink(btn.dataset.link));
  }
  const openAbout = () => { closeAll(); if (!about.open) about.showModal(); };
  $('#about-open').addEventListener('click', openAbout);

  api.onMenuCommand((cmd) => {
    if (cmd === 'open') pick();
    else if (cmd === 'saveAll') saveAll();
    else if (cmd === 'about') openAbout();
  });
})();
