// Exporters: what goes out must equal what was parsed.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPages } from '../tools/pdf-node.mjs';
import { parseStatement } from '../src/engine/statement.js';
import { toCSV, toOFX, toQIF, toXLSX, toJSON, exportAs, money, zipStore } from '../src/engine/export.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const res = parseStatement(await loadPages(path.join(dir, 'us_signed.pdf')));
const card = parseStatement(await loadPages(path.join(dir, 'card.pdf')));
const tx = res.transactions;
const total = tx.reduce((s, t) => s + t.amount, 0);
const cents = (s) => Math.round(parseFloat(s) * 100);

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  return rows;
}

test('money formatting is exact', () => {
  assert.equal(money(-5), '-0.05'); assert.equal(money(123456), '1234.56'); assert.equal(money(0), '0.00'); assert.equal(money(-100000000), '-1000000.00');
});

test('CSV round-trips every row and amount', () => {
  const rows = parseCsv(toCSV(tx).replace(/^\ufeff/, ''));
  assert.deepEqual(rows[0], ['Date', 'Description', 'Amount', 'Balance', 'Reference']);
  assert.equal(rows.length - 1, tx.length);
  assert.equal(rows.slice(1).reduce((s, r) => s + cents(r[2]), 0), total);
  rows.slice(1).forEach((r, i) => { assert.equal(r[0], tx[i].date); assert.equal(r[1], tx[i].description); });
});

test('CSV presets', () => {
  const q = parseCsv(toCSV(tx, { preset: 'qbo3' }).slice(1));
  assert.deepEqual(q[0], ['Date', 'Description', 'Amount']);
  assert.match(q[1][0], /^\d\d\/\d\d\/\d{4}$/);
  const y = parseCsv(toCSV(tx, { preset: 'ynab' }).slice(1));
  assert.equal(y.slice(1).reduce((s, r) => s + (r[4] ? cents(r[4]) : 0) - (r[3] ? cents(r[3]) : 0), 0), total);
  const sp = parseCsv(toCSV(tx, { preset: 'split' }).slice(1));
  assert.equal(sp.slice(1).reduce((s, r) => s + (r[3] ? cents(r[3]) : 0) - (r[2] ? cents(r[2]) : 0), 0), total);
});

test('CSV neutralises spreadsheet formulas and quotes commas', () => {
  const evil = [{ ...tx[0], description: '=HYPERLINK("http://x","y")' }, { ...tx[1], description: 'ACME, INC "WEST"' }, { ...tx[2], description: '@SUM(A1)' }];
  const rows = parseCsv(toCSV(evil).slice(1));
  assert.equal(rows[1][1], `'=HYPERLINK("http://x","y")`);
  assert.equal(rows[2][1], 'ACME, INC "WEST"');
  assert.equal(rows[3][1], "'@SUM(A1)");
});

test('OFX / QBO carry every transaction with unique ids', () => {
  for (const flavor of ['ofx', 'qbo', 'qfx']) {
    const s = toOFX(tx, { currency: 'USD', closing: res.meta.accounts[0].closing }, flavor);
    assert.ok(s.startsWith('OFXHEADER:100'));
    const amts = [...s.matchAll(/<TRNAMT>(-?[\d.]+)/g)].map((m) => cents(m[1]));
    assert.equal(amts.length, tx.length);
    assert.equal(amts.reduce((a, b) => a + b, 0), total);
    const ids = [...s.matchAll(/<FITID>(\S+)/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, tx.length);
    assert.equal(s.includes('<INTU.BID>'), flavor !== 'ofx');
    assert.equal((s.match(/<STMTTRN>/g) || []).length, (s.match(/<\/STMTTRN>/g) || []).length);
    assert.match(s, new RegExp(`<BALAMT>${money(res.meta.accounts[0].closing)}`));
    for (const m of s.matchAll(/<NAME>(.*)/g)) assert.ok(m[1].length <= 32 && m[1].length > 0);
    assert.ok(!/[^\x0a\x20-\x7e]/.test(s), 'ASCII only');
  }
  const c = toOFX(card.transactions, { kind: 'card', closing: card.meta.accounts[0].closing }, 'qbo');
  assert.ok(c.includes('<CCSTMTRS>') && !c.includes('<BANKACCTFROM>'));
  assert.match(c, /<BALAMT>-/);
});

test('QIF has one record per transaction', () => {
  const s = toQIF(tx, { dateStyle: 'mdy' });
  assert.ok(s.startsWith('!Type:Bank\n'));
  assert.equal((s.match(/^\^$/gm) || []).length, tx.length);
  assert.equal([...s.matchAll(/^T(-?[\d.]+)$/gm)].reduce((a, m) => a + cents(m[1]), 0), total);
  assert.ok(toQIF(card.transactions, { kind: 'card' }).startsWith('!Type:CCard'));
});

test('XLSX is a well-formed zip with the expected parts', () => {
  const u8 = toXLSX(tx, res, { source: 'us_signed.pdf' });
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  const eocd = u8.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50);
  assert.equal(dv.getUint16(eocd + 10, true), 7);
  const text = new TextDecoder().decode(u8);
  for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/styles.xml']) assert.ok(text.includes(part));
  assert.equal((text.match(/<row /g) || []).length >= tx.length + 1, true);
});

test('zipStore CRC matches a known value', () => {
  const z = zipStore([{ name: 'a.txt', data: '123456789' }]);
  assert.equal(new DataView(z.buffer).getUint32(14, true), 0xcbf43926);
});

test('exportAs names files after the source and JSON keeps decimals as strings', () => {
  const f = exportAs('csv', tx, res, { source: 'My Statement (Jan).pdf' });
  assert.equal(f.name, 'My Statement _Jan_.csv');
  const j = JSON.parse(toJSON(res));
  assert.equal(j.transactions.length, tx.length);
  assert.equal(typeof j.transactions[0].amount, 'string');
});
