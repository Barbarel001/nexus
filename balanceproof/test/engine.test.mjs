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
test('headings and balance words in Chinese are read like the English ones, alone or beside them', async () => {
  const pages = await loadPages(path.join(dir, 'bank_subaccounts_bf_cf.pdf')), base = parseStatement(pages);
  assert.equal(base.meta.accounts.length, 2);
  const words = {
    traditional: { Date: '日期', 'Transaction Details': '進支詳情', Withdrawal: '支出', Deposit: '存入', Balance: '結餘', 'B/F BALANCE': '承上結餘', 'C/F BALANCE': '賬戶結餘' },
    simplified: { Date: '日期', 'Transaction Details': '交易详情', Withdrawal: '支出', Deposit: '存入', Balance: '余额', 'B/F BALANCE': '承上结余', 'C/F BALANCE': '账户结余' },
  };
  for (const [which, zh] of Object.entries(words)) {
    let n = 0;
    const cjk = (it, dx, dy) => { n++; const str = zh[it.str.trim()]; return { ...it, str, x: it.x + dx, y: it.y + dy, w: it.h * str.length }; };
    // in place of the English words
    const alone = pages.map((p) => ({ ...p, items: p.items.map((it) => (zh[it.str.trim()] ? cjk(it, 0, 0) : it)) }));
    assert.ok(n >= 12, 'the words really were replaced');
    sameResult(parseStatement(alone), base, `${which} Chinese in place of English`);
    // beside them, as bilingual statements print it: the heading on a line of its own above the English one, the
    // balance words to the left of the English ones on the same line
    const both = pages.map((p) => ({ ...p, items: p.items.flatMap((it) => (zh[it.str.trim()] ? [/BALANCE/.test(it.str) ? cjk(it, -108, 0) : cjk(it, 0, -10), it] : [it])) }));
    sameResult(parseStatement(both), base, `${which} Chinese beside English`);
  }
});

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
// Real statements carry pages that are not transactions: notices, fee schedules, rewards, payment slips. Build such a
// page out of plain words (one item per word) and add it to the end of a statement.
const extraPage = (pages, kind, variant, style = 'dot') => {
  const p0 = pages[0], items = [];
  // the right edge of the statement's right-most money column
  const amtX = Math.max(p0.width * 0.5, ...pages.flatMap((p) => p.items.filter((i) => /\d[.,]\d{2}\D{0,3}$/.test(i.str.trim())).map((i) => i.x + i.w)));
  let y = 60; const nl = (k = 1) => { y += 11 * k; };
  const line = (text, x, h = 8) => { let cx = x; for (const w of text.split(' ')) { const ww = w.length * h * 0.5; items.push({ str: w, x: cx, y, w: ww, h }); cx += ww + h * 0.28; } };
  const right = (text, xr, h = 8) => { const ww = text.length * h * 0.5; items.push({ str: text, x: xr - ww, y, w: ww, h }); };
  if (variant === 'notices') {
    line('Important Information About Your Account', 40, 10); nl(1.6);
    const said = kind === 'card'
      ? ['Effective 02/15/2026 the late payment fee will be up to $40.00 for accounts with a balance above $1,500.00.', '02/15/2026 is the last day to dispute a charge of $50.00 or more shown on this statement.', 'If you make only the minimum payment each period you will pay about $1,234.00 more in interest.', 'If you have questions call 1-800-555-0100 by 03/01/2026 or write to PO Box 1234, Springfield.', 'A returned payment fee of up to $35.00 may apply, with a maximum of 3 per year ($105.00).']
      : ['Effective 02/15/2026 the monthly maintenance fee will be $15.00 for accounts with a balance below $1,500.00.', '02/15/2026 is the last day to dispute a charge of $50.00 or more shown on this statement.', 'Your annual percentage yield earned this period was 0.01%. Interest paid year to date: $1.23', 'If you have questions call 1-800-555-0100 by 03/01/2026 or write to PO Box 1234, Springfield.', 'Overdraft fees of up to $35.00 per item may apply, with a maximum of 3 per day ($105.00).', 'Deposits are insured up to $250,000.00 per depositor.'];
    for (const t of said) { line(t, 40); nl(); }
  } else if (variant === 'fee schedule') {
    line('Fee Schedule', 40, 10); nl(1.6);
    for (const [a, b] of [['Wire transfer (domestic)', '30.00'], ['Wire transfer (international)', '45.00'], ['Stop payment', '35.00'], ['Paper statement', '2.00'], ['Returned item', '36.00']]) { line(a, 40); right(b, amtX); nl(); }
  } else if (variant === 'rewards') {
    line('Rewards Summary', 40, 10); nl(1.6);
    for (const [a, b] of [['Previous points balance', '12,345'], ['Points earned this period', '1,204'], ['Points redeemed', '0'], ['Cash back earned this period', '$8.76'], ['Cash back year to date', '$104.20']]) { line(a, 40); right(b, amtX); nl(); }
  } else if (variant === 'pending') {   // items the bank has not posted yet: a proper table, but not part of the balance
    line('Pending Transactions', 40, 10); nl(1.6);
    line('Date', 40); line('Description', 100); right('Amount', amtX); nl(1.2);
    const dec = style === 'comma' ? ',' : '.';
    for (const [a, b, c] of [['02/01/2026', 'CARD AUTHORISATION GROCER 4411', '23.10'], ['02/01/2026', 'CARD AUTHORISATION FUEL STOP', '48.00'], ['02/02/2026', 'ONLINE TRANSFER TO SAVINGS', '150.00']]) { line(a, 40); line(b, 100); right(c.replace('.', dec), amtX); nl(); }
  } else if (variant === 'slip') {   // a payment slip whose last line looks exactly like a transaction
    line('Payment Coupon', 40, 10); nl(1.6);
    line('Payment Due Date', 40); right('02/08/2026', 300); nl();
    line('Minimum Payment Due', 40); right('$35.00', 300); nl();
    line('Amount Enclosed', 40); right('$', 300); nl(2);
    line('02/08/2026', 40); line('Please pay by this date', 100); right('35.00', amtX); nl();
  }
  return [...pages, { width: p0.width, height: p0.height, items }];
};

test('pages that are not transactions change nothing: notices, fee schedules, rewards, payment slips', async () => {
  for (const name of names) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`)), base = parseStatement(pages);
    for (const variant of ['notices', 'fee schedule', 'rewards', 'slip']) {
      const got = parseStatement(extraPage(pages, base.meta.kind, variant));
      assert.equal(got.meta.kind, base.meta.kind, `${name} + ${variant}: account type`);
      sameResult(base, got, `${name} + ${variant}`);
    }
  }
});

test('pending items, before or after the statement, are read and then left out because it adds up without them', async () => {
  for (const name of names) {
    const pages = await loadPages(path.join(dir, `${name}.pdf`)), base = parseStatement(pages);
    const withPage = extraPage(pages, base.meta.kind, 'pending', base.meta.numberStyle), extra = withPage[withPage.length - 1];
    for (const [where, doc] of [['after', withPage], ['before', [extra, ...pages]]]) {
      const got = parseStatement(doc);
      sameResult(base, got, `${name}, pending items ${where}`);
      // (a statement may have lines of its own that were left out: the pending items are named with them)
      const w = got.warnings.filter((x) => x.code === 'left-out'), own = base.warnings.filter((x) => x.code === 'left-out');
      const lines = (ws) => ws.reduce((n, x) => n + +/^\d+/.exec(x.msg)[0], 0);
      assert.ok(lines(w) === lines(own) + 3 && w.some((x) => /FUEL STOP 48\.00/.test(x.msg)), `${name}, ${where}: the three pending items are named`);
    }
  }
});

test('a line that only looks like a transaction is left out by the proof, and named', async () => {
  const pages = await loadPages(path.join(dir, 'card.pdf')), base = parseStatement(pages);
  const got = parseStatement(extraPage(pages, 'card', 'slip'));
  assert.equal(got.reconciliation.status, 'reconciled');
  assert.equal(got.transactions.length, base.transactions.length);
  const w = got.warnings.find((x) => x.code === 'left-out');
  assert.ok(w && /Please pay by this date 35\.00/.test(w.msg), 'the line left out is quoted in a warning');
});

test('a stray line is kept, and flagged, when no balance can decide', async () => {
  // online-banking export: no opening or closing balance, a running balance on every row
  const pages = await loadPages(path.join(dir, 'newest_first.pdf')), base = parseStatement(pages);
  const got = parseStatement(extraPage(pages, 'bank', 'slip'));
  const extra = got.transactions.filter((t) => t.flags.includes('apart'));
  if (got.transactions.length === base.transactions.length) assert.equal(extra.length, 0);   // the chain threw it out
  else { assert.equal(extra.length, 1); assert.ok(got.warnings.some((x) => x.code === 'apart' || x.code === 'left-out')); }
});

test('cheques listed in the activity and again in a summary are counted once', async () => {
  const res = parseStatement(await loadPages(path.join(dir, 'us_checks_twice.pdf')));
  assert.equal(res.reconciliation.status, 'reconciled');
  assert.equal(res.transactions.filter((t) => /CHECK NO/.test(t.description)).length, 7);
  assert.ok(!res.transactions.some((t) => /^Check \d+$/.test(t.description)), 'no second copy of a cheque');
  assert.ok(res.warnings.some((w) => w.code === 'checks-twice'));
  // the same grid is the only listing in a sectioned statement: there it must stay
  const sec = parseStatement(await loadPages(path.join(dir, 'us_sections.pdf')));
  assert.equal(sec.transactions.filter((t) => /^Check \d+$/.test(t.description)).length, 5);
  assert.ok(!sec.warnings.some((w) => w.code === 'checks-twice'));
});

test('a bank statement that uses card wording is still read as a bank account', async () => {
  const pages = await loadPages(path.join(dir, 'us_3col.pdf')), base = parseStatement(pages);
  assert.equal(base.meta.kind, 'bank');
  // four card terms on a page of marketing: the deposit-account wording still outweighs them
  const got = parseStatement(extraPage(pages, 'bank', 'slip'));
  assert.equal(got.meta.kind, 'bank');
  sameResult(base, got, 'us_3col + card wording');
  // forced the wrong way, the rows contradict their own words, and the result says so
  const wrong = parseStatement(pages, { kind: 'card' });
  assert.ok(wrong.warnings.some((w) => w.code === 'orientation'), 'reading a bank statement as a card is flagged');
  assert.ok(!base.warnings.some((w) => w.code === 'orientation'));
});

test('"Apr" in a date is the month, not the card term APR', async () => {
  const { CARD_HINTS } = await import('../src/engine/lexicon.js');
  const apr = CARD_HINTS.find((re) => re.test('your apr is 19.99%'));
  for (const t of ['02 apr 2026 transfer', 'apr 14 purchase', '14-apr-2026', 'apr. 3 coffee', '3 apr']) assert.ok(!apr.test(t), t);
  for (const t of ['purchase apr 19.99%', 'annual percentage rate (apr)', 'your apr is']) assert.ok(apr.test(t), t);
});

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
