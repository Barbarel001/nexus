// reconcile.js — use the statement's own balances to fix signs and prove the result.
// Convention: amount > 0 is money in, amount < 0 is money out (account holder's view).
// For credit cards the printed balance is what you OWE, so it enters the maths negated.

const ps = (a) => a.sign || (a.marker === 'CR' || a.marker === 'H' ? 1 : a.marker === 'DR' || a.marker === 'S' || a.marker === 'paren' ? -1 : 0);
const sb = (a) => (ps(a) < 0 ? -a.cents : a.cents);

// First guess at a row's sign, with a cost for overturning it (higher = stronger evidence).
export function hint(t, kind, guessDC) {
  const v = t.vals;
  if (t.forced) return { abs: v.amount.cents, sign: t.forced, cost: 6 };
  let d = v.debit, c = v.credit;
  if (d && c) { if (!d.cents) d = null; else if (!c.cents) c = null; }
  if (d && c) { const net = c.cents - d.cents; return { abs: Math.abs(net), sign: net < 0 ? -1 : 1, cost: 6, flag: 'netted' }; }
  if (d) return { abs: d.cents, sign: -1, cost: guessDC ? 1 : 6 };
  if (c) return { abs: c.cents, sign: 1, cost: guessDC ? 1 : 6 };
  const a = v.amount, p = ps(a);
  if (kind === 'card') {
    if (a.marker === 'CR') return { abs: a.cents, sign: 1, cost: 4 };
    if (a.marker === 'DR') return { abs: a.cents, sign: -1, cost: 4 };
    if (a.sign) return { abs: a.cents, sign: -a.sign, cost: 4 };
    if (t.sec === 'credit') return { abs: a.cents, sign: 1, cost: 3 };
    return { abs: a.cents, sign: -1, cost: t.sec === 'debit' ? 3 : 1 };
  }
  if (p) return { abs: a.cents, sign: p, cost: 4 };
  if (t.sec === 'credit') return { abs: a.cents, sign: 1, cost: 3 };
  if (t.sec === 'debit' || t.sec === 'checks') return { abs: a.cents, sign: -1, cost: 3 };
  return { abs: a.cents, sign: 1, cost: 1 };
}

// Find the cheapest set of sign flips that makes the group add up to delta.
function solveGroup(group, delta) {
  const sum = group.reduce((s, r) => s + r.sign * r.abs, 0);
  if (sum === delta) return 0;
  const k = group.length;
  if (k > 14) return -1;
  let best = -1, bestCost = Infinity;
  for (let mask = 1; mask < 1 << k; mask++) {
    let s = sum, cost = 0;
    for (let i = 0; i < k; i++) if (mask & (1 << i)) { s -= 2 * group[i].sign * group[i].abs; cost += group[i].cost; }
    if (s === delta && cost < bestCost) { best = mask; bestCost = cost; }
  }
  return best;
}

/**
 * Check rows against balances. Mutates row.verified (true | false | null).
 * rows: [{ amount, balance }]  acct: { opening, closing, openingDerived }
 */
export function verifyAccount(rows, acct, kind) {
  const f = kind === 'card' ? -1 : 1;
  const has = (x) => x !== null && x !== undefined;
  let prev = has(acct.opening) && !acct.openingDerived ? f * acct.opening : null;
  let group = [], sum = 0, total = 0, ok = 0, bad = 0;
  const close = (target) => {
    const res = prev !== null && target !== null ? prev + sum === target : null;
    for (const r of group) { r.verified = res; if (res === true) ok++; else if (res === false) bad++; }
    group = []; sum = 0;
  };
  for (const r of rows) {
    group.push(r); sum += r.amount; total += r.amount;
    if (has(r.balance)) { close(f * r.balance); prev = f * r.balance; }
  }
  if (group.length) close(has(acct.closing) ? f * acct.closing : null);
  const hasOC = has(acct.opening) && !acct.openingDerived && has(acct.closing);
  const difference = hasOC ? f * (f * acct.opening + total - f * acct.closing) : null;
  const status = bad > 0 || (difference !== null && difference !== 0) ? 'mismatch' : hasOC ? 'reconciled' : ok > 0 ? 'chain' : 'unverifiable';
  return {
    status, rows: rows.length, rowsVerified: ok, rowsFailed: bad, total,
    moneyIn: rows.reduce((s, r) => s + (r.amount > 0 ? r.amount : 0), 0),
    moneyOut: rows.reduce((s, r) => s + (r.amount < 0 ? -r.amount : 0), 0),
    computedClosing: has(acct.opening) ? f * (f * acct.opening + total) : null,
    difference,
  };
}

export function resolveSegment(s, { kind, cols }) {
  const f = kind === 'card' ? -1 : 1;
  const guessDC = cols.some((c) => c.guess && (c.label === 'debit' || c.label === 'credit'));
  for (const t of s.txns) {
    const h = hint(t, kind, guessDC);
    t.abs = h.abs; t.sign = h.sign; t.cost = h.cost; t.flags = h.flag ? [h.flag] : [];
    t.balance = t.vals.balance ? sb(t.vals.balance) : null;
    if (t.yearInferred) t.flags.push('year-inferred');
    if (t.inherited) t.flags.push('date-inherited');
  }
  // Newest-first statements: detect by which neighbour's amount explains each balance step.
  let asc = 0, desc = 0;
  for (let i = 1; i < s.txns.length; i++) {
    const a = s.txns[i - 1], b = s.txns[i];
    if (a.balance === null || b.balance === null) continue;
    const d = Math.abs(b.balance - a.balance);
    if (d === b.abs) asc++;
    if (d === a.abs) desc++;
  }
  let seq = s.seq, txns = s.txns;          // the segment itself is left as it was: it may be solved again without some rows
  const closeAny = s.close !== null ? s.close : s.closeSummary;
  const descending = desc > asc && desc >= 2;
  if (descending) {
    txns = [...s.txns].reverse();
    seq = [...(s.open !== null ? [{ anchor: true, bal: s.open }] : []), ...txns, ...(closeAny !== null ? [{ anchor: true, bal: closeAny, end: true }] : [])];
  }
  let prev = null, group = [], last = null;
  const flush = (target) => {
    if (group.length && prev !== null && target !== null) {
      const mask = solveGroup(group, target - prev);
      if (mask > 0) group.forEach((r, i) => { if (mask & (1 << i)) { r.sign = -r.sign; r.flags.push('sign-from-balance'); } });
    }
    group = [];
  };
  for (const it of seq) {
    if (it.anchor) {
      const eb = f * it.bal;
      if (group.length) { flush(eb); if (last && last.balance === null) { last.balance = it.bal; last.flags.push('balance-from-marker'); } }
      prev = eb; continue;
    }
    group.push(it); last = it;
    if (it.balance !== null) { flush(f * it.balance); prev = f * it.balance; }
  }
  if (group.length) flush(closeAny !== null ? f * closeAny : null);
  for (const t of txns) t.amount = t.sign * t.abs;

  const tail = seq[seq.length - 1];
  const account = {
    opening: s.open,
    closing: closeAny !== null ? closeAny : tail && tail.anchor && txns.length ? tail.bal : null,
    openingDerived: false,
    descending,
  };
  if (account.opening === null && txns.length && txns[0].balance !== null) {
    account.opening = f * (f * txns[0].balance - txns[0].amount); account.openingDerived = true;
  }
  if (account.closing === null) {
    const lastBal = [...txns].reverse().find((t) => t.balance !== null);
    if (lastBal && lastBal === txns[txns.length - 1]) { account.closing = lastBal.balance; account.closingDerived = true; }
  }
  const check = { ...account, closing: account.closingDerived ? null : account.closing };
  Object.assign(account, verifyAccount(txns, check, kind));
  account.chainRows = account.rowsVerified;
  return { rows: txns, account };
}

const RANK = { reconciled: 0, chain: 1, unverifiable: 2, mismatch: 3 };
export function summarize(transactions, accounts, kind) {
  let status = 'unverifiable';
  if (accounts.length) status = accounts.map((a) => a.status).sort((a, b) => RANK[b] - RANK[a])[0];
  return {
    status, kind,
    rows: transactions.length,
    rowsVerified: accounts.reduce((n, a) => n + (a.rowsVerified || 0), 0),
    rowsFailed: accounts.reduce((n, a) => n + (a.rowsFailed || 0), 0),
    accounts,
  };
}

/** Re-run the checks after the user edits rows. Mutates transactions[].verified and meta.accounts. */
export function recheck(transactions, meta) {
  meta.accounts.forEach((acct, i) => {
    const rows = transactions.filter((t) => t.account === i + 1);
    const check = { ...acct, closing: acct.closingDerived ? null : acct.closing };
    Object.assign(acct, verifyAccount(rows, check, meta.kind));
  });
  return summarize(transactions, meta.accounts, meta.kind);
}
