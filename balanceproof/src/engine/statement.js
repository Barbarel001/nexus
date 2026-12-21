// statement.js — find the transactions in a statement's lines.
// Strategy: tokenise every line (dates, amounts), find the amount columns by
// x-position, label them (header words, then arithmetic), assemble rows
// (multi-line descriptions, date-less rows, amount-on-last-line blocks), then
// hand over to reconcile.js, which uses the running balance to fix signs and
// prove the result.
import { buildLines } from './words.js';
import { parseAmount, detectNumberStyle, matchDate, CUR_WORD, iso, isoToDays, validYMD } from './tokens.js';
import { BAL_FORWARD, BAL_OPEN, BAL_CLOSE, TOTAL, FOOTER, SECTIONS, HDR, CARD_HINTS, BANK_HINTS, WORDS_IN, WORDS_OUT, SKIP_HARD, FRAGMENT, RULED, norm } from './lexicon.js';
import { resolveSegment, summarize, hint } from './reconcile.js';

export const printedSign = (a) => a.sign || (a.marker === 'CR' || a.marker === 'H' ? 1 : a.marker === 'DR' || a.marker === 'S' || a.marker === 'paren' ? -1 : 0);
const signedBal = (a) => (printedSign(a) < 0 ? -a.cents : a.cents);

// ------------------------------------------------------------ doc-level style
function detectSpaceGroup(lines, style) {
  const dec = style === 'comma' ? ',' : '\\.';
  const grouped = new RegExp(style === 'comma' ? '^\\D{0,3}\\d{1,3}(\\.\\d{3})+,\\d{2}' : '^\\D{0,3}\\d{1,3}(,\\d{2,3})+\\.\\d{2}');
  const tail = new RegExp('^\\d{3}' + dec + '\\d{2}\\D{0,3}$');
  let g = 0, sp = 0;
  for (const ln of lines) ln.words.forEach((w, i) => {
    if (grouped.test(w.str)) g++;
    else if (i > 0 && tail.test(w.str) && /^[-+(]?\D{0,2}\d{1,3}$/.test(ln.words[i - 1].str) && w.x0 - ln.words[i - 1].x1 < 0.6 * ln.h) sp++;
  });
  return g === 0 && sp >= 2;
}

function detectDMonYear2(lines, ctx) {
  let n = 0, withY = 0; const vals = new Set();
  for (const ln of lines) {
    const d = matchDate(ln.words, 0, ctx);
    if (d && d.kind === 'name' && d.len === 2 && d.y === undefined) { n++; if (d.y2cand !== undefined) { withY++; vals.add(d.y2cand); } }
  }
  return n >= 2 && withY >= 0.8 * n && vals.size <= 2;
}

// ------------------------------------------------------------ line annotation
function annotate(ln, ctx) {
  const ws = ln.words;
  ln.dates = []; ln.amts = []; ln.used = new Array(ws.length).fill(0);
  let i = 0;
  while (i < ws.length) {
    const d = matchDate(ws, i, ctx);
    if (d) {
      ln.dates.push({ ...d, wi: i, x0: ws[i].x0, x1: ws[i + d.len - 1].x1 });
      for (let k = 0; k < d.len; k++) ln.used[i + k] = 1;
      i += d.len; continue;
    }
    let j = i, str = ws[i].str;
    if (ctx.spaceGroup && /^[-+(]?\D{0,2}\d{1,3}$/.test(str)) {
      let k = i + 1, acc = str;
      while (k < ws.length && /^\d{3}$/.test(ws[k].str) && ws[k].x0 - ws[k - 1].x1 < 0.6 * ln.h) { acc += '\u00a0' + ws[k].str; k++; }
      if (k < ws.length && /^\d{3}[.,]\d{2}\D{0,3}$/.test(ws[k].str) && ws[k].x0 - ws[k - 1].x1 < 0.6 * ln.h) { str = acc + '\u00a0' + ws[k].str; j = k; }
    }
    const a = parseAmount(str, ctx.style);
    if (a) {
      const t = { ...a, wi: i, x0: ws[i].x0, x1: ws[j].x1 };
      for (let k = i; k <= j; k++) ln.used[k] = 2;
      const nx = ws[j + 1], pv = ws[i - 1];
      const mk = nx && nx.x0 - ws[j].x1 < 1.5 * ln.h ? /^(CR|DR|Cr|Dr|cr|dr)$/.test(nx.str) ? nx.str.toUpperCase() : /^[-−–]$/.test(nx.str) ? '-' : nx.str === '+' ? '+' : ctx.style === 'comma' && /^[SH]$/.test(nx.str) ? nx.str : null : null;
      if (mk && !t.sign && !t.marker) {
        if (mk === '-') { t.sign = -1; t.signTok = true; } else if (mk === '+') { t.sign = 1; t.signTok = true; } else t.marker = mk;
        ln.used[j + 1] = 3; t.x1m = nx.x1; j++;
      } else if (pv && ln.used[i - 1] === 0 && /^[-−–+]$/.test(pv.str) && ws[i].x0 - pv.x1 < 0.8 * ln.h && !t.sign) {
        t.sign = pv.str === '+' ? 1 : -1; t.signTok = true; ln.used[i - 1] = 3;
      }
      if (pv && ln.used[i - 1] === 0 && CUR_WORD.test(pv.str)) ln.used[i - 1] = 3;
      ln.amts.push(t);
      i = j + 1; continue;
    }
    i++;
  }
  const d0 = ln.dates[0];
  ln.lead = d0 && d0.wi <= 1 && (d0.wi === 0 || ws[0].str.length <= 8) && d0.x0 < 0.6 * ln.pageWidth ? d0 : null;
  if (ln.lead) {
    const d1 = ln.dates[1];
    ln.date2 = d1 && d1.wi === d0.wi + d0.len ? d1 : null;
    const after = (ln.date2 || d0).wi + (ln.date2 || d0).len;
    ln.amts = ln.amts.filter((a) => a.wi >= after || a.wi < d0.wi);
  }
  // blocks: (date ... amount) repeated on one line — cheque lists, daily balance tables
  ln.blocks = [];
  let bStart = 0;
  for (let k = 0; k < ln.dates.length; k++) {
    const dk = ln.dates[k], end = k + 1 < ln.dates.length ? ln.dates[k + 1].wi : ws.length;
    const am = ln.amts.filter((a) => a.wi > dk.wi && a.wi < end);
    if (am.length) { const last = am[am.length - 1]; ln.blocks.push({ date: dk, amt: last, from: bStart, to: last.wi + 1 }); bStart = last.wi + 1; }
  }
  if (ln.blocks.length < 2 || (ln.date2 && ln.blocks.length < 2)) ln.blocks = [];
}

// Some banks print the date after the amounts: description | withdrawals | deposits | date | balance. No line then
// starts with a date and nothing would be read. When the dates on the lines that carry money line up in one column
// away from the start of the line, and such lines are the rule (most money lines have one, and they clearly outnumber
// the lines that do start with a date), that column gives each row its date.
function midDateColumn(lines) {
  const key = (d) => Math.round((d.x0 + d.x1) / 20);
  const cand = [], twice = []; let led = 0, loose = 0;
  for (const ln of lines) {
    if (!ln.amts.length) continue;
    if (ln.blocks.length) { twice.push(ln); continue; }   // a second date in the description can make a row look like a list of pairs
    if (ln.lead) { led++; continue; }
    loose++;
    for (const d of ln.dates) if (d.wi > 0) cand.push({ ln, d, k: key(d) });
  }
  if (cand.length < 3) {
    // Too few rows to see a column. A heading that names the date after the description ("Description | Booking Date |
    // Amount") says the same thing, and the dates standing under it are the dates of their rows.
    const under = [];
    for (const ln of lines) {
      if (ln.amts.length || ln.dates.length || ln.words.length < 3 || ln.words.length > 12) continue;
      const rs = ln.words.map((w) => { const part = w.str.toLowerCase().replace(/[():*]/g, ''); return Object.keys(HDR).find((r) => HDR[r].test(part)) || null; });
      const di = rs.indexOf('date');
      if (di < 1 || !rs.slice(0, di).includes('desc') || !rs.some((r) => ['amount', 'debit', 'credit', 'balance'].includes(r))) continue;
      const first = !rs[di - 1] && ln.words[di].x0 - ln.words[di - 1].x1 < 1.2 * ln.h ? ln.words[di - 1] : ln.words[di];
      under.push({ x0: first.x0 - 6, x1: ln.words[di].x1 + 6, page: ln.page, y: ln.y });
    }
    // (not where rows under that heading lead with a date after all; rows led by a date on another page, such as a list
    // of pending items in a layout of its own, say nothing about this table)
    for (const h of under) h.led = lines.some((l) => l.page === h.page && l.y > h.y && l.amts.length && l.lead && !l.blocks.length);
    for (const c of cand) if (under.some((h) => !h.led && h.page === c.ln.page && h.y < c.ln.y && Math.min(c.d.x1, h.x1) - Math.max(c.d.x0, h.x0) > 0)) { c.d.mid = true; c.ln.lead = c.d; c.ln.date2 = null; }
    return;
  }
  const n = {}; for (const c of cand) n[c.k] = (n[c.k] || 0) + 1;
  const around = (k) => (n[k - 1] || 0) + (n[k] || 0) + (n[k + 1] || 0);
  const best = Object.keys(n).map(Number).sort((a, b) => around(b) - around(a) || n[b] - n[a])[0];
  const col = cand.filter((c) => Math.abs(c.k - best) <= 1), rows = new Set(col.map((c) => c.ln)).size;
  if (rows < 3 || rows < 2 * led || rows < 0.5 * loose) return;
  for (const ln of twice) { const d = ln.dates.find((x) => x.wi > 0 && Math.abs(key(x) - best) <= 1); if (d && !ln.lead) { col.push({ ln, d }); ln.blocks = []; } }
  for (const c of col) if (!c.ln.lead) { c.d.mid = true; c.ln.lead = c.d; c.ln.date2 = null; }
}

const lastMatchIndex = (re, s) => { let idx = -1, m; const g = new RegExp(re.source, 'g'); while ((m = g.exec(s))) { idx = m.index; if (m[0] === '') g.lastIndex++; } return idx; };

// A summary printed across the page: one line of labels ("Previous balance ... New balance") with the figures on the line
// below. Each label takes the figure printed under it. Nothing is taken unless both labels find a clear figure of their own,
// because a wrong opening or closing balance would turn a correct statement red.
// Balances named in one row of labels and printed in the row beneath: "Opening balance | Money out | Money in |
// Closing balance" over "$71.02 | $169.17 | $322.46 | $224.31", or a single "Current Balance" over "$4,273.57".
function summaryAcross(lines) {
  const label = (l) => l && !l.amts.length && !l.lead && l.kind !== 'footer';
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!label(lines[i])) continue;
    // labels that wrap inside their cell ("Closing" over "balance") come as two or three lines set close together
    const group = [lines[i]];
    while (group.length < 3) {
      const nx = lines[i + group.length], pv = group[group.length - 1];
      if (!label(nx) || nx.page !== pv.page || nx.y - pv.y > 1.05 * Math.max(nx.h, pv.h)) break;
      group.push(nx);
    }
    const L = group[group.length - 1], V = lines[i + group.length];
    if (!V || V.page !== L.page || V.kind === 'bal' || V.kind === 'footer' || V.lead || !V.amts.length || V.y - L.y > 3 * Math.max(L.h, V.h) + 4) continue;
    // words stacked in one cell read top to bottom, cells read left to right
    const ws = group.flatMap((g, gi) => g.words.map((w) => ({ w, gi, k: w.x0 })));
    if (group.length > 1) for (const p of ws) for (const q of ws) if (q.gi !== p.gi && Math.min(p.w.x1, q.w.x1) - Math.max(p.w.x0, q.w.x0) > 0.5 * Math.min(p.w.x1 - p.w.x0, q.w.x1 - q.w.x0)) p.k = Math.min(p.k, q.w.x0);
    ws.sort((p, q) => p.k - q.k || p.gi - q.gi || p.w.x0 - q.w.x0);
    const W = ws.map((p) => p.w);
    const starts = []; let text = '';
    for (const w of W) { starts.push(text.length); text += norm(w.str) + ' '; }
    const span = (re) => {
      const m = re.exec(text); if (!m) return null;
      let k0 = 0, k1 = 0;
      starts.forEach((st, k) => { if (st <= m.index) k0 = k; if (st < m.index + m[0].length) k1 = k; });
      const part = W.slice(k0, k1 + 1);
      return { k0, k1, x0: Math.min(...part.map((w) => w.x0)), x1: Math.max(...part.map((w) => w.x1)) };
    };
    const open = span(BAL_OPEN), close = span(BAL_CLOSE);
    const under = (lab) => {
      const c = (lab.x0 + lab.x1) / 2;
      const ranked = V.amts.map((a) => ({ a, gap: Math.max(0, a.x0 - lab.x1, lab.x0 - a.x1), d: Math.abs((a.x0 + a.x1) / 2 - c) })).sort((p, q) => p.d - q.d);
      return ranked[0].gap <= 12 && (ranked.length === 1 || ranked[0].d < 0.6 * ranked[1].d) ? ranked[0].a : null;
    };
    // "1,204.33 - 1,204.33 + 876.45 = 876.45": the signs standing between the boxes are sums being done, not the sign of a balance
    const lone = V.words.filter((w) => /^[-−–+=]$/.test(w.str));
    const sums = lone.length >= 2 || lone.some((w) => w.str === '=');
    const value = (x) => (sums && x.signTok ? Math.abs(signedBal(x)) : signedBal(x));
    let bals = null;
    if (open && close && (open.k1 < close.k0 || close.k1 < open.k0)) {
      if (W.length < 4 || V.amts.length < 2) continue;
      const a = under(open), b = under(close);
      if (!a || !b || a === b) continue;
      bals = [{ type: 'open', cents: value(a), mk: a.marker }, { type: 'close', cents: value(b), mk: b.marker }];
    } else if (open || close) {
      // one label with its value beneath. Not the heading of a transaction table, and not a sentence.
      if (group.some((g) => g.kind === 'header' && g.roles.some((r) => r.role === 'date' || r.role === 'desc')) || W.length > 12 || FRAGMENT.test(text.trim())) continue;
      const a = under(open || close);
      if (!a) continue;
      bals = [{ type: open ? 'open' : 'close', cents: value(a), mk: a.marker }];
    } else continue;
    for (const g of group) g.kind = 'total';
    V.kind = 'bal'; V.bals = bals;
  }
}

function classify(ln, geo) {
  const text = norm(ln.text);
  ln.ntext = text;
  ln.kind = 'text';
  if (FOOTER.test(text)) { ln.kind = 'footer'; return; }
  if (ln.amts.length && (BAL_FORWARD.test(text) || BAL_OPEN.test(text) || BAL_CLOSE.test(text))) {
    ln.kind = 'bal'; ln.bals = [];
    for (const a of ln.amts) {
      const prefix = norm(ln.words.slice(0, a.wi).map((w) => w.str).join(' '));
      const cand = [['forward', lastMatchIndex(BAL_FORWARD, prefix)], ['open', lastMatchIndex(BAL_OPEN, prefix)], ['close', lastMatchIndex(BAL_CLOSE, prefix)]].sort((p, q) => q[1] - p[1])[0];
      if (cand[1] >= 0) {
        const prev = ln.bals[ln.bals.length - 1];
        if (prev && prev.type === cand[0]) {
          // keep the right-most number for a keyword, unless other wording stands between the two numbers: then the
          // second number belongs to that wording (two boxes side by side: "New Balance $x   Purchases + $y")
          const between = ln.words.slice(prev.wi + 1, a.wi).some((w, k) => ln.used[prev.wi + 1 + k] === 0 && /[A-Za-zÀ-ÿ]{3,}/.test(w.str));
          if (!between) { prev.cents = signedBal(a); prev.wi = a.wi; prev.mk = a.marker; }
        } else ln.bals.push({ type: cand[0], cents: signedBal(a), wi: a.wi, mk: a.marker });
      }
    }
    if (!ln.bals.length) {
      const type = BAL_FORWARD.test(text) ? 'forward' : BAL_OPEN.test(text) ? 'open' : 'close';
      ln.bals.push({ type, cents: signedBal(ln.amts[ln.amts.length - 1]), mk: ln.amts[ln.amts.length - 1].marker });
    }
    // "carried forward" ends a page or an account; "brought forward" starts one
    if (/\bc\/f\b|\bcarried\s+(forward|fwd)\b/.test(text)) for (const b of ln.bals) if (b.type === 'forward') b.cf = true;
    return;
  }
  if (!ln.lead && TOTAL.test(text)) { ln.kind = 'total'; return; }
  // the turnover lines of an overview ("Outgoing transactions -178,75", "Transaction Summary 1,183.80 5,933.10"): sums, not rows
  if (!ln.lead && ln.amts.length && /^(outgoing|incoming)\s+transactions\b|\btransaction\s+summary\b/.test(text)) { ln.kind = 'total'; return; }
  const title = () => {
    const t = text.replace(/[-–—(]*\s*(continued|cont'?d)\)?/g, '').replace(/[:.*]+$/g, '').trim();
    if (!t || /\b(union|bank|card\s+(number|ending|account)|limit|line\s+of|score|available|rating|bureau)\b/.test(t)) return false;
    for (const [kind, re] of SECTIONS) {
      const m = re.exec(t);
      if (!m || t.slice(0, m.index).split(' ').filter(Boolean).length > 2) continue;
      if ((kind === 'credit' || kind === 'debit' || kind === 'checks') && FRAGMENT.test(t)) continue;   // part of a sentence
      ln.kind = 'section'; ln.section = kind; ln.sectionTitle = ln.text.trim(); ln.hard = kind === 'skip' && SKIP_HARD.test(t);
      return true;
    }
    return false;
  };
  const phrase = ln.words.length >= 2 && ln.words.every((w, i) => i === 0 || w.x0 - ln.words[i - 1].x1 < 1.2 * ln.h);
  const placed = !ln.lead && ln.words.length <= 10 && (!ln.amts.length || /continued|cont'?d/.test(text)) && (geo.descX === null || ln.x0 < geo.descX - 4);
  if (placed && phrase && !ln.dates.length && title()) return;
  if (!ln.lead && !ln.amts.length && !ln.dates.length) {   // a line that carries a date is a value, not a column heading
    const roles = [];
    ln.words.forEach((w) => {
      for (const part of w.str.toLowerCase().replace(/[():*]/g, '').split('/')) {
        if (!part) continue;
        for (const role of Object.keys(HDR)) if (HDR[role].test(part)) { roles.push({ role, x0: w.x0, x1: w.x1, str: part }); break; }
      }
    });
    const distinct = new Set(roles.map((r) => r.role));
    const moneyRoles = ['debit', 'credit', 'balance', 'amount'].filter((r) => distinct.has(r)).length;
    // Column headings stand apart from one another. Words that run on as a phrase are a line of detail under a row
    // ("Service Charge Ref: FT30F004", "Payment reference 1234"), unless every one of them names a column.
    const apart = !phrase || (distinct.size >= 3 && roles.length === ln.words.length);
    // The same goes for a line with no date heading that starts where descriptions start and keeps its money words
    // there, far from where a money column could stand ("Service Charge   Ref: FT30F004" in a two-column description).
    const money = roles.filter((r) => ['debit', 'credit', 'balance', 'amount'].includes(r.role));
    const detail = !distinct.has('date') && geo.descX !== null && ln.x0 >= geo.descX - 4 && money.every((r) => r.x0 < geo.descX + 0.2 * ln.pageWidth);
    if (apart && !detail && distinct.size >= 2 && roles.length >= 0.4 * ln.words.length && (moneyRoles >= 1 || (distinct.has('date') && distinct.has('desc')))) {
      ln.kind = 'header'; ln.roles = roles; return;
    }
  }
  if (placed) title();
}

// A dated line with no table around it (no other dated line nearby, no column or section heading just above it) is more
// likely a sentence that happens to start with a date than a transaction. Such a line may not shape the columns, and
// the balance proof decides later whether it stays.
function markStrays(lines) {
  lines.forEach((ln, i) => {
    if (!ln.lead || ln.kind !== 'text' || ln.blocks.length) return;
    for (let j = Math.max(0, i - 8); j <= Math.min(lines.length - 1, i + 8); j++) {
      const o = lines[j];
      if (j === i || o.page !== ln.page) continue;
      if ((o.lead && (o.kind === 'text' || o.kind === 'bal')) || (o.blocks && o.blocks.length)) return;
      if (j < i && j >= i - 3 && (o.kind === 'header' || (o.kind === 'section' && o.section !== 'skip'))) return;
    }
    ln.stray = true;
  });
}
// A sentence: some amount on the line has words on both sides of it.
function isSentence(ln) {
  const word = (w, k) => ln.used[k] === 0 && /[A-Za-zÀ-ÿ]{2,}/.test(w.str);
  return ln.amts.some((a) => {
    let left = 0, right = 0;
    ln.words.forEach((w, k) => { if (!word(w, k)) return; if (w.x1 <= a.x0) left++; else if (w.x0 >= (a.x1m || a.x1)) right++; });
    return left >= 2 && right >= 2;
  });
}

function detectKind(lines, opts) {
  if (opts.kind === 'bank' || opts.kind === 'card') return opts.kind;
  const hit = new Set(), bank = new Set();
  for (const ln of lines) {
    CARD_HINTS.forEach((re, i) => { if (re.test(ln.ntext)) hit.add(i); });
    BANK_HINTS.forEach((re, i) => { if (re.test(ln.ntext)) bank.add(i); });
  }
  return hit.size >= 3 && hit.size >= bank.size + 2 ? 'card' : 'bank';
}

// ------------------------------------------------------------ columns
function overlapFrac(c, t) {
  const ov = Math.min(c.x1, t.x1) - Math.max(c.x0, t.x0);
  return ov / Math.max(1e-6, Math.min(t.x1 - t.x0, c.x1 - c.x0));
}
function colFor(cols, t) {
  let best = -1, bf = 0;
  cols.forEach((c, i) => { const f = overlapFrac(c, t); if (f > bf) { bf = f; best = i; } });
  return bf >= 0.5 ? best : -1;
}

function findColumns(lines) {
  // "table lines": dated rows with amounts, plus date-less amount lines that sit among them.
  const tl = [];
  let lastDatedPage = -1, since = 99;
  for (const ln of lines) {
    if (ln.kind !== 'text' || ln.blocks.length) { if (ln.kind !== 'text') since = 99; continue; }
    if (ln.lead && ln.stray) since = 99;
    else if (ln.lead) { lastDatedPage = ln.page; since = 0; if (ln.amts.length) tl.push(ln); }
    else if (ln.amts.length && ln.page === lastDatedPage && since <= 6) { tl.push(ln); since++; }
    else since++;
  }
  const toks = [];
  for (const ln of tl) for (const a of ln.amts) toks.push({ x0: a.x0, x1: a.x1, ln, a });
  toks.sort((p, q) => (q.x1 - q.x0) - (p.x1 - p.x0));
  let cols = [];
  for (const t of toks) {
    const ci = colFor(cols, t);
    if (ci >= 0) { const c = cols[ci]; c.x0 = Math.min(c.x0, t.x0); c.x1 = Math.max(c.x1, t.x1); c.n++; c.lines.add(ln_id(t.ln)); }
    else cols.push({ x0: t.x0, x1: t.x1, n: 1, lines: new Set([ln_id(t.ln)]), roles: {}, label: null });
  }
  // merge clusters that turned out to be the same column
  cols.sort((p, q) => p.x0 - q.x0);
  for (let i = 0; i + 1 < cols.length;) {
    const a = cols[i], b = cols[i + 1];
    if (overlapFrac(a, b) >= 0.6) { a.x0 = Math.min(a.x0, b.x0); a.x1 = Math.max(a.x1, b.x1); a.n += b.n; b.lines.forEach((x) => a.lines.add(x)); cols.splice(i + 1, 1); } else i++;
  }
  const dated = tl.filter((l) => l.lead).length || 1;
  const maxN = Math.max(1, ...cols.map((c) => c.n));
  cols.forEach((c) => { c.major = c.n >= 2 && c.n >= 0.2 * Math.min(maxN, dated); });
  return { cols, tl };
}
const ln_id = (ln) => ln.idx;

function labelColumns(table, lines) {
  const { cols } = table;
  const hasOut = lines.some((l) => l.kind === 'header' && l.roles.some((r) => r.str === 'out'));
  const pick = (r) => (r.balance && !r.debit && !r.credit ? 'balance' : r.debit && !r.credit ? 'debit' : r.credit && !r.debit ? 'credit' : r.debit && r.credit ? 'amount' : r.amount ? 'amount' : null);
  // Each header row labels the table beneath it (different tables reuse the same x positions).
  const tlSet = new Set(table.tl.map((l) => l.idx));
  let hdr = null; const headers = [];
  // A header labels the table beneath it: only columns with a row between this header and the next one
  // can take its words. (A stray number in a summary box above the table must not capture "Amount".)
  const hdrIdx = lines.filter((l) => l.kind === 'header').map((l) => l.idx);
  const below = (ln) => {
    let k = hdrIdx.indexOf(ln.idx) + 1;
    while (k < hdrIdx.length && hdrIdx[k] === hdrIdx[k - 1] + 1) k++;      // a second header row directly underneath
    const end = k < hdrIdx.length ? hdrIdx[k] : Infinity;
    const live = cols.map((c) => { for (const id of c.lines) if (id > ln.idx && id < end) return true; return false; });
    ln.hasRows = live.some(Boolean);          // a header with no rows beneath it labels nothing (payment slips, summary boxes)
    return live;
  };
  for (const ln of lines) {
    if (ln.kind === 'header') {
      const roles = cols.map(() => ({})), live = below(ln), near = [];
      for (const r of ln.roles) {
        if (!['debit', 'credit', 'balance', 'amount'].includes(r.role)) continue;
        if (r.str === 'in' && !hasOut) continue;
        let best = -1, bd = 1e9, bg = 0;
        cols.forEach((c, i) => {
          if (!live[i]) return;
          const gap = Math.max(0, Math.max(c.x0, r.x0) - Math.min(c.x1, r.x1));
          const d = gap + 0.05 * Math.abs(c.x1 - r.x1);
          if (d < bd) { bd = d; best = i; bg = gap; }
        });
        if (best >= 0 && bd <= 34) near.push({ role: r.role, col: best, gap: bg });
      }
      // The heading of a column that is empty in this statement ("Credit", when every row is a debit) reaches for the
      // nearest column that has numbers. It must not take over a column that has a heading standing right above it.
      for (const q of near) if (!(q.gap > 12 && near.some((o) => o.col === q.col && o.gap <= 2 && o.role !== q.role))) roles[q.col][q.role] = 1;
      const own = roles.map(pick);
      // a second header row directly under the first one completes it ("Paid" / "out")
      if (hdr && hdr.line.idx === ln.idx - 1 && hdr.line.page === ln.page && !hdr.rows) { own.forEach((l, i) => { if (l) hdr.own[i] = l; }); hdr.roleList.push(...ln.roles); hdr.hasDesc = hdr.hasDesc || ln.roles.some((r) => r.role === 'desc'); ln.scope = hdr; hdr.line = ln; continue; }
      hdr = { own, refs: [], roleList: [...ln.roles], rows: 0, line: ln, hasDesc: ln.roles.some((r) => r.role === 'desc') }; ln.scope = hdr; headers.push(hdr);
      // The upper half of a two-line heading ("Post Trans Reference" over "Date Date Description Number Amount") is
      // not a heading by itself, but it names the reference column.
      const up = lines[ln.idx - 1];
      if (up && up.page === ln.page && up.kind === 'text' && !up.lead && !up.amts.length && up.words.length <= 6 && ln.y - up.y < 2.6 * Math.max(ln.h, up.h)) {
        const rs = up.words.map((w) => { const str = w.str.toLowerCase().replace(/[():*]/g, ''); const role = Object.keys(HDR).find((k) => HDR[k].test(str)); return role ? { role, x0: w.x0, x1: w.x1, str } : null; });
        if (rs.every(Boolean)) hdr.roleList.push(...rs.filter((q) => q.role === 'ref'));
      }
    } else if (hdr && tlSet.has(ln.idx)) hdr.rows++;
  }
  // A reference column (cheque number, ref no.) runs from its heading to the next heading on either header row.
  for (const h of headers) {
    const pw = h.line.pageWidth;
    h.refs.push(...h.roleList.filter((r) => r.role === 'ref').map((r) => { const nx = h.roleList.filter((q) => q.x0 > r.x1 && q.role !== 'ref').sort((a, b) => a.x0 - b.x0)[0]; return [r.x0 - 3, nx ? nx.x0 - 2 : pw]; }));
  }
  cols.forEach((c, i) => {
    const votes = {};
    for (const h of headers) if (h.own[i]) votes[h.own[i]] = (votes[h.own[i]] || 0) + h.rows + 0.5;
    const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (top) { c.label = top[0]; c.fromHeader = true; }
  });
  // Arithmetic: a column whose row-to-row difference equals another amount on the row is a running balance.
  const rows = table.tl.filter((l) => l.lead).map((l) => ({ ln: l, vals: assign(l, cols) }));
  if (!cols.some((c) => c.label === 'balance')) {
    let bestC = -1, bestScore = 0;
    cols.forEach((c, ci) => {
      if (c.label && c.label !== 'amount') return;
      let prev = null, asc = 0, desc = 0, pairs = 0;
      for (const r of rows) {
        const v = r.vals[ci]; if (!v) continue;
        if (prev) {
          pairs++;
          const delta = Math.abs(signedBal(v) - signedBal(prev.vals[ci]));
          if (Object.entries(r.vals).some(([k, o]) => +k !== ci && o.cents === delta)) asc++;
          if (Object.entries(prev.vals).some(([k, o]) => +k !== ci && o.cents === delta)) desc++;
        }
        prev = r;
      }
      const hits = Math.max(asc, desc);
      if (pairs >= 2 && hits >= 2 && hits / pairs > bestScore) { bestScore = hits / pairs; bestC = ci; }
    });
    if (bestC >= 0 && bestScore >= 0.5) { cols[bestC].label = 'balance'; cols[bestC].byMath = true; }
  }
  // Positional fallback for whatever is still unlabelled.
  const open = cols.filter((c) => c.major && !c.label);
  const haveBal = cols.some((c) => c.label === 'balance');
  const haveAmt = cols.some((c) => ['amount', 'debit', 'credit'].includes(c.label));
  if (open.length === 1) open[0].label = haveAmt && !haveBal ? 'balance' : 'amount';
  else if (open.length === 2) {
    const [a, b] = open, ia = cols.indexOf(a), ib = cols.indexOf(b);
    const both = rows.filter((r) => r.vals[ia] && r.vals[ib]).length;
    const any = rows.filter((r) => r.vals[ia] || r.vals[ib]).length || 1;
    if (haveBal || both / any <= 0.3) { a.label = 'debit'; b.label = 'credit'; a.guess = b.guess = true; }
    else { a.label = 'amount'; b.label = 'balance'; b.guess = true; }
  } else if (open.length >= 3) {
    const n = open.length;
    if (!haveBal) { open[n - 1].label = 'balance'; open[n - 1].guess = true; }
    const rest = haveBal ? open.slice(-2) : open.slice(n - 3, n - 1);
    rest[0].label = 'debit'; rest[1].label = 'credit'; rest[0].guess = rest[1].guess = true;
  }
  table.labels = cols.map((c) => c.label);
  for (const h of headers) h.labels = cols.map((c, i) => h.own[i] || c.label);
}

function assign(ln, cols) {
  const vals = {};
  for (const a of ln.amts) { const ci = colFor(cols, a); if (ci >= 0) vals[ci] = a; }
  return vals;
}

// ------------------------------------------------------------ rows
function rowValues(ln, cols, labels) {
  const v = { debit: null, credit: null, amount: null, balance: null, usedAmts: [] };
  for (const a of ln.amts) {
    const ci = colFor(cols, a);
    const label = ci >= 0 ? (labels ? labels[ci] : cols[ci].label) : null;
    if (!label) continue;
    v[label] = a; v.usedAmts.push(a);
  }
  v.any = !!(v.debit || v.credit || v.amount || v.balance);
  v.txn = !!(v.debit || v.credit || v.amount);
  return v;
}

function descWords(ln, skipAmts, dateCols) {
  const drop = new Set();
  const d = ln.lead;
  if (d) { for (let k = d.mid ? d.wi : 0; k < d.wi + d.len; k++) drop.add(k); if (ln.date2) for (let k = 0; k < ln.date2.len; k++) drop.add(ln.date2.wi + k); }
  for (const dt of ln.dates) if (dt !== d && dt !== ln.date2 && dateCols.has(Math.round(dt.x0 / 8))) for (let k = 0; k < dt.len; k++) drop.add(dt.wi + k);
  for (const a of skipAmts) {
    ln.used.forEach((u, k) => { if (u >= 2 && ln.words[k].x0 >= a.x0 - 0.01 && ln.words[k].x1 <= (a.x1m || a.x1) + 0.01) drop.add(k); });
    const k0 = ln.words.findIndex((w) => w.x0 >= a.x0 - 0.01);
    if (k0 > 0 && ln.used[k0 - 1] === 3) drop.add(k0 - 1);
  }
  const out = [];
  ln.words.forEach((w, k) => { if (!drop.has(k)) out.push(w); });
  return out;
}
const joinDesc = (parts) => parts.join(' ').replace(/\s+/g, ' ').replace(/^[\s|:;,*-]+|[\s|:;,]+$/g, '').trim();

function extractItems(lines, table, ctx) {
  const { cols } = table;
  // Section tracking.
  // A list of pending items ends at the next heading, at a balance line, or at the column headings of the next table.
  // A summary heading ends at the column headings of the next table. Under a rewards, interest or fee heading only the
  // headings of a real transaction table (one with a date column) end it, and no balance printed there is the account's.
  let sec = 'neutral', pendRows = 0, hard = false;
  for (const ln of lines) {
    if (ln.kind === 'section') { sec = ln.section; pendRows = 0; hard = !!ln.hard; }
    else if (ln.kind === 'header' && sec === 'skip' && ln.scope && ln.scope.hasDesc && (!hard || ln.scope.roleList.some((r) => r.role === 'date'))) sec = 'neutral';
    else if (sec === 'pending') {
      if (ln.kind === 'bal' || (ln.kind === 'header' && pendRows > 0)) sec = 'neutral';
      else if (ln.kind === 'text' && ln.lead) pendRows++;
    }
    ln.sec = sec; ln.secHard = sec === 'skip' && hard;
  }
  // Secondary date columns (value date, posting date in the middle of a row).
  const dc = {}; let nDated = 0;
  for (const ln of lines) if (ln.kind === 'text' && ln.lead) { nDated++; for (const dt of ln.dates) if (dt !== ln.lead && dt !== ln.date2) { const k = Math.round(dt.x0 / 8); dc[k] = (dc[k] || 0) + 1; } }
  // A column of dates is rarely pixel-exact (right-aligned dates of different widths start at different places), so a
  // bucket counts together with its two neighbours.
  const around = (k) => (dc[k - 1] || 0) + (dc[k] || 0) + (dc[k + 1] || 0);
  const dateCols = new Set(Object.keys(dc).map(Number).filter((k) => around(k) >= Math.max(2, 0.5 * nDated)));
  // Style: does the amount sit on the LAST line of a multi-line entry?
  let p1 = 0, p2 = 0;
  lines.forEach((ln, i) => {
    if (ln.kind !== 'text' || !ln.lead || ln.blocks.length) return;
    if (rowValues(ln, cols).any) { p1++; return; }
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
      const n = lines[j];
      if (n.page !== ln.page || n.kind !== 'text' || n.lead) break;
      if (rowValues(n, cols).txn) { p2++; break; }
    }
  });
  const amountLast = p2 >= 2 && p2 >= 0.12 * (p1 + p2);

  // Does a description start on the line ABOVE its row? Where cells are set against the bottom of the row (or centred),
  // the first line of a wrapped description stands above the date and the amounts. Spacing alone says so: such a line
  // sits clearly nearer to the dated row beneath it than to whatever is above it. It has to hold for most rows of the
  // statement, because a sub-heading before the first row of a table looks the same once.
  const caps = new Map(), capLine = new Set();
  if (!amountLast) {
    let dated = 0;
    lines.forEach((ln, i) => {
      if (ln.kind !== 'text' || !ln.lead || ln.blocks.length || !rowValues(ln, cols).any) return;
      dated++;
      const own = []; let low = ln, top = false;
      for (let j = i - 1; j >= 0 && own.length < 3 && !top; j--) {
        const u = lines[j];
        if (u.page !== ln.page || u.kind !== 'text' || u.lead || u.amts.length || u.dates.length) break;
        const g2 = low.y - u.y, up = lines[j - 1], g1 = up && up.page === u.page ? u.y - up.y : Infinity;
        if (g2 > 1.9 * Math.max(u.h, low.h)) break;
        own.unshift(u); low = u;
        top = g2 <= 0.7 * g1;      // the block starts here: the line above is clearly farther away
      }
      if (top) caps.set(i, own);
    });
    if (caps.size >= 3 && caps.size >= 0.5 * dated) for (const own of caps.values()) for (const u of own) capLine.add(u.idx);
    else caps.clear();
  }

  // Dated lines above the first real table header that carry no words are summary-box values, not transactions.
  const firstHeader = lines.find((l) => l.kind === 'header' && l.hasRows);
  const items = [];
  let cur = null;      // last completed transaction (may take continuation lines)
  let pend = null;     // open block waiting for its amount line
  let lastDate = null, lastLine = null;
  const near = (a, b) => a && b && a.page === b.page && b.y - a.y <= 2.3 * Math.max(a.h, b.h) + 2;
  const push = (ln, date, vals, words0, extra = {}) => {
    const holder = {}, words = takeRef(holder, words0);
    const t = { type: 'txn', ...holder, date, date2: ln.date2 || null, vals, parts: [words.map((w) => w.str).join(' ')], page: ln.page, y: ln.y, sec: ln.sec, descX0: words.length ? words[0].x0 : ln.lead ? ln.lead.x1 : ln.x0, lines: 1, lastLn: ln, ...extra };
    if (t.stray) t.grp = ln.stray ? `s${ln.idx}` : `h${headIdx}`;     // doubtful rows are judged group by group
    items.push(t); cur = t; return t;
  };

  let labels = table.labels, refs = [];
  const takeRef = (t, words) => {
    if (!refs.length) return words;
    const keep = [], ref = [];
    for (const w of words) (refs.some(([a, b]) => Math.min(w.x1, b) - Math.max(w.x0, a) >= 0.6 * (w.x1 - w.x0)) && /^[A-Za-z0-9][A-Za-z0-9\-\/.]{3,}$/.test(w.str) && (w.str.match(/\d/g) || []).length >= 3 ? ref : keep).push(w);
    if (ref.length) t.ref = ref.map((w) => w.str).join(' ');
    return keep;
  };
  let heading = '', dateHeading = '';   // the heading in force, and the heading under which the last dated row was seen
  let dateSec = null;                   // the kind of section the last dated row was in
  let apart = {};                       // { stray: true } while the last dated line stood apart from any table
  let sinceHead = 0, headIdx = -1;      // dated lines seen since the last column or section heading, and where it was
  // A date-less amount printed above a group of rows is that group's subtotal when it equals their sum.
  const isSubtotal = (ln, vals) => {
    const own = (vals.amount || vals.debit || vals.credit).cents;
    let sum = 0, n = 0;
    for (let j = ln.idx + 1; j < lines.length; j++) {
      const o = lines[j];
      if (o.page !== ln.page || o.kind !== 'text' || o.blocks.length) break;
      const v = rowValues(o, cols, labels);
      if (!o.lead) { if (v.txn) break; continue; }
      if (!v.txn) continue;
      sum += (v.amount || v.debit || v.credit).cents; n++;
      if (sum === own) return true;
      if (sum > own) break;
    }
    return false;
  };
  for (const ln of lines) {
    if (ln.kind === 'header' || ln.kind === 'section') { sinceHead = 0; headIdx = ln.idx; }
    if (ln.kind === 'header') items.push({ type: 'mark', page: ln.page, y: ln.y });
    if (ln.kind === 'header' && ln.scope) { labels = ln.scope.labels; refs = ln.scope.refs; }
    else if (ln.kind === 'section') { labels = table.labels; if (!['credit', 'debit', 'neutral'].includes(ln.section)) refs = [];   // sub-headings inside one table keep its reference column
      heading = ln.ntext.replace(/[-–—(]*\s*(continued|cont'?d)\)?/g, '').trim(); }
    if (ln.kind === 'bal') {
      if (!ln.secHard) for (const b of ln.bals) items.push({ type: 'anchor', kind: b.type, bal: b.cents, mk: b.mk, cf: b.cf, page: ln.page, y: ln.y, date: ln.lead || null });
      cur = null; pend = null; if (ln.lead) lastDate = ln.lead; lastLine = ln; continue;
    }
    if (ln.kind !== 'text') { cur = null; pend = null; lastLine = ln; continue; }

    if (ln.blocks.length) {            // several (date, amount) pairs on one line
      cur = null; pend = null;
      if (ln.sec === 'checks') {
        for (const b of ln.blocks) {
          const mid = ln.words.slice(b.from, b.to).filter((w, k) => ln.used[b.from + k] === 0 && /^\d{2,9}\*?$/.test(w.str));
          const no = mid.length ? mid[0].str.replace('*', '') : '';
          items.push({ type: 'txn', date: b.date, vals: { amount: b.amt, txn: true, any: true }, parts: [no ? `Check ${no}` : 'Check'], checkNo: no, page: ln.page, y: ln.y, sec: 'checks', lines: 1, forced: -1, grid: true });
        }
      }
      continue;
    }

    const vals = rowValues(ln, cols, labels);
    if (ln.lead && (ln.stray || ln.sec === 'skip') && isSentence(ln)) { cur = null; pend = null; lastLine = ln; continue; }
    // "October 06, 2024 - November 05, 2024": a period, not the date of anything beneath it
    if (ln.lead && ln.dates.length >= 2 && !ln.amts.length && ln.words.every((w, k) => ln.used[k] === 1 || /^([-–—]|to|through|thru|until|from|period|bis|au|al|a)$/i.test(w.str))) { cur = null; pend = null; lastLine = ln; continue; }
    if (ln.lead) sinceHead++;
    if (ln.lead) {
      lastDate = ln.lead; dateHeading = heading; dateSec = ln.sec; apart = ln.stray || ln.sec === 'skip' || ln.sec === 'pending' ? { stray: true } : {};
      const words = [...(caps.get(ln.idx) || []).flatMap((u) => descWords(u, [], dateCols)), ...descWords(ln, vals.usedAmts, dateCols)];
      if (vals.any) {
        const hasText = words.some((w) => /[A-Za-zÀ-ÿ]/.test(w.str));
        if (!hasText && (ln.sec === 'skip' || (firstHeader && ln.idx < firstHeader.idx))) { cur = null; pend = null; lastLine = ln; continue; }
        if (!vals.txn && vals.balance) {   // a balance with no movement: an anchor row
          if (!ln.stray) items.push({ type: 'anchor', kind: 'forward', bal: signedBal(vals.balance), page: ln.page, y: ln.y, date: ln.lead });
          cur = null; pend = null; lastLine = ln; continue;
        }
        const t = push(ln, ln.lead, vals, words, apart);
        if (ln.sec === 'checks') { const m = /^(\d{2,9})\*?$/.exec(t.ref || (ln.lead.wi === 1 && !ln.lead.mid ? ln.words[0].str : (words[0] || {}).str || '')); if (m) { t.checkNo = m[1]; if (!/[A-Za-z]/.test(t.parts.join(''))) { t.parts = [`Check ${m[1]}`]; t.grid = true; } } }
        pend = null;
      } else if (amountLast && words.length) {
        pend = { ln, date: ln.lead, words: [...words], first: ln, last: ln, n: 1, extra: apart }; cur = null;
      } else { cur = null; pend = null; }
      lastLine = ln; continue;
    }

    // no leading date
    // A date is not inherited out of a list that has ended without a new heading (pending items, then the statement).
    const left = dateSec !== ln.sec && dateHeading === heading;
    if (vals.txn && (pend || (lastDate && lastLine && near(lastLine, ln) && ln.sec !== 'skip' && !left))) {
      const words = descWords(ln, vals.usedAmts, dateCols);
      if (pend && near(pend.last, ln)) {
        const t = push(pend.first, pend.date, vals, [...pend.words, ...words], pend.extra || apart);
        t.lines = pend.n + 1; t.lastLn = ln;
      } else if (words.length || amountLast) {
        // No dated row has been seen under this heading (an interest charge listed on its own): the row has no date to inherit,
        // so it is dated at the end of the statement later on. A line of 0.00 with no date is not a transaction at all.
        const own = dateHeading === heading;
        const zero = vals.usedAmts.length > 0 && vals.usedAmts.every((a) => a.cents === 0);
        // The first line under a heading with no date of its own: a subtotal if the rows beneath add up to it, and
        // doubtful otherwise (the proof decides), since a table rarely opens with a row that has no date.
        const first = sinceHead === 0 && !pend;
        const doubt = first ? { stray: true } : {};
        if (first && isSubtotal(ln, vals)) { /* not a transaction */ }
        else if (own || !zero) {
          const t = push(ln, own ? lastDate : null, vals, words, own ? { inherited: true, ...apart, ...doubt } : { undated: true, ...doubt }); t.lastLn = ln;
          // A line with money and no date under a dated row is usually another transaction of that day, and sometimes a
          // detail of the row above (the amount in the currency it was spent in). The balances decide which.
          if (own && !t.stray) { t.maybe = true; t.grp = `m${ln.idx}`; }
        }
      }
      pend = null; lastLine = ln; continue;
    }
    if (!vals.txn && vals.balance && pend == null && cur && near(cur.lastLn, ln) && !cur.vals.balance && ln.words.length - ln.amts.length <= 1) {
      cur.vals = { ...cur.vals, balance: vals.balance }; lastLine = ln; continue; // balance printed on its own line
    }
    // "*** FINANCE CHARGE ***", "------ END ------": a line ruled off with asterisks or dashes belongs to no row
    if (RULED.test(ln.text.trim())) { cur = null; pend = null; lastLine = ln; continue; }
    if (capLine.has(ln.idx)) { cur = null; lastLine = ln; continue; }   // the first line of the row beneath (see caps)
    // text-only line: continuation or the start of an amount-last block
    const words = descWords(ln, [], dateCols);
    if (!words.length) { lastLine = ln; continue; }
    if (amountLast) {
      if (pend && near(pend.last, ln) && pend.n < 8) { pend.words.push(...words); pend.last = ln; pend.n++; }
      else if (lastDate && lastLine && near(lastLine, ln) && (cur || pend)) { pend = { ln, date: lastDate, words: [...words], first: ln, last: ln, n: 1, inherited: true, extra: apart }; }
      else pend = null;
      cur = null;
    } else if (cur && cur.lines < 7 && near(cur.lastLn, ln)) {
      // a continuation line may carry something under the date (the time of day): that is not part of the description
      const k = words.findIndex((w) => w.x0 >= cur.descX0 - 6);
      const cw = k > 0 && words.slice(0, k).every((w) => w.x1 < cur.descX0 && /^\d{1,2}[:.]\d{2}([:.]\d{2})?$|^[ap]\.?m\.?$/i.test(w.str)) ? words.slice(k) : words;
      if (cw[0].x0 >= cur.descX0 - 6 && cw[0].x0 < cur.descX0 + 0.45 * ln.pageWidth) { cur.parts.push(cw.map((w) => w.str).join(' ')); cur.lines++; cur.lastLn = ln; }
      else cur = null;
    } else cur = null;
    lastLine = ln;
  }

  // Runs of description-less dated rows are balance tables, not transactions.
  const isBare = (t) => t.type === 'txn' && t.sec !== 'checks' && !/[A-Za-zÀ-ÿ]/.test(t.parts.join(' '));
  for (let i = 0; i < items.length;) {
    if (!isBare(items[i])) { i++; continue; }
    let j = i; while (j < items.length && isBare(items[j])) j++;
    if (j - i >= 3 && !cols.some((c) => c.label === 'balance' && (c.fromHeader || c.byMath))) items.splice(i, j - i); else i = j;
  }
  return { items, amountLast };
}

// ------------------------------------------------------------ dates
function detectDateOrder(lines, meta, opts, ctx) {
  if (opts.dateOrder === 'dmy' || opts.dateOrder === 'mdy') return opts.dateOrder;
  let dmy = 0, mdy = 0;
  const leads = [];
  for (const ln of lines) for (const d of ln.dates) if (d.kind === 'num') { if (d.a > 12) dmy++; if (d.b > 12) mdy++; if (d === ln.lead && ln.kind === 'text') leads.push(d); }
  if (dmy !== mdy) return dmy > mdy ? 'dmy' : 'mdy';
  // chronological order test
  const viol = (ord) => { let v = 0, prev = null; for (const d of leads) { const k = ord === 'dmy' ? d.b * 100 + d.a : d.a * 100 + d.b; if (prev !== null && k < prev) v++; prev = k; } return v; };
  const vd = viol('dmy'), vm = viol('mdy');
  if (leads.length >= 4 && vd !== vm) return vd < vm ? 'dmy' : 'mdy';
  if (ctx.style === 'comma') return 'dmy';
  let usd = 0, other = 0;
  for (const ln of lines) { if (/\$/.test(ln.text)) usd++; if (/[£€₹]|\b(iban|sort\s+code|ifsc|bsb|gst|vat|abn)\b/i.test(ln.text)) other++; }
  return other > 0 && other >= usd / 4 ? 'dmy' : 'mdy';
}

function fullDates(ln, order) {
  const out = [];
  for (const d of ln.dates) {
    if (d.y === undefined) continue;
    const [day, mon] = d.kind === 'num' ? (order === 'dmy' ? [d.a, d.b] : [d.b, d.a]) : [d.d, d.m];
    if (validYMD(d.y, mon, day)) out.push(iso(d.y, mon, day));
  }
  return out;
}

function extractPeriod(lines, order) {
  let period = null, latest = null, bStart = null, bEnd = null;
  lines.forEach((ln, i) => {
    const fd = fullDates(ln, order);
    for (const x of fd) if (!latest || x > latest) latest = x;
    if (ln.kind === 'bal' && fd.length === 1 && ln.bals.length === 1) { if (ln.bals[0].type === 'open' && !bStart) bStart = fd[0]; if (ln.bals[0].type === 'close') bEnd = fd[0]; }
    if (period || i > 120) return;
    if (ln.dates.length === 2 && ln.dates[0].y === undefined && ln.dates[1].y !== undefined && !ln.amts.length && fd.length === 1 && ln.dates[0].kind === 'name') {
      const a = ln.dates[0], y = a.m > ln.dates[1].m ? ln.dates[1].y - 1 : ln.dates[1].y;
      if (validYMD(y, a.m, a.d)) { period = { periodStart: iso(y, a.m, a.d), periodEnd: fd[0] }; return; }
    }
    if (fd.length >= 2 && fd[0] < fd[1] && isoToDays(fd[1]) - isoToDays(fd[0]) <= 400 && (ln.kind !== 'text' || !ln.lead || /\b(through|thru|to|until|till|period|bis|au|al|a|from)\b|[-–—]/i.test(ln.text))) {
      if (!ln.lead || ln.amts.length === 0 || /period|through|statement|from/i.test(ln.text)) period = { periodStart: fd[0], periodEnd: fd[1] };
    }
  });
  if (!period && bStart && bEnd && bStart < bEnd) period = { periodStart: bStart, periodEnd: bEnd };
  if (!period && bEnd) period = { periodEnd: bEnd };
  return { ...(period || {}), latestDate: latest };
}

function resolveDates(items, meta, order) {
  const anchorEnd = meta.periodEnd || meta.latestDate || new Date().toISOString().slice(0, 10);
  const endDays = isoToDays(anchorEnd), endYear = +anchorEnd.slice(0, 4);
  let unresolved = 0;
  for (const it of items) {
    const d = it.date; if (!d) { it.iso = null; continue; }
    const [day, mon] = d.kind === 'num' ? (order === 'dmy' ? [d.a, d.b] : [d.b, d.a]) : [d.d, d.m];
    let y = d.y;
    if (y === undefined) {
      y = endYear;
      if (validYMD(y, mon, day) && isoToDays(iso(y, mon, day)) > endDays + 10) y--;
      else if (!validYMD(y, mon, day) && validYMD(y - 1, mon, day)) y--;
      it.yearInferred = true;
    }
    if (!validYMD(y, mon, day)) { it.iso = null; unresolved++; continue; }
    it.iso = iso(y, mon, day);
  }
  const lastIso = items.reduce((m, it) => (it.iso && (!m || it.iso > m) ? it.iso : m), null);
  for (const it of items) if (it.type === 'txn' && it.undated) { it.iso = meta.periodEnd || lastIso; it.dateInferred = true; }
  return unresolved;
}

// ------------------------------------------------------------ main
/**
 * pages: [{ width, height, items:[{str,x,y,w,h,mono}] }]
 * opts: { dateOrder: 'auto'|'dmy'|'mdy', kind: 'auto'|'bank'|'card', numberStyle: 'auto'|'dot'|'comma' }
 */
export function parseStatement(pages, opts = {}) {
  const lines = buildLines(pages);
  const nWords = lines.reduce((n, l) => n + l.words.length, 0);
  const style = opts.numberStyle === 'dot' || opts.numberStyle === 'comma' ? opts.numberStyle : detectNumberStyle(lines);
  const ctx = { style };
  ctx.spaceGroup = detectSpaceGroup(lines, style);
  ctx.dMonYear2 = detectDMonYear2(lines, ctx);
  for (const ln of lines) annotate(ln, ctx);
  midDateColumn(lines);
  // Where do dates and descriptions start? Section headings sit left of the description column. Where the date comes
  // after the amounts the description is the first column, headings start level with it, and the rule says nothing.
  const dx = lines.filter((l) => l.lead && !l.lead.mid && l.words[l.lead.wi + l.lead.len]).map((l) => l.words[(l.date2 || l.lead).wi + (l.date2 || l.lead).len]).filter(Boolean).map((w) => w.x0).sort((a, b) => a - b);
  const geo = { descX: dx.length >= 3 ? dx[Math.floor(dx.length / 2)] : null };
  for (const ln of lines) classify(ln, geo);
  summaryAcross(lines);
  markStrays(lines);
  let kind = detectKind(lines, opts);
  const order = detectDateOrder(lines, {}, opts, ctx);
  const meta = { kind, numberStyle: style, dateOrder: order, pages: pages.length, ...extractPeriod(lines, order) };
  const cur = /[£]/.test(lines.map((l) => l.text).join(' ').slice(0, 20000)) ? 'GBP' : null;
  meta.currency = opts.currency || cur || guessCurrency(lines, style);
  const table = findColumns(lines);
  labelColumns(table, lines);
  const { items, amountLast } = extractItems(lines, table, ctx);
  const unresolvedDates = resolveDates(items, meta, order);
  if (opts.debug) opts.debug({ lines, table, items, meta });   // for tools/convert.mjs --debug

  // Segments: one per account found in the PDF. The transactions come in runs; the balance lines that stand between
  // two runs say whether the second run carries the same account on or opens another one.
  const segment = (list0, k) => {
    // "176.09CR" as the balance of a card is money the bank owes: less than nothing owed
    const list = k !== 'card' ? list0 : list0.map((it) => (it.type === 'anchor' && (it.mk === 'CR' || it.mk === 'DR') ? { ...it, bal: (it.mk === 'CR' ? -1 : 1) * Math.abs(it.bal) } : it));
    const runs = [], gaps = [[]];
    for (const it of list) {
      if (it.type === 'txn') { if (gaps.length > runs.length) runs.push([]); runs[runs.length - 1].push(it); }
      else { if (gaps.length === runs.length) gaps.push([]); gaps[gaps.length - 1].push(it); }
    }
    if (gaps.length === runs.length) gaps.push([]);
    // Several accounts summed up before any of their rows (one line of "Previous balance ... Statement balance" each)
    // and nothing among the rows to say where one account stops: the split is the one at which every account adds up
    // as printed, with no sign changed.
    const A0 = gaps[0].filter((x) => x.type === 'anchor'), pairs = [];
    for (let i = 0; i + 1 < A0.length; i += 2) if (A0[i].kind === 'open' && A0[i + 1].kind === 'close') pairs.push([A0[i].bal, A0[i + 1].bal]);
    const T = runs.flat(), np = pairs.length;
    const echo = (x) => x.type !== 'anchor' || pairs.some(([o, c]) => (x.kind === 'open' ? o : c) === x.bal);
    if ((np === 2 || np === 3) && np * 2 === A0.length && T.length >= np && T.length <= 600 && gaps.slice(1).every((g) => g.every(echo))
      && !table.cols.some((c) => c.guess && (c.label === 'debit' || c.label === 'credit'))) {
      const f = k === 'card' ? -1 : 1, P = [0];
      for (const t of T) { const h = hint(t, k, false); P.push(P[P.length - 1] + h.sign * h.abs); }
      const fits = (i, a, b) => f * pairs[i][0] + P[b] - P[a] === f * pairs[i][1];
      let cuts = null;
      const n = T.length;
      if (np === 2) { for (let c = 1; c < n && !cuts; c++) if (fits(0, 0, c) && fits(1, c, n)) cuts = [0, c, n]; }
      else for (let c = 1; c < n - 1 && !cuts; c++) if (fits(0, 0, c)) for (let d = c + 1; d < n && !cuts; d++) if (fits(1, c, d) && fits(2, d, n)) cuts = [0, c, d, n];
      if (cuts) return pairs.map(([o, c], i) => { const part = T.slice(cuts[i], cuts[i + 1]); return { seq: [{ anchor: true, bal: o }, ...part, { anchor: true, bal: c, end: true }], txns: part, open: o, close: c, closeSummary: null }; });
    }
    const segs = []; let seg = null;
    const newSeg = () => { seg = { seq: [], txns: [], open: null, close: null, closeSummary: null }; segs.push(seg); };
    newSeg();
    const absOf = (t) => { const v = t.vals.amount || t.vals.debit || t.vals.credit; return v ? v.cents : null; };
    const balOf = (t) => (t && t.vals.balance ? signedBal(t.vals.balance) : null);
    // balance lines standing before the rows of an account
    const head = (as) => {
      for (const it of as) {
        if (it.kind === 'close') seg.closeSummary = it.bal;
        else if (it.kind === 'open') { if (seg.open === null) { seg.open = it.bal; seg.seq.push({ anchor: true, bal: it.bal }); } }
        else { if (seg.open === null) seg.open = it.bal; seg.seq.push({ anchor: true, bal: it.bal }); }
      }
    };
    // An account that did not move ("brought forward 5.00, closing 5.00") followed by another opening balance: the
    // lines of the first account say nothing about the rows that follow.
    const live = (as) => {
      let from = 0, o = null, shut = false;
      as.forEach((it, i) => {
        if (it.kind === 'close' || it.cf) { if (o !== null && it.bal === o) shut = true; return; }
        if (o === null) o = it.bal;
        else if (shut && it.bal !== o) { from = i; o = it.bal; shut = false; }
      });
      return as.slice(from);
    };
    const later = (gi, bal) => gaps.slice(gi + 1).some((g) => g.some((x) => x.type === 'anchor' && x.kind === 'close' && x.bal === bal));
    gaps.forEach((gap, gi) => {
      const A = gap.filter((x) => x.type === 'anchor');
      const before = runs[gi - 1], after = runs[gi];
      if (!before) { head(live(A)); if (after) for (const t of after) { seg.seq.push(t); seg.txns.push(t); } return; }
      const lastBal = balOf(before[before.length - 1]);
      let cut = -1;
      if (after) {
        // (a) a new opening balance
        const j = A.findIndex((x) => x.kind === 'open' && x.bal !== seg.open && x.bal !== lastBal);
        if (j >= 0) {
          // "closing X" printed right above "opening Y" heads the next account where this one had its own closing
          // balance at the top or has just stated one
          cut = j > 0 && A[j - 1].kind === 'close' && (seg.closeSummary !== null || seg.close !== null || A.slice(0, j - 1).some((x) => x.kind === 'close')) ? j - 1 : j;
        } else {
          // (b) "closing 2,499.83" then "brought forward 2,639.18": the second belongs to another account
          for (let k = 1; k < A.length && cut < 0; k++) if (A[k].kind === 'forward' && A[k].bal !== A[k - 1].bal && A[k].bal !== lastBal) cut = k;
          // (c) the account was closed with its last balance, a table starts again, and its first row starts from nothing
          if (cut < 0 && A.length && lastBal !== null && A[A.length - 1].bal === lastBal && gap.lastIndexOf(A[A.length - 1]) < gap.map((x) => x.type).lastIndexOf('mark')) {
            const b = balOf(after[0]), amt = absOf(after[0]);
            if (b !== null && amt !== null && Math.abs(b) === amt && Math.abs(b - lastBal) !== amt) cut = A.length;
          }
        }
      }
      if (cut < 0 && after) {
        // the same account goes on: balances carried over a page are checkpoints; a closing balance repeated in a page
        // heading says where the account ends, not what it stands at here
        for (const it of A) {
          if (it.kind === 'close') { seg.close = it.bal; if (!(it.bal === seg.closeSummary || later(gi, it.bal))) seg.seq.push({ anchor: true, bal: it.bal, end: true }); }
          // (a payment slip at the foot of each page repeats the statement balance beside a date: where the rows carry no
          // balance of their own to compare it with, that is not a balance reached at this point)
          else if (it.kind === 'forward' && !(lastBal === null && (it.bal === seg.closeSummary || later(gi, it.bal)))) seg.seq.push({ anchor: true, bal: it.bal });
        }
        for (const t of after) { seg.seq.push(t); seg.txns.push(t); }
        return;
      }
      // the lines that end this account
      let tail = cut < 0 ? A : A.slice(0, cut);
      if (!after) {
        // after the last row: stop where the lines turn to an account that has no rows
        let stop = tail.length;
        for (let k = 1; k < tail.length; k++) if (tail[k].kind !== 'close' && tail[k].bal !== tail[k - 1].bal && !(tail[k].kind === 'open' && seg.open === null)) { stop = k; break; }
        tail = tail.slice(0, stop);
      }
      tail.forEach((it, k) => {
        if (it.kind === 'open') { if (seg.open === null && !after) { seg.open = it.bal; seg.seq.unshift({ anchor: true, bal: it.bal }); } return; }
        if (it.kind === 'close') { seg.close = it.bal; seg.seq.push({ anchor: true, bal: it.bal, end: true }); return; }
        seg.seq.push({ anchor: true, bal: it.bal });
        if (k === tail.length - 1 && (cut >= 0 || !after) && seg.close === null && tail.length < A.length + (cut >= 0 ? 1 : 0)) seg.close = it.bal;   // the last balance before another account
      });
      if (cut >= 0) { newSeg(); head(live(A.slice(cut))); for (const t of after) { seg.seq.push(t); seg.txns.push(t); } }
    });
    return segs.filter((x) => x.txns.length);
  };
  const warnings = [];
  const show = (t) => `\u201c${[t.iso || '', joinDesc(t.parts), (t.abs / 100).toFixed(2)].filter(Boolean).join(' ')}\u201d (page ${t.page + 1})`;

  // The statement's own balances decide which doubtful rows belong. Nothing is left out unless the rest then adds up,
  // and everything left out is named in a warning.
  const settle = (s, k) => {
    const out = new Set(), notes = [];
    const run = () => resolveSegment(out.size ? { ...s, txns: s.txns.filter((t) => !out.has(t)), seq: s.seq.filter((x) => !out.has(x)) } : s, { kind: k, cols: table.cols });
    const proven = (r) => r.account.status === 'reconciled' || r.account.status === 'chain';
    const without = (rows, good = proven) => { rows.forEach((t) => out.add(t)); const r = run(); if (good(r)) return r; rows.forEach((t) => out.delete(t)); return null; };
    let res = run();
    // (a) A cheque summary that repeats cheques already in the transaction list.
    const grid = s.txns.filter((t) => t.grid);
    if (grid.length) {
      const rest = s.txns.filter((t) => !t.grid);
      const hasNo = (t, no) => !!no && (t.checkNo === no || t.ref === no || new RegExp(`(^|\\D)0*${no}(\\D|$)`).test(t.parts.join(' ')));
      const byNo = grid.filter((g) => rest.some((t) => t.abs === g.abs && hasNo(t, g.checkNo)));
      const twins = grid.filter((g) => rest.some((t) => t.abs === g.abs && (hasNo(t, g.checkNo) || t.iso === g.iso)));
      if (byNo.length === grid.length) { grid.forEach((t) => out.add(t)); res = run(); notes.push({ code: 'checks-twice', rows: grid }); }
      else if (res.account.status === 'mismatch' && twins.length) { const r = without(twins); if (r) { res = r; notes.push({ code: 'checks-twice', rows: twins }); } }
    }
    // (b) Lines that stand apart from every table.
    const strays = s.txns.filter((t) => t.stray && !out.has(t));
    if (res.account.status === 'mismatch' && strays.length) {
      let r = without(strays), gone = strays;
      if (!r && strays.length > 1 && strays.length <= 8) for (const t of strays) { r = without([t]); if (r) { gone = [t]; break; } }
      if (r) { res = r; notes.push({ code: 'left-out', rows: gone }); }
    } else if (res.account.status !== 'reconciled') {
      // Rows under a heading that is not a transaction list (pending items, a summary) and that no balance confirms:
      // if the statement reconciles in full once they are set aside, they were never part of it.
      const soft = strays.filter((t) => t.sec === 'pending' || t.sec === 'skip');
      const r = soft.length ? without(soft, (x) => x.account.status === 'reconciled') : null;
      if (r) { res = r; notes.push({ code: 'left-out', rows: soft }); }
    }
    const loose = res.account.status === 'reconciled' ? [] : res.rows.filter((t) => t.stray && t.verified !== true);
    if (loose.length) notes.push({ code: 'apart', rows: loose });
    return { res, notes };
  };
  const build = (k, live) => {
    const transactions = [], accounts = [], notes = [];
    live.forEach((s, si) => {
      const { res, notes: n } = settle(s, k);
      accounts.push(res.account); notes.push(...n);
      for (const t of res.rows) {
        transactions.push({
          id: transactions.length + 1, account: si + 1, date: t.iso, description: joinDesc(t.parts), amount: t.amount,
          balance: t.balance, ref: t.checkNo || t.ref || '', page: t.page + 1, verified: t.verified, flags: [...(t.flags || []), ...(t.stray ? ['apart'] : [])],
        });
      }
    });
    return { transactions, accounts, notes, status: summarize(transactions, accounts, k).status };
  };
  // Which way round? A deposit is money in and a fee is money out whatever the account. When the rows contradict their own
  // words, the statement was probably taken for the wrong kind of account (a bank statement that mentions card terms).
  const wordSign = (d) => { const t = norm(d); return WORDS_IN.test(t) ? (/\bfees?\b|\bcharges?\b/.test(t) ? 0 : 1) : WORDS_OUT.test(t) ? -1 : 0; };
  const lean = (rows) => { let agree = 0, against = 0; for (const t of rows) { const w = wordSign(t.description); if (!w || !t.amount) continue; if ((t.amount > 0) === (w > 0)) agree++; else against++; } return { agree, against }; };
  const RANK = { reconciled: 0, chain: 1, unverifiable: 2, mismatch: 3 };
  // Doubtful rows (lines that stand apart from every table, rows under "pending" or summary headings) can also split the
  // statement into the wrong accounts or hide its closing balance. So the statement is read both ways, and the reading
  // without them wins only if it is proven in full where the reading with them is not.
  const doubtful = items.filter((it) => it.type === 'txn' && (it.stray || it.maybe));
  // Proven in full: opening + rows = closing, or a running balance that confirms every row (the first row of an export
  // with no opening balance has nothing before it to be checked against).
  const proven = (o) => o.transactions.length > 0 && o.accounts.every((a) => a.status === 'reconciled' || (a.status === 'chain' && a.rowsFailed === 0 && a.rowsVerified >= a.rows - (a.openingDerived ? 1 : 0)));
  const read = (k) => {
    const o = build(k, segment(items, k));
    if (!doubtful.length || proven(o)) return o;
    // Doubtful rows come in groups (the rows under one heading, one stray line). Try leaving out each combination of
    // groups, fewest rows first, and take the first reading that is proven in full.
    // Two sorts of doubt: lines apart from every table (S), and rows with no date of their own (M). A statement can
    // have dozens of the second sort, all of them real, so they are tried as a whole when there are too many to try
    // one by one.
    const groupsOf = (pred) => [...new Set(doubtful.filter(pred).map((t) => t.grp))];
    const S = groupsOf((t) => t.stray), M = groupsOf((t) => !t.stray);
    const subsets = (g) => { const all = []; for (let mask = 0; mask < 1 << g.length; mask++) all.push(g.filter((_, i) => mask & (1 << i))); return all; };
    let sets;
    if (S.length + M.length <= 6) sets = subsets([...S, ...M]);
    else {
      sets = [];
      for (const a of S.length <= 6 ? subsets(S) : [[], S]) { sets.push(a); if (M.length) sets.push([...a, ...M]); }
      if (M.length <= 6) sets.push(...subsets(M));
    }
    const size = (gs) => doubtful.filter((t) => gs.includes(t.grp)).length;
    sets = sets.filter((gs) => gs.length).sort((a, b) => size(a) - size(b));
    for (const gs of sets) {
      const gone = doubtful.filter((t) => gs.includes(t.grp));
      const bare = build(k, segment(items.filter((it) => !gone.includes(it)), k));
      if (proven(bare)) { bare.notes.push({ code: 'left-out', rows: gone }); return bare; }
    }
    return build(k, segment(items, k));          // solving rewrites the rows: put this reading back
  };
  let out = read(kind), tilt = lean(out.transactions);
  if (opts.kind !== 'bank' && opts.kind !== 'card' && tilt.against >= 4 && tilt.against >= 3 * tilt.agree) {
    const other = kind === 'card' ? 'bank' : 'card';
    const alt = read(other), tilt2 = lean(alt.transactions);
    if (tilt2.agree >= 3 * tilt2.against && RANK[alt.status] <= RANK[out.status]) {
      warnings.push({ code: 'kind-by-words', msg: `Read as a ${other === 'bank' ? 'bank account' : 'card account'}. The wording pointed to a ${kind === 'bank' ? 'bank account' : 'card'}, but deposits, refunds and fees only come out the right way round this way.` });
      out = alt; tilt = tilt2; kind = other; meta.kind = other;
    } else out = read(kind);
  }
  const { transactions, accounts } = out;
  if (!nWords) warnings.push({ code: 'no-text', msg: 'This PDF has no text layer (it is a scan or photo). Text-based PDFs downloaded from online banking work best.' });
  else if (!transactions.length) warnings.push({ code: 'no-rows', msg: 'No transaction table was recognised in this PDF.' });
  if (unresolvedDates) warnings.push({ code: 'dates', msg: `${unresolvedDates} row(s) have a date that could not be read.` });
  if (table.cols.some((c) => c.guess && (c.label === 'debit' || c.label === 'credit')) && !accounts.some((a) => a.chainRows > 0))
    warnings.push({ code: 'sign-guess', msg: 'Column headers were not recognised and there is no running balance, so money-in / money-out was assigned by column position. Check the signs.' });
  if (tilt.against >= 4 && tilt.against >= 3 * tilt.agree)
    warnings.push({ code: 'orientation', msg: `Money in and money out may be the wrong way round: ${tilt.against} rows contradict their own descriptions (a deposit shown as money out, a fee as money in). Check the signs.` });
  for (const n of out.notes) {
    const k = n.rows.length, list = n.rows.slice(0, 4).map(show).join('; ') + (k > 4 ? `; and ${k - 4} more` : '');
    if (n.code === 'checks-twice') warnings.push({ code: n.code, msg: `The cheque summary repeats ${k} cheque${k === 1 ? '' : 's'} already in the transaction list. ${k === 1 ? 'It is' : 'They are'} counted once.` });
    else if (n.code === 'left-out') warnings.push({ code: n.code, msg: `${k} line${k === 1 ? '' : 's'} that looked like ${k === 1 ? 'a transaction was' : 'transactions were'} left out, because the statement only adds up without ${k === 1 ? 'it' : 'them'}: ${list}.` });
    else if (n.code === 'apart') warnings.push({ code: n.code, msg: `${k} row${k === 1 ? ' stands' : 's stand'} apart from the transaction tables and no balance confirms ${k === 1 ? 'it' : 'them'}. Check that ${k === 1 ? 'it belongs' : 'they belong'}: ${list}.` });
  }
  if (accounts.length > 1) warnings.push({ code: 'multi-account', msg: `This PDF contains ${accounts.length} accounts. Each one is reconciled separately.` });
  meta.accounts = accounts;
  meta.amountLast = amountLast;
  const reconciliation = summarize(transactions, accounts, kind);
  return { meta, transactions, reconciliation, warnings };
}

function guessCurrency(lines, style) {
  const text = lines.slice(0, 400).map((l) => l.text).join(' ');
  const codes = {};
  for (const m of text.matchAll(/\b(USD|EUR|GBP|INR|CAD|AUD|NZD|SGD|HKD|CHF|ZAR|AED|JPY|CNY|MXN|BRL|SEK|NOK|DKK|PLN|MYR|PHP|IDR|THB|SAR|ILS|TRY|KRW|NGN|KES)\b/g)) codes[m[1]] = (codes[m[1]] || 0) + 1;
  const top = Object.entries(codes).sort((a, b) => b[1] - a[1])[0];
  if (top) return top[0];
  if (/€/.test(text)) return 'EUR';
  if (/₹|\bIFSC\b/.test(text)) return 'INR';
  if (/S\$/.test(text)) return 'SGD';
  if (/C\$/.test(text)) return 'CAD';
  if (/A\$|\bBSB\b/.test(text)) return 'AUD';
  if (/NZ\$/.test(text)) return 'NZD';
  if (/HK\$/.test(text)) return 'HKD';
  if (/\$/.test(text)) return 'USD';
  return style === 'comma' ? 'EUR' : 'USD';
}
