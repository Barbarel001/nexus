// make-fixtures.mjs — synthetic statements in the layout families real banks use,
// each with ground truth. These are NOT real bank documents; they exist so the
// parser's accuracy is measured, not claimed.  Output: test/fixtures/*.pdf + *.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = process.argv[2] || path.join(root, 'test/fixtures');
fs.mkdirSync(outDir, { recursive: true });

const rng = (seed) => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };
const grp = (n, sep) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
const US = (c) => `${grp(Math.floor(Math.abs(c) / 100), ',')}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const EU = (c) => `${grp(Math.floor(Math.abs(c) / 100), '.')},${String(Math.abs(c) % 100).padStart(2, '0')}`;
const FR = (c) => `${grp(Math.floor(Math.abs(c) / 100), '\u00a0')},${String(Math.abs(c) % 100).padStart(2, '0')}`;
const IN = (c) => { const n = String(Math.floor(Math.abs(c) / 100)); const h = n.length > 3 ? n.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + n.slice(-3) : n; return `${h}.${String(Math.abs(c) % 100).padStart(2, '0')}`; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const P = (s) => ({ y: +s.slice(0, 4), m: +s.slice(5, 7), d: +s.slice(8, 10) });
const z = (n) => String(n).padStart(2, '0');
const D = {
  mmdd: (s) => { const p = P(s); return `${z(p.m)}/${z(p.d)}`; },
  mmddyy: (s) => { const p = P(s); return `${z(p.m)}/${z(p.d)}/${z(p.y % 100)}`; },
  mmddyyyy: (s) => { const p = P(s); return `${z(p.m)}/${z(p.d)}/${p.y}`; },
  ddmmyy: (s) => { const p = P(s); return `${z(p.d)}/${z(p.m)}/${z(p.y % 100)}`; },
  ddmmyyyy: (s) => { const p = P(s); return `${z(p.d)}/${z(p.m)}/${p.y}`; },
  ddmm: (s) => { const p = P(s); return `${z(p.d)}/${z(p.m)}`; },
  de: (s) => { const p = P(s); return `${z(p.d)}.${z(p.m)}.`; },
  deFull: (s) => { const p = P(s); return `${z(p.d)}.${z(p.m)}.${p.y}`; },
  dMonYY: (s) => { const p = P(s); return `${z(p.d)} ${MON[p.m - 1]} ${z(p.y % 100)}`; },
  dMon: (s) => { const p = P(s); return `${p.d} ${MON[p.m - 1]}`; },
  long: (s) => { const p = P(s); return `${MONTHS[p.m - 1]} ${p.d}, ${p.y}`; },
  iso: (s) => s,
};
const addDays = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 864e5).toISOString().slice(0, 10);

const DEBITS = ['AMAZON MKTPLACE PMTS AMZN.COM/BILL WA', 'STARBUCKS STORE 05412 SEATTLE WA', 'SHELL OIL 57444212300', 'ATM WITHDRAWAL 004521 01/14 123 MAIN ST', 'ZELLE PAYMENT TO JOHN SMITH 18234991822', 'CHECKCARD 0113 TRADER JOE S #552', 'ONLINE TRANSFER TO SAV ...4821', 'NETFLIX.COM 866-579-7172 CA', 'UBER *TRIP HELP.UBER.COM', 'CITY OF SEATTLE UTILITIES 2,145 KWH', 'FOREIGN TRANSACTION USD 12.50 @ 1.0000', 'COSTCO WHSE #0110', 'APPLE.COM/BILL 866-712-7753', 'MONTHLY SERVICE FEE', 'WIRE TRANSFER FEE', 'SQ *CORNER BAKERY 4 U', 'TARGET 00012345 BELLEVUE WA'];
const CREDITS = ['PAYROLL ACME CORP PPD ID: 9111111101', 'VENMO CASHOUT PPD ID: 5264681992', 'IRS TREAS 310 TAX REF', 'INTEREST PAYMENT', 'DEPOSIT ID NUMBER 882113', 'MOBILE CHECK DEPOSIT', 'REFUND AMAZON MKTPLACE'];
const MULTI = [['ACH DEBIT WEB', 'COMCAST CABLE 8771234567', 'REF 00112233445566'], ['BILL PAYMENT', 'PUGET SOUND ENERGY'], ['POS PURCHASE', 'WHOLE FOODS MKT 10234', 'CARD 4821']];

function makeTxns(seed, n, start, span, open, multi = 0.2) {
  const r = rng(seed), out = [];
  let bal = open;
  const days = Array.from({ length: n }, () => Math.floor(r() * span)).sort((a, b) => a - b);
  for (let i = 0; i < n; i++) {
    let credit = r() < 0.28, cents = Math.floor(r() * (credit ? 300000 : 42000)) + 100;
    if (r() < 0.12) cents = Math.floor(cents / 100) * 100;
    if (!credit && bal - cents < 5000) credit = true;
    const amount = credit ? cents : -cents;
    bal += amount;
    const lines = credit ? [CREDITS[Math.floor(r() * CREDITS.length)]] : r() < multi ? MULTI[Math.floor(r() * MULTI.length)] : [DEBITS[Math.floor(r() * DEBITS.length)]];
    out.push({ date: addDays(start, days[i]), lines, desc: lines.join(' '), amount, bal });
  }
  return out;
}

class Doc {
  static async make(font = 'Helvetica', size = 9, pageSize = [612, 792]) {
    const d = new Doc();
    d.pdf = await PDFDocument.create();
    d.font = await d.pdf.embedFont(StandardFonts[font]);
    d.bold = await d.pdf.embedFont(StandardFonts[font === 'Courier' ? 'CourierBold' : 'HelveticaBold']);
    d.size = size; d.pageSize = pageSize; d.pages = 0; d.onPage = null;
    d.newPage();
    return d;
  }
  newPage() { this.page = this.pdf.addPage(this.pageSize); this.pages++; this.y = 50; if (this.onPage) this.onPage(this); }
  t(str, x, o = {}) {
    const size = o.size || this.size, font = o.bold ? this.bold : this.font;
    const w = font.widthOfTextAtSize(str, size);
    const px = o.right ? x - w : o.center ? x - w / 2 : x;
    this.page.drawText(str, { x: px, y: this.pageSize[1] - (o.y ?? this.y), size, font });
  }
  nl(k = 1) { this.y += k * (this.size + 3.2); }
  room(lines = 1) { return this.y + lines * (this.size + 3.2) < this.pageSize[1] - 60; }
  async save(name, truth) {
    fs.writeFileSync(path.join(outDir, `${name}.pdf`), await this.pdf.save());
    fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(truth, null, 1));
  }
}
const truthOf = (txns, extra = {}) => ({ transactions: txns.map((t) => ({ date: t.date, amount: t.amount, description: t.desc })), ...extra });
const footer = (d) => { d.t(`Page ${d.pages} of 3`, 306, { y: 760, center: true, size: 7 }); d.t('Member FDIC. Please examine this statement promptly.', 306, { y: 770, center: true, size: 7 }); };

// Generic table: cols [{ x | xr, hdr, val(t, i, txns) }], rows with wrapped description lines under descX.
function table(d, cols, txns, o = {}) {
  const head = () => { for (const c of cols) d.t(c.hdr, c.xr ?? c.x, { right: !!c.xr, bold: true }); d.nl(1.3); };
  head();
  txns.forEach((t, i) => {
    const extra = o.noWrap ? 0 : t.lines.length - 1;
    if (!d.room(extra + 2)) { if (o.beforeBreak) o.beforeBreak(d, t, i); d.newPage(); if (o.afterBreak) o.afterBreak(d, t, i); head(); }
    for (const c of cols) { const s = c.val(t, i, txns); if (s) d.t(s, c.xr ?? c.x, { right: !!c.xr }); }
    d.nl();
    if (!o.noWrap) for (const ln of t.lines.slice(1)) { d.t(ln, o.descX); d.nl(); }
  });
}

async function descDateAmount(name, n) {
    const open = 7136, tx = makeTxns(2601, n, '2026-03-02', 28, open, 0);
    const inn = tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), out = -tx.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0), close = tx.at(-1).bal;
    const d = await Doc.make('Helvetica', 9, [595, 842]);
    const eur = (c) => (c < 0 ? '-' : '+') + EU(c) + '€';
    const foot = (dd) => {
      dd.t('HOLDER NAME', 43, { y: 774, size: 7.5 }); dd.t('Issued on', 503, { y: 774, size: 7.5 }); dd.t('STREET 1, 00000 CITY', 43, { y: 790, size: 7.5 }); dd.t('14.04.2026', 495, { y: 790, size: 7.5 });
      dd.t('IBAN: DE00000000000000000090 • BIC: QQQQDEB1XXX', 43, { y: 806, size: 7.5 }); dd.t('Nr. 03/2026', 490, { y: 806, size: 7.5 }); dd.t(`${dd.pages} / 3`, 530, { y: 822, size: 7.5 });
    };
    d.onPage = foot; foot(d);
    const head = (title) => { d.y = 60; d.t(`${title} Nr. 03/2026`, 44, { bold: true, size: 13 }); d.nl(2.7); d.t('01.03.2026 until 31.03.2026', 44); d.nl(4.3); };
    const cols = () => { d.t('Description', 45, { bold: true }); d.t('Booking Date', 376, { bold: true }); d.t('Amount', 503, { bold: true }); d.nl(2.2); };
    head('Bank Statement'); cols();
    const truth = [];
    tx.forEach((t, i) => {
      if (d.y > 690) { d.newPage(); head('Bank Statement'); cols(); }
      const name = t.lines[0], kind = t.amount > 0 ? 'Income' : 'Outgoing Transfers';
      const extra = [kind, `IBAN: NL00QQQQ00000000${z(i)} • BIC: QQQQNL3B`, ...(i % 3 === 1 ? [`contract-${i}-0000`] : []), `Value Date ${D.deFull(addDays(t.date, -(i % 2)))}`];
      d.t(name, 44, { bold: true }); d.t(D.deFull(t.date), 379); d.t(eur(t.amount), 548, { right: true }); d.nl(1.1);
      for (const e of extra) { d.t(e, 44, { size: 8 }); d.nl(1.3); }
      d.nl(0.9);
      truth.push({ date: t.date, amount: t.amount, desc: [name, ...extra].join(' ') });
    });
    d.newPage(); head('Overview');
    d.t('Description', 45, { bold: true }); d.nl(2.3);
    const line = (label, c, bold) => { d.t(label, 44, { bold }); d.t(eur(c), 548, { right: true, bold }); d.nl(2.2); };
    line('Previous balance', open); line('Outgoing transactions', -out); line('Incoming transactions', inn); line('Your new balance', close, true);
    await d.save(name, truthOf(truth, { opening: open, closing: close, status: 'reconciled' }));
}

const gens = {
  // 1. US checking: one signed Amount column + running balance; MM/DD dates, year from the period line.
  async us_signed() {
    const open = 523410, tx = makeTxns(11, 46, '2026-01-02', 29, open);
    const d = await Doc.make(); d.onPage = footer; footer(d);
    d.t('NORTHWIND BANK', 40, { bold: true, size: 14 }); d.nl(2);
    d.t(`${D.long('2026-01-01')} through ${D.long('2026-01-31')}`, 40); d.t('Account number: 000012345678', 380); d.nl(2);
    d.t('CHECKING SUMMARY', 40, { bold: true }); d.nl();
    d.t('Beginning Balance', 40); d.t('$' + US(open), 300, { right: true }); d.nl();
    d.t('Deposits and Additions', 40); d.t(US(tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0)), 300, { right: true }); d.nl();
    d.t('Ending Balance', 40); d.t('$' + US(tx.at(-1).bal), 300, { right: true }); d.nl(2);
    d.t('TRANSACTION DETAIL', 40, { bold: true }); d.nl(1.5);
    table(d, [{ x: 40, hdr: 'DATE', val: (t) => D.mmdd(t.date) }, { x: 85, hdr: 'DESCRIPTION', val: (t) => t.lines[0] }, { xr: 470, hdr: 'AMOUNT', val: (t) => (t.amount < 0 ? '-' : '') + US(t.amount) }, { xr: 565, hdr: 'BALANCE', val: (t) => US(t.bal) }], tx, { descX: 85 });
    await d.save('us_signed', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 2. Withdrawals | Deposits | Balance with full dates.
  async us_3col() {
    const open = 1204455, tx = makeTxns(22, 58, '2026-03-01', 30, open);
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    d.t('Cascade Credit Union', 40, { bold: true, size: 13 }); d.nl(2);
    d.t('Statement Period 03/01/2026 - 03/31/2026', 40); d.nl(2);
    d.t('Previous Balance', 40); d.t(US(open), 250, { right: true }); d.nl();
    d.t('New Balance', 40); d.t(US(tx.at(-1).bal), 250, { right: true }); d.nl(2);
    table(d, [{ x: 40, hdr: 'Date', val: (t) => D.mmddyyyy(t.date) }, { x: 100, hdr: 'Transaction Description', val: (t) => t.lines[0] }, { xr: 400, hdr: 'Withdrawals', val: (t) => (t.amount < 0 ? US(t.amount) : '') }, { xr: 480, hdr: 'Deposits', val: (t) => (t.amount > 0 ? US(t.amount) : '') }, { xr: 565, hdr: 'Balance', val: (t) => US(t.bal) }], tx, { descX: 100 });
    await d.save('us_3col', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 3. Sectioned statement: deposits / withdrawals / cheque grid / daily balances (must be ignored).
  async us_sections() {
    const open = 523410, all = makeTxns(33, 44, '2026-01-02', 29, open, 0.15);
    const dep = all.filter((t) => t.amount > 0), wd = all.filter((t) => t.amount < 0);
    const checks = [1021, 1022, 1024, 1025, 1027].map((no, i) => ({ date: addDays('2026-01-05', i * 5), amount: -(15000 + i * 2350), desc: `Check ${no}`, no }));
    const fee = { date: '2026-01-31', amount: -1200, desc: 'MONTHLY MAINTENANCE FEE', lines: ['MONTHLY MAINTENANCE FEE'] };
    const sum = (a) => a.reduce((s, t) => s + t.amount, 0);
    const close = open + sum(all) + sum(checks) + fee.amount;
    const d = await Doc.make(); d.onPage = footer; footer(d);
    d.t('Harbor National Bank', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Account summary', 40, { bold: true }); d.nl();
    const line = (a, b) => { d.t(a, 40); d.t(b, 400, { right: true }); d.nl(); };
    line(`Beginning balance on ${D.long('2026-01-01')}`, '$' + US(open));
    line('Deposits and other additions', US(sum(dep)));
    line('Withdrawals and other subtractions', '-' + US(sum(wd)));
    line('Checks', '-' + US(sum(checks)));
    line('Service fees', '-' + US(fee.amount));
    line(`Ending balance on ${D.long('2026-01-31')}`, '$' + US(close)); d.nl();
    const section = (title, rows, total) => {
      if (!d.room(6)) d.newPage();
      d.t(title, 40, { bold: true, size: 11 }); d.nl(1.4);
      table(d, [{ x: 40, hdr: 'Date', val: (t) => D.mmddyy(t.date) }, { x: 100, hdr: 'Description', val: (t) => t.lines[0] }, { xr: 560, hdr: 'Amount', val: (t) => (t.amount < 0 ? '-' : '') + US(t.amount) }], rows, { descX: 100 });
      d.t(`Total ${title.toLowerCase()}`, 40, { bold: true }); d.t((total < 0 ? '-$' : '$') + US(total), 560, { right: true, bold: true }); d.nl(2);
    };
    section('Deposits and other additions', dep, sum(dep));
    section('Withdrawals and other subtractions', wd, sum(wd));
    if (!d.room(8)) d.newPage();
    d.t('Checks', 40, { bold: true, size: 11 }); d.nl(1.4);
    for (let k = 0; k < 3; k++) { d.t('Date', 40 + k * 180, { bold: true }); d.t('Check #', 95 + k * 180, { bold: true }); d.t('Amount', 200 + k * 180, { right: true, bold: true }); }
    d.nl(1.3);
    checks.forEach((c, i) => { const k = i % 3; d.t(D.mmddyy(c.date), 40 + k * 180); d.t(String(c.no) + (i === 2 ? '*' : ''), 95 + k * 180); d.t('-' + US(c.amount), 200 + k * 180, { right: true }); if (k === 2 || i === checks.length - 1) d.nl(); });
    d.t('Total checks', 40, { bold: true }); d.t('-$' + US(sum(checks)), 560, { right: true, bold: true }); d.nl(2);
    section('Service fees', [fee], fee.amount);
    if (!d.room(8)) d.newPage();
    d.t('Daily ledger balances', 40, { bold: true, size: 11 }); d.nl(1.4);
    for (let k = 0; k < 3; k++) { d.t('Date', 40 + k * 180, { bold: true }); d.t('Balance ($)', 200 + k * 180, { right: true, bold: true }); }
    d.nl(1.3);
    for (let i = 0; i < 10; i++) { const k = i % 3; d.t(D.mmdd(addDays('2026-01-01', i * 3)), 40 + k * 180); d.t(US(open + i * 13377), 200 + k * 180, { right: true }); if (k === 2 || i === 9) d.nl(); }
    const tx = [...dep, ...wd, ...checks, fee];
    await d.save('us_sections', truthOf(tx, { opening: open, closing: close, status: 'reconciled' }));
  },
  // 4. Credit card: two date columns, payments negative, statement spans a year boundary.
  async card() {
    const prev = 123456, r = rng(44);
    const pay = [{ date: '2025-12-28', post: '2025-12-29', desc: 'Payment Thank You - Web', amount: 50000 }, { date: '2026-01-04', post: '2026-01-05', desc: 'REFUND AMZN Mktp US Amzn.com/bill WA', amount: 2599 }];
    const buy = Array.from({ length: 31 }, (_, i) => { const dt = addDays('2025-12-13', Math.floor(i * 0.95)); return { date: dt, post: addDays(dt, 1), desc: DEBITS[Math.floor(r() * 13)], amount: -(Math.floor(r() * 18000) + 199) }; });
    const fees = [{ date: '2026-01-11', post: '2026-01-11', desc: 'PURCHASE INTEREST CHARGE', amount: -1234 }];
    const tx = [...pay, ...buy, ...fees];
    const owed = prev - tx.reduce((s, t) => s + t.amount, 0);
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    d.t('SUMMIT REWARDS VISA', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('ACCOUNT SUMMARY', 40, { bold: true }); d.nl();
    const line = (a, b) => { d.t(a, 40); d.t(b, 300, { right: true }); d.nl(); };
    line('Previous Balance', '$' + US(prev));
    line('Payment, Credits', '-$' + US(52599));
    line('Purchases', '+$' + US(-buy.reduce((s, t) => s + t.amount, 0)));
    line('Interest Charged', '+$12.34');
    line('New Balance', '$' + US(owed));
    line('Opening/Closing Date', '12/12/25 - 01/11/26');
    line('Credit Limit', '$10,000.00'); line('Available Credit', '$' + US(1000000 - owed)); d.nl();
    d.t('Payment Due Date 02/08/26', 40); d.t('Minimum Payment Due $35.00', 300); d.nl(2);
    d.t('ACCOUNT ACTIVITY', 40, { bold: true, size: 11 }); d.nl(1.4);
    const cols = [{ x: 40, hdr: 'Trans Date', val: (t) => D.mmdd(t.date) }, { x: 95, hdr: 'Post Date', val: (t) => D.mmdd(t.post) }, { x: 150, hdr: 'Merchant Name or Transaction Description', val: (t) => t.desc }, { xr: 560, hdr: '$ Amount', val: (t) => (t.amount > 0 ? '-' : '') + US(t.amount) }];
    const part = (title, rows) => { if (!d.room(5)) d.newPage(); d.t(title, 40, { bold: true }); d.nl(1.2); table(d, cols, rows.map((t) => ({ ...t, lines: [t.desc] })), { descX: 150 }); d.nl(); };
    part('PAYMENTS AND OTHER CREDITS', pay); part('PURCHASE', buy); part('INTEREST CHARGED', fees);
    await d.save('card', truthOf(tx, { opening: prev, closing: owed, status: 'reconciled', kind: 'card' }));
  },
  // 5. German: decimal comma, trailing sign, DD.MM. dates, value-date column.
  async de_comma() {
    const open = 345012, tx = makeTxns(55, 40, '2026-01-02', 29, open);
    const d = await Doc.make('Helvetica', 9, [595, 842]);
    d.t('Musterbank AG', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Kontoauszug 1/2026   01.01.2026 bis 31.01.2026', 40); d.t('IBAN DE00 0000 0000 0000 0000 00', 330); d.nl(2);
    d.t('Alter Kontostand vom 31.12.2025', 40); d.t(EU(open) + ' +', 555, { right: true }); d.nl(1.6);
    table(d, [{ x: 40, hdr: 'Buchungstag', val: (t) => D.de(t.date) }, { x: 105, hdr: 'Valuta', val: (t) => D.de(t.date) }, { x: 150, hdr: 'Buchungstext', val: (t) => t.lines[0] }, { xr: 555, hdr: 'Betrag EUR', val: (t) => EU(t.amount) + (t.amount < 0 ? ' -' : ' +') }], tx, { descX: 150 });
    d.nl(); d.t('Neuer Kontostand vom 31.01.2026', 40); d.t(EU(tx.at(-1).bal) + ' +', 555, { right: true });
    await d.save('de_comma', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 6. UK: date once per day, amount on the LAST line of an entry, balance only at day end, b/f and c/f markers.
  async uk_lastline() {
    const open = 482133, tx = makeTxns(66, 52, '2026-01-02', 29, open, 0.45);
    const codes = ['VIS', 'DD', 'SO', 'BP', 'ATM', ')))', 'TFR'];
    tx.forEach((t, i) => { t.code = t.amount > 0 ? 'CR' : codes[i % codes.length]; t.desc = `${t.code} ${t.desc}`; });
    const d = await Doc.make('Helvetica', 8.5, [595, 842]);
    d.t('Albion Bank plc', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('2 January to 31 January 2026', 40); d.t('Sort code 00-00-00  Account number 00000000', 300); d.nl(2);
    const head = () => { d.t('Date', 40, { bold: true }); d.t('Payment type and details', 100, { bold: true }); d.t('Paid out', 400, { right: true, bold: true }); d.t('Paid in', 470, { right: true, bold: true }); d.t('Balance', 555, { right: true, bold: true }); d.nl(1.3); };
    head();
    d.t(D.dMonYY('2026-01-01'), 40); d.t('BALANCE BROUGHT FORWARD', 100); d.t(US(open), 555, { right: true }); d.nl();
    tx.forEach((t, i) => {
      if (!d.room(t.lines.length + 3)) {
        d.t('BALANCE CARRIED FORWARD', 100); d.t(US(tx[i - 1].bal), 555, { right: true });
        d.newPage(); head();
        d.t('BALANCE BROUGHT FORWARD', 100); d.t(US(tx[i - 1].bal), 555, { right: true }); d.nl();
      }
      const first = i === 0 || tx[i - 1].date !== t.date || d.y < 80, last = i === tx.length - 1 || tx[i + 1].date !== t.date;
      t.lines.forEach((ln, k) => {
        if (k === 0) { if (first) d.t(D.dMonYY(t.date), 40); d.t(t.code, 100); }
        d.t(ln, 128);
        if (k === t.lines.length - 1) { d.t(US(t.amount), t.amount < 0 ? 400 : 470, { right: true }); if (last) d.t(US(t.bal), 555, { right: true }); }
        d.nl();
      });
    });
    d.t(D.dMonYY('2026-01-31'), 40); d.t('BALANCE CARRIED FORWARD', 100); d.t(US(tx.at(-1).bal), 555, { right: true });
    await d.save('uk_lastline', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 7. India: lakh grouping, DD/MM/YY, reference and value-date columns, three money columns.
  async in_lakh() {
    const open = 28451275, tx = makeTxns(77, 48, '2026-04-01', 29, open, 0.3).map((t) => ({ ...t, amount: t.amount * 37 }));
    let b = open; tx.forEach((t) => { b += t.amount; t.bal = b; t.ref = String(100000000000 + Math.floor(Math.abs(t.amount) * 7919) % 899999999999); });
    const d = await Doc.make('Helvetica', 7.5, [595, 842]);
    d.t('Bharat Mercantile Bank', 30, { bold: true, size: 13 }); d.nl(2);
    d.t('Statement of account   From : 01/04/2026   To : 30/04/2026', 30); d.t('IFSC : BMBL0000001', 380); d.nl(2);
    table(d, [{ x: 30, hdr: 'Date', val: (t) => D.ddmmyy(t.date) }, { x: 70, hdr: 'Narration', val: (t) => t.lines[0] }, { x: 250, hdr: 'Chq./Ref.No.', val: (t) => t.ref }, { x: 318, hdr: 'Value Dt', val: (t) => D.ddmmyy(t.date) }, { xr: 420, hdr: 'Withdrawal Amt.', val: (t) => (t.amount < 0 ? IN(t.amount) : '') }, { xr: 490, hdr: 'Deposit Amt.', val: (t) => (t.amount > 0 ? IN(t.amount) : '') }, { xr: 568, hdr: 'Closing Balance', val: (t) => IN(t.bal) }], tx, { descX: 70 });
    d.nl(); d.t('Opening Balance', 30); d.t(IN(open), 180, { right: true }); d.t('Closing Bal', 300); d.t(IN(tx.at(-1).bal), 568, { right: true });
    await d.save('in_lakh', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 8. Monospaced: every row is ONE text run padded with spaces (old core-banking printouts).
  async mono_line() {
    const open = 902011, tx = makeTxns(88, 50, '2026-02-01', 27, open, 0);
    const d = await Doc.make('Courier', 8);
    const row = (a, b, c, e, f) => a.padEnd(11) + b.padEnd(42) + c.padStart(12) + e.padStart(12) + f.padStart(14);
    d.t('FIRST PRAIRIE SAVINGS', 36, { bold: true }); d.nl(2);
    d.t('STATEMENT PERIOD 02/01/2026 TO 02/28/2026', 36); d.nl(2);
    d.t(row('', 'BEGINNING BALANCE', '', '', US(open)), 36); d.nl();
    const head = () => { d.t(row('DATE', 'DESCRIPTION', 'DEBITS', 'CREDITS', 'BALANCE'), 36); d.nl(1.3); };
    head();
    tx.forEach((t) => { if (!d.room(2)) { d.newPage(); head(); } d.t(row(D.mmddyyyy(t.date), t.lines[0].slice(0, 40), t.amount < 0 ? US(t.amount) : '', t.amount > 0 ? US(t.amount) : '', US(t.bal)), 36); d.nl(); });
    d.t(row('', 'ENDING BALANCE', '', '', US(tx.at(-1).bal)), 36);
    tx.forEach((t) => { t.desc = t.lines[0].slice(0, 40).trim(); });
    await d.save('mono_line', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 9. Online-banking export: newest first, ISO dates, no opening/closing lines.
  async newest_first() {
    const open = 250000, tx = makeTxns(99, 38, '2026-05-01', 30, open, 0);
    const d = await Doc.make('Helvetica', 9);
    d.t('Transaction history', 40, { bold: true, size: 13 }); d.nl(2);
    table(d, [{ x: 40, hdr: 'Date', val: (t) => D.iso(t.date) }, { x: 110, hdr: 'Details', val: (t) => t.lines[0] }, { xr: 470, hdr: 'Amount', val: (t) => (t.amount < 0 ? '-$' : '$') + US(t.amount) }, { xr: 565, hdr: 'Balance', val: (t) => '$' + US(t.bal) }], [...tx].reverse(), { descX: 110 });
    await d.save('newest_first', truthOf(tx, { status: 'chain' }));
  },
  // 10. French: space-grouped thousands, Débit | Crédit, no running balance, old/new balance lines.
  async fr_space() {
    const open = 412050, tx = makeTxns(110, 42, '2026-01-02', 29, open, 0.2).map((t) => ({ ...t, amount: t.amount * 3 }));
    const close = open + tx.reduce((s, t) => s + t.amount, 0);
    const d = await Doc.make('Helvetica', 9, [595, 842]);
    d.t('Banque du Littoral', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Relevé de compte du 01/01/2026 au 31/01/2026', 40); d.nl(2);
    d.t('Ancien solde au 31/12/2025', 40); d.t(FR(open), 555, { right: true }); d.nl(1.6);
    table(d, [{ x: 40, hdr: 'Date', val: (t) => D.ddmm(t.date) }, { x: 80, hdr: 'Libellé', val: (t) => t.lines[0] }, { x: 330, hdr: 'Valeur', val: (t) => D.ddmm(t.date) }, { xr: 470, hdr: 'Débit', val: (t) => (t.amount < 0 ? FR(t.amount) : '') }, { xr: 555, hdr: 'Crédit', val: (t) => (t.amount > 0 ? FR(t.amount) : '') }], tx, { descX: 80 });
    d.nl(); d.t('Nouveau solde au 31/01/2026', 40); d.t(FR(close), 555, { right: true });
    await d.save('fr_space', truthOf(tx, { opening: open, closing: close, status: 'reconciled' }));
  },
  // 11. Australia: "2 Jan" dates, Debit | Credit | Balance with CR suffix, opening/closing rows inside the table.
  async au_crdr() {
    const open = 318844, tx = makeTxns(121, 44, '2026-01-02', 29, open);
    const d = await Doc.make('Helvetica', 9, [595, 842]);
    d.t('Southern Cross Bank', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Statement period 1 Jan 2026 - 31 Jan 2026', 40); d.t('BSB 000-000  Account 00000000', 330); d.nl(2);
    d.t('Date', 40, { bold: true }); d.t('Transaction', 90, { bold: true }); d.t('Debit', 400, { right: true, bold: true }); d.t('Credit', 470, { right: true, bold: true }); d.t('Balance', 555, { right: true, bold: true }); d.nl(1.3);
    d.t('1 Jan', 40); d.t('2026 OPENING BALANCE', 90); d.t('$' + US(open) + ' CR', 555, { right: true }); d.nl();
    tx.forEach((t) => {
      if (!d.room(t.lines.length + 2)) d.newPage();
      d.t(D.dMon(t.date), 40); d.t(t.lines[0], 90); d.t(US(t.amount), t.amount < 0 ? 400 : 470, { right: true }); d.t('$' + US(t.bal) + ' CR', 555, { right: true }); d.nl();
      for (const ln of t.lines.slice(1)) { d.t(ln, 90); d.nl(); }
    });
    d.t('31 Jan', 40); d.t('2026 CLOSING BALANCE', 90); d.t('$' + US(tx.at(-1).bal) + ' CR', 555, { right: true });
    await d.save('au_crdr', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 12. Two accounts in one PDF.
  async multi_account() {
    const o1 = 410022, o2 = 2500000, a = makeTxns(131, 24, '2026-06-01', 29, o1), b = makeTxns(132, 9, '2026-06-01', 29, o2, 0);
    const d = await Doc.make();
    d.t('Granite State Bank', 40, { bold: true, size: 14 }); d.nl(2);
    d.t(`${D.long('2026-06-01')} through ${D.long('2026-06-30')}`, 40); d.nl(2);
    const acct = (title, open, tx) => {
      if (!d.room(10)) d.newPage();
      d.t(title, 40, { bold: true, size: 11 }); d.nl(1.4);
      d.t('Beginning balance', 40); d.t('$' + US(open), 300, { right: true }); d.nl();
      d.t('Ending balance', 40); d.t('$' + US(tx.at(-1).bal), 300, { right: true }); d.nl(1.6);
      table(d, [{ x: 40, hdr: 'Date', val: (t) => D.mmdd(t.date) }, { x: 85, hdr: 'Description', val: (t) => t.lines[0] }, { xr: 470, hdr: 'Amount', val: (t) => (t.amount < 0 ? '-' : '') + US(t.amount) }, { xr: 565, hdr: 'Balance', val: (t) => US(t.bal) }], tx, { descX: 85 });
      d.nl(2);
    };
    acct('EVERYDAY CHECKING ...4821', o1, a); acct('HIGH YIELD SAVINGS ...7730', o2, b);
    await d.save('multi_account', truthOf([...a, ...b], { status: 'reconciled', accounts: 2 }));
  },
  // 13. Date printed once per day, amounts on the first line, balance on every row, Money out / Money in.
  async dateless_same_day() {
    const open = 151290, tx = makeTxns(143, 60, '2026-01-02', 16, open, 0.2);
    const d = await Doc.make('Helvetica', 8.5, [595, 842]);
    d.t('Thameside Building Society', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Your transactions  1 January 2026 to 31 January 2026', 40); d.nl(2);
    d.t('Start balance', 40); d.t('£' + US(open), 250, { right: true }); d.nl(1.6);
    let prevDate = '';
    table(d, [{ x: 40, hdr: 'Date', val: (t) => { const s = t.date !== prevDate || d.y < 90 ? D.dMon(t.date) : ''; prevDate = t.date; return s; } }, { x: 90, hdr: 'Description', val: (t) => t.lines[0] }, { xr: 400, hdr: 'Money out', val: (t) => (t.amount < 0 ? US(t.amount) : '') }, { xr: 470, hdr: 'Money in', val: (t) => (t.amount > 0 ? US(t.amount) : '') }, { xr: 555, hdr: 'Balance', val: (t) => US(t.bal) }], tx, { descX: 90 });
    d.nl(); d.t('End balance', 40); d.t('£' + US(tx.at(-1).bal), 250, { right: true });
    await d.save('dateless_same_day', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 14. US "transaction history": M/D dates, a check-number column, two-line column headings,
  //     Deposits/Additions | Withdrawals/Subtractions | Ending daily balance printed once per day.
  async us_daily_balance() {
    const open = 523410, tx = makeTxns(151, 54, '2026-03-02', 29, open, 0.25);
    const r = rng(152); let no = 2101;
    for (const t of tx) if (t.amount < 0 && t.lines.length === 1 && r() < 0.18) { t.check = String(no++); t.lines = ['Check']; t.desc = 'Check'; }
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    const md = (s) => { const q = P(s); return `${q.m}/${q.d}`; };
    d.t('Ridgeline Everyday Checking', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('March 1, 2026 - March 31, 2026', 40); d.nl(2);
    d.t('Activity summary', 40, { bold: true }); d.nl(1.3);
    const line = (a, b) => { d.t(a, 52); d.t(b, 300, { right: true }); d.nl(); };
    line('Beginning balance on 3/1', '$' + US(open));
    line('Deposits/Additions', US(tx.filter((t) => t.amount > 0).reduce((n, t) => n + t.amount, 0)));
    line('Withdrawals/Subtractions', '- ' + US(-tx.filter((t) => t.amount < 0).reduce((n, t) => n + t.amount, 0)));
    line('Ending balance on 3/31', '$' + US(tx.at(-1).bal)); d.nl(1.5);
    d.t('Transaction history', 40, { bold: true, size: 11 }); d.nl(1.6);
    const head = () => {
      d.t('Check', 78, { bold: true }); d.t('Deposits/', 400, { right: true, bold: true }); d.t('Withdrawals/', 480, { right: true, bold: true }); d.t('Ending daily', 565, { right: true, bold: true }); d.nl();
      d.t('Date', 40, { bold: true }); d.t('Number', 78, { bold: true }); d.t('Description', 125, { bold: true }); d.t('Additions', 400, { right: true, bold: true }); d.t('Subtractions', 480, { right: true, bold: true }); d.t('balance', 565, { right: true, bold: true }); d.nl(1.3);
    };
    head();
    tx.forEach((t, i) => {
      if (!d.room(t.lines.length + 1)) { d.newPage(); head(); }
      d.t(md(t.date), 40); if (t.check) d.t(t.check, 78); d.t(t.lines[0], 125);
      d.t(US(t.amount), t.amount > 0 ? 400 : 480, { right: true });
      if (i === tx.length - 1 || tx[i + 1].date !== t.date) d.t(US(t.bal), 565, { right: true });
      d.nl();
      for (const ln of t.lines.slice(1)) { d.t(ln, 125); d.nl(); }
    });
    d.t('Ending balance on 3/31', 40, { bold: true }); d.t(US(tx.at(-1).bal), 565, { right: true, bold: true }); d.nl();
    d.t('Totals', 40, { bold: true }); d.t('$' + US(tx.filter((t) => t.amount > 0).reduce((n, t) => n + t.amount, 0)), 400, { right: true, bold: true }); d.t('$' + US(-tx.filter((t) => t.amount < 0).reduce((n, t) => n + t.amount, 0)), 480, { right: true, bold: true }); d.nl(1.6);
    d.t('The Ending Daily Balance does not reflect any pending withdrawals or holds on deposited funds that may have been', 40, { size: 7 }); d.nl();
    d.t('outstanding on your account when your transactions posted.', 40, { size: 7 });
    await d.save('us_daily_balance', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 15. Online bank: "Jan 3" dates, a Category column, the sign printed apart from the amount ("- $5.75"),
  //     opening and closing balance as rows of the table.
  async us_signed_category() {
    const open = 184320, tx = makeTxns(161, 44, '2026-01-02', 28, open, 0);
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    const mon = (s) => { const q = P(s); return `${MON[q.m - 1]} ${q.d}`; };
    d.t('Harbor Direct', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Jan 1 - Jan 31, 2026', 40); d.nl(1.4);
    d.t('360 Style Checking ...2291', 40, { bold: true }); d.nl(2);
    const head = () => { d.t('DATE', 40, { bold: true }); d.t('DESCRIPTION', 90, { bold: true }); d.t('CATEGORY', 330, { bold: true }); d.t('AMOUNT', 470, { right: true, bold: true }); d.t('BALANCE', 565, { right: true, bold: true }); d.nl(1.3); };
    head();
    d.t('Jan 1', 40); d.t('Opening Balance', 90); d.t('$' + US(open), 565, { right: true }); d.nl();
    for (const t of tx) {
      if (!d.room(2)) { d.newPage(); head(); }
      d.t(mon(t.date), 40); d.t(t.lines[0], 90); d.t(t.amount > 0 ? 'Credit' : 'Debit', 330);
      d.t(`${t.amount > 0 ? '+' : '-'} $${US(t.amount)}`, 470, { right: true }); d.t('$' + US(t.bal), 565, { right: true }); d.nl();
      t.desc = `${t.lines[0]} ${t.amount > 0 ? 'Credit' : 'Debit'}`;
    }
    d.t('Jan 31', 40); d.t('Closing Balance', 90); d.t('$' + US(tx.at(-1).bal), 565, { right: true }); d.nl();
    await d.save('us_signed_category', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 16. Charge card: MM/DD/YY dates with a posting-date asterisk, payments and credits listed apart from
  //     new charges, a second line under each charge, summary totals and a year-to-date block to ignore.
  async card_sections() {
    const prev = 214567, r = rng(171);
    const pay = [{ date: '2026-01-05', desc: 'ONLINE PAYMENT - THANK YOU', amount: 214567, star: true }];
    const cred = [{ date: '2026-01-09', desc: 'AMAZON.COM AMZN.COM/BILL WA', amount: 2599 }];
    const buy = Array.from({ length: 36 }, (_, i) => ({ date: addDays('2025-12-14', Math.floor(i * 0.8)), desc: DEBITS[Math.floor(r() * 9)], amount: -(Math.floor(r() * 21000) + 250), second: ['GROCERY STORES', '800-555-0199', 'RESTAURANT', 'FUEL', 'ONLINE SUBSCRIPTION'][Math.floor(r() * 5)] }));
    const tx = [...pay, ...cred, ...buy];
    const charges = -buy.reduce((n, t) => n + t.amount, 0), owed = prev - tx.reduce((n, t) => n + t.amount, 0);
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    const line = (a, b, x = 300) => { d.t(a, 40); d.t(b, x, { right: true }); d.nl(); };
    d.t('Meridian Gold Card', 40, { bold: true, size: 14 }); d.nl(1.5);
    d.t('Closing Date 01/13/26', 40); d.t('Account Ending 4-51008', 300); d.nl(2);
    line('Previous Balance', '$' + US(prev)); line('Payments/Credits', '-$' + US(217166)); line('New Charges', '+$' + US(charges));
    line('Fees', '+$0.00'); line('Interest Charged', '+$0.00'); line('New Balance', '$' + US(owed));
    line('Minimum Payment Due', '$40.00'); line('Payment Due Date', '02/10/26'); line('Credit Limit', '$15,000.00'); line('Available Credit', '$' + US(1500000 - owed)); d.nl();
    const sect = (title) => { if (!d.room(7)) d.newPage(); d.t(title, 40, { bold: true, size: 11 }); d.nl(1.5); };
    const rows = (list, hdr) => {
      d.t(hdr, 40, { bold: true }); d.t('Amount', 560, { right: true, bold: true }); d.nl(1.3);
      for (const t of list) {
        if (!d.room(3)) { d.newPage(); d.t(hdr + ' continued', 40, { bold: true }); d.t('Amount', 560, { right: true, bold: true }); d.nl(1.3); }
        d.t(D.mmddyy(t.date) + (t.star ? '*' : ''), 40); d.t(t.desc, 110); d.t((t.amount > 0 ? '-$' : '$') + US(t.amount), 560, { right: true }); d.nl();
        if (t.second) { d.t(t.second, 110); d.nl(); t.desc = `${t.desc} ${t.second}`; }
      }
      d.nl();
    };
    sect('Payments and Credits');
    d.t('Summary', 40, { bold: true }); d.nl(); line('Total Payments', '-$' + US(214567), 560); line('Total Credits', '-$' + US(2599), 560); line('Total Payments and Credits', '-$' + US(217166), 560); d.nl();
    d.t('Detail', 40, { bold: true }); d.t('*Indicates posting date', 110, { size: 7 }); d.nl(1.3);
    rows(pay, 'Payments'); rows(cred, 'Credits');
    sect('New Charges');
    d.t('Summary', 40, { bold: true }); d.nl(); line('Total New Charges', '$' + US(charges), 560); d.nl();
    d.t('Detail', 40, { bold: true }); d.nl(1.3);
    d.t('ALEX Q SAMPLE', 40, { bold: true }); d.t('Card Ending 4-51008', 300); d.nl(1.3);
    rows(buy, 'Charges');
    sect('Fees'); line('Total Fees for this Period', '$0.00', 560); d.nl();
    sect('Interest Charged'); line('Total Interest Charged for this Period', '$0.00', 560); d.nl();
    sect('2026 Fees and Interest Totals Year-to-Date'); line('Total Fees in 2026', '$0.00', 560); line('Total Interest in 2026', '$0.00', 560); d.nl();
    sect('Interest Charge Calculation');
    d.t('Transactions Dated', 150); d.t('Annual Percentage Rate', 260); d.t('Balance Subject to Interest Rate', 380); d.t('Interest Charge', 560, { right: true }); d.nl();
    d.t('Purchases', 40); d.t('12/14/2025', 150); d.t('27.49% (v)', 260); d.t('$0.00', 460, { right: true }); d.t('$0.00', 560, { right: true }); d.nl();
    await d.save('card_sections', truthOf(tx, { opening: prev, closing: owed, status: 'reconciled', kind: 'card' }));
  },
  // 17. Card statement whose summary box prints a row of dates and amounts ABOVE the table, with DD/MM dates,
  //     credits in parentheses, "last month's balance" and "total amount due", and a payment slip page.
  //     (The layout that failed the first test against a statement this project did not generate.)
  async card_summary_row() {
    const prev = 38764, r = rng(181);
    const tx = [{ date: '2026-07-02', desc: 'PAYMENT BY INTERNET', amount: 38764 }];
    for (let i = 0; i < 61; i++) tx.push({ date: addDays('2026-07-03', Math.floor(i * 0.45)), desc: `${['KOPI HOUSE', 'METRO RAIL TOP-UP', 'FAIRMART', 'HAWKER LANE', 'RIDE HAIL', 'CINEPLEX'][Math.floor(r() * 6)]} SINGAPORE SG`, amount: -(Math.floor(r() * 6000) + 120) });
    tx.push({ date: '2026-07-18', desc: 'CASH REBATE', amount: 215 });
    const due = prev - tx.reduce((n, t) => n + t.amount, 0);
    const d = await Doc.make('Helvetica', 8, [595, 842]);
    d.onPage = (q) => q.t(`KCB10293(10293) 10293 - PAGE ${q.pages} OF 3`, 300, { y: 815, size: 7 });
    d.onPage(d);
    d.t('KESTREL CARDS', 40, { bold: true, size: 14 }); d.nl(3);
    d.t('STATEMENT DATE', 40, { bold: true }); d.t('PAYMENT DUE DATE', 130, { bold: true }); d.t('TOTAL CREDIT LIMIT', 230, { bold: true }); d.t('TOTAL AVAILABLE CREDIT LIMIT', 330, { bold: true }); d.t('TOTAL MINIMUM DUE', 470, { bold: true }); d.nl(1.4);
    d.t('01-08-2026', 40); d.t('24-08-2026', 130); d.t('S$18,000', 230); d.t('S$' + US(1800000 - due), 330); d.t('S$50.00', 470); d.nl(2.5);
    d.t('Please settle the total amount due by the payment due date to avoid finance charges on your account.', 40); d.nl(2.5);
    const head = () => { d.t('TRANSACTION DATE', 58, { bold: true }); d.t('DESCRIPTION', 200, { bold: true }); d.t('AMOUNT (SGD)', 545, { right: true, bold: true }); d.nl(1.8); };
    head();
    d.t('KESTREL PLATINUM CARD', 200, { bold: true }); d.nl(1.3);
    d.t('A SAMPLE 4000-1234-5678-9010', 200); d.nl(1.8);
    d.t("LAST MONTH'S BALANCE", 200); d.t(US(prev), 545, { right: true }); d.nl();
    for (const t of tx) {
      if (!d.room(2)) { d.newPage(); d.y = 120; head(); }
      d.t(D.ddmm(t.date), 58); d.t(t.desc, 200); d.t(t.amount > 0 ? `(${US(t.amount)})` : US(t.amount), t.amount > 0 ? 548 : 545, { right: true }); d.nl();
    }
    if (!d.room(7)) { d.newPage(); d.y = 120; head(); }
    d.nl(); d.t('SUBTOTAL', 200); d.t(US(due), 545, { right: true }); d.nl(2);
    d.t('TOTAL', 200, { bold: true }); d.t(US(due), 545, { right: true }); d.nl(2);
    d.t('TOTAL AMOUNT DUE', 200, { bold: true }); d.t(US(due), 545, { right: true });
    d.newPage(); d.y = 600;
    d.t('NAME : A SAMPLE', 69); d.t('STATEMENT DATE : 01 AUG 26', 344); d.nl(); d.t('PAYMENT DUE DATE : 24 AUG 26', 344); d.nl(1.4);
    d.t('CARD NUMBER', 50, { bold: true }); d.t('AMOUNT DUE', 156, { bold: true }); d.t('MINIMUM', 247, { bold: true }); d.t('BANK/ CHEQUE NO.', 319, { bold: true }); d.t('PLEASE ENTER INDIVIDUAL', 427, { bold: true }); d.nl();
    d.t('(S$)', 156); d.t('PAYMENT (S$)', 247); d.t('PAYMENT AMOUNT* (S$)', 427); d.nl(1.6);
    d.t('4000-1234-5678-9010', 50); d.t(US(due), 237, { right: true }); d.t('50.00', 309, { right: true }); d.nl(8);
    d.t('TOTAL', 50, { bold: true }); d.t(US(due), 237, { right: true }); d.t('50.00', 309, { right: true });
    await d.save('card_summary_row', truthOf(tx, { opening: prev, closing: due, status: 'reconciled', kind: 'card' }));
  },
  // 18. Newest-first account statement: every entry runs over five lines, the second of which carries the
  //     TIME under the date, and the opening and closing balances appear only in a summary printed ACROSS
  //     the page at the end: one line of labels, the figures on the line below.
  async in_newest_summary() {
    const open = 6544000, r = rng(1801);
    const who = ['NORTHWIND TRADING', 'ALPINE SUPPLIES', 'KESTREL LOGISTICS', 'MERIDIAN FOODS'], bank = ['PRIVATE-ICIC-', 'LIMITED-SBIN-', 'LLP-UTIB-', 'PRIVATE-KKBK-'];
    const days = Array.from({ length: 34 }, () => Math.floor(r() * 29)).sort((a, b) => a - b);
    let bal = open;
    const tx = days.map((dd, i) => {
      const credit = r() < 0.6 || bal < 900000, cents = (Math.floor(r() * 90) + 1) * 10000 + (r() < 0.3 ? Math.floor(r() * 9999) : 0), amount = credit ? cents : -cents;
      bal += amount;
      const ref = String(509200000000 + Math.floor(r() * 9e9)), k = Math.floor(r() * 4);
      const lines = [`IMPS-${ref}-`, who[k], bank[k], `xxxxxxxx${1000 + Math.floor(r() * 8999)}-`, i % 3 ? 'Interbank trans' : 'interbank trans'];
      return { date: addDays('2026-04-01', dd), time: `${z(9 + Math.floor(r() * 9))}:${z(Math.floor(r() * 60))}:${z(Math.floor(r() * 60))}`, ref, lines, desc: lines.join(' '), amount, bal };
    });
    const dmy = (s) => { const p = P(s); return `${z(p.d)}-${MON[p.m - 1]}-${p.y}`; };
    const d = await Doc.make('Helvetica', 7.5, [595, 842]);
    d.t('50100012345678', 30); d.t('BRANCH ADDRESS', 330); d.nl();
    d.t('NORTHWIND TRADING PVT LTD', 30); d.t('POST BOX 5106, MARKET ROAD', 330); d.nl();
    d.t('501 HARBOUR TOWERS 5TH FLOOR', 30); d.t('BANGALORE, 560001, KARNATAKA', 330); d.nl(2);
    d.t('Statement of Account For Period: 01-Apr-2026 to 30-Apr-2026', 30); d.nl();
    d.t('Account Number: 50100012345678', 30); d.nl(); d.t('Currency: INR', 30); d.nl(2);
    const head = () => {
      d.t('Transaction', 30, { bold: true }); d.t('Transaction', 95, { bold: true }); d.t('Reference No.', 215, { bold: true }); d.t('Value Date', 300, { bold: true });
      d.t('Debit Amount', 420, { bold: true, right: true }); d.t('Credit Amount', 490, { bold: true, right: true }); d.t('Closing Balance', 568, { bold: true, right: true }); d.nl();
      d.t('Date', 30, { bold: true }); d.t('Description', 95, { bold: true }); d.nl(1.3);
    };
    head();
    for (const t of [...tx].reverse()) {
      if (!d.room(7)) { d.t(`${dmy('2026-05-06')} 10:06:22`, 30, { y: 800 }); d.t(`Page ${d.pages}`, 540, { y: 800 }); d.newPage(); head(); }
      d.t(dmy(t.date), 30); d.t(t.lines[0], 95); d.t(t.ref, 215); d.t(dmy(t.date), 300);
      if (t.amount < 0) d.t(US(t.amount), 420, { right: true }); else d.t(US(t.amount), 490, { right: true });
      d.t(US(t.bal), 568, { right: true }); d.nl();
      d.t(t.time, 30); d.t(t.lines[1], 95); d.nl();
      for (const ln of t.lines.slice(2)) { d.t(ln, 95); d.nl(); }
    }
    d.nl(); d.t('Statement Summary', 30, { bold: true }); d.nl(1.4);
    const out = -tx.filter((t) => t.amount < 0).reduce((n, t) => n + t.amount, 0), inn = tx.filter((t) => t.amount > 0).reduce((n, t) => n + t.amount, 0);
    const cells = [['Opening Balance', US(open), 30], ['Debit Count', String(tx.filter((t) => t.amount < 0).length), 150], ['Credit Count', String(tx.filter((t) => t.amount > 0).length), 230], ['Total Debit', US(out), 310], ['Total Credit', US(inn), 410], ['Closing Balance', US(bal), 500]];
    for (const [label, , x] of cells) d.t(label, x, { bold: true });
    d.nl(1.3);
    for (const [, value, x] of cells) d.t(value, x);
    d.nl(2); d.t('End Of Statement', 30); d.nl(2);
    d.t('*Closing Balance includes funds earmarked for hold and uncleared funds.', 30); d.nl();
    d.t('Contents of this statement will be considered correct if no error is reported within 30 days of receipt.', 30); d.nl();
    d.t(`${dmy('2026-05-06')} 10:06:22`, 30, { y: 800 }); d.t(`Page ${d.pages}`, 540, { y: 800 });
    await d.save('in_newest_summary', truthOf(tx, { opening: open, closing: bal, status: 'reconciled' }));
  },
  // 19. Credit card whose summary runs ACROSS the page in boxes (previous balance, payments, credits,
  //     transactions, fees, interest, new balance, joined by - + = signs), with no running balance, "Dec 14"
  //     dates, payments printed as "- $1,204.33", and an interest charge that is listed WITHOUT a date.
  async card_horizontal() {
    const prev = 120433, r = rng(1901);
    const pay = [{ date: '2025-12-28', post: '2025-12-29', desc: 'MOBILE PAYMENT - THANK YOU', amount: 120433 }, { date: '2026-01-04', post: '2026-01-05', desc: 'CREDIT-RETURN AMZN Mktp US', amount: 2599 }];
    const buy = Array.from({ length: 29 }, (_, i) => { const dt = addDays('2025-12-14', Math.floor(i * 1.04)); return { date: dt, post: addDays(dt, 1), desc: DEBITS[Math.floor(r() * 13)], amount: -(Math.floor(r() * 16000) + 250) }; });
    const interest = { date: '2026-01-13', desc: 'Interest Charge on Purchases', amount: -1234 };
    const tx = [...pay, ...buy, interest];
    const spent = -buy.reduce((n, t) => n + t.amount, 0), owed = prev - tx.reduce((n, t) => n + t.amount, 0);
    const md = (s) => { const p = P(s); return `${MON[p.m - 1]} ${p.d}`; };
    const d = await Doc.make('Helvetica', 8.5);
    d.onPage = (dd) => { dd.t(`Page ${dd.pages} of 3`, 572, { y: 30, right: true, size: 7 }); dd.t('Harbor One Rewards Card | Account ending in 4821', 40, { y: 30, size: 7 }); dd.y = 56; };
    d.onPage(d);
    d.t('Harbor One Rewards Card', 40, { bold: true, size: 14 }); d.nl(1.6);
    d.t('Dec 14, 2025 - Jan 13, 2026  |  31 days in Billing Cycle', 40); d.nl(2);
    d.t('Payment Information', 40, { bold: true }); d.t('Account Summary', 320, { bold: true }); d.nl(1.3);
    d.t('Payment Due Date', 40); d.t('Feb 8, 2026', 250, { right: true }); d.t('Credit Limit', 320); d.t('$5,000.00', 560, { right: true }); d.nl();
    d.t('Minimum Payment Due', 40); d.t('$25.00', 250, { right: true }); d.t('Available Credit', 320); d.t('$' + US(500000 - owed), 560, { right: true }); d.nl(2.4);
    const box = [['Previous Balance', '', prev], ['Payments', '-', 120433], ['Other Credits', '-', 2599], ['Transactions', '+', spent], ['Cash Advances', '+', 0], ['Fees Charged', '+', 0], ['Interest Charged', '+', 1234], ['New Balance', '=', owed]];
    box.forEach(([label], i) => d.t(label, 73 + i * 66.5, { center: true, size: 7 }));
    d.nl(1.5);
    box.forEach(([, sign, cents], i) => { const c = 73 + i * 66.5; if (sign) d.t(sign, c - 33.2, { center: true }); d.t('$' + US(cents), c, { center: true, bold: true, size: 8 }); });
    d.nl(3);
    d.t('Transactions', 40, { bold: true, size: 12 }); d.nl(1.6);
    const cols = [{ x: 40, hdr: 'Trans Date', val: (t) => md(t.date) }, { x: 100, hdr: 'Post Date', val: (t) => md(t.post) }, { x: 160, hdr: 'Description', val: (t) => t.desc }, { xr: 560, hdr: 'Amount', val: (t) => (t.amount > 0 ? '- ' : '') + '$' + US(t.amount) }];
    const part = (title, rows, total) => {
      if (!d.room(6)) d.newPage();
      d.t(title, 40, { bold: true }); d.nl(1.3);
      table(d, cols, rows.map((t) => ({ ...t, lines: [t.desc] })), { descX: 160 });
      if (total) { d.t(total[0], 160, { bold: true }); d.t(total[1], 560, { right: true, bold: true }); d.nl(); }
      d.nl();
    };
    part('Payments, Credits and Adjustments', pay);
    part('Transactions', buy, ['Total Transactions for This Period', '$' + US(spent)]);
    part('Fees', [], ['Total Fees for This Period', '$0.00']);
    if (!d.room(8)) d.newPage();
    d.t('Interest Charged', 40, { bold: true }); d.nl(1.3);
    for (const [label, cents] of [['Interest Charge on Purchases', 1234], ['Interest Charge on Cash Advances', 0], ['Interest Charge on Other Balances', 0]]) { d.t(label, 160); d.t('$' + US(cents), 560, { right: true }); d.nl(); }
    d.t('Total Interest for This Period', 160, { bold: true }); d.t('$12.34', 560, { right: true, bold: true }); d.nl(2);
    d.t('Totals Year-to-Date', 40, { bold: true }); d.nl(1.3);
    d.t('Total Fees charged in 2026', 160); d.t('$0.00', 560, { right: true }); d.nl();
    d.t('Total Interest charged in 2026', 160); d.t('$12.34', 560, { right: true }); d.nl(2);
    d.t('Interest Charge Calculation', 40, { bold: true }); d.nl(1.3);
    d.t('Type of Balance', 40, { bold: true }); d.t('Annual Percentage Rate (APR)', 190, { bold: true }); d.t('Balance Subject to Interest Rate', 430, { bold: true, right: true }); d.t('Interest Charge', 560, { bold: true, right: true }); d.nl(1.2);
    d.t('Purchases', 40); d.t('24.99% P', 190); d.t('$592.11', 430, { right: true }); d.t('$12.34', 560, { right: true }); d.nl();
    d.t('Cash Advances', 40); d.t('29.99% P', 190); d.t('$0.00', 430, { right: true }); d.t('$0.00', 560, { right: true }); d.nl();
    await d.save('card_horizontal', truthOf(tx, { opening: prev, closing: owed, status: 'reconciled', kind: 'card' }));
  },
  // 20. Sectioned statement where the AMOUNT comes before the description, each section opens with a
  //     sentence that carries its total ("There were 12 deposits totaling $3,250.00."), the summary runs
  //     across the page, amounts are all printed positive, and the PDF carries marker lines in tiny type
  //     in the margin ("*start*deposits"), as some banks' files do.
  async us_amount_first() {
    const open = 452319, all = makeTxns(2001, 46, '2026-01-02', 29, open, 0.2);
    const dep = all.filter((t) => t.amount > 0), card = all.filter((t) => t.amount < 0).filter((_, i) => i % 2 === 0), other = all.filter((t) => t.amount < 0).filter((_, i) => i % 2 === 1);
    const sum = (a) => a.reduce((n, t) => n + t.amount, 0), close = open + sum(all);
    const d = await Doc.make('Helvetica', 8.5);
    d.onPage = (dd) => { dd.t('Everyday Checking Statement', 40, { y: 34, size: 8 }); dd.t(`Page ${dd.pages} of 4`, 572, { y: 34, right: true, size: 8 }); dd.y = 60; };
    d.onPage(d);
    const mark = (text) => d.t(text, text.startsWith('*end') ? 180 : 4, { size: text.startsWith('*end') ? 6 : 1 });   // marker lines: real text in the file, not meant to be seen
    d.t('Ridgeline Bank', 40, { bold: true, size: 14 }); d.nl(1.6);
    d.t('For the period 01/01/2026 to 01/31/2026', 40); d.t('Primary account number: 12-3456-7890', 330); d.nl(2);
    mark('*start*summary');
    d.t('Balance Summary', 40, { bold: true, size: 11 }); d.nl(1.5);
    const cells = [['Beginning balance', US(open), 40], ['Deposits and other additions', US(sum(dep)), 150], ['Checks and other deductions', US(-sum(card) - sum(other)), 310], ['Ending balance', US(close), 470]];
    for (const [label, , x] of cells) d.t(label, x, { bold: true, size: 7.5 });
    d.nl(1.3);
    for (const [label, value, x] of cells) d.t(value, x + d.bold.widthOfTextAtSize(label, 7.5), { right: true });
    d.nl(1.3); mark('*end*summary'); d.nl(1.4);
    d.t('Activity Detail', 40, { bold: true, size: 12 }); d.nl(1.6);
    const cols = [{ x: 40, hdr: 'Date posted', val: (t) => D.mmdd(t.date) }, { xr: 160, hdr: 'Amount', val: (t) => US(t.amount) }, { x: 180, hdr: 'Transaction description', val: (t) => t.lines[0] }];
    const section = (title, rows, noun) => {
      if (!d.room(7)) d.newPage();
      mark(`*start*${title.toLowerCase()}`);
      d.t(title, 40, { bold: true, size: 10 }); d.nl(1.4);
      d.t(`There were ${rows.length} ${noun} totaling $${US(sum(rows))}.`, 40); d.nl(1.4);
      table(d, cols, rows, { descX: 180 });
      mark(`*end*${title.toLowerCase()}`); d.nl(1.4);
    };
    section('Deposits and Other Additions', dep, 'Deposits and Other Additions');
    section('Banking/Debit Card Withdrawals and Purchases', card, 'Banking Machine/Debit Card deductions');
    section('Online and Electronic Banking Deductions', other, 'Online or Electronic Banking Deductions');
    if (!d.room(9)) d.newPage();
    mark('*start*daily balance detail');
    d.t('Daily Balance Detail', 40, { bold: true, size: 10 }); d.nl(1.4);
    for (let k = 0; k < 3; k++) { d.t('Date', 40 + k * 170, { bold: true }); d.t('Balance', 150 + k * 170, { right: true, bold: true }); }
    d.nl(1.3);
    for (let i = 0; i < 11; i++) { const k = i % 3; d.t(D.mmdd(addDays('2026-01-01', i * 3)), 40 + k * 170); d.t(US(open + i * 11391), 150 + k * 170, { right: true }); if (k === 2 || i === 10) d.nl(); }
    mark('*end*daily balance detail');
    await d.save('us_amount_first', truthOf(all, { opening: open, closing: close, status: 'reconciled' }));
  },
  // 21. Cheques listed twice: once in the activity list ("CHECK NO: 3051") and again in a "Checks paid" grid of
  //     Check | Date | Amount repeated across the page (the last grid row holds a single cheque). Columns are headed
  //     Amount Subtracted / Amount Added, and a line under the grid totals the cheques.
  async us_checks_twice() {
    const open = 523410, tx = makeTxns(211, 46, '2026-03-02', 28, open, 0.2);
    const r = rng(212), checks = []; let no = 3051;
    for (const t of tx) if (t.amount < 0 && t.lines.length === 1 && checks.length < 7 && r() < 0.45) { if (checks.length === 2) no++; t.no = no++; t.lines = [`CHECK NO: ${t.no}`]; t.desc = t.lines[0]; checks.push(t); }
    const d = await Doc.make('Helvetica', 8.5); d.onPage = footer; footer(d);
    const inn = tx.filter((t) => t.amount > 0).reduce((n, t) => n + t.amount, 0), out = -tx.filter((t) => t.amount < 0).reduce((n, t) => n + t.amount, 0);
    d.t('Meridian Trust Bank', 40, { bold: true, size: 14 }); d.nl(2);
    d.t('Statement period: 03/01/2026 - 03/31/2026', 40); d.nl(2);
    d.t('CHECKING ACTIVITY', 40, { bold: true, size: 11 }); d.nl(1.6);
    const head = () => { d.t('Date', 40, { bold: true }); d.t('Description', 85, { bold: true }); d.t('Amount Subtracted', 400, { right: true, bold: true }); d.t('Amount Added', 480, { right: true, bold: true }); d.t('Balance', 565, { right: true, bold: true }); d.nl(1.3); };
    head();
    d.t('03/01', 40); d.t('Beginning Balance', 85); d.t(US(open), 565, { right: true }); d.nl();
    tx.forEach((t) => {
      if (!d.room(t.lines.length + 1)) { d.newPage(); head(); }
      d.t(D.mmdd(t.date), 40); d.t(t.lines[0], 85); d.t(US(t.amount), t.amount > 0 ? 480 : 400, { right: true }); d.t(US(t.bal), 565, { right: true }); d.nl();
      for (const ln of t.lines.slice(1)) { d.t(ln, 85); d.nl(); }
    });
    d.t('Total Subtracted/Added', 85, { bold: true }); d.t(US(out), 400, { right: true, bold: true }); d.t(US(inn), 480, { right: true, bold: true }); d.nl();
    d.t('03/31', 40); d.t('Ending Balance', 85); d.t(US(tx.at(-1).bal), 565, { right: true }); d.nl(2);
    if (!d.room(9)) d.newPage();
    d.t('CHECKS PAID', 40, { bold: true, size: 11 }); d.nl(1.6);
    for (let k = 0; k < 3; k++) { d.t('Check', 40 + k * 180, { bold: true }); d.t('Date', 90 + k * 180, { bold: true }); d.t('Amount', 200 + k * 180, { right: true, bold: true }); }
    d.nl(1.3);
    checks.forEach((c, i) => { const k = i % 3; d.t(String(c.no) + (i === 2 ? '*' : ''), 40 + k * 180); d.t(D.mmdd(c.date), 90 + k * 180); d.t(US(c.amount), 200 + k * 180, { right: true }); if (k === 2 || i === checks.length - 1) d.nl(); });
    d.nl(0.4);
    d.t('* indicates gap in check number sequence', 40, { size: 7 }); d.t(`Number Checks Paid: ${checks.length}`, 300, { size: 7 }); d.t(`Totaling: $${US(checks.reduce((n, c) => n - c.amount, 0))}`, 440, { size: 7 }); d.nl();
    if (checks.length !== 7) throw new Error(`us_checks_twice: expected 7 cheques, got ${checks.length}`);
    await d.save('us_checks_twice', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
  // 22. Card statement modelled on the third outside sample that failed. Page one sets two boxes side by side, so
  //     unrelated labels share a line ("New Balance $x   Purchases and Adjustments + $y", a payoff figure beside the
  //     rewards "Previous Balance" in points). The period stands alone on a line. Each group of rows opens with its
  //     subtotal, undated, and one heading consists only of column words ("PAYMENTS AND OTHER CREDITS"). Sentences
  //     start with "Check here" and "additional charges". An interest table repeats the interest figure.
  async card_subtotals() {
    const r = rng(221), prev = 245223, pay = 200000, cred = 2999, interest = 1842;
    const who = 'ALEX MORGAN XXXX XXXX XXXX 4321', shops = ['Car Wash', 'Whole Foods', 'Taco Stand', 'Corner Diner', 'Pizza Place', 'Online Market', 'Supercenter', 'Fuel Stop', 'Parts Store', 'Food Delivery', 'Streaming Plus', 'Pancake House'], towns = ['Palo Alto CA', 'San Francisco CA', 'Sacramento CA'];
    const buys = Array.from({ length: 47 }, (_, i) => { const post = addDays('2025-10-07', Math.floor(i * 0.62)); return { date: post, trans: addDays(post, -1 - Math.floor(r() * 2)), desc: `${shops[Math.floor(r() * shops.length)]} ${towns[Math.floor(r() * towns.length)]}`, amount: -(Math.floor(r() * 9000) + 499) }; });
    const purch = -buys.reduce((n, t) => n + t.amount, 0), newBal = prev - pay - cred + purch + interest;
    const payRow = { date: '2025-11-02', trans: '2025-11-02', desc: 'Pymt - Thank You', amount: pay }, credRow = { date: '2025-11-01', trans: '2025-10-31', desc: 'Corner Diner', amount: cred, short: true };
    const intRow = { date: '2025-11-05', trans: '2025-11-05', desc: 'Interest Charge on Purchases', amount: -interest, noRef: true };
    const d = await Doc.make('Helvetica', 8); let pageNo = 0;
    d.onPage = (q) => { pageNo++; q.t(`Page ${pageNo} of 5`, 555, { y: 30, size: 7 }); if (pageNo > 1) q.t('Alex Morgan Closing Date 11/05/2025', 58, { y: 40, size: 7 }); };
    d.onPage(d);
    const R = (label, value, xr = 597) => { d.t(label, 371); d.t(value, xr, { right: true }); };
    d.t('Account Number XXXX XXXX XXXX 4321', 58); d.nl();
    d.t('SUMMARY OF ACCOUNT ACTIVITY', 367, { bold: true }); d.nl();
    d.t('October 06, 2025 - November 05, 2025', 58); d.nl();
    R('Previous Balance', '$' + US(prev)); d.nl();
    d.t('PAYMENT INFORMATION', 60, { bold: true }); R('Payments', '- $' + US(pay)); d.nl();
    R('Other Credits', '- $' + US(cred)); d.nl();
    d.t('New Balance', 65); d.t('$' + US(newBal), 350, { right: true }); R('Purchases and Adjustments', '+ $' + US(purch)); d.nl();
    d.t('$' + US(Math.round(newBal / 100)), 350, { right: true }); R('Balance Transfers', '+ $0.00'); d.nl();
    d.t('Minimum Payment Due', 65); d.nl();
    R('Cash Advances', '+ $0.00'); d.nl();
    d.t('Payment Due Date', 65); d.t('12/02/2025', 350, { right: true }); R('Fees Charged', '+ $0.00'); d.nl();
    d.t('Late Payment Warning:', 74, { bold: true }); R('Interest Charged', '+ $' + US(interest)); d.nl();
    d.t('If we do not receive your minimum payment by the date listed above, you may have', 73, { size: 7 }); d.nl();
    R('New Balance', '$' + US(newBal)); d.nl();
    d.t('to pay a late fee up to $40.00.', 73, { size: 7 }); d.nl();
    R('Statement End Date', 'November 05, 2025'); d.nl();
    d.t('Minimum Payment Warning:', 73, { bold: true }); d.nl();
    R('Days in Billing Cycle', '31'); d.nl();
    d.t('If you make only the minimum payment each period, you will pay more in interest', 74, { size: 7 }); d.nl();
    d.t('and it will take you longer to pay off your balance. For example:', 73, { size: 7 }); d.t('CREDIT LINE SUMMARY', 367, { bold: true }); d.nl();
    R('Total Credit Line', '$6,580.00', 593); d.nl();
    d.t('If you make no', 88); d.t('You will pay off the', 180); d.nl();
    d.t('And you will end up', 264); R('Credit Line for Cash', '$1,316.00', 593); d.nl();
    d.t('additional charges using', 70); d.t('balance shown on', 170); d.nl();
    d.t('paying an estimated', 263); d.nl();
    d.t('this card and each', 82); d.t('this statement in', 180); R('Total Available Credit', '$4,118.19', 593); d.nl();
    d.t('total of ...', 282); d.nl();
    d.t('month you pay ...', 84); d.t('about ...', 190); d.t('$1,316.00', 593, { right: true }); d.nl();
    d.t('Available Credit for Cash', 381); d.nl();
    d.t('Only the minimum', 86); d.nl();
    d.t('19 years', 193); d.t('$8,385.00', 318, { right: true }); d.nl();
    d.t('Payment', 100); d.t('REWARDS SUMMARY', 150, { bold: true }); d.nl();
    d.t('$3,852.00', 318, { right: true }); R('Previous Balance', '26,227'); d.nl();
    d.t('$107.00', 130, { right: true }); d.t('3 years', 193); d.t('(Savings = $4,533.00)', 250); d.nl();
    R('Earned', '+ 2,429'); d.nl();
    d.t('If you would like information about credit counseling services,', 109, { size: 7 }); R('Redeemed', '- 0'); d.nl();
    d.t('call 844-555-0108.', 177, { size: 7 }); R('Other Adjustments', '+ 0'); d.nl();
    R('Current Balance', '= 28,656'); d.nl();
    d.t(`Easy Pay: Your next automatic payment of $${US(newBal)} is scheduled for December 2, 2025. The automatic payment will be`, 58, { size: 7 }); d.nl();
    d.t('reduced by any credits that post before the due date and will not exceed the outstanding balance.', 58, { size: 7 }); d.nl();
    d.t('Congratulations! We have increased your credit line to $6,580.00.', 58, { size: 7 }); d.nl(2);
    d.t('Please tear at perforation and make payment payable to Card Services. SEE REVERSE FOR IMPORTANT INFORMATION.', 148, { size: 7 }); d.nl();
    d.t('Account Ending 4321', 367); d.nl();
    d.t('CARD SERVICES', 70); d.t('New Balance', 367); d.t('$' + US(newBal), 575, { right: true }); d.nl();
    d.t('PO BOX 84064', 70); d.nl();
    d.t('COLUMBUS GA 31908-4064', 70); d.t('Minimum Payment Due', 367); d.t('$' + US(Math.round(newBal / 100)), 575, { right: true }); d.nl();
    d.t('Payment Due Date 12/02/25', 367); d.nl();
    d.t('Check here for any address changes and', 81, { size: 7 }); d.nl();
    d.t('indicate any changes on reverse.', 81, { size: 7 }); d.t('Amount Enclosed', 367); d.nl();
    d.t('ALEX MORGAN', 70); d.t('CARD SERVICES', 358); d.nl();
    d.t('500 EXAMPLE PARKWAY', 70); d.t('PO BOX 70168', 358); d.nl();
    d.newPage();
    for (const t of ['Payments: You may pay all or part of your Account balance, at any time. However, you must pay at least the Minimum Payment Due by the Payment', 'Due Date each Billing Period. We cannot accept wire transfers or payments that are electronically transmitted without your account', 'number. Late payments, partial payments or payments marked "payment in full" can be accepted by us without losing any of our rights.', 'When Your Mailed Payment Will be Credited.', 'If we receive your mailed payment in proper form at the proper address by 5 p.m. Eastern Time, it will be credited as of that day.']) { d.t(t, 27, { size: 7 }); d.nl(); }
    d.newPage();
    const head = (split) => {
      d.t('Post', 65, { bold: true }); d.t('Trans', 100, { bold: true }); d.t('Reference', 400, { bold: true }); d.nl();
      d.t('Date', 65, { bold: true }); d.t('Date', 100, { bold: true }); d.t('Description of Transactions', 140, { bold: true }); d.t('Number', 400, { bold: true });
      if (split) { d.nl(0.45); d.t('Amount', 594, { right: true, bold: true }); d.nl(0.9); } else { d.t('Amount', 594, { right: true, bold: true }); d.nl(1.2); }
    };
    const row = (t) => { d.t(D.mmdd(t.date), 65); d.t(D.mmdd(t.trans), 100); d.t(t.desc, 140); if (!t.noRef) d.t('12345678', 400); d.t((t.amount > 0 ? '-$' : '$') + US(t.amount), 594, { right: true }); d.nl(); };
    d.t('PAYMENTS AND OTHER CREDITS', 65, { bold: true }); d.nl(1.2);
    head(false);
    d.t('Payments', 65, { bold: true }); d.t('-$' + US(pay), 594, { right: true, bold: true }); d.nl();
    row(payRow);
    d.t('Credits', 65, { bold: true }); d.nl();
    d.t(who, 65); d.t('-$' + US(cred), 594, { right: true }); d.nl();
    row(credRow);
    d.t('NEW TRANSACTIONS', 65, { bold: true }); d.nl(1.2);
    head(true);
    d.t(`${who} Total Activity`, 65); d.nl(0.45); d.t('$' + US(purch), 594, { right: true }); d.nl(0.9);
    let i = 0;
    for (; i < buys.length && d.room(2); i++) row(buys[i]);
    d.newPage();
    for (const t of ['Variable rates: vary with the market based on the Prime Rate.', 'Credit Reporting: We may report information about your Account to credit bureaus. Late payments, missed payments, or other defaults', 'What To Do If You Think You Find A Mistake On Your Statement', 'You must contact us within 60 days after the error appeared on your statement.', '1. The Purchase must have been made in your home state or within 100 miles of your current mailing address, and the price must be', 'more than $50. (Note: Neither of these is necessary if your Purchase was based on an advertisement we mailed to you.)']) { d.t(t, 27, { size: 7 }); d.nl(); }
    d.newPage();
    d.t('NEW TRANSACTIONS', 65, { bold: true }); d.nl(1.2);
    head(false);
    d.t(`${who} Total Activity`, 65); d.t('$' + US(purch), 594, { right: true }); d.nl();
    for (; i < buys.length; i++) row(buys[i]);
    d.t('INTEREST CHARGED', 65, { bold: true }); d.nl(1.2);
    row(intRow);
    d.t('TOTAL INTEREST FOR THIS PERIOD', 140, { bold: true }); d.t('$' + US(interest), 594, { right: true, bold: true }); d.nl(1.5);
    d.t('2025 TOTALS YEAR-TO-DATE', 128, { bold: true }); d.nl();
    d.t('Total Fees charged in 2025', 128); d.t('Total', 420); d.t('$8.19', 528, { right: true }); d.nl();
    d.t('Interest charged in 2025', 128); d.t('$' + US(interest), 528, { right: true }); d.nl(1.5);
    d.t('INTEREST CHARGE CALCULATION', 65, { bold: true }); d.nl();
    d.t('Annual Percentage Rate (APR)', 87); d.nl();
    d.t('Your is the annual interest rate on your account.', 65, { size: 7 }); d.nl();
    d.t('Type of Balance', 67, { bold: true }); d.t('Annual Percentage', 250, { bold: true }); d.t('Balance Subject', 430, { bold: true }); d.t('Interest Charge', 592, { right: true, bold: true }); d.nl();
    d.t('Rate (APR)', 337, { right: true, bold: true }); d.t('to Interest Rate', 430, { bold: true }); d.nl();
    for (const [a, b, c] of [['Purchases', '$' + US(112033), '$' + US(interest)], ['Balance Transfer', '$0.00', '$0.00'], ['Cash Advance', '$0.00', '$0.00']]) { d.t(a, 67); d.t('24.99% (v)', 300); d.t(b, 497, { right: true }); d.t(c, 592, { right: true }); d.nl(); }
    d.t('(v) = variable rate', 508, { size: 7 });
    const tx = [payRow, credRow, ...buys, intRow];
    await d.save('card_subtotals', { ...truthOf(tx, { opening: prev, closing: newBal, status: 'reconciled' }), kind: 'card' });
  },
  // 23. The date printed after the amounts: DESCRIPTION | CHEQUE/DEBIT | DEPOSIT/CREDIT | DATE | BALANCE.
  //     Dates are written "DEC03" with no space, the period as "NOV 27/26 - DEC 31/26", the balance only on the last
  //     row of each day, and the statement opens with a BALANCE FORWARD row. Nothing states a closing balance.
  //     Modelled on what is known of TD Canada Trust's layout. No real statement of that bank was seen.
  async ca_date_after() {
    const open = 318642, tx = makeTxns(2323, 52, '2026-11-28', 33, open, 0);
    const d = await Doc.make('Helvetica', 8);
    const gl = (s) => { const p = P(s); return `${MON[p.m - 1].toUpperCase()}${z(p.d)}`; };
    const head = () => { d.t('DESCRIPTION', 40, { bold: true }); d.t('CHEQUE/DEBIT', 345, { right: true, bold: true }); d.t('DEPOSIT/CREDIT', 440, { right: true, bold: true }); d.t('DATE', 458, { bold: true }); d.t('BALANCE', 565, { right: true, bold: true }); d.nl(1.4); };
    d.onPage = (dd) => { dd.t('Maple Shore Bank', 40, { bold: true, size: 13 }); dd.t(`Page ${dd.pages} of 2`, 565, { right: true, size: 7 }); dd.nl(2); };
    d.onPage(d);
    d.t('Statement of Account', 40, { bold: true }); d.nl(1.6);
    d.t('Branch No.', 40); d.t('1042', 120); d.t('Account No.', 300); d.t('1042-6187395', 380); d.nl();
    d.t('Account Type', 40); d.t('UNLIMITED CHEQUING ACCOUNT', 120); d.nl();
    d.t('STATEMENT FROM - TO', 40); d.t('NOV 27/26 - DEC 31/26', 160); d.nl(2.2);
    head();
    d.t('BALANCE FORWARD', 40); d.t('NOV27', 458); d.t(US(open), 565, { right: true }); d.nl();
    tx.forEach((t, i) => {
      if (!d.room(3)) { d.newPage(); head(); }
      d.t(t.lines[0], 40);
      d.t(US(t.amount), t.amount < 0 ? 345 : 440, { right: true });
      d.t(gl(t.date), 458);
      if (i === tx.length - 1 || tx[i + 1].date !== t.date) d.t(US(t.bal), 565, { right: true });
      d.nl();
    });
    d.nl(1.5);
    d.t('Please check this statement and report any errors within 30 days of the statement date.', 40, { size: 7 });
    await d.save('ca_date_after', truthOf(tx, { opening: open, closing: tx.at(-1).bal, status: 'chain' }));
  },
  // ---- 24 to 30: layouts first met in example statements that open-source packages publish for their own tests.
  //      None of those files is here: each fixture below is generated, with invented names and figures.

  // 24. Two accounts, one after the other. Each opens with its balances printed as a label with the figure on the line
  //     beneath, lists its rows newest first, and puts a reference line under every row.
  async two_accounts_stacked() {
    const o1 = 321000, o2 = 73454;
    const a = makeTxns(2401, 9, '2026-03-02', 29, o1, 0), b = makeTxns(2402, 4, '2026-03-03', 27, o2, 0);
    const d = await Doc.make('Helvetica', 9);
    const usd = (c) => (c < 0 ? '-$' : '$') + US(c);
    const mdy = (s) => { const p = P(s); return `${MON[p.m - 1]} ${p.d}, ${p.y}`; };
    const foot = (dd) => { dd.t('Harbor Light Bank, N.A., Member FDIC', 21, { y: 745, size: 7 }); dd.t(`Page ${dd.pages}`, 560, { y: 745, size: 7 }); };
    d.onPage = foot; foot(d);
    const truth = [];
    const account = (name, no, open, tx, ref) => {
      d.y = 38;
      d.t('Primary Account Holder', 24, { bold: true }); d.t('Address', 168, { bold: true }); d.t('Account Number', 312, { bold: true }); d.nl(1.15);
      d.t('TEST HOLDER', 24); d.t('1 Example St', 168); d.t(no, 312); d.nl(1.15);
      d.t('Member since Jan 5, 2020', 24); d.t('Monthly Statement Period', 312, { bold: true }); d.nl(1.15);
      d.t('Sampletown, CA 90000-0000', 168); d.t('Mar 1, 2026 - Mar 31, 2026', 312); d.nl(3.6);
      d.t(name, 24, { bold: true, size: 12 }); d.nl(1.9);
      d.t('Current Balance', 24); d.t('Monthly Interest Paid', 168); d.t('Annual Percentage Yield Earned', 312); d.nl(1.5);
      d.t(usd(tx.at(-1).bal), 24, { size: 12 }); d.t('$2.96', 168, { size: 12 }); d.t('1.00%', 312, { size: 12 }); d.nl(1.1);
      d.t('as of Mar 31, 2026', 24, { size: 7.5 }); d.nl(1.7);
      d.t('Beginning Balance', 24); d.t('Year-to-date Interest Paid', 168); d.nl(1.5);
      d.t(usd(open), 24, { size: 12 }); d.t('$3.05', 168, { size: 12 }); d.nl(1.1);
      d.t('as of Mar 1, 2026', 24, { size: 7.5 }); d.nl(3.1);
      d.t('Current balances include the amount of interest paid.', 24); d.nl(3.1);
      d.t('Transaction Details', 18, { bold: true, size: 11 }); d.nl();
      d.t('Balances below are the total funds resulting from the transaction(s) posted on that day.', 18, { size: 7.5 }); d.nl(3);
      d.t(name, 21, { bold: true }); d.nl(1.4);
      d.t('DATE', 21, { bold: true }); d.t('TYPE', 106, { bold: true }); d.t('DESCRIPTION', 219, { bold: true }); d.t('AMOUNT', 505, { right: true, bold: true }); d.t('BALANCE', 590, { right: true, bold: true }); d.nl(1.15);
      [...tx].reverse().forEach((t, i) => {
        const type = t.amount > 0 ? 'Deposit' : 'Debit Card', id = `Transaction ID: ${ref + tx.length - i}-9000${z(i)}001`;
        d.t(mdy(t.date), 21); d.t(type, 106); d.t(t.lines[0], 219); d.t(usd(t.amount), 505, { right: true }); d.t(usd(t.bal), 590, { right: true }); d.nl(0.8);
        d.t(id, 219, { size: 7.5 }); d.nl(1.2);
        truth.push({ date: t.date, amount: t.amount, desc: `${type} ${t.lines[0]} ${id}` });
      });
      d.nl(2);
      d.t('Contact Information', 18, { bold: true, size: 11 }); d.nl(1.6);
      d.t('Website', 18, { bold: true }); d.t('Mailing Address', 168, { bold: true }); d.t('Contact Us', 312, { bold: true }); d.nl();
      d.t('www.example.com', 18); d.t('Harbor Light Bank, N.A.', 168); d.t('(000) 000-0000', 312);
    };
    account('Checking Account - 1111', '100000001111', o1, a, 300);
    d.newPage();
    account('Savings Account - 2222', '100000002222', o2, b, 50);
    await d.save('two_accounts_stacked', truthOf(truth, { opening: o1, closing: a.at(-1).bal, status: 'reconciled', accounts: 2 }));
  },
  // 25. A summary across the page whose last heading wraps around the line ("Closing" above, "balance" below); lines of
  //     detail under the rows that carry amounts of their own (a total without fees, the amount in another currency);
  //     and, after the table, a list of reverted payments that never touched the balance.
  async summary_wrapped_reverted() {
    const open = 7102, tx = makeTxns(2501, 14, '2026-03-02', 28, open, 0);
    const inn = tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), out = -tx.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0), close = tx.at(-1).bal;
    const d = await Doc.make('Helvetica', 8.5, [595, 842]);
    const usd = (c) => '$' + US(c);
    const mdy = (s) => { const p = P(s); return `${MON[p.m - 1]} ${p.d}, ${p.y}`; };
    const top = (dd) => {
      dd.t('USD Statement', 555, { y: 92, right: true, bold: true, size: 12 }); dd.t('Generated on Apr 2, 2026', 555, { y: 104, right: true, size: 7.5 }); dd.t('Kestrel Money Inc.', 555, { y: 115, right: true, size: 7.5 });
      dd.t('Report lost or stolen card', 85, { y: 748, size: 7 }); dd.t('+1 000 000 0000', 85, { y: 760, size: 7 }); dd.t('Get help directly in-app', 85, { y: 771, size: 7 });
      dd.t('© 2026 Kestrel Money Inc.', 40, { y: 799, size: 7 }); dd.t(`Page ${dd.pages} of 3`, 555, { y: 799, right: true, size: 7 }); dd.y = 157;
    };
    d.onPage = top; top(d);
    d.t('TEST HOLDER', 40, { bold: true }); d.nl(1.9);
    d.t('1 Example St', 40); d.t('Account Number', 353); d.t('000000000000', 432); d.nl();
    d.t('Sampletown, ST 00000', 40); d.t('ACH routing number 000000000', 353); d.nl(7.4);
    d.t('Balance summary', 40, { bold: true, size: 12 }); d.nl(2.6);
    d.t('Closing', 526, { y: d.y - 6 }); d.t('Product', 43); d.t('Opening balance', 253); d.t('Money out', 335); d.t('Money in', 417); d.t('balance', 527, { y: d.y + 6 }); d.nl(2.1);
    const sumRow = (name) => { d.t(name, 43); d.t(usd(open), 253); d.t(usd(out), 335); d.t(usd(inn), 417); d.t(usd(close), 526); };
    sumRow('Account'); d.nl(0.6); d.t('Where your transactions are remitted', 43, { size: 7 }); d.nl(1.5);
    sumRow('Total'); d.nl(1.3);
    d.t('The balance on your statement might differ from the balance shown in your app. The statement balance only reflects completed transactions.', 40, { size: 7 }); d.nl(4.3);
    d.t('Account transactions from March 1, 2026 to March 31, 2026', 40, { bold: true, size: 12 }); d.nl(2);
    const head = (first = 'Date', bal = true) => { d.t(first, 43); d.t('Description', 125); d.t('Money out', 335); d.t('Money in', 417); if (bal) d.t('Balance', 526); d.nl(1.6); };
    const small = (s, x = 125) => d.t(s, x, { size: 7 });
    head();
    const truth = [];
    tx.forEach((t, i) => {
      if (d.y > 690) { d.newPage(); head(); }
      const name = t.lines[0], v = i % 4;
      d.t(mdy(t.date), 43); d.t(name, 125); d.t(usd(t.amount), t.amount < 0 ? 335 : 417); d.t(usd(t.bal), 526); d.nl(0.6);
      let desc = name;
      if (t.amount > 0) { if (v < 2) { small('From: *0000'); d.nl(0.5); desc += ' From: *0000'; } }
      else if (v === 1) { small('Total without Fees'); small(usd(t.amount), 335); d.nl(0.5); small('To: MERCHANT, City-a, ST'); d.nl(0.5); small('Card: 000000******0000'); d.nl(0.5); }
      else if (v === 2) {
        small('Standard Exchange Rate outside market hours: $0.62'); d.nl(0.5); desc += ' Standard Exchange Rate outside market hours: $0.62';
        small('Total without Fees'); small(usd(-t.amount - 62), 335); d.nl(0.5);
        small('Kestrel Rate $1.00 = 7.19 CNY (ECB rate* $1.00 = 7.21 CNY)'); small(`${US(Math.round((-t.amount - 62) * 7.19))} CNY`, 335); d.nl(0.5);
        small('To: MERCHANT*shop, City-b, CHN'); d.nl(0.5); small('Card: 000000******0000'); d.nl(0.5);
      } else if (v === 3) { small('Card: 000000******0000'); d.nl(0.5); desc += ' Card: 000000******0000'; }
      d.nl(1.1);
      truth.push({ date: t.date, amount: t.amount, desc });
    });
    d.newPage();
    d.t('Reverted from March 1, 2026 to March 31, 2026', 40, { bold: true, size: 12 }); d.nl(2);
    head('Start date', false);
    d.t('Mar 21, 2026', 43); d.t('MERCHANT C', 125); d.t('$8.96', 335); d.nl(0.6);
    small('Total without Fees'); small('$8.96', 335); d.nl(0.5); small('To: MERCHANT C, City-c'); d.nl(0.5); small('Card: 000000******0000'); d.nl(4.5);
    for (const [title, fee] of [['Summary of fees from March 1, 2026 to March 31, 2026', '$11.33'], ['Summary of fees (prior month): February', '$2.34'], ['Summary of fees · Year-to-Date', '$13.67']]) {
      d.t(title, 40, { bold: true, size: 12 }); d.nl(2.4);
      d.t('Total fees paid (total package of services fees and total fees paid)', 46); d.t(fee, 517); d.nl(2.2);
    }
    await d.save('summary_wrapped_reverted', truthOf(truth, { opening: open, closing: close, status: 'reconciled' }));
  },
  // 26. Description | Booking Date | Amount: the date stands after the description, the amounts carry their sign in
  //     front and the currency sign behind, every row has lines of detail beneath it (one of them a second date), and
  //     the balances are on a page of their own at the end.
  async desc_date_amount_overview() { await descDateAmount('desc_date_amount_overview', 13); },
  // 26b. The same in a quiet month: two rows are too few to tell a column of dates by counting them, so the heading
  //      has to say where the date stands.
  async desc_date_amount_quiet() { await descDateAmount('desc_date_amount_quiet', 2); },
  // 27. A card with two currency accounts. Both are summed up before any row (previous balance, payments, purchases,
  //     statement balance: the figures beneath their headings), on every page; then come the rows of one account after
  //     the other with no balance between them. Credits are marked CR, and so is a balance in the customer's favour.
  async card_two_currencies() {
    const rows = (start, list) => list.map(([desc, amount], i) => { const trans = addDays(start, i * 3); return { date: addDays(trans, i % 2), trans, desc, amount }; });
    const A = rows('2026-02-11', [['SHOP ALPHA LTD HONG KONG HKG 100000021131000001', -8370], ['IBANKING PAYMENT FROM 000011112222', 21550], ['CAFE BRAVO KOWLOON HKG 100000021431000007', -4625], ['Card Welcome Offer', 30000], ['PHARMACY CHARLIE HKG 100000022031000003', -11980], ['LAST STATEMENT MONTHLY CASH REBATE', 425], ['BOOKS DELTA HONG KONG HKG 100000030231000009', -2390]]);
    const B = rows('2026-02-14', [['MERCHANT ECHO CITY-D CHN 100000021431000002', -26840], ['FPS FUND TRANSFER PAYER-A', 45509], ['MERCHANTFOXTROTWITHAVERYLONGNAMEINCITYXYZ CHN 100000030231000003', -123655], ['ODD DOLLARS', 126], ['TEA HOUSE GOLF CITY-E CHN 100000030531000004', -9915]]);
    const prevA = 21550, prevB = 0;
    const tot = (list) => ({ pay: list.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), buy: -list.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0) });
    const tA = tot(A), tB = tot(B), owedA = prevA - tA.pay + tA.buy, owedB = prevB - tB.pay + tB.buy;
    const d = await Doc.make('Helvetica', 8.5, [595, 842]);
    const cr = (c) => US(c) + (c < 0 ? 'CR' : '');
    const summary = (dd, y0, no, name, prev, t, owed) => {
      dd.t(no, 127, { y: y0 }); dd.t(name, 73, { y: y0 + 3 });
      [['Previous Balance', 50], ['Payments/Credits', 150], ['Purchases/Debits', 230], ['Cash Advance', 315], ['Finance Charges', 395], ['Statement Balance', 480]].forEach(([h, x]) => dd.t(h, x, { y: y0 + 22 }));
      [[US(prev), 105], [US(t.pay), 203], [US(t.buy), 290], ['0.00', 370], ['0.00', 452], [cr(owed), 545]].forEach(([v, x]) => dd.t(v, x, { y: y0 + 37, right: true }));
    };
    const top = (dd) => {
      dd.t('SUMMIT PACIFIC DUAL CURRENCY', 221, { y: 46, bold: true }); dd.t('CREDIT CARD MONTHLY STATEMENT', 221, { y: 56, bold: true });
      dd.t('Page', 500, { y: 80 }); dd.t(`${dd.pages}`, 526, { y: 80 }); dd.t('OF', 536, { y: 80 }); dd.t('2', 551, { y: 80 });
      dd.t('CARDHOLDER A', 101, { y: 158 });
      dd.t('Statement', 336, { y: 223 }); dd.t('9', 438, { y: 223 }); dd.t('MAR', 448, { y: 223 }); dd.t('2026', 469, { y: 223 }); dd.t('Date', 336, { y: 232 });
      dd.t('Payment Due Date', 336, { y: 250 }); dd.t('30', 433, { y: 250 }); dd.t('MAR', 448, { y: 250 }); dd.t('2026', 469, { y: 250 });
      dd.t('HKD27600', 443, { y: 277 });
      summary(dd, 286, '6200-0000-1111-3006', 'HKD Account', prevA, tA, owedA);
      summary(dd, 341, '8800-0000-1111-3006', 'RMB Account', prevB, tB, owedB);
      dd.t('Post Date', 51, { y: 402 }); dd.t('Trans Date', 103, { y: 402 }); dd.t('Description', 237, { y: 402 }); dd.t('Transaction Reference', 391, { y: 402 }); dd.t('Debit/Credit', 511, { y: 402 });
      dd.y = 423;
    };
    d.onPage = top; top(d);
    const charges = () => {
      d.t('*** FINANCE CHARGE ***', 142); d.nl(1.55); d.t('ANNUAL', 260); d.t('RATE', 295); d.t('APR', 367); d.nl(1.55);
      d.t('RETAIL PURCHASE', 142); d.t('29.23%', 275); d.t('33.96%', 362); d.nl(1.55); d.t('CASH ADVANCE', 142); d.t('26.70%', 275); d.t('35.10%', 362); d.nl(1.55);
      d.t('*-*-*-*-*-*-* LAST ITEM', 142); d.t('*-*-*-*-*-*-*', 265); d.nl(1.55);
    };
    const list = (ccy, no, tx) => {
      d.t(ccy, 46); d.t(`ACCOUNT NUMBER ${no}`, 66); d.nl(1.55);
      for (const t of tx) { d.t(D.ddmmyy(t.date), 46); d.t(D.ddmmyy(t.trans), 96); d.t(t.desc, 137); d.t(US(t.amount) + (t.amount > 0 ? 'CR' : ''), 545, { right: true }); d.nl(1.55); }
    };
    list('HKD', '6200-0000-1111-3006', A); charges();
    list('RMB', '8800-0000-1111-3006', B);
    d.t('CONTINUE TO', 198); d.t('NEXT', 260); d.t('PAGE', 285);
    d.newPage(); charges();
    await d.save('card_two_currencies', truthOf([...A, ...B], { opening: prevA, closing: owedA, status: 'reconciled', accounts: 2, kind: 'card' }));
  },
  // 28. A card with a sub-account per currency, each on pages of its own. A band at the head of every page and a slip
  //     at its foot both repeat the statement balance; the rows start under a PREVIOUS BALANCE line, carry no year, and
  //     mark credits with a CR that stands apart from the figure; the second sub-account runs over the page.
  async card_subaccounts_band() {
    const d = await Doc.make('Helvetica', 8, [595, 842]);
    const dm = (s) => { const p = P(s); return `${z(p.d)}${MON[p.m - 1].toUpperCase()}`; };
    const subs = [
      { no: '0000 1234 5678 8888', name: 'HKD Sub-account', ccy: 'HKD', prev: 31746, rows: [['2026-05-20', 'IFS PAYMENT - THANK YOU', 31746], ['2026-05-24', 'CAFE-A HKG HK', -3800, 'APPLE PAY-MOBILE:4321'], ['2026-05-29', 'GROCER-B HKG HK', -12550], ['2026-06-03', 'FERRY-C HKG HK', -990, 'APPLE PAY-MOBILE:4321']] },
      { no: '0000 1234 5678 5555', name: 'RMB Sub-account', ccy: 'CNY', prev: 52834, rows: [['2026-05-08', 'IFS PAYMENT - THANK YOU', 52834], ['2026-05-16', 'MERCHANT E CHN CN', -13627, 'UNIONPAY QR'], ['2026-05-22', 'SHOP-F CHN CN', -9148, 'REWARD+ QR'], ['2026-05-25', 'SHOP-F CHN CN', 9148, 'REWARD+ QR'], ['2026-05-30', 'MERCHANT G CHN CN', -5671], ['2026-05-31', 'HOTEL H CHN CN', -20400, 'UNIONPAY QR'], ['2026-06-01', 'TAXI J CHN CN', -3115], ['2026-06-02', 'MARKET K CHN CN', -18890, 'UNIONPAY QR']] },
    ];
    const truth = [];
    let sub = null;
    const band = () => {
      d.t('Statement of Tidewater UnionPay Dual Currency Card', 64, { y: 64, bold: true, size: 10 });
      d.t('Page', 490, { y: 120 }); d.t(`${d.pages} / 5`, 515, { y: 120 });
      d.t('CARDHOLDER A', 64, { y: 147 }); d.t('FLAT 1 SAMPLE ROAD', 64, { y: 164 }); d.t('Statement Date', 411, { y: 164 });
      d.t('SAMPLE DISTRICT', 64, { y: 176 }); d.t('03 JUN', 420, { y: 176 }); d.t('2026', 454, { y: 176 });
      d.t('Account Number', 344, { y: 187 }); d.t('Credit Limit', 475, { y: 187 });
      d.t('Account number', 66, { y: 243 }); d.t(sub.no, 159, { y: 243 }); d.t(sub.name, 255, { y: 243 }); d.t('Statement balance', 361, { y: 243 }); d.t(sub.ccy + US(sub.owed), 540, { y: 243, right: true });
      d.t('Post date Trans date', 66, { y: 269 }); d.t('Description of transaction', 267, { y: 269 }); d.t(`Amount (${sub.ccy})`, 495, { y: 269 });
      d.t('Statement date', 88, { y: 720 }); d.t('Statement balance', 197, { y: 720 });
      d.t('03', 101, { y: 729 }); d.t('JUN 2026', 115, { y: 729 }); d.t(sub.ccy + US(sub.owed), 233, { y: 729 });
      d.t('Please pay by', 88, { y: 747 }); d.t('28', 101, { y: 758 }); d.t('JUN 2026', 115, { y: 758 });
      d.y = 298;
    };
    const info = () => {
      d.newPage(); d.t('Information about your statement of Tidewater UnionPay Dual Currency card(s)', 64, { y: 64, bold: true, size: 10 });
      d.t('Page', 490, { y: 120 }); d.t(`${d.pages} / 5`, 515, { y: 120 }); d.t('Payment methods', 64, { y: 147, bold: true }); d.t('Cheques should be crossed and made payable to the Bank', 64, { y: 157 });
    };
    subs.forEach((s, si) => {
      sub = s; s.owed = s.prev - s.rows.reduce((a, r) => a + r[2], 0);
      const credits = s.rows.filter((r) => r[2] > 0).reduce((a, r) => a + r[2], 0), buys = -s.rows.filter((r) => r[2] < 0).reduce((a, r) => a + r[2], 0);
      if (si) d.newPage();
      band();
      d.t('PREVIOUS BALANCE', 137); d.t(US(s.prev), 555, { right: true }); d.nl(2.2);
      d.t(`${s.no} CARDHOLDER A`, 137); d.nl(0.75);
      s.rows.forEach(([date, desc, amount, more], i) => {
        if (si === 1 && i === 5) { d.newPage(); band(); }
        d.t(dm(date), 71); d.t(dm(addDays(date, -1)), 103); d.t(desc, 137); d.t(US(amount), 555, { right: true }); if (amount > 0) d.t('CR', 559);
        d.nl(0.75);
        if (more) { d.t(more, 137); d.nl(0.75); }
        truth.push({ date, amount, desc: more ? `${desc} ${more}` : desc });
      });
      d.nl(1.3);
      d.t('Note: "CR" means Credit transaction /', 166); d.t('balance', 348); d.nl(1.5);
      d.t(`**** REWARDCASH SUMMARY FOR CARD NUMBER ${s.no.replace(/ /g, '')} ****`, 137); d.nl(0.75);
      d.t('REWARDCASH EARNED', 137); d.t(':', 314); d.t('5', 442); d.nl(1.5);
      d.t('STATEMENT BALANCE', 137); d.t(US(s.owed), 555, { right: true }); d.nl(0.75);
      d.t('***** TRANSACTION SUMMARY *****', 223); d.nl(0.75);
      d.t('CREDIT/PAYMENT', 137); d.t(':', 314); d.t(`${US(credits)}CR`, 415); d.nl(0.75);
      d.t('PURCHASES AND INSTALMENTS', 137); d.t(':', 314); d.t(US(buys), 415); d.nl(0.75);
      d.t('TOTAL ACCOUNT BALANCE', 137); d.t(':', 314); d.t(US(s.owed), 415);
      info();
    });
    await d.save('card_subaccounts_band', truthOf(truth.map((t) => ({ ...t, desc: t.desc })), { opening: subs[0].prev, closing: subs[0].owed, status: 'reconciled', accounts: 2, kind: 'card' }));
  },
  // 29. One statement, an account per currency. Each has its own heading, opens with a B/F BALANCE row and closes
  //     with a C/F BALANCE row and a line of totals; one of them did not move at all.
  async bank_subaccounts_bf_cf() {
    const d = await Doc.make('Helvetica', 8, [595, 842]);
    const top = (dd) => {
      dd.t('CONSOLIDATED STATEMENT', 57, { y: 114, bold: true, size: 10 }); dd.t('Statement and', 443, { y: 114 }); dd.t('30 Aug, 2026', 518, { y: 114 }); dd.t('Issue Date', 443, { y: 124 });
      dd.t('Page Number', 443, { y: 138 }); dd.t(`${dd.pages} of 2`, 545, { y: 138 }); dd.t('CUSTOMER NAME', 57, { y: 148 }); dd.t('FORM-CODE-0', 57, { y: 792, size: 6 }); dd.t('00000000', 249, { y: 792, size: 6 }); dd.y = 170;
    };
    d.onPage = top; top(d);
    d.t('Account Activities', 57, { bold: true, size: 10 }); d.nl(2.3);
    d.t('Deposits', 57, { bold: true }); d.nl(2.4);
    const accounts = [
      { no: '000-0-00000900', ccy: 'HKD', open: 734691, tx: makeTxns(2901, 16, '2026-08-01', 29, 734691, 0.3) },
      { no: '000-0-00000700', ccy: 'CNY', open: 73145, tx: [] },
      { no: '000-0-00000800', ccy: 'USD', open: 120050, tx: makeTxns(2902, 7, '2026-08-03', 26, 120050, 0) },
    ];
    accounts[2].tx.forEach((t, i) => { t.note = [['Service Charge', 'Deposit interest', 'Debit Card Refund'][i % 3], `Ref: FT30F00${i}`]; t.desc += ` ${t.note.join(' ')}`; });
    for (const a of accounts) {
      if (!d.room(9)) d.newPage();
      const close = a.tx.length ? a.tx.at(-1).bal : a.open;
      const inn = a.tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), out = -a.tx.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);
      d.t('Multi-currencies Statement Savings Account', 59, { bold: true }); d.nl(2.5);
      d.t(`Account No: ${a.no}`, 87); d.t(`CCY : ${a.ccy}`, 218); d.t('Account Holder(s) : CUSTOMER NAME', 315); d.nl(2);
      const head = () => { d.t('Date', 75); d.t('Transaction Details', 178); d.t('Withdrawal', 334); d.t('Deposit', 425); d.t('Balance', 511); d.nl(1.1); };
      head();
      d.t(D.ddmmyyyy('2026-08-01'), 59); d.t('B/F BALANCE', 218); d.t(US(a.open), 560, { right: true }); d.nl();
      a.tx.forEach((t) => {
        if (!d.room(t.lines.length + 3)) { d.newPage(); head(); }
        d.t(D.ddmmyyyy(t.date), 59); d.t(t.lines[0], 110); d.t(US(t.amount), t.amount < 0 ? 392 : 478, { right: true }); d.t(US(t.bal), 560, { right: true }); d.nl();
        for (const l of t.lines.slice(1)) { d.t(l, 110); d.nl(); }
        // a line of detail in two cells whose words also name columns: not a heading
        if (t.note) { d.t(t.note[0], 110); d.t(t.note[1], 218); d.nl(); }
      });
      d.t(D.ddmmyyyy('2026-08-30'), 59); d.t('C/F BALANCE', 218); d.t(US(close), 560, { right: true }); d.nl(1.2);
      d.t('Transaction Summary', 138); d.t(US(out), 392, { right: true }); d.t(US(inn), 478, { right: true }); d.nl(2.8);
    }
    d.t('Credit Cards', 57, { bold: true }); d.nl(2); d.t('Credit Card Account', 59); d.nl(3); d.t('Account No: 0000-0000-0000-0000', 88); d.t('CCY : HKD', 229); d.nl(4);
    d.t('Relationship Balance', 57); d.nl(4); d.t('***** END OF STATEMENT *****', 261);
    await d.save('bank_subaccounts_bf_cf', truthOf([...accounts[0].tx, ...accounts[2].tx], { opening: accounts[0].open, closing: accounts[0].tx.at(-1).bal, status: 'reconciled', accounts: 2 }));
  },
  // 30. Debit | Credit | Balance where nothing was paid in, so the Credit column is empty and its heading stands
  //     alone, nearer to the balances than their own heading is to the debits. Balances carry "CR"; a few rows have none.
  async debit_credit_empty_cr() {
    const open = 2500000, r = rng(3001);
    const names = ['Rent payment', 'Grocery run', 'Utility bill electric', 'Internet subscription', 'Pharmacy pickup', 'Restaurant lunch', 'Gym membership', 'Phone bill', 'Insurance premium', 'Fuel station', 'Parking permit', 'Hardware store'];
    let bal = open;
    const tx = Array.from({ length: 26 }, (_, i) => {
      const cents = Math.floor(r() * 90000) + 900; bal -= cents;
      const lines = i % 7 === 3 ? ['Transfer to savings', 'standing order 0042'] : [names[Math.floor(r() * names.length)]];
      return { date: addDays('2026-02-01', i), lines, desc: lines.join(' '), amount: -cents, bal };
    });
    const d = await Doc.make('Helvetica', 9, [595, 842]);
    d.y = 49; d.t('Ironbridge Mutual Bank', 72, { bold: true, size: 14 }); d.nl(1.3);
    d.t('Monthly Statement', 77); d.nl(2);
    const line = (a, b) => { d.t(a, 77); d.t(b, 269); d.nl(1.25); };
    line('Statement Period:', '1 Feb 2026 to 28 Feb 2026'); line('Opening balance:', `$${US(open)} CR`); line('Closing balance:', `$${US(bal)} CR`); line('Account number:', '1234 5678 9123 4567'); d.nl(1.4);
    d.t('Transaction Details', 77, { bold: true }); d.nl(1.8);
    const head = () => { d.t('Date', 78, { bold: true }); d.t('Description', 150, { bold: true }); d.t('Debit', 301, { bold: true }); d.t('Credit', 368, { bold: true }); d.t('Balance', 460, { bold: true }); d.nl(1.5); };
    head();
    tx.forEach((t, i) => {
      if (!d.room(4)) { d.newPage(); d.y = 60; head(); }
      const p = P(t.date);
      d.t(`${z(p.d)} ${MON[p.m - 1]}`, 78); d.t(t.lines[0], 150); d.t(US(t.amount), 322, { right: true }); if (i % 9 !== 5) d.t(`${US(t.bal)} CR`, 478, { right: true }); d.nl(1.4);
      for (const l of t.lines.slice(1)) { d.t(l, 150); d.nl(1.4); }
    });
    await d.save('debit_credit_empty_cr', truthOf(tx, { opening: open, closing: bal, status: 'reconciled' }));
  },
  // 31. The description starts on the line above its row: the cells are set against the bottom of the row, so the
  //     first line of a two-line description stands above the date and the amounts, nearer to them than to the row
  //     before. A quarter of the rows have one line only.
  async desc_above_row() {
    const open = 100000, tx = makeTxns(3101, 30, '2026-07-01', 30, open, 0);
    const d = await Doc.make('Helvetica', 9);
    const usd = (c) => (c < 0 ? '$-' : '$') + US(c);
    const kinds = { in: ['Direct Deposit', 'Mobile Deposit', 'Wire Transfer In'], out: ['Bill Payment', 'ATM Withdrawal', 'Card Purchase', 'Check No. 3804'] };
    d.onPage = (dd) => { dd.t('FINCH STREET BANK', 42, { y: 66, bold: true, size: 13 }); dd.t(`Page ${dd.pages}`, 570, { y: 66, right: true, size: 7 }); dd.y = 96; };
    d.onPage(d);
    d.t('Account Name:', 258); d.t('SAMPLE HOLDER', 393); d.nl(1.6);
    d.t('Account Number:', 258); d.t('9999999999', 393); d.nl(1.6);
    d.t('Statement Period:', 258); d.t('07/01/2026 to 07/31/2026', 393); d.nl(4);
    d.t('ACCOUNT SUMMARY', 42, { bold: true }); d.nl(2.2);
    const inn = tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0), out = -tx.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);
    for (const [label, v] of [['Beginning balance:', usd(open)], ['Total money in:', usd(inn)], ['Total money out:', usd(out)], ['Ending balance:', usd(tx.at(-1).bal)]]) { d.t(label, 42); d.t(v, 250, { right: true }); d.nl(1.6); }
    d.nl(2);
    const head = () => { d.t('DATE', 42, { bold: true }); d.t('DESCRIPTION', 107, { bold: true }); d.t('WITHDRAWAL', 311, { bold: true }); d.t('DEPOSIT', 418, { bold: true }); d.t('BALANCE', 521, { bold: true }); d.y += 28; };
    head();
    const truth = [];
    tx.forEach((t, i) => {
      if (d.y > 700) { d.newPage(); head(); }
      const first = i % 4 === 3 ? null : (t.amount > 0 ? kinds.in : kinds.out)[i % (t.amount > 0 ? 3 : 4)];
      if (first) d.t(first, 107);
      d.y += 12;
      d.t(D.mmddyyyy(t.date), 42); d.t(t.lines[0], 107); d.t(usd(t.amount), t.amount < 0 ? 375 : 455, { right: true }); d.t(usd(t.bal), 565, { right: true });
      d.y += 28;
      truth.push({ date: t.date, amount: t.amount, desc: first ? `${first} ${t.lines[0]}` : t.lines[0] });
    });
    await d.save('desc_above_row', truthOf(truth, { opening: open, closing: tx.at(-1).bal, status: 'reconciled' }));
  },
};

const only = process.argv[3];
for (const [name, fn] of Object.entries(gens)) if (!only || only === name) await fn();
if (!process.argv[2]) console.log(`fixtures: ${Object.keys(gens).length} statements -> ${path.relative(root, outDir)}`);
