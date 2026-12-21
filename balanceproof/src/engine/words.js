// words.js — turn positioned text items into words and lines.
// The engine is source-agnostic: pdf.js items (or OCR boxes) are normalised here.
// Coordinates: x grows right, y grows DOWN (top-left origin), unit = PDF points.

// Approximate advance widths (in em) for a Helvetica-like face. Only used to
// place words *inside* a multi-word text item, then rescaled to the real width.
function relWidth(ch) {
  if (ch >= '0' && ch <= '9') return 0.556;
  if (ch === ' ' || ch === '\u00a0') return 0.278;
  if (',.:;\'|!ijl'.includes(ch)) return 0.25;
  if ('-()[]/\\frt"*'.includes(ch)) return 0.33;
  if ('mwMW@%'.includes(ch)) return 0.85;
  if (ch >= 'A' && ch <= 'Z') return 0.68;
  return 0.53;
}

/**
 * Split one text item into words with estimated x-ranges.
 * item: { str, x, y, w, h, mono? }  (y = baseline, top-origin)
 */
export function itemToWords(item, page) {
  const s = item.str;
  if (!s || !s.trim()) return [];
  const widths = [];
  let total = 0;
  for (const ch of s) {
    const w = item.mono ? 1 : relWidth(ch);
    widths.push(w);
    total += w;
  }
  const scale = total > 0 ? item.w / total : 0;
  const out = [];
  let acc = 0, start = -1, startAcc = 0, i = 0, cur = '';
  const flush = (endAcc) => {
    if (start < 0) return;
    out.push({ str: cur, x0: item.x + startAcc * scale, x1: item.x + endAcc * scale, y: item.y, h: item.h, page, ...(item.conf === undefined ? null : { conf: item.conf }) });
    start = -1; cur = '';
  };
  for (const ch of s) {
    const isSpace = ch === ' ' || ch === '\u00a0' || ch === '\t' || ch === '\u202f' || ch === '\u2009';
    if (isSpace) flush(acc);
    else {
      if (start < 0) { start = i; startAcc = acc; }
      cur += ch;
    }
    acc += widths[i++];
  }
  flush(acc);
  return out;
}

/**
 * Group words into visual lines.
 * pages: [{ width, height, items: [{str,x,y,w,h,mono}] }]
 * returns lines: [{ page, y, h, x0, x1, words, text, pageWidth }]
 */
export function buildLines(pages) {
  const lines = [];
  pages.forEach((pg, pi) => {
    const words = [];
    for (const it of dedupe(pg.items)) for (const w of itemToWords(it, pi)) words.push(w);
    words.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    let cur = null;
    const pageLines = [];
    for (const w of words) {
      const tol = Math.max(1.5, 0.38 * Math.min(w.h || 8, cur ? cur.h : w.h || 8));
      if (cur && Math.abs(w.y - cur.y) <= tol) {
        cur.words.push(w);
        cur.y = (cur.y * (cur.words.length - 1) + w.y) / cur.words.length;
        cur.h = Math.max(cur.h, w.h || 0);
      } else {
        cur = { page: pi, y: w.y, h: w.h || 8, words: [w], pageWidth: pg.width, pageHeight: pg.height };
        pageLines.push(cur);
      }
    }
    for (const ln of pageLines) {
      ln.words.sort((a, b) => a.x0 - b.x0);
      ln.words = mergeGlued(ln.words);
      ln.x0 = ln.words[0].x0;
      ln.x1 = ln.words[ln.words.length - 1].x1;
      ln.text = ln.words.map((w) => w.str).join(' ');
      lines.push(ln);
    }
  });
  lines.forEach((ln, i) => { ln.idx = i; });
  return lines;
}

// Some PDFs print bold text by drawing it twice, a fraction of a point apart. Left alone, every bold amount would be
// read twice. The same string at the same spot is one piece of text.
// Some banks' files also carry marker text that is not meant to be seen ("*start*deposits and additions"); it can sit on
// the same line as a real heading, so it is dropped here, piece by piece, and not as a whole line later.
function dedupe(items) {
  const seen = new Map(), out = [];
  for (const it of items) {
    if (typeof it.str !== 'string' || !it.str.trim() || /^\s*\*(start|end)\*/i.test(it.str)) continue;
    const spots = seen.get(it.str);
    if (spots && spots.some((p) => Math.abs(p.x - it.x) <= 1 && Math.abs(p.y - it.y) <= 1)) continue;
    if (spots) spots.push(it); else seen.set(it.str, [it]);
    out.push(it);
  }
  return out;
}

// Some PDFs emit one glyph run per character or split "1,234" + ".56".
// Glue fragments that visibly touch (gap far smaller than a space).
function mergeGlued(words) {
  const out = [];
  for (const w of words) {
    const p = out[out.length - 1];
    if (p) {
      const gap = w.x0 - p.x1;
      const em = Math.max(p.h, w.h, 4);
      if (gap < 0.12 * em && gap > -0.5 * em) {
        p.str += w.str; p.x1 = Math.max(p.x1, w.x1); p.h = Math.max(p.h, w.h);
        if (w.conf !== undefined) p.conf = Math.min(p.conf === undefined ? 100 : p.conf, w.conf);   // a word read by OCR is as sure as its least sure piece
        continue;
      }
    }
    out.push({ ...w });
  }
  return out;
}

/**
 * Adapter: pdf.js TextContent -> engine page.
 * viewport: { width, height, transform }, textContent: { items, styles }
 */
export function pageFromPdfjs(viewport, textContent) {
  const [va, vb, vc, vd, ve, vf] = viewport.transform;
  const items = [];
  for (const it of textContent.items) {
    if (typeof it.str !== 'string' || !it.str.trim()) continue;
    const [a, b, c, d, e, f] = it.transform;
    // viewport * item transform
    const ta = va * a + vc * b, tb = vb * a + vd * b;
    const tc = va * c + vc * d, td = vb * c + vd * d;
    const tx = va * e + vc * f + ve, ty = vb * e + vd * f + vf;
    if (Math.abs(tb) > 0.2 * Math.abs(ta)) continue; // rotated text (margins, watermarks)
    const h = Math.hypot(tc, td) || it.height || 8;
    const st = textContent.styles && textContent.styles[it.fontName];
    items.push({ str: it.str, x: tx, y: ty, w: it.width * Math.hypot(va, vb), h, mono: !!(st && st.fontFamily === 'monospace') });
  }
  return { width: viewport.width, height: viewport.height, items };
}
