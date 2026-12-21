#!/usr/bin/env node
// convert.mjs — command-line converter / debugger.  node tools/convert.mjs file.pdf [--json] [--rows]
import fs from 'node:fs';
import { loadPages } from './pdf-node.mjs';
import { parseStatement } from '../src/engine/statement.js';

export function compare(result, truth) {
  const got = result.transactions, want = truth.transactions;
  const key = (t) => `${t.date}|${t.amount}|${t.description.replace(/\s+/g, ' ').trim()}`;
  const pool = new Map();
  for (const t of want) pool.set(key(t), (pool.get(key(t)) || 0) + 1);
  const extra = [];
  for (const t of got) { const k = key(t); if (pool.get(k)) pool.set(k, pool.get(k) - 1); else extra.push(k); }
  const missing = [...pool.entries()].filter(([, n]) => n > 0).map(([k]) => k);
  return { want: want.length, got: got.length, missing, extra, exact: !missing.length && !extra.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error('usage: convert.mjs file.pdf [--json] [--rows]'); process.exit(2); }
  const res = parseStatement(await loadPages(file));
  if (process.argv.includes('--json')) { console.log(JSON.stringify(res, null, 1)); process.exit(0); }
  const r = res.reconciliation, m = res.meta;
  console.log(`${file}: ${res.transactions.length} rows | ${r.status} | verified ${r.rowsVerified} failed ${r.rowsFailed} | kind=${m.kind} order=${m.dateOrder} num=${m.numberStyle} period=${m.periodStart || '?'}..${m.periodEnd || '?'}`);
  for (const a of m.accounts) console.log(`  account: open=${a.opening} close=${a.closing} diff=${a.difference} status=${a.status}${a.openingDerived ? ' (opening derived)' : ''}`);
  for (const w of res.warnings) console.log(`  ! ${w.code}: ${w.msg}`);
  if (process.argv.includes('--rows')) for (const t of res.transactions) console.log(`  ${t.date} ${String(t.amount).padStart(10)} ${String(t.balance ?? '').padStart(10)} ${t.verified === true ? 'ok ' : t.verified === false ? 'BAD' : ' . '} ${t.description}`);
  const tf = file.replace(/\.pdf$/i, '.json');
  if (fs.existsSync(tf)) {
    const c = compare(res, JSON.parse(fs.readFileSync(tf, 'utf8')));
    console.log(`  truth: want ${c.want} got ${c.got} ${c.exact ? 'EXACT' : `missing ${c.missing.length} extra ${c.extra.length}`}`);
    c.missing.slice(0, 6).forEach((k) => console.log('    - ' + k));
    c.extra.slice(0, 6).forEach((k) => console.log('    + ' + k));
  }
}
