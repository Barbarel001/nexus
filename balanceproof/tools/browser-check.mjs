#!/usr/bin/env node
// browser-check.mjs — runs the built site in headless Chromium and checks what unit tests cannot:
// the page's security policy, pdf.js in a real browser, every fixture layout, exports, the Pro lock,
// offline conversion, and that no request ever leaves the site's own origin.
//   node tools/browser-check.mjs [--shot file.png]
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 4173 + Math.floor(Math.random() * 500), BASE = `http://localhost:${PORT}/nexus/`;
const shot = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : null;
const fails = [], ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails.push(msg); };
// Builds the site with other settings. The build prints its "todo:" lines as warnings, so both streams are kept.
const buildWith = (file, dir) => { const r = spawnSync(process.execPath, [path.join(root, 'tools/build.mjs'), '--config', file, '--out', dir], { encoding: 'utf8' }); return { ok: r.status === 0, text: `${r.stdout}\n${r.stderr}` }; };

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

  // 4c. "report it": a scrambled copy is saved to the device, names nobody, and gives the same result when dropped back in
  const signed = page.locator('.bp-doc', { has: page.locator('h3', { hasText: 'us_signed.pdf' }) });
  const signedRows = await signed.locator('tbody tr').count();
  await signed.locator('[data-act="report"]').click();
  const explained = /Nothing is sent/.test(await page.locator('#bp-modal[open]').innerText());
  const [rep] = await Promise.all([page.waitForEvent('download'), page.locator('#bp-modal [data-act="report-save"]').click()]);
  const repText = await fs.readFile(await rep.path(), 'utf8'), repJson = JSON.parse(repText);
  const named = ['SMITH', 'ACME', 'AMAZON', 'STARBUCKS', 'NETFLIX'].filter((n) => repText.includes(n));
  ok(explained && rep.suggestedFilename() === 'us_signed.layout.json' && repJson.faithful === true && named.length === 0 && repText.includes('Beginning'), `report: the scrambled copy is saved, says what it keeps, and names nobody${named.length ? ` (found ${named.join(', ')})` : ''}`);
  const repFile = path.join(os.tmpdir(), `bp-${process.pid}.layout.json`), cardsNow = await page.locator('.bp-doc').count();
  await fs.writeFile(repFile, repText);
  await page.locator('#bp-file').setInputFiles(repFile);
  await page.waitForFunction((n) => document.querySelectorAll('.bp-doc').length === n + 1, cardsNow, { timeout: 15000 });
  const copy = page.locator('.bp-doc').last();
  ok((await copy.locator('tbody tr').count()) === signedRows && /Reconciled/i.test(await copy.locator('.bp-stamp').first().innerText()) && /scrambled copy/.test(await copy.locator('h3').innerText()), 'report: dropping the copy back in gives the same rows and the same proof');
  await copy.locator('[data-act="remove"]').click(); await fs.rm(repFile, { force: true });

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

  // 7. activation page: loads cleanly and is switched on exactly when the settings give it a way to check a key
  const co = JSON.parse(await fs.readFile(path.join(root, 'site.config.json'), 'utf8')).checkout;
  const on = co.provider === 'key' ? (co.keyHashes || []).length > 0 : co.provider === 'gumroad' ? !!co.gumroadProductId : !!co.polarOrganizationId;
  await page.goto(`${BASE}activate/`, { waitUntil: 'load' });
  const actNote = await page.locator('#bp-activate-result').innerText(), boxOff = await page.locator('#bp-key').isDisabled();
  ok(on ? !boxOff && !/not switched on/.test(actNote) : boxOff && /not switched on/.test(actNote), `activate: the page ${on ? 'takes a key' : 'says it is not switched on'}, as the settings say`);

  // 8. every other page renders without errors
  const sitemap = await (await fetch(`${BASE}sitemap.xml`)).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/^https?:\/\/[^/]+\/nexus\//, BASE));
  let seen = 0;
  for (const u of urls) { const r = await page.goto(u, { waitUntil: 'domcontentloaded' }); if (r.status() === 200 && (await page.locator('h1').count()) === 1) seen++; else problems.push(`page ${u} -> ${r.status()}`); }
  ok(seen === urls.length, `pages: ${seen}/${urls.length} pages from the sitemap load with one h1`);

  ok(outside.length === 0, `privacy: no request left the site's origin${outside.length ? ` (${[...new Set(outside)].join(', ')})` : ''}`);
  const real = problems.filter((p) => !/favicon/.test(p));
  ok(real.length === 0, `clean: no console errors, CSP violations or failed requests${real.length ? `\n     ${[...new Set(real)].slice(0, 12).join('\n     ')}` : ''}`);

  // 9. the paid path, for both payment providers
  for (const provider of ['polar', 'gumroad']) await paidPath(browser, provider);
  await keyPath(browser);
} finally { await browser.close(); server.kill(); }
// The paid path. The site is rebuilt with checkout switched on, and the payment provider is played by this script. That proves
// what the pages do with the provider's answers (the form, the security policy, storage, the unlock). It cannot prove that the
// real provider answers this way: only a test purchase can.
async function paidPath(browser, provider) {
  const base = JSON.parse(await fs.readFile(path.join(root, 'site.config.json'), 'utf8'));
  const PRO = 'https://buy.example.test/pro', PRACTICE = 'https://buy.example.test/practice';
  const cfg = { ...base, supportEmail: 'help@example.test', legal: { ...base.legal, owner: 'Example Ltd' },
    checkout: { ...base.checkout, provider, proUrl: PRO, practiceUrl: PRACTICE, polarOrganizationId: 'org-test-1', gumroadProductId: 'prod-test-1', polarSandbox: false } };
  const dir = `dist-test-${provider}`, cfgFile = path.join(os.tmpdir(), `bp-${provider}-${process.pid}.json`);
  const port = PORT + (provider === 'polar' ? 501 : 502), site = `http://localhost:${port}/nexus/`;
  await fs.writeFile(cfgFile, JSON.stringify(cfg));
  const built = buildWith(cfgFile, dir);
  ok(built.ok && !/todo:/.test(built.text), `${provider}: a fully filled-in config builds with nothing left to do`);
  const srv = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), dir, '--port', String(port), '--base', '/nexus/'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const ctx = await browser.newContext({ acceptDownloads: true });
  try {
    const page = await ctx.newPage(), calls = [], bad = [], outside = [];
    page.on('console', (m) => { if (/^CSP /.test(m.text())) bad.push(m.text()); });
    page.on('pageerror', (e) => bad.push(`pageerror: ${e.message}`));
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith(site) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(`${new URL(page.url()).pathname} -> ${u}`); });
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
    const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    await ctx.route(/^https:\/\/(api\.polar\.sh|api\.gumroad\.com)\//, (route) => {
      const req = route.request(), body = req.postData() || '';
      calls.push({ url: req.url(), body });
      if (provider === 'polar') {
        const d = JSON.parse(body);
        if (d.organization_id === 'org-test-1' && d.key === 'KEY-GOOD') return json(route, 200, { status: 'granted', expires_at: null });
        if (d.organization_id === 'org-test-1' && d.key === 'KEY-REVOKED') return json(route, 200, { status: 'revoked', expires_at: null });
        return json(route, 404, { detail: 'Not found' });
      }
      const d = new URLSearchParams(body);
      if (d.get('product_id') === 'prod-test-1' && d.get('license_key') === 'KEY-GOOD') return json(route, 200, { success: true, uses: 1, purchase: { refunded: false, chargebacked: false, disputed: false } });
      if (d.get('product_id') === 'prod-test-1' && d.get('license_key') === 'KEY-REVOKED') return json(route, 200, { success: true, uses: 1, purchase: { refunded: true } });
      return json(route, 404, { success: false, message: 'That license does not exist for the provided product.' });
    });
    const result = page.locator('#bp-activate-result'), stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('bp.license')));
    const submit = async () => { await page.locator('#bp-activate button').click(); await page.waitForFunction(() => { const t = document.getElementById('bp-activate-result').textContent; return t && !/Checking/.test(t); }); return result.innerText(); };
    const tryKey = async (k) => { await page.locator('#bp-key').fill(k); return submit(); };
    const sampleExcel = async () => {   // on the home page: convert the sample, ask for Excel, report whether a file came or the upgrade dialog did
      await page.goto(site, { waitUntil: 'load' });
      await page.getByRole('button', { name: 'US checking account' }).click();
      await page.locator('.bp-stamp').first().waitFor({ timeout: 20000 });
      const dl = page.waitForEvent('download', { timeout: 4000 }).then(() => 'file', () => null);
      await page.locator('[data-act="export"][data-format="xlsx"]').first().click();
      return (await page.locator('#bp-modal[open]').isVisible()) ? 'dialog' : dl;
    };

    await page.goto(`${site}activate/?key=KEY-WRONG`, { waitUntil: 'load' });
    ok((await page.locator('#bp-key').inputValue()) === 'KEY-WRONG' && !page.url().includes('KEY-WRONG'), `${provider}: a key in the link fills the box and is taken out of the address bar`);
    const wrong = await submit();
    ok(/not recognised/.test(wrong) && !(await stored()), `${provider}: an unknown key is refused and nothing is stored`);
    const revoked = await tryKey('KEY-REVOKED');
    ok(/no longer active/.test(revoked) && !(await stored()), `${provider}: a refunded or revoked key is refused`);
    const good = await tryKey('KEY-GOOD'), lic = await stored();
    ok(/Licence activated/.test(good) && lic && lic.status === 'active' && lic.provider === provider, `${provider}: a valid key activates Pro in this browser`);
    ok((await sampleExcel()) === 'file', `${provider}: with Pro active, the Excel export downloads with no upgrade dialog`);

    await page.goto(`${site}activate/`, { waitUntil: 'load' });
    const remembered = /Pro is active/.test(await result.innerText());
    await page.locator('#bp-deactivate').click();
    const after = await sampleExcel();
    ok(remembered && !(await stored()) && after === 'dialog' && (await page.locator(`#bp-modal a[href="${PRO}"]`).count()) === 1, `${provider}: the licence can be removed, and the upgrade dialog then links to the checkout`);

    await page.goto(`${site}pricing/`, { waitUntil: 'load' });
    const buys = [await page.locator(`a[href="${PRO}"]`).count(), await page.locator(`a[href="${PRACTICE}"]`).count()];
    await page.goto(`${site}terms/`, { waitUntil: 'load' });
    const terms = await page.locator('main').innerText();
    ok(buys[0] > 0 && buys[1] > 0 && /Example Ltd/.test(terms) && /help@example\.test/.test(await page.content()), `${provider}: pricing links to both checkouts, and the owner and support address are shown`);

    const api = provider === 'polar' ? 'https://api.polar.sh/v1/customer-portal/license-keys/validate' : 'https://api.gumroad.com/v2/licenses/verify';
    const fields = provider === 'polar' ? ['key', 'organization_id'] : ['increment_uses_count', 'license_key', 'product_id'];
    const sent = calls.every((c) => c.url === api && JSON.stringify(Object.keys(provider === 'polar' ? JSON.parse(c.body) : Object.fromEntries(new URLSearchParams(c.body))).sort()) === JSON.stringify(fields));
    ok(calls.length === 3 && sent && outside.every((o) => o.startsWith(`/nexus/activate/ -> ${api}`)), `${provider}: only the activation page contacts the provider, and it sends the key and the product id, nothing else${outside.length > 3 ? ` (${outside.slice(0, 4).join(', ')})` : ''}`);
    ok(bad.length === 0, `${provider}: no security-policy violation or script error on the paid path${bad.length ? `\n     ${bad.slice(0, 5).join('\n     ')}` : ''}`);
  } catch (e) {
    ok(false, `${provider}: the paid path stopped part-way: ${String(e.message).split('\n')[0]}`);
  } finally {
    await ctx.close(); srv.kill();
    await fs.rm(cfgFile, { force: true }); await fs.rm(path.join(root, dir), { recursive: true, force: true });
  }
}

// The paid path with no provider to play: a key sold through a plain checkout link (provider "key"), such as a Stripe
// Payment Link that sends the buyer back to /activate/?key=…. The key is checked on the device, so everything the site
// does here is real. What stays unproven is the checkout itself: that the payment page really redirects to that address.
async function keyPath(browser) {
  const { newKey, hashKey, tidy } = await import('../src/app/key.js');
  const base = JSON.parse(await fs.readFile(path.join(root, 'site.config.json'), 'utf8'));
  const PRO = 'https://buy.example.test/pro', PRACTICE = 'https://buy.example.test/practice';
  const good = newKey(), second = newKey(), unknown = newKey();
  const cfg = { ...base, supportEmail: 'help@example.test', legal: { ...base.legal, owner: 'Example Ltd' },
    checkout: { ...base.checkout, provider: 'key', proUrl: PRO, practiceUrl: PRACTICE, keyHashes: [await hashKey(good), await hashKey(second)] } };
  const dir = 'dist-test-key', cfgFile = path.join(os.tmpdir(), `bp-key-${process.pid}.json`);
  const port = PORT + 503, site = `http://localhost:${port}/nexus/`;
  await fs.writeFile(cfgFile, JSON.stringify(cfg));
  const other = path.join(os.tmpdir(), `bp-key-other-${process.pid}.json`);
  const serve = async () => { const s = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), dir, '--port', String(port), '--base', '/nexus/'], { stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 600)); return s; };

  // a key pasted into the public config by mistake stops the build
  await fs.writeFile(other, JSON.stringify({ ...cfg, checkout: { ...cfg.checkout, keyHashes: [good] } }));
  const refused = buildWith(other, dir);
  ok(!refused.ok && /not a SHA-256 hash/.test(refused.text) && !refused.text.includes(good), 'key: the build refuses a licence key written into the public config in place of its hash, and does not print it');

  // no hash yet: the build says what is missing, and the activation page is switched off
  await fs.writeFile(other, JSON.stringify({ ...cfg, checkout: { ...cfg.checkout, keyHashes: [] } }));
  const empty = buildWith(other, dir);
  await fs.rm(other, { force: true });
  {
    const srv0 = await serve(), ctx0 = await browser.newContext();
    try {
      const p0 = await ctx0.newPage();
      await p0.goto(`${site}activate/?key=${good}`, { waitUntil: 'load' });
      const note = await p0.locator('#bp-activate-result').innerText();
      ok(empty.ok && /todo: checkout\.keyHashes is empty/.test(empty.text) && /not switched on/.test(note) && (await p0.locator('#bp-key').isDisabled()) && !(await p0.evaluate(() => localStorage.getItem('bp.license'))), 'key: with no key hash in the settings the build says so, and the activation page is switched off and unlocks nothing');
    } finally { await ctx0.close(); srv0.kill(); await new Promise((r) => setTimeout(r, 200)); }
  }

  const built = buildWith(cfgFile, dir);
  ok(built.ok && !/todo:/.test(built.text), 'key: a fully filled-in config builds with nothing left to do');
  let leaked = [];
  const walk = async (d) => { for (const e of await fs.readdir(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) await walk(f); else if (/\.(js|mjs|html|json|txt|xml|css)$/.test(e.name)) { const t = await fs.readFile(f, 'utf8'); if ([good, second].some((k) => t.includes(k) || t.includes(tidy(k)))) leaked.push(e.name); } } };
  await walk(path.join(root, dir));
  ok(leaked.length === 0, `key: the built site holds the hashes and no licence key${leaked.length ? ` (found in ${leaked.join(', ')})` : ''}`);

  const srv = await serve();
  const ctx = await browser.newContext({ acceptDownloads: true });
  try {
    const page = await ctx.newPage(), bad = [], outside = [];
    page.on('console', (m) => { if (/^CSP /.test(m.text())) bad.push(m.text()); });
    page.on('pageerror', (e) => bad.push(`pageerror: ${e.message}`));
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith(site) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(`${new URL(page.url()).pathname} -> ${u}`); });
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
    const result = page.locator('#bp-activate-result'), stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('bp.license')));
    const settled = async () => { await page.waitForFunction(() => { const t = document.getElementById('bp-activate-result').textContent; return t && !/Checking/.test(t); }); return result.innerText(); };
    const sampleExcel = async () => {
      await page.goto(site, { waitUntil: 'load' });
      await page.getByRole('button', { name: 'US checking account' }).click();
      await page.locator('.bp-stamp').first().waitFor({ timeout: 20000 });
      const dl = page.waitForEvent('download', { timeout: 4000 }).then(() => 'file', () => null);
      await page.locator('[data-act="export"][data-format="xlsx"]').first().click();
      return (await page.locator('#bp-modal[open]').isVisible()) ? 'dialog' : dl;
    };

    // a link with a key nobody was sold
    await page.goto(`${site}activate/?key=${unknown}`, { waitUntil: 'load' });
    const wrong = await settled();
    ok(/not recognised/.test(wrong) && !(await stored()) && !page.url().includes('key='), 'key: a link with an unknown key is refused at once, nothing is stored, and the key leaves the address bar');
    ok((await sampleExcel()) === 'dialog', 'key: without a valid key the Excel export still asks for Pro');

    // the buyer's arrival from the checkout: no typing, no click
    await page.goto(`${site}activate/?key=${good}`, { waitUntil: 'load' });
    const arrived = await settled(), lic = await stored();
    ok(/Licence activated/.test(arrived) && arrived.includes(good) && lic && lic.status === 'active' && lic.provider === 'key' && !page.url().includes('key='), 'key: arriving from the checkout unlocks Pro with no typing, shows the key to keep, and clears it from the address bar');
    ok((await sampleExcel()) === 'file', 'key: with Pro active, the Excel export downloads with no upgrade dialog');

    // coming back later: the page still shows the key, and the licence can be removed
    await page.goto(`${site}activate/`, { waitUntil: 'load' });
    const later = await result.innerText();
    await page.locator('#bp-deactivate').click();
    const after = await sampleExcel();
    ok(/Pro is active/.test(later) && later.includes(good) && !(await stored()) && after === 'dialog' && (await page.locator(`#bp-modal a[href="${PRO}"]`).count()) === 1, 'key: the activation page keeps showing the key, the licence can be removed, and the upgrade dialog then links to the checkout');

    // the second browser: the key typed by hand, in lower case, with spaces for dashes and the letter O for a zero
    await page.goto(`${site}activate/`, { waitUntil: 'load' });
    await page.locator('#bp-key').fill(`  ${second.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o')} `);
    await page.locator('#bp-activate button').click();
    const typed = await settled();
    ok(/Licence activated/.test(typed) && typed.includes(second) && (await stored()).key === second, 'key: a key typed by hand works whatever its case, spacing or O-for-zero slips, and every valid key is accepted');

    await page.goto(`${site}pricing/`, { waitUntil: 'load' });
    const buys = [await page.locator(`a[href="${PRO}"]`).count(), await page.locator(`a[href="${PRACTICE}"]`).count()];
    const pricing = await page.locator('main').innerText();
    await page.goto(`${site}privacy/`, { waitUntil: 'load' });
    const privacy = await page.locator('main').innerText();
    ok(buys[0] > 0 && buys[1] > 0 && /checkout brings you back/.test(pricing) && !/arrives by email/.test(pricing) && /No page on this site contacts another service/.test(privacy) && !/seller of record/.test(privacy), 'key: pricing links to both checkouts, and the pages describe this way of buying, not a key sent by email');

    await page.goto(`${site}activate/`, { waitUntil: 'load' });
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    ok(/connect-src 'self';/.test(csp) && !/https?:/.test(csp), 'key: the activation page may contact its own origin only, like the converter');
    ok(outside.length === 0, `key: no request left the site's origin on the whole paid path${outside.length ? ` (${outside.slice(0, 4).join(', ')})` : ''}`);
    ok(bad.length === 0, `key: no security-policy violation or script error on the paid path${bad.length ? `\n     ${bad.slice(0, 5).join('\n     ')}` : ''}`);
  } catch (e) {
    ok(false, `key: the paid path stopped part-way: ${String(e.message).split('\n')[0]}`);
  } finally {
    await ctx.close(); srv.kill();
    await fs.rm(cfgFile, { force: true }); await fs.rm(path.join(root, dir), { recursive: true, force: true });
  }
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : '\nall browser checks passed');
process.exit(fails.length ? 1 : 0);
