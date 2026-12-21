// The path a scanned statement takes before the engine sees it: page pixels are cleaned, recognised words are laid
// back on the page. No recogniser runs here: its output is imitated from the text layer of the generated statements,
// turned by an angle the way a crooked scan is, so that what is tested is this project's own code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPages } from '../tools/pdf-node.mjs';
import { parseStatement } from '../src/engine/statement.js';
import { buildLines } from '../src/engine/words.js';
import { compare } from '../tools/convert.mjs';
import { pageFromOcr, skewOf, cleanScan } from '../src/engine/ocr.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

// What a recogniser would report for a page of this statement scanned at `scale` pixels a point and `deg` degrees askew.
function asRecognised(pages, scale, deg) {
  const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  return pages.map((pg, pi) => {
    const cx = (pg.width * scale) / 2, cy = (pg.height * scale) / 2;
    const rot = (x, y) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
    const lines = buildLines([pg]).map((ln) => {
      const [x0, y0] = rot(ln.x0 * scale, ln.y * scale), [x1, y1] = rot(ln.x1 * scale, ln.y * scale);
      return {
        x0, y0, x1, y1, height: (ln.h * scale) / 1.05,
        words: ln.words.map((w) => {
          const [wx0, wy] = rot(w.x0 * scale, w.y * scale), [wx1] = rot(w.x1 * scale, w.y * scale);
          return { text: w.str, x0: wx0, y0: wy - 0.7 * w.h * scale, x1: wx1, y1: wy, conf: 90 + ((pi + w.str.length) % 7) };
        }),
      };
    });
    return { lines, page: { width: pg.width, height: pg.height, scale } };
  });
}

for (const [name, deg] of [['us_signed', 0], ['us_signed', 1.5], ['uk_lastline', -2], ['card_sections', 0.8], ['de_comma', -1.1], ['desc_above_row', 2.4], ['mono_line', -0.4]]) {
  test(`a scan ${deg}° askew is levelled before it is read: ${name}`, async () => {
    const truth = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
    const seen = asRecognised(await loadPages(path.join(dir, `${name}.pdf`)), 300 / 72, deg);
    const pages = seen.map((s) => pageFromOcr(s.lines, s.page));
    for (const pg of pages) assert.ok(Math.abs((pg.ocr.skew * 180) / Math.PI - deg) < 0.05, `skew found ${(pg.ocr.skew * 180) / Math.PI}`);
    const res = parseStatement(pages);
    const c = compare(res, truth);
    assert.deepEqual({ missing: c.missing, extra: c.extra }, { missing: [], extra: [] });
    assert.equal(res.reconciliation.status, truth.status);
  });
}

test('levelling puts every word back where the page printed it', async () => {
  const text = await loadPages(path.join(dir, 'us_signed.pdf'));
  const seen = asRecognised(text, 300 / 72, 1.5);
  const crooked = seen[0].lines.flatMap((ln) => ln.words), want = buildLines([text[0]]).flatMap((ln) => ln.words);
  const got = buildLines([pageFromOcr(seen[0].lines, seen[0].page)]).flatMap((ln) => ln.words);
  assert.equal(got.length, want.length);
  let moved = 0, off = 0;
  want.forEach((w, k) => {
    moved = Math.max(moved, Math.abs(crooked[k].x1 / (300 / 72) - w.x1));
    off = Math.max(off, Math.abs(got[k].x1 - w.x1), Math.abs(got[k].x0 - w.x0), Math.abs(got[k].y - w.y));
    assert.equal(got[k].str, w.str);
  });
  assert.ok(moved > 5, `the crooked scan had moved words by up to ${moved.toFixed(1)} points`);
  assert.ok(off < 0.2, `after levelling the largest error is ${off.toFixed(3)} points`);
});

test('too few long lines to judge an angle: the page is left as it lies', () => {
  const short = [{ x0: 10, y0: 10, x1: 60, y1: 14, height: 20, words: [{ text: 'a', x0: 10, y0: 0, x1: 20, y1: 10, conf: 90 }] }];
  assert.equal(skewOf(short, 2000), 0);
  const pg = pageFromOcr(short, { width: 500, height: 700, scale: 4 });
  assert.equal(pg.items.length, 1);
  assert.equal(pg.items[0].conf, 90);
});

test('the confidence of a recognised word travels with it, and text from a PDF carries none', () => {
  const page = { width: 600, height: 800, items: [
    { str: '12/', x: 50, y: 100, w: 14, h: 9, conf: 91 }, { str: '04', x: 64.2, y: 100, w: 10, h: 9, conf: 40 },      // two pieces that touch: one word
    { str: 'COFFEE', x: 120, y: 100, w: 40, h: 9, conf: 77 },
  ] };
  const words = buildLines([page])[0].words;
  assert.deepEqual(words.map((w) => [w.str, w.conf]), [['12/04', 40], ['COFFEE', 77]]);
  const plain = buildLines([{ width: 600, height: 800, items: [{ str: 'COFFEE 4.50', x: 120, y: 100, w: 70, h: 9 }] }])[0].words;
  assert.ok(plain.every((w) => !('conf' in w)));
});

// a page of grey, grainy paper with strokes on it and stray dots, as RGBA pixels
function paperPage(w, h, { paper, ink, grain, strokes = true }) {
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const px = new Uint8ClampedArray(w * h * 4), specks = [];
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = (i / w) | 0;
    const onStroke = strokes && y % 40 >= 18 && y % 40 < 21 && x > 30 && x < w - 30 && x % 90 < 60;   // dashes three pixels thick
    let v = (onStroke ? ink : paper) + (rnd() - 0.5) * 2 * grain;
    if (!onStroke && y % 40 === 5 && x % 97 === 11 && x < w - 2) { v = ink; specks.push(i); }           // lone dark pixels on bare paper
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255;
  }
  return { px, specks, at: (x, y) => px[(y * w + x) * 4] };
}

test('grey grainy paper becomes white, ink stays dark, lone dots go', () => {
  const w = 400, h = 320, pg = paperPage(w, h, { paper: 226, ink: 70, grain: 14 });
  const info = cleanScan(pg.px, w, h);
  assert.equal(info.changed, true);
  assert.ok(Math.abs(info.paper - 226) <= 3, `paper tone found ${info.paper}`);
  let bare = 0, white = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (y % 40 >= 14 && y % 40 < 25) continue;                         // near a stroke
    bare++; if (pg.at(x, y) === 255) white++;
  }
  assert.ok(white / bare > 0.995, `bare paper left white: ${(100 * white / bare).toFixed(2)}%`);
  for (const i of pg.specks) assert.equal(pg.px[i * 4], 255, 'a lone dot is gone');
  assert.ok(pg.at(45, 19) < 60 && pg.at(200, 19) < 60, `the middle of a stroke is dark: ${pg.at(45, 19)}`);
});

test('faint ink on a worn copy is darkened, not washed out', () => {
  const w = 400, h = 320, pg = paperPage(w, h, { paper: 224, ink: 150, grain: 10 });
  const info = cleanScan(pg.px, w, h);
  assert.equal(info.changed, true);
  assert.ok(pg.at(45, 19) < 90 && pg.at(200, 19) < 90, `a faint stroke comes out dark: ${pg.at(45, 19)}`);
});

test('a page that is already clean is not touched', () => {
  const w = 400, h = 320, pg = paperPage(w, h, { paper: 255, ink: 0, grain: 0 });
  const before = Uint8ClampedArray.from(pg.px);
  assert.equal(cleanScan(pg.px, w, h).changed, false);
  assert.deepEqual(pg.px, before);
  const blank = paperPage(w, h, { paper: 230, ink: 0, grain: 6, strokes: false });
  for (const i of blank.specks) blank.px[i * 4] = blank.px[i * 4 + 1] = blank.px[i * 4 + 2] = 230;      // nothing printed at all
  const was = Uint8ClampedArray.from(blank.px);
  assert.equal(cleanScan(blank.px, w, h).changed, false);
  assert.deepEqual(blank.px, was);
});
