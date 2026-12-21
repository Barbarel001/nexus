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
