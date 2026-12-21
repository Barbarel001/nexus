#!/usr/bin/env node
// build.mjs — assembles the static site.
//   node tools/build.mjs              -> dist/           the hosted site (every page)
//   node tools/build.mjs --artifact   -> dist-artifact/  one-page preview build with Pro unlocked
//   node tools/build.mjs --config other.json --out dist-test   build with other settings (used by the browser check)
// Set SITE_URL to override siteUrl from site.config.json.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { page, MARK, polarApi } from '../src/site/layout.mjs';
import { corePages } from '../src/site/content.mjs';
import { landingPages } from '../src/site/landings.mjs';
import { loadPages } from './pdf-node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifact = process.argv.includes('--artifact');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
// --out is emptied before the build, so it may only name a folder directly inside the project whose name starts with "dist".
const outName = arg('--out') || (artifact ? 'dist-artifact' : 'dist');
if (!/^dist[\w-]*$/.test(outName)) { console.error('--out must be a folder name starting with "dist", inside the project'); process.exit(2); }
const out = path.join(root, outName);
const nm = (...p) => path.join(root, 'node_modules', ...p);
const cfg = JSON.parse(await fs.readFile(arg('--config') ? path.resolve(arg('--config')) : path.join(root, 'site.config.json'), 'utf8'));
if (process.env.SITE_URL) cfg.siteUrl = process.env.SITE_URL;
if (!cfg.siteUrl.endsWith('/')) cfg.siteUrl += '/';
cfg.artifact = artifact;
// checkout.keyHashes is public (this repository and the built site both show it), so it may only ever hold hashes.
cfg.checkout.keyHashes = cfg.checkout.keyHashes || [];
cfg.checkout.keyHashes.forEach((h, i) => { if (!/^[0-9a-f]{64}$/.test(h)) { console.error(`checkout.keyHashes: entry ${i + 1} is not a SHA-256 hash. Never put a licence key itself in site.config.json: run "node tools/licence-key.mjs --hash YOUR-KEY" and store the hash it prints.`); process.exit(2); } });

const write = async (rel, data) => { const f = path.join(out, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, data); };
const copy = async (from, rel) => { const f = path.join(out, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.copyFile(from, f); };
const copyDir = async (from, rel) => { for (const e of await fs.readdir(from, { withFileTypes: true })) if (e.isFile()) await copy(path.join(from, e.name), path.join(rel, e.name)); };

await fs.rm(out, { recursive: true, force: true });

// ---- the converter: engine, UI, fonts, pdf.js
await copyDir(path.join(root, 'src/engine'), 'assets/engine');
for (const f of artifact ? ['app.js', 'app.css'] : ['app.js', 'app.css', 'activate.js', 'key.js']) await copy(path.join(root, 'src/app', f), `assets/app/${f}`);
await copy(nm('@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2'), 'assets/fonts/archivo-latin-wdth-normal.woff2');
await copy(nm('@fontsource-variable/archivo/LICENSE'), 'assets/fonts/LICENSE-archivo.txt');
for (const w of [400, 500, 600]) await copy(nm(`@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-${w}-normal.woff2`), `assets/fonts/ibm-plex-mono-latin-${w}-normal.woff2`);
await copy(nm('@fontsource/ibm-plex-mono/LICENSE'), 'assets/fonts/LICENSE-ibm-plex-mono.txt');
await copy(nm('pdfjs-dist/legacy/build/pdf.min.mjs'), 'assets/vendor/pdfjs/pdf.min.js');
await copy(nm('pdfjs-dist/legacy/build/pdf.worker.min.mjs'), 'assets/vendor/pdfjs/pdf.worker.min.js');
await copy(nm('pdfjs-dist/LICENSE'), 'assets/vendor/pdfjs/LICENSE.txt');
if (!artifact) for (const f of await fs.readdir(nm('pdfjs-dist/standard_fonts'))) await copy(nm('pdfjs-dist/standard_fonts', f), `assets/vendor/pdfjs/standard_fonts/${f}${path.extname(f) ? '' : '.txt'}`);
if (!artifact) await copyDir(nm('pdfjs-dist/cmaps'), 'assets/vendor/pdfjs/cmaps');   // the preview host cannot serve these optional files

// ---- sample statements (synthetic, made by tools/make-fixtures.mjs)
const SAMPLES = [['us_sections', 'us-checking', 'US checking account'], ['dateless_same_day', 'uk-current-account', 'UK current account'], ['card', 'credit-card', 'Credit card'], ['in_lakh', 'india-savings', 'Indian savings account']];
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-samples-'));
const samples = [];
for (const [fixture, slug, label] of SAMPLES) {
  execFileSync(process.execPath, [path.join(root, 'tools/make-fixtures.mjs'), tmp, fixture], { stdio: 'inherit' });
  const pdf = path.join(tmp, `${fixture}.pdf`);
  if (artifact) {
    // The preview cannot carry PDFs, so it ships the text pdf.js extracts from the sample instead.
    const r2 = (n) => Math.round(n * 100) / 100;
    const pages = (await loadPages(pdf)).map((p) => ({ width: p.width, height: p.height, items: p.items.map((i) => ({ str: i.str, x: r2(i.x), y: r2(i.y), w: r2(i.w), h: r2(i.h), ...(i.mono ? { mono: true } : {}) })) }));
    await write(`samples/${slug}.json`, JSON.stringify({ name: `sample-${slug}.pdf`, pages }));
    samples.push({ file: `samples/${slug}.json`, label });
  } else {
    await copy(pdf, `samples/sample-${slug}.pdf`);
    samples.push({ file: `samples/sample-${slug}.pdf`, label });
  }
}
await fs.rm(tmp, { recursive: true, force: true });

// ---- settings the browser needs (nothing secret belongs in this file)
const client = {
  brand: cfg.brand, preview: artifact, free: cfg.free, samples, autoSample: artifact ? samples[0].file : null,
  supportEmail: cfg.supportEmail, checkoutUrl: cfg.checkout.proUrl, price: { pro: cfg.price.pro, terms: cfg.price.terms },
  license: cfg.checkout.provider === 'key' ? { provider: 'key', keyHashes: cfg.checkout.keyHashes }
    : { provider: cfg.checkout.provider, polarApi: polarApi(cfg), polarOrganizationId: cfg.checkout.polarOrganizationId, gumroadProductId: cfg.checkout.gumroadProductId },
};
await write('assets/app/config.js', `// Generated by tools/build.mjs from site.config.json.\nexport default ${JSON.stringify(client, null, 2)};\n`);

// ---- icons
await write('assets/favicon.svg', MARK.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(' aria-hidden="true"', '').replace('var(--tick)', '#1c8a55').replace('>', '><style>path{color:#16213a}@media(prefers-color-scheme:dark){path{color:#e9eee6}}</style>'));
if (!artifact) await copy(path.join(root, 'src/site/og.png'), 'assets/og.png').catch(() => console.warn('warn: src/site/og.png is missing (run: node tools/og.mjs)'));

// ---- pages
let pages = [...corePages(cfg), ...landingPages(cfg)];
if (artifact) pages = pages.filter((p) => p.path === '');
for (const p of pages) await write(path.join(p.path, 'index.html'), page(p, cfg));

if (!artifact) {
  const base = new URL(cfg.siteUrl).pathname;
  await write('404.html', page({ path: '404.html', rel: base, noindex: true, title: `Page not found | ${cfg.brand}`, description: 'That page does not exist.', body: `<div class="hero"><h1>That page is not here</h1><p class="lede">The address may have changed. The converter is on the <a href="${base}">home page</a>.</p></div>` }, cfg));
  const today = new Date().toISOString().slice(0, 10);
  const listed = pages.filter((p) => !p.noindex);
  await write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map((p) => `<url><loc>${cfg.siteUrl}${p.path}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  await write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${cfg.siteUrl}sitemap.xml\n`);
  await write('.nojekyll', '');
  if (cfg.customDomain) await write('CNAME', cfg.customDomain + '\n');
}

// ---- check every internal link and asset reference
const files = new Set();
const walk = async (dir) => { for (const e of await fs.readdir(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) await walk(f); else files.add(path.relative(out, f).split(path.sep).join('/')); } };
await walk(out);
const broken = [];
for (const p of pages) {
  const html = await fs.readFile(path.join(out, p.path, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const ref = m[1];
    if (/^(https?:|mailto:|data:|#)/.test(ref)) continue;
    let target = path.posix.normalize(path.posix.join(p.path, ref.split('#')[0]));
    if (target === '.' || target === './') target = '';
    if (target.startsWith('..')) { broken.push(`${p.path || '/'} -> ${ref} (leaves the site)`); continue; }
    if (target === '' || target.endsWith('/')) target += 'index.html';
    if (!files.has(target)) broken.push(`${p.path || '/'} -> ${ref}`);
  }
}
if (broken.length) { console.error(`broken links:\n  ${broken.join('\n  ')}`); process.exit(1); }

const size = async (dir) => { let n = 0; for (const f of files) n += (await fs.stat(path.join(out, f))).size; return n; };
console.log(`${artifact ? 'preview' : 'site'}: ${pages.length} pages, ${files.size} files, ${((await size(out)) / 1e6).toFixed(1)} MB -> ${path.relative(root, out)}/`);
if (!artifact) {
  const todo = [];
  if (!cfg.checkout.proUrl) todo.push('checkout.proUrl is empty: the Buy buttons say "Checkout opens soon"');
  if (cfg.checkout.provider === 'key') { if (!cfg.checkout.keyHashes.length) todo.push('checkout.keyHashes is empty: the Activate page is switched off (run: node tools/licence-key.mjs --save)'); }
  else if (cfg.checkout.provider === 'polar' ? !cfg.checkout.polarOrganizationId : !cfg.checkout.gumroadProductId) todo.push('no licence provider id: the Activate page is switched off');
  if (!cfg.supportEmail) todo.push('supportEmail is empty: no contact address is shown');
  if (cfg.checkout.provider === 'polar' && cfg.checkout.polarSandbox) todo.push('checkout.polarSandbox is on: licence keys are checked against the Polar sandbox, not real sales');
  if (!cfg.legal.owner) todo.push('legal.owner is empty: the Terms page does not say who runs the site');
  for (const t of todo) console.warn(`todo: ${t}`);
}
