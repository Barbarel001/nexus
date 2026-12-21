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
};

const only = process.argv[3];
for (const [name, fn] of Object.entries(gens)) if (!only || only === name) await fn();
if (!process.argv[2]) console.log(`fixtures: ${Object.keys(gens).length} statements -> ${path.relative(root, outDir)}`);
