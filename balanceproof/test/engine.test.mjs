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
