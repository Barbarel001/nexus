// pdf-node.mjs — load a PDF in Node and hand its pages to the engine (tests + CLI).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pageFromPdfjs } from '../src/engine/words.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fontDir = path.join(root, 'node_modules/pdfjs-dist/standard_fonts') + '/';
const cmapDir = path.join(root, 'node_modules/pdfjs-dist/cmaps') + '/';

export async function loadPages(src, password) {
  const data = typeof src === 'string' ? new Uint8Array(fs.readFileSync(src)) : src;
  const task = pdfjs.getDocument({ data, password, standardFontDataUrl: fontDir, cMapUrl: cmapDir, cMapPacked: true, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    pages.push(pageFromPdfjs(vp, tc));
  }
  if (typeof task.destroy === 'function') await task.destroy();
  return pages;
}
