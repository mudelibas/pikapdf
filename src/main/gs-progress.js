'use strict';

const TOTAL_RE = /^Processing pages (\d+) through (\d+)\./;
const PAGE_RE = /^Page (\d+)$/;

/** Line-buffered parser for Ghostscript's pdfwrite stdout. */
function createProgressParser() {
  let buffer = '';
  return {
    feed(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      const events = [];
      for (const raw of lines) {
        const line = raw.trim();
        let m = TOTAL_RE.exec(line);
        if (m) {
          events.push({ type: 'total', total: Number(m[2]) - Number(m[1]) + 1 });
          continue;
        }
        m = PAGE_RE.exec(line);
        if (m) events.push({ type: 'page', page: Number(m[1]) });
      }
      return events;
    },
  };
}

module.exports = { createProgressParser };
