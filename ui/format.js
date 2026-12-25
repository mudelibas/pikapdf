'use strict';
(function (root) {
  const UNITS = { fr: ['Ko', 'Mo', 'Go'], ru: ['КБ', 'МБ', 'ГБ'] };

  function formatBytes(n, locale) {
    const sep = locale === 'en' ? '.' : ',';
    if (n < 1024) return `${n} ${UNITS[locale] ? { fr: 'o', ru: 'Б' }[locale] : 'B'}`;
    const units = UNITS[locale] || ['KB', 'MB', 'GB'];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    return `${v.toFixed(1).replace('.', sep)} ${units[i]}`;
  }

  function savingsPercent(before, after) {
    if (!before) return 0;
    return Math.round((1 - after / before) * 100);
  }

  const api = { formatBytes, savingsPercent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PikaFormat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
