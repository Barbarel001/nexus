// ocr.js — a page that was read by OCR, turned into the positioned text the engine works on.
// It takes what any recogniser reports: lines with a baseline, words with a box and a confidence, in image pixels.
// Nothing here knows which recogniser was used, and nothing here decides what is a transaction: that stays with the
// engine, and the balance check stays the judge of whether the amounts were read correctly.

const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

// A scan is rarely straight. The slope of the long text lines says by how much; every point is turned back by that angle,
// about the middle of the page, so that rows are level and columns upright again.
export function skewOf(lines, pixelWidth) {
  const slopes = [];
  for (const ln of lines) {
    const run = ln.x1 - ln.x0;
    if (!(run >= 0.25 * pixelWidth) || ln.words.length < 3) continue;
    slopes.push((ln.y1 - ln.y0) / run);
  }
  if (slopes.length < 3) return 0;
  const a = Math.atan(median(slopes));
  return Math.abs(a) < 0.0006 ? 0 : a;          // under a thirtieth of a degree nothing moves by a visible amount
}

/**
 * lines: [{ x0, y0, x1, y1, height, words: [{ text, x0, y0, x1, y1, conf }] }]
 *        x0,y0 → x1,y1 is the baseline of the line; a word's box is its ink. All in pixels of the page image.
 * page:  { width, height } of the page in points, scale = pixels per point.
 * Returns an engine page; each item carries `conf` (0–100), the recogniser's own confidence in that word.
 */
export function pageFromOcr(lines, { width, height, scale }) {
  const k = 1 / scale, a = skewOf(lines, width * scale);
  const cos = Math.cos(a), sin = Math.sin(a), cx = (width * scale) / 2, cy = (height * scale) / 2;
  const turn = (x, y) => [cx + (x - cx) * cos + (y - cy) * sin, cy - (x - cx) * sin + (y - cy) * cos];
  const items = [];
  for (const ln of lines) {
    const run = ln.x1 - ln.x0, slope = run > 0 ? (ln.y1 - ln.y0) / run : Math.tan(a);
    const inks = ln.words.map((w) => w.y1 - w.y0);
    const h = (ln.height > 0 ? ln.height * 1.05 : median(inks) * 1.4) * k;
    for (const w of ln.words) {
      const text = (w.text || '').trim();
      if (!text) continue;
      const base = (x) => (run > 0 ? ln.y0 + slope * (x - ln.x0) : w.y1);
      const [xa, ya] = turn(w.x0, base(w.x0)), [xb] = turn(w.x1, base(w.x1));
      items.push({ str: text, x: xa * k, y: ya * k, w: Math.max(0.1, xb - xa) * k, h, conf: typeof w.conf === 'number' ? w.conf : 100 });
    }
  }
  return { width, height, items, ocr: { skew: a, words: items.length } };
}

// A scanned page is grey paper with grain, specks and soft ink. A recogniser wants ink on white. This works on the pixels
// of one page (RGBA, in place): it finds the tone of the paper and of the ink, wipes away dots too small to be part of
// a letter, evens out the grain, and stretches what is left so that paper is white and ink is black. A page that is
// already clean (white paper, no grain) is left exactly as it was.
export function cleanScan(px, w, h, tune = {}) {
  const n = w * h;
  let g = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  const tones = (img) => {
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[img[i]]++;
    let paper = 255, top = 0;
    for (let v = 96; v < 256; v++) if (hist[v] > top) { top = hist[v]; paper = v; }          // the commonest light tone is the paper
    let seen = 0, ink = 0;
    for (let v = 0; v < 256; v++) { seen += hist[v]; if (seen >= 0.002 * n) { ink = v; break; } }   // the darkest two thousandth is ink
    // Grain is how far the paper strays from its own tone. It is measured on the light side only: the dark side also
    // holds the soft edges of every letter, which are not grain.
    let count = 0, sq = 0;
    for (let v = paper; v < 256; v++) { count += hist[v]; sq += hist[v] * (v - paper) * (v - paper); }
    return { paper, ink, grain: Math.sqrt(sq / Math.max(1, count)) };
  };
  let t = tones(g);
  const first = t;
  if (t.paper - t.ink < 48 || (t.paper >= 250 && t.grain < 1.5)) return { ...t, changed: false };
  // a dark dot with no dark neighbour, or only one, is a speck and not a stroke
  const cut = (t.ink + t.paper) / 2 - 6, dark = (i) => g[i] < cut, spot = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    if (!dark(i)) continue;
    if (dark(i - 1) + dark(i + 1) + dark(i - w) + dark(i + w) + dark(i - w - 1) + dark(i - w + 1) + dark(i + w - 1) + dark(i + w + 1) <= 1) spot.push(i);
  }
  for (const i of spot) g[i] = t.paper;
  if (t.grain >= (tune.blurAt || 0)) {                 // every pixel becomes the mean of itself and its eight neighbours: grain and the ripples of a compressed image even out
    const row = new Uint16Array(n), out = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) row[i] = g[x ? i - 1 : i] + g[i] + g[x < w - 1 ? i + 1 : i];
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) out[i] = (row[y ? i - w : i] + row[i] + row[y < h - 1 ? i + w : i] + 4) / 9;
    g = out; t = tones(g);
  }
  // Paper ends a seventh of the way down to the ink, or three grains below its tone if that is further. Faint ink (a worn
  // copy) is darkened more than proportionally, so that the thin strokes of a slash or a decimal point are not lost;
  // strong ink is left as it is, so that letters do not fill in.
  const white = Math.max(t.ink + 0.5 * (t.paper - t.ink), t.paper - Math.max((tune.c ?? 0.14) * (t.paper - t.ink), (tune.k || 3) * t.grain)), span = white - t.ink;
  const gamma = tune.gamma || (t.paper - t.ink < (tune.faint || 140) ? 1.8 : 1), curve = new Uint8Array(256);
  for (let v = 0; v < 256; v++) curve[v] = v >= white ? 255 : v <= t.ink ? 0 : Math.round(Math.pow((v - t.ink) / span, gamma) * 255);
  for (let i = 0, j = 0; i < n; i++, j += 4) { px[j] = px[j + 1] = px[j + 2] = curve[g[i]]; px[j + 3] = 255; }
  return { ...t, raw: first.grain, white, gamma, changed: true };
}
