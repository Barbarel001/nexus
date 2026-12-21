// scramble.js — a copy of a statement's layout that can go into a bug report.
//
// A layout cannot be diagnosed without the positions of the text, the amounts and the dates, so those are kept.
// Everything else that could identify someone is replaced at random, letter for letter and digit for digit:
// names, addresses, account and reference numbers, descriptions. The only words left readable are the ones the
// parser itself looks for (column headings, "opening balance", month names and the like).
//
// The copy is then parsed again. If it does not give the same result as the original, it is marked as such,
// because a report that does not reproduce the problem is of little use.
import { parseStatement } from './statement.js';
import * as LEX from './lexicon.js';
import { CUR_WORD, monthOf } from './tokens.js';

// Words the parser looks for outside the lexicon tables, and tokens that carry no identity: years, slash or dot dates, rates.
// The last group are the words of a balance label, which may stand on a line of their own when a heading wraps
// ("Closing" above, "balance" below).
const PLAIN = /^(continued|cont'?d|period|through|thru|from|to|of|page|cr|dr|db|od|am|pm|beginning|opening|previous|starting|start|prior|last|ending|end|closing|new|final|statement|outstanding|current|balance|bal)[.:,;]*$/i;
const HARMLESS = /^(19|20)\d{2}[.,:;]?$|^\d{1,4}([/.]\d{1,4}){1,2}\.?$/;
const PATTERNS = [];
(function collect(v) {
  if (v instanceof RegExp) PATTERNS.push(new RegExp(v.source, 'g'));
  else if (Array.isArray(v)) v.forEach(collect);
  else if (v && typeof v === 'object') Object.values(v).forEach(collect);
})(Object.entries(LEX).filter(([k]) => k !== 'HDR').map(([, v]) => v));
const HEADINGS = Object.values(LEX.HDR);

const pick = (n) => Math.floor(Math.random() * n);
const scrambleWord = (s) => s.replace(/\p{L}|\p{Nd}/gu, (ch) => {
  if (/\p{Nd}/u.test(ch)) return String(pick(10));
  return String.fromCharCode((ch !== ch.toLowerCase() ? 65 : 97) + pick(26));
});

// Which words of a line stay readable.
function readable(ln) {
  const keep = ln.words.map((w, k) => ln.used[k] > 0);          // amounts with their signs and currency marks, and dates
  const starts = [], norms = ln.words.map((w) => LEX.norm(w.str));
  let text = '';
  for (const n of norms) { starts.push(text.length); text += n + ' '; }
  for (const re of PATTERNS) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text));) {
      if (m[0] === '') { re.lastIndex++; continue; }
      const a = m.index, b = a + m[0].length;
      starts.forEach((st, k) => { if (st < b && st + norms[k].length > a) keep[k] = true; });
    }
  }
  ln.words.forEach((w, k) => {
    if (keep[k]) return;
    const parts = w.str.toLowerCase().replace(/[():*]/g, '').split('/');
    keep[k] = PLAIN.test(w.str) || HARMLESS.test(w.str) || CUR_WORD.test(w.str) || !!monthOf(w.str) || parts.some((p) => p && HEADINGS.some((re) => re.test(p)));
  });
  return keep;
}

const r2 = (n) => Math.round(n * 100) / 100;
const signature = (r) => JSON.stringify([r.reconciliation.status, r.meta.kind, r.meta.accounts.map((a) => [a.opening, a.closing, a.status]), r.transactions.map((t) => [t.date, t.amount, t.verified, t.account])]);

/**
 * pages: the same positioned text parseStatement takes.  opts: the same options.
 * Returns null when there is no text to report, otherwise
 *   { format, version, note, faithful, result: {...what the parser concluded...}, pages: [...scrambled...] }
 */
export function layoutReport(pages, opts = {}) {
  let lines = null;
  const base = { dateOrder: opts.dateOrder || 'auto', kind: opts.kind || 'auto', numberStyle: opts.numberStyle || 'auto' };
  const original = parseStatement(pages, { ...base, debug: (d) => { lines = d.lines; } });
  if (!lines || !lines.some((l) => l.words.length)) return null;
  const want = signature(original);
  let out = null, faithful = false;
  for (let attempt = 0; attempt < 4 && !faithful; attempt++) {
    out = pages.map((p) => ({ width: r2(p.width), height: r2(p.height), items: [] }));
    for (const ln of lines) {
      const keep = readable(ln);
      ln.words.forEach((w, k) => out[ln.page].items.push({ str: keep[k] ? w.str : scrambleWord(w.str), x: r2(w.x0), y: r2(w.y), w: r2(w.x1 - w.x0), h: r2(w.h) }));
    }
    faithful = signature(parseStatement(out, base)) === want;
  }
  const r = original.reconciliation, m = original.meta;
  return {
    format: 'balanceproof-layout', version: 1,
    note: 'Positions, amounts and dates are as printed. Every other letter and digit was replaced at random, except words the parser looks for (column headings, balance labels, month names).',
    faithful,
    options: base,
    result: { status: r.status, kind: m.kind, rows: original.transactions.length, rowsFailed: r.rowsFailed, pages: m.pages, dateOrder: m.dateOrder, numberStyle: m.numberStyle, accounts: m.accounts.length, warnings: original.warnings.map((w) => w.code) },
    pages: out,
  };
}
