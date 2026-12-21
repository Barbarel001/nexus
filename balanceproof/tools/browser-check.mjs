#!/usr/bin/env node
// browser-check.mjs — runs the built site in headless Chromium and checks what unit tests cannot:
// the page's security policy, pdf.js in a real browser, every fixture layout, exports, the Pro lock,
// offline conversion, and that no request ever leaves the site's own origin.
//   node tools/browser-check.mjs [--shot file.png]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 4173 + Math.floor(Math.random() * 500), BASE = `http://localhost:${PORT}/nexus/`;
const shot = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : null;
const fails = [], ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails.push(msg); };

const server = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), 'dist', '--port', String(PORT), '--base', '/nexus/'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const problems = [], outside = []; let offline = false;
  page.on('console', (m) => { if (m.type() === 'error' && !offline) problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(u); });
  // A request the browser cancelled itself (ERR_ABORTED) is not a failure: leaving a page does that to a download still in flight,
  // and every page fetches the PDF library in the background. Everything else is reported with its reason, and so is any HTTP error.
  page.on('requestfailed', (r) => { const why = (r.failure() || {}).errorText || ''; if (!offline && !/ERR_ABORTED/.test(why)) problems.push(`requestfailed: ${r.url()} ${why}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !offline) problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));

  // 1. home page, sample statement through pdf.js under the page's security policy
  await page.goto(BASE, { waitUntil: 'load' });
  ok(await page.locator('#bp-drop').isVisible(), 'home: drop zone is rendered');
  await page.getByRole('button', { name: 'US checking account' }).click();
  await page.locator('.bp-stamp').first().waitFor({ timeout: 20000 });
  ok(/Reconciled to the penny/i.test(await page.locator('.bp-stamp').first().innerText()), 'home: sample PDF converts and reconciles');
  const sampleRows = await page.locator('.bp-table tbody tr').count();
  ok(sampleRows > 20, `home: sample shows ${sampleRows} rows`);

  // 2. free CSV export, Pro lock on Excel
  const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="export"][data-format="csv"]').first().click()]);
  const csvText = await fs.readFile(await csv.path(), 'utf8');
  ok(csv.suggestedFilename().endsWith('.csv') && csvText.split('\r\n').length > sampleRows, `export: CSV downloads (${csv.suggestedFilename()})`);
  await page.locator('[data-act="export"][data-format="xlsx"]').first().click();
  ok(await page.locator('#bp-modal[open]').isVisible(), 'pro lock: Excel export opens the upgrade dialog on the free tier');
  await page.locator('#bp-modal form button').click();

  // 2b. the free allowance: three statements a day, then the upgrade dialog; a statement already exported stays free
  await page.locator('[data-act="remove"]').first().click();
  await page.evaluate(() => localStorage.clear());
  const four = ['us_signed', 'us_3col', 'card', 'de_comma'].map((f) => path.join(root, 'test/fixtures', `${f}.pdf`));
  await page.locator('#bp-file').setInputFiles(four);
  await page.waitForFunction(() => document.querySelectorAll('.bp-doc .bp-stamp').length >= 4, null, { timeout: 30000 });
  for (let i = 0; i < 3; i++) await Promise.all([page.waitForEvent('download'), page.locator('.bp-doc').nth(i).locator('[data-format="csv"]').click()]);
  await page.locator('.bp-doc').nth(3).locator('[data-format="csv"]').click();
  const blocked = await page.locator('#bp-modal[open]').isVisible();
  await page.locator('#bp-modal form button').click();
  const [again] = await Promise.all([page.waitForEvent('download'), page.locator('.bp-doc').nth(0).locator('[data-format="csv"]').click()]);
  ok(blocked && !!again, 'free tier: the fourth statement of the day asks for Pro, earlier ones can be downloaded again');
  for (let i = 0; i < 3; i++) await page.locator('[data-act="remove"]').first().click();

  // 3. every fixture layout, read from disk like a user's own files, with the network switched off
  await page.locator('[data-act="remove"]').first().click();
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('pdf.worker')));
  await ctx.setOffline(true); offline = true;
  const dir = path.join(root, 'test/fixtures');
  const names = (await fs.readdir(dir)).filter((f) => f.endsWith('.pdf')).sort();
  await page.locator('#bp-file').setInputFiles(names.map((f) => path.join(dir, f)));
  await page.waitForFunction((n) => document.querySelectorAll('.bp-doc').length === n && !document.querySelector('.bp-busy'), names.length, { timeout: 60000 });
  const cards = await page.locator('.bp-doc').evaluateAll((els) => els.map((el) => ({ name: el.querySelector('h3').textContent, stamps: [...el.querySelectorAll('.bp-stamp')].map((s) => s.textContent.trim()), rows: el.querySelectorAll('tbody tr').length, bad: el.querySelectorAll('tbody tr.bad').length })));
  let total = 0;
  for (const c of cards) {
    const truth = JSON.parse(await fs.readFile(path.join(dir, c.name.replace(/\.pdf$/, '.json')), 'utf8'));
    const want = truth.transactions.length; total += c.rows;
    ok(c.rows === want && c.bad === 0 && c.stamps.length > 0 && c.stamps.every((s) => /Reconciled|Verified/.test(s)), `offline: ${c.name} ${c.rows}/${want} rows, ${c.stamps.join(' | ')}`);
  }
  ok(cards.length === names.length, `offline: ${cards.length} statements converted with the network off (${total} rows)`);
  await ctx.setOffline(false); await page.waitForTimeout(300); offline = false;

  // 4. the proof reacts to edits: break an amount, then repair it
  const first = page.locator('.bp-doc').first();
  const cell = first.locator('td.am').first(), before = (await cell.innerText()).replace('−', '-').replace(/,/g, '');
  await cell.click(); await first.locator('td.am input').fill('999999.99'); await first.locator('td.am input').press('Enter');
  ok(/Does not reconcile/i.test(await first.locator('.bp-stamp').first().innerText()), 'proof: a wrong amount turns the stamp red');
  await first.locator('td.am').first().click(); await first.locator('td.am input').fill(before); await first.locator('td.am input').press('Enter');
  ok(/Reconciled|Verified/i.test(await first.locator('.bp-stamp').first().innerText()), 'proof: repairing it turns the stamp green again');

  // 4a. every control on a statement card does what it says (each one redraws the card, which is where bugs hide)
  const green = async () => /Reconciled|Verified/i.test(await first.locator('.bp-stamp').first().innerText());
  const red = async () => /Does not reconcile/i.test(await first.locator('.bp-stamp').first().innerText());
  const nRows = await first.locator('tbody tr').count();
  await first.locator('[data-act="flipall"]').click(); const flipped = await red();
  await first.locator('[data-act="flipall"]').click();
  ok(flipped && await green(), 'controls: flipping every sign breaks the proof, flipping back restores it');
  await first.locator('[data-act="flip"]').first().click(); const one = await red();
  await first.locator('[data-act="flip"]').first().click();
  ok(one && await green(), 'controls: flipping one row is caught and can be undone');
  const closing = (await first.locator('[data-act="bal"][data-field="closing"]').innerText()).replace(/,/g, '');
  await first.locator('[data-act="bal"][data-field="closing"]').click(); await first.locator('.bp-eq input').fill('1.00'); await first.locator('.bp-eq input').press('Enter');
  const wrongClose = await red();
  await first.locator('[data-act="bal"][data-field="closing"]').click(); await first.locator('.bp-eq input').fill(closing); await first.locator('.bp-eq input').press('Enter');
  ok(wrongClose && await green(), 'controls: a corrected closing balance is used by the proof');
  await first.locator('td.ds').first().click(); await first.locator('td.ds input').fill('EDITED DESCRIPTION'); await first.locator('td.ds input').press('Enter');
  ok((await first.locator('td.ds').first().innerText()) === 'EDITED DESCRIPTION' && await green(), 'controls: a description can be edited without disturbing the proof');
  await first.locator('[data-act="del"]').first().click();
  const afterDel = await first.locator('tbody tr').count(), delRed = await red();
  await first.locator('[data-act="addrow"]').click();
  ok(afterDel === nRows - 1 && delRed && (await first.locator('tbody tr').count()) === nRows, 'controls: deleting a row is caught, and a row can be added');
  await first.locator('select[data-opt="kind"]').selectOption('card'); const asCard = await first.locator('.bp-eq').first().innerText();
  await first.locator('select[data-opt="kind"]').selectOption('auto');      // re-reading the statement also discards the edits above
  ok(/previous balance/i.test(asCard) && await green() && (await first.locator('tbody tr').count()) === nRows, 'controls: the statement type can be switched and switched back');
  await first.locator('select[data-opt="dateOrder"]').selectOption('dmy'); await first.locator('select[data-opt="dateOrder"]').selectOption('auto');
  await first.locator('input[data-act="filter"]').check(); const hidden = await first.locator('tbody tr').count();
  await first.locator('input[data-act="filter"]').uncheck();
  ok(hidden === 0 && (await first.locator('tbody tr').count()) === nRows && await green(), 'controls: date order and the unproven-rows filter work');

  // 4b. a password-protected statement: asks for the password, rejects a wrong one, opens with the right one
  const before4b = await page.locator('.bp-doc').count();
  await page.locator('#bp-file').setInputFiles(path.join(root, 'test/assets/protected-sample.pdf'));
  const locked = page.locator('.bp-doc').nth(before4b);
  await locked.locator('input[type=password]').waitFor({ timeout: 20000 });
  await locked.locator('input[type=password]').fill('wrong'); await locked.locator('form button').click();
  await locked.locator('text=That password did not work').waitFor({ timeout: 20000 });
  await locked.locator('input[type=password]').fill('demo-1234'); await locked.locator('form button').click();
  await locked.locator('.bp-stamp').waitFor({ timeout: 20000 });
  ok(/Reconciled/i.test(await locked.locator('.bp-stamp').first().innerText()) && (await locked.locator('tbody tr').count()) === 60, 'password: a protected PDF is refused with a wrong password and converts with the right one');
  await locked.locator('[data-act="remove"]').click();

  // 5. Pro: every format downloads, and the combined file too
  await page.evaluate(() => localStorage.setItem('bp.license', JSON.stringify({ status: 'active' })));
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage')));
  for (const f of ['xlsx', 'qbo', 'ofx', 'qfx', 'qif', 'json']) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-act="export"][data-format="${f}"]`).first().click()]);
    const size = (await fs.stat(await d.path())).size;
    ok(d.suggestedFilename().endsWith(`.${f}`) && size > 200, `pro: ${f.toUpperCase()} downloads (${size} bytes)`);
  }
  const [comb] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="combine"][data-format="csv"]').click()]);
  ok((await fs.readFile(await comb.path(), 'utf8')).split('\r\n').length > total, 'pro: combined CSV holds every row from every statement');
  if (shot) { await page.locator('[data-act="remove"]').nth(1).scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: shot, fullPage: false }); }
  await page.evaluate(() => localStorage.clear());

  // 6. a landing page two levels down finds the app, its styles and the samples
  await page.goto(`${BASE}convert/chase/`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'UK current account' }).click();
  await page.locator('.bp-stamp').first().waitFor({ timeout: 20000 });
  ok(/Reconciled/i.test(await page.locator('.bp-stamp').first().innerText()), 'landing page: converter works from convert/chase/');

  // 7. activation page: loads cleanly and says it is not switched on
  await page.goto(`${BASE}activate/`, { waitUntil: 'load' });
  ok(/not switched on/.test(await page.locator('#bp-activate-result').innerText()), 'activate: reports that checkout is not configured');

  // 8. every other page renders without errors
  const sitemap = await (await fetch(`${BASE}sitemap.xml`)).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/^https?:\/\/[^/]+\/nexus\//, BASE));
  let seen = 0;
  for (const u of urls) { const r = await page.goto(u, { waitUntil: 'domcontentloaded' }); if (r.status() === 200 && (await page.locator('h1').count()) === 1) seen++; else problems.push(`page ${u} -> ${r.status()}`); }
  ok(seen === urls.length, `pages: ${seen}/${urls.length} pages from the sitemap load with one h1`);

  ok(outside.length === 0, `privacy: no request left the site's origin${outside.length ? ` (${[...new Set(outside)].join(', ')})` : ''}`);
  const real = problems.filter((p) => !/favicon/.test(p));
  ok(real.length === 0, `clean: no console errors, CSP violations or failed requests${real.length ? `\n     ${[...new Set(real)].slice(0, 12).join('\n     ')}` : ''}`);
} finally { await browser.close(); server.kill(); }
console.log(fails.length ? `\n${fails.length} check(s) failed` : '\nall browser checks passed');
process.exit(fails.length ? 1 : 0);
