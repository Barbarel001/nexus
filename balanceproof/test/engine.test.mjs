// Parser accuracy on the synthetic layout families (see tools/make-fixtures.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPages } from '../tools/pdf-node.mjs';
import { parseStatement } from '../src/engine/statement.js';
import { recheck } from '../src/engine/reconcile.js';
import { compare } from '../tools/convert.mjs';
import { layoutReport } from '../src/engine/scramble.js';
import { itemToWords } from '../src/engine/words.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const names = fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')).map((f) => f.slice(0, -4));
assert.ok(names.length >= 13, 'fixtures missing: run `npm run fixtures`');

for (const name of names) {
  test(`layout: ${name}`, async () => {
    const truth = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
    const res = parseStatement(await loadPages(path.join(dir, `${name}.pdf`)));
    const c = compare(res, truth);
    assert.deepEqual({ missing: c.missing, extra: c.extra }, { missing: [], extra: [] });
    assert.equal(res.reconciliation.status, truth.status);
    assert.equal(res.reconciliation.rowsFailed, 0);
    if (truth.opening !== undefined) assert.equal(res.meta.accounts[0].opening, truth.opening);
    if (truth.closing !== undefined) assert.equal(res.meta.accounts[0].closing, truth.closing);
    if (truth.accounts) assert.equal(res.meta.accounts.length, truth.accounts);
    if (truth.kind) assert.equal(res.meta.kind, truth.kind);
  });
}

test('reconciliation catches a dropped row and a wrong amount', async () => {
  const res = parseStatement(await loadPages(path.join(dir, 'us_signed.pdf')));
  assert.equal(res.reconciliation.status, 'reconciled');
  const dropped = res.transactions.filter((_, i) => i !== 7);
  assert.equal(recheck(dropped, res.meta).status, 'mismatch');
  const edited = res.transactions.map((t, i) => (i === 3 ? { ...t, amount: t.amount + 1 } : { ...t }));
  const r2 = recheck(edited, res.meta);
  assert.equal(r2.status, 'mismatch');
  assert.ok(edited[3].verified === false, 'the altered row is the one flagged');
  assert.equal(recheck(res.transactions, res.meta).status, 'reconciled');
});

test('a PDF with no text layer is reported, not guessed', () => {
  const res = parseStatement([{ width: 612, height: 792, items: [] }]);
  assert.equal(res.transactions.length, 0);
  assert.equal(res.warnings[0].code, 'no-text');
});

test('a password-protected PDF needs its password, then converts', async () => {
  // test/assets/protected-sample.pdf is the dateless_same_day fixture, AES-256 encrypted with the password below.
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets/protected-sample.pdf');
  await assert.rejects(loadPages(file), { name: 'PasswordException' });
  await assert.rejects(loadPages(file, 'not-the-password'), { name: 'PasswordException' });
  const res = parseStatement(await loadPages(file, 'demo-1234'));
  assert.equal(res.transactions.length, 60);
  assert.equal(res.reconciliation.status, 'reconciled');
});

// ---- the ways real PDFs deliver the same text differently
const sameResult = (a, b, why) => {
  assert.deepEqual(a.transactions.map((t) => [t.date, t.amount, t.description]), b.transactions.map((t) => [t.date, t.amount, t.description]), why);
  assert.equal(a.reconciliation.status, b.reconciliation.status, why);
};
test('text drawn twice to look bold is read once', async () => {
  for (const name of ['us_3col', 'card_horizontal', 'in_newest_summary']) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`));
    const doubled = pages.map((p) => ({ ...p, items: p.items.flatMap((it) => [it, { ...it, x: it.x + 0.3, y: it.y + 0.2 }]) }));
    sameResult(parseStatement(doubled), parseStatement(pages), `${name}: double-printed text`);
  }
});
test('text delivered one character at a time is put back together', async () => {
  for (const name of ['us_signed', 'de_comma', 'card_sections', 'mono_line']) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`));
    const split = pages.map((p) => ({ ...p, items: p.items.flatMap((it) => itemToWords(it, 0).flatMap((w) => {
      const chars = [...w.str], cw = (w.x1 - w.x0) / chars.length;   // each glyph is its own piece of text, touching the next
      return chars.map((ch, i) => ({ str: ch, x: w.x0 + i * cw, y: w.y, w: cw, h: w.h }));
    })) }));
    assert.ok(split[0].items.length > 3 * pages[0].items.length, 'the text really was split up');
    sameResult(parseStatement(split), parseStatement(pages), `${name}: per-character text`);
  }
});

test('the result does not depend on scale, order, position or sub-point jitter', async () => {
  const lcg = (seed) => { let v = seed >>> 0; return () => (v = (Math.imul(v, 1664525) + 1013904223) >>> 0) / 4294967296; };
  const scaled = (k) => (pages) => pages.map((p) => ({ width: p.width * k, height: p.height * k, items: p.items.map((i) => ({ ...i, x: i.x * k, y: i.y * k, w: i.w * k, h: i.h * k })) }));
  const jitter = (axis, amp, seed) => (pages) => { const r = lcg(seed); return pages.map((p) => ({ ...p, items: p.items.map((i) => ({ ...i, [axis]: i[axis] + (r() - 0.5) * 2 * amp })) })); };
  const variants = {
    'printed at 60% size': scaled(0.6), 'printed at 170% size': scaled(1.7),
    'moved on the page': (pages) => pages.map((p) => ({ width: p.width + 80, height: p.height + 60, items: p.items.map((i) => ({ ...i, x: i.x + 40, y: i.y + 30 })) })),
    'text in a different order': (pages) => { const r = lcg(11); return pages.map((p) => ({ ...p, items: p.items.map((i) => [r(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) })); },
    'baselines off by up to 0.6pt': jitter('y', 0.6, 307),
    'cells off sideways by up to 1pt': jitter('x', 1, 57), 'cells off sideways by up to 1pt, again': jitter('x', 1, 399),
  };
  for (const name of names) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`)), base = parseStatement(pages);
    for (const [what, change] of Object.entries(variants)) sameResult(parseStatement(change(pages)), base, `${name}: ${what}`);
  }
});

// ---- the scrambled copy used for bug reports
test('a scrambled copy gives the same result for every layout', async () => {
  for (const name of names) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`));
    const rep = layoutReport(pages);
    assert.equal(rep.faithful, true, `${name}: the scrambled copy parses differently from the original`);
    const res = parseStatement(rep.pages, rep.options), orig = parseStatement(pages);
    assert.deepEqual(res.transactions.map((t) => [t.date, t.amount]), orig.transactions.map((t) => [t.date, t.amount]), name);
    assert.equal(res.reconciliation.status, orig.reconciliation.status, name);
  }
});

test('a scrambled copy keeps amounts and dates and nothing that names anyone', async () => {
  const pages = await loadPages(path.join(dir, 'us_signed.pdf'));
  const before = pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
  const rep = layoutReport(pages), after = rep.pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
  // the generated statement names these: a payee, an employer, merchants, an account number
  for (const secret of ['SMITH', 'ACME', 'AMAZON', 'STARBUCKS', 'NETFLIX']) {
    assert.ok(before.includes(secret), `the fixture no longer contains ${secret}: update this test`);
    assert.ok(!after.includes(secret), `${secret} survived the scramble`);
  }
  const digits = (t) => (t.match(/\d{9,}/g) || []);
  assert.ok(digits(before).length > 0, 'the fixture should contain long numbers (account and reference numbers)');
  for (const n of digits(before)) assert.ok(!after.includes(n), `the number ${n} survived the scramble`);
  assert.ok(after.includes('Beginning Balance') && after.includes('DESCRIPTION'), 'words the parser looks for stay readable');
  assert.equal(rep.result.status, 'reconciled');
});

test('nothing to report when a PDF has no text', () => {
  assert.equal(layoutReport([{ width: 612, height: 792, items: [] }]), null);
});

// ---- scrambled copies of real statements, kept as a regression set (see README: "When a real statement fails")
const layoutDirs = [path.join(dir, '..', 'layouts'), path.join(dir, '..', '..', 'private', 'layouts')].filter((d) => fs.existsSync(d));
for (const d of layoutDirs) for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json'))) {
  test(`real layout: ${f}`, () => {
    const rep = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
    const want = rep.expect || rep.result, res = parseStatement(rep.pages, rep.options || {});
    assert.equal(res.reconciliation.status, want.status);
    assert.equal(res.transactions.length, want.rows);
    assert.equal(res.reconciliation.rowsFailed, 0);
  });
}
