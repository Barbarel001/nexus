#!/usr/bin/env node
// demo.mjs — records the demo described in marketing/launch-posts.md from the built site, in headless Chromium.
// Everything on screen is the real page doing the real thing: a generated statement is converted, a row is deleted,
// the network is switched off and the file is converted again. Only the captions, the pointer dot, the network badge
// (which prints what the browser itself reports) and the last card are drawn on top.
//   npm run demo          -> marketing/assets/demo.mp4, demo-short.gif and two screenshots
// Without ffmpeg it leaves demo.webm instead of the mp4 and the gif.
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const outDir = path.join(root, 'marketing/assets'), W = 1280, H = 720, BAR = 84;
const PORT = 4700 + Math.floor(Math.random() * 200), BASE = `http://localhost:${PORT}/nexus/`;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-demo-'));
spawnSync(process.execPath, [path.join(root, 'tools/make-fixtures.mjs'), tmp, 'us_signed'], { stdio: 'inherit' });
const pdf = path.join(tmp, 'northwind-january.pdf');
await fs.rename(path.join(tmp, 'us_signed.pdf'), pdf);
await fs.mkdir(outDir, { recursive: true });

const server = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), 'dist', '--port', String(PORT), '--base', '/nexus/'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
const marks = [];
let webm = null;

// ---------- the film
{
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: tmp, size: { width: W, height: H } } });
  const page = await ctx.newPage(), t0 = Date.now();
  const wait = (ms) => page.waitForTimeout(ms), mark = (name) => marks.push([name, (Date.now() - t0) / 1000]);
  const overlay = () => page.evaluate((bar) => {
    if (document.getElementById('demo-cap')) return;
    const mk = (id, css) => { const d = document.createElement('div'); d.id = id; d.style.cssText = css; document.body.append(d); return d; };
    mk('demo-cap', `position:fixed;left:0;right:0;bottom:0;z-index:99999;height:${bar}px;display:flex;align-items:center;justify-content:center;padding:0 28px;background:rgba(15,23,42,.96);color:#fff;font:600 26px/1.25 system-ui,sans-serif;text-align:center;transition:opacity .25s;opacity:0`);
    mk('demo-dot', 'position:fixed;left:0;top:0;z-index:99998;width:38px;height:38px;margin:-19px 0 0 -19px;box-sizing:border-box;border-radius:50%;border:3px solid rgba(217,119,6,.95);background:rgba(245,158,11,.16);box-shadow:0 2px 10px rgba(0,0,0,.25);transition:transform .6s cubic-bezier(.3,.7,.3,1);transform:translate(640px,300px);pointer-events:none');
    const net = mk('demo-net', 'position:fixed;right:16px;top:14px;z-index:99999;padding:7px 14px;border-radius:999px;font:700 15px/1 system-ui,sans-serif;display:none');
    const show = () => { net.textContent = navigator.onLine ? 'Network: on' : 'Network: off'; net.style.background = navigator.onLine ? '#e2e8f0' : '#b91c1c'; net.style.color = navigator.onLine ? '#0f172a' : '#fff'; };
    addEventListener('online', show); addEventListener('offline', show); show();
  }, BAR);
  const caption = async (text) => { await overlay(); await page.evaluate((t) => { const c = document.getElementById('demo-cap'); c.textContent = t; c.style.opacity = t ? 1 : 0; }, text); };
  // bring an element to a given height on screen, clear of the caption bar
  const bring = async (loc, top = 14) => { await loc.evaluate((el, y) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - y, behavior: 'smooth' }), top); await wait(700); };
  const pointAt = async (loc, dx = 0.5) => {
    await overlay();
    const b = await loc.boundingBox();
    await page.evaluate(([x, y]) => { document.getElementById('demo-dot').style.transform = `translate(${x}px,${y}px)`; }, [b.x + b.width * dx, b.y + b.height / 2]);
    await wait(750);
  };
  const drop = async () => {
    await page.locator('#bp-file').setInputFiles(pdf);
    await page.locator('.bp-stamp').first().waitFor({ timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector('.bp-busy'), null, { timeout: 20000 });
  };
  const doc = page.locator('.bp-doc').first();

  try {
    // 1. the statement itself, drawn by the same PDF library the converter uses
    await page.goto(`${BASE}terms/`, { waitUntil: 'load' });
    const b64 = (await fs.readFile(pdf)).toString('base64');
    await page.evaluate(async ([data, base]) => {
      const lib = await import(`${base}assets/vendor/pdfjs/pdf.min.js`);
      lib.GlobalWorkerOptions.workerSrc = `${base}assets/vendor/pdfjs/pdf.worker.min.js`;
      const d = await lib.getDocument({ data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), standardFontDataUrl: `${base}assets/vendor/pdfjs/standard_fonts/` }).promise;
      const p = await d.getPage(1), vp = p.getViewport({ scale: 1.45 });
      const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
      cv.style.cssText = 'display:block;margin:24px auto;box-shadow:0 6px 30px rgba(0,0,0,.35);background:#fff';
      document.body.innerHTML = ''; document.body.style.cssText = 'margin:0;background:#475569;overflow:hidden';
      document.body.append(cv);
      await p.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }, [b64, new URL(BASE).pathname]);
    mark('statement');
    await caption('A bank statement, as a PDF.');
    await page.evaluate(() => { document.getElementById('demo-dot').style.display = 'none'; });   // nothing to point at yet
    await wait(2300);
    await caption('Converters hand you a tidy file. But is it complete?');
    await wait(3200);

    // 2. the converter: drop the file, the proof lands
    await page.goto(BASE, { waitUntil: 'load' });
    await caption('Drop the PDF on the page.');
    await bring(page.locator('#bp-drop'), 130);
    await pointAt(page.locator('#bp-drop'), 0.18);
    await wait(1300);
    mark('drop');
    await drop();
    await bring(doc);
    mark('reconciled');
    await caption('Every row is added up against the balances printed on the statement.');
    await pointAt(doc.locator('.bp-stamp'), 1.12);
    await wait(3000);
    await caption('Opening + money in − money out = closing. To the penny.');
    await pointAt(doc.locator('.bp-eq'), 0.82);
    await wait(3400);

    // 3. a missing row
    await caption('Here is what a missing row looks like. Delete one.');
    const row = doc.locator('tr[data-id]').nth(3), del = row.locator('[data-act="del"]');
    const gone = (await row.locator('td.am').innerText()).trim();
    await row.evaluate((tr) => { tr.style.outline = '3px solid #d97706'; tr.style.outlineOffset = '-3px'; });
    await pointAt(del);
    await wait(1700);
    await del.click();
    mark('missing');
    await wait(900);
    // say the amount only if the page itself reports that difference
    const said = (await doc.locator('.bp-proof p').innerText()).includes(`Off by ${gone.replace(/^[-−]/, '')}`);
    await caption(said ? `The stamp turns red: off by ${gone.replace(/^[-−]/, '')}, exactly the row that went missing.` : 'The stamp turns red and shows the exact difference.');
    await pointAt(doc.locator('.bp-stamp'), 1.12);
    await wait(4500);

    // 4. the same file again, with the network switched off
    await doc.locator('[data-act="remove"]').click();
    await page.evaluate(() => { document.getElementById('demo-net').style.display = 'block'; });
    await bring(page.locator('#bp-drop'), 130);
    await caption('Now switch the network off.');
    await wait(1200);
    await ctx.setOffline(true);
    mark('offline');
    await wait(1800);
    await caption('Drop the same statement again.');
    await pointAt(page.locator('#bp-drop'), 0.18);
    await wait(900);
    await drop();
    await bring(doc);
    await caption('It still converts and still reconciles: the statement never leaves your device.');
    await pointAt(doc.locator('.bp-stamp'), 1.12);
    await wait(4200);

    // 5. last card
    await page.evaluate(([a, b]) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#0f172a;color:#fff;text-align:center;padding:0 110px';
      d.innerHTML = '<div style="font:700 48px/1.2 system-ui,sans-serif"></div><div style="font:400 26px/1.45 system-ui,sans-serif;color:#cbd5e1"></div>';
      d.children[0].textContent = a; d.children[1].textContent = b; document.body.append(d);
    }, ['BalanceProof', 'Bank statement PDFs to CSV, Excel and QBO files. Converted on your device, checked to the penny.']);
    mark('end');
    await wait(3400);
  } finally {
    const video = page.video();
    await ctx.close();
    if (video) webm = await video.path();
  }
}

// ---------- two still pictures, sharp enough for a post
{
  const ctx = await browser.newContext({ viewport: { width: W, height: 800 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'load' });
  await page.locator('#bp-file').setInputFiles(pdf);
  const doc = page.locator('.bp-doc').first();
  await doc.locator('.bp-stamp').waitFor({ timeout: 20000 });
  const shot = async (name) => {
    await doc.evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 14));
    const b = await doc.boundingBox();
    await page.screenshot({ path: path.join(outDir, name), clip: { x: b.x - 14, y: 0, width: b.width + 28, height: 560 } });
  };
  await shot('stamp-reconciled.png');
  await doc.locator('[data-act="del"]').nth(3).click();
  await page.waitForSelector('.bp-stamp.bad');
  await shot('stamp-missing-row.png');
  await ctx.close();
}
await browser.close(); server.kill();

// ---------- files
const at = Object.fromEntries(marks);
console.log('scenes (seconds):', marks.map(([n, t]) => `${n} ${t.toFixed(1)}`).join(' | '));
if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0) {
  const run = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' }); if (r.status !== 0) console.error(r.stderr.slice(0, 400)); return r.status === 0; };
  await fs.rm(path.join(outDir, 'demo.webm'), { force: true });
  run(['-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-preset', 'slow', '-movflags', '+faststart', '-an', path.join(outDir, 'demo.mp4')]);
  // the short cut, as a gif: the drop, the proof and the missing row
  const from = Math.max(0, at.drop - 1.6), len = at.offline - from - 2.2, pal = path.join(tmp, 'pal.png'), vf = 'fps=6,scale=760:-1:flags=lanczos';
  if (run(['-ss', String(from), '-t', String(len), '-i', webm, '-vf', `${vf},palettegen=max_colors=64:stats_mode=diff`, pal]))
    run(['-ss', String(from), '-t', String(len), '-i', webm, '-i', pal, '-lavfi', `${vf}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`, path.join(outDir, 'demo-short.gif')]);
} else { await fs.copyFile(webm, path.join(outDir, 'demo.webm')); console.log('ffmpeg not found: demo.webm only'); }
await fs.rm(tmp, { recursive: true, force: true });
for (const f of (await fs.readdir(outDir)).sort()) console.log(`${f}  ${((await fs.stat(path.join(outDir, f))).size / 1024).toFixed(0)} KB`);
