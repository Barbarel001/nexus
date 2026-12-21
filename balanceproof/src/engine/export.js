// export.js — CSV, Excel, OFX / QBO / QFX, QIF, JSON. Pure functions, no dependencies.
// Amounts are integer cents; money in > 0, money out < 0.

const enc = new TextEncoder();
export const money = (c) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const P = (s) => ({ y: s.slice(0, 4), m: s.slice(5, 7), d: s.slice(8, 10) });
export function fmtDate(isoDate, style = 'iso') {
  if (!isoDate) return '';
  const p = P(isoDate);
  return style === 'mdy' ? `${p.m}/${p.d}/${p.y}` : style === 'dmy' ? `${p.d}/${p.m}/${p.y}` : isoDate;
}

// ---------------------------------------------------------------- CSV
// Text cells that begin with = + - @ are neutralised so a spreadsheet never runs them as formulas.
const safeText = (s) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export const CSV_PRESETS = {
  standard: { label: 'Standard (Date, Description, Amount, Balance)', date: 'iso' },
  split: { label: 'Separate Debit / Credit columns', date: 'iso' },
  qbo3: { label: 'QuickBooks Online (3 columns)', date: 'mdy' },
  xero: { label: 'Xero', date: 'dmy' },
  ynab: { label: 'YNAB', date: 'iso' },
};

export function toCSV(txns, opts = {}) {
  const preset = opts.preset || 'standard';
  const ds = opts.dateStyle || CSV_PRESETS[preset].date;
  const multi = new Set(txns.map((t) => t.account)).size > 1;
  let head, row;
  if (preset === 'qbo3') { head = ['Date', 'Description', 'Amount']; row = (t) => [fmtDate(t.date, ds), safeText(t.description), money(t.amount)]; }
  else if (preset === 'xero') { head = ['*Date', '*Amount', 'Payee', 'Description', 'Reference']; row = (t) => [fmtDate(t.date, ds), money(t.amount), '', safeText(t.description), safeText(t.ref || '')]; }
  else if (preset === 'ynab') { head = ['Date', 'Payee', 'Memo', 'Outflow', 'Inflow']; row = (t) => [fmtDate(t.date, ds), safeText(t.description), safeText(t.ref || ''), t.amount < 0 ? money(-t.amount) : '', t.amount > 0 ? money(t.amount) : '']; }
  else if (preset === 'split') { head = ['Date', 'Description', 'Debit', 'Credit', 'Balance', 'Reference']; row = (t) => [fmtDate(t.date, ds), safeText(t.description), t.amount < 0 ? money(-t.amount) : '', t.amount >= 0 ? money(t.amount) : '', t.balance == null ? '' : money(t.balance), safeText(t.ref || '')]; }
  else { head = ['Date', 'Description', 'Amount', 'Balance', 'Reference']; row = (t) => [fmtDate(t.date, ds), safeText(t.description), money(t.amount), t.balance == null ? '' : money(t.balance), safeText(t.ref || '')]; }
  if (multi && (preset === 'standard' || preset === 'split')) { head.push('Account'); const r0 = row; row = (t) => [...r0(t), t.account]; }
  const lines = [head, ...txns.map(row)].map((r) => r.map(cell).join(','));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- ZIP (stored, no compression)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function zipStore(files) {
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    const local = new Uint8Array([0x50, 0x4b, 3, 4, ...common, ...name]);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
    parts.push(local, data); offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), 0, 0]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- XLSX
const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const serial = (isoDate) => Math.round(Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10)) / 86400000) + 25569;
// cell spec: string | { n: number, s: style } | { d: iso } | { b: 'bold text' }
function sheetXml(rows, widths, freeze) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'object' && 'n' in v) return `<c r="${ref}" s="${v.s || 3}"><v>${v.n}</v></c>`;
    if (typeof v === 'object' && 'd' in v) return v.d ? `<c r="${ref}" s="2"><v>${serial(v.d)}</v></c>` : '';
    if (typeof v === 'object' && 'b' in v) return `<c r="${ref}" t="inlineStr" s="1"><is><t xml:space="preserve">${x(v.b)}</t></is></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData></worksheet>`;
}

const STATUS_TEXT = { reconciled: 'Reconciled: opening balance + transactions = closing balance', chain: 'Verified against the running balance on the statement', mismatch: 'Does NOT reconcile: review the flagged rows', unverifiable: 'No balances on the statement to check against' };

export function toXLSX(txns, result, opts = {}) {
  const multi = new Set(txns.map((t) => t.account)).size > 1;
  const head = ['Date', 'Description', 'Amount', 'Balance', 'Reference', 'Checked', ...(multi ? ['Account'] : [])].map((b) => ({ b }));
  const rows = [head, ...txns.map((t) => [{ d: t.date }, t.description, { n: money(t.amount) }, t.balance == null ? '' : { n: money(t.balance) }, t.ref || '', t.verified === true ? 'yes' : t.verified === false ? 'CHECK' : '', ...(multi ? [{ n: t.account, s: 0 }] : [])])];
  const rec = [[{ b: 'Reconciliation' }, ''], ['Source file', opts.source || ''], ['Converted', new Date().toISOString().slice(0, 10)], ['Transactions', { n: txns.length, s: 0 }], ['', '']];
  (result.meta.accounts || []).forEach((a, i) => {
    const mine = txns.filter((t) => t.account === i + 1);
    const inn = mine.reduce((s, t) => s + (t.amount > 0 ? t.amount : 0), 0), out = mine.reduce((s, t) => s + (t.amount < 0 ? -t.amount : 0), 0);
    rec.push([{ b: `Account ${i + 1}` }, '']);
    rec.push(['Opening balance', a.opening == null ? 'not on statement' : { n: money(a.opening) }]);
    rec.push(['Money in', { n: money(inn) }], ['Money out', { n: money(out) }]);
    rec.push(['Closing balance (statement)', a.closing == null ? 'not on statement' : { n: money(a.closing) }]);
    rec.push(['Closing balance (computed)', a.computedClosing == null ? '' : { n: money(a.computedClosing) }]);
    rec.push(['Difference', a.difference == null ? '' : { n: money(a.difference), s: 4 }]);
    rec.push(['Rows proven by balance', { n: a.rowsVerified || 0, s: 0 }], ['Result', STATUS_TEXT[a.status] || a.status], ['', '']);
  });
  rec.push(['Produced by ' + (opts.brand || 'BalanceProof') + '. Converted on this device; the statement was not uploaded.', '']);
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="#,##0.00;[Red]\\-#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>';
  const ns = 'http://schemas.openxmlformats.org';
  return zipStore([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="22000" windowHeight="13000"/></bookViews><sheets><sheet name="Transactions" sheetId="1" r:id="rId1"/><sheet name="Reconciliation" sheetId="2" r:id="rId2"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml(rows, [12, 58, 14, 14, 18, 9, 9], true) },
    { name: 'xl/worksheets/sheet2.xml', data: sheetXml(rec, [30, 62], false) },
  ]);
}

// ---------------------------------------------------------------- OFX family
const sg = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[^\x20-\x7e]/g, (c) => ({ 'é': 'e', 'è': 'e', 'ê': 'e', 'à': 'a', 'â': 'a', 'ç': 'c', 'ô': 'o', 'ö': 'o', 'ü': 'u', 'ä': 'a', 'ß': 'ss', 'ñ': 'n', 'í': 'i', 'ó': 'o', 'á': 'a', 'ú': 'u', '£': 'GBP ', '€': 'EUR ' }[c] ?? ' '));
const od = (isoDate) => isoDate.replace(/-/g, '');
function fitid(t, i) { let h = 2166136261; const s = `${t.date}|${t.amount}|${t.description}|${i}`; for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); } return `${od(t.date || '19700101')}${(h >>> 0).toString(16).padStart(8, '0')}${String(i).padStart(4, '0')}`; }

/**
 * flavor: 'ofx' | 'qbo' | 'qfx'. opts: { currency, kind, acctId, acctType, bankId, intuBid, closing }
 * QBO/QFX are OFX 1.02 with Intuit's <INTU.BID>; QuickBooks and Quicken check that id against their bank list.
 */
export function toOFX(txns, opts = {}, flavor = 'ofx') {
  const rows = txns.filter((t) => t.date);
  const dates = rows.map((t) => t.date).sort();
  const start = dates[0] || '1970-01-01', end = dates[dates.length - 1] || '1970-01-01';
  const card = opts.kind === 'card';
  const now = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const bid = opts.intuBid || '3000';
  const trn = rows.map((t, i) => {
    const name = sg(t.description || 'Transaction').slice(0, 32).trim() || 'Transaction';
    const type = /^\d+$/.test(t.ref || '') && t.amount < 0 && /^check\b/i.test(t.description) ? 'CHECK' : t.amount < 0 ? 'DEBIT' : 'CREDIT';
    return `<STMTTRN>\n<TRNTYPE>${type}\n<DTPOSTED>${od(t.date)}120000\n<TRNAMT>${money(t.amount)}\n<FITID>${fitid(t, i)}\n${type === 'CHECK' ? `<CHECKNUM>${sg(t.ref)}\n` : ''}<NAME>${name}\n<MEMO>${sg(t.description).slice(0, 255)}\n</STMTTRN>`;
  }).join('\n');
  const closing = opts.closing ?? rows.reduce((s, t) => s + t.amount, 0);
  const bal = card ? -Math.abs(closing) : closing;
  const head = 'OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:1252\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n';
  const signon = `<SIGNONMSGSRSV1>\n<SONRS>\n<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n<DTSERVER>${now}\n<LANGUAGE>ENG\n${flavor === 'ofx' ? '' : `<FI>\n<ORG>${sg(opts.org || 'Bank')}\n<FID>${bid}\n</FI>\n<INTU.BID>${bid}\n`}</SONRS>\n</SIGNONMSGSRSV1>\n`;
  const list = `<BANKTRANLIST>\n<DTSTART>${od(start)}\n<DTEND>${od(end)}\n${trn}\n</BANKTRANLIST>\n<LEDGERBAL>\n<BALAMT>${money(bal)}\n<DTASOF>${od(end)}\n</LEDGERBAL>\n`;
  const acct = sg(opts.acctId || '0000');
  const body = card
    ? `<CREDITCARDMSGSRSV1>\n<CCSTMTTRNRS>\n<TRNUID>1\n<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n<CCSTMTRS>\n<CURDEF>${opts.currency || 'USD'}\n<CCACCTFROM>\n<ACCTID>${acct}\n</CCACCTFROM>\n${list}</CCSTMTRS>\n</CCSTMTTRNRS>\n</CREDITCARDMSGSRSV1>\n`
    : `<BANKMSGSRSV1>\n<STMTTRNRS>\n<TRNUID>1\n<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n<STMTRS>\n<CURDEF>${opts.currency || 'USD'}\n<BANKACCTFROM>\n<BANKID>${sg(opts.bankId || '000000000')}\n<ACCTID>${acct}\n<ACCTTYPE>${opts.acctType || 'CHECKING'}\n</BANKACCTFROM>\n${list}</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n`;
  return `${head}<OFX>\n${signon}${body}</OFX>\n`;
}

// ---------------------------------------------------------------- QIF
export function toQIF(txns, opts = {}) {
  const ds = opts.dateStyle || 'mdy';
  const out = [opts.kind === 'card' ? '!Type:CCard' : '!Type:Bank'];
  for (const t of txns) {
    if (!t.date) continue;
    out.push(`D${fmtDate(t.date, ds === 'iso' ? 'mdy' : ds)}`, `T${money(t.amount)}`);
    if (/^\d+$/.test(t.ref || '')) out.push(`N${t.ref}`);
    out.push(`P${(t.description || '').replace(/[\r\n^]/g, ' ')}`, '^');
  }
  return out.join('\n') + '\n';
}

export const toJSON = (result) => JSON.stringify({ meta: result.meta, reconciliation: result.reconciliation, transactions: result.transactions.map((t) => ({ ...t, amount: money(t.amount), balance: t.balance == null ? null : money(t.balance) })) }, null, 2);

export const FORMATS = {
  csv: { label: 'CSV', ext: 'csv', mime: 'text/csv;charset=utf-8', pro: false },
  xlsx: { label: 'Excel', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pro: true },
  qbo: { label: 'QuickBooks (QBO)', ext: 'qbo', mime: 'application/vnd.intu.qbo', pro: true },
  ofx: { label: 'OFX', ext: 'ofx', mime: 'application/x-ofx', pro: true },
  qfx: { label: 'Quicken (QFX)', ext: 'qfx', mime: 'application/vnd.intu.qfx', pro: true },
  qif: { label: 'QIF', ext: 'qif', mime: 'application/qif', pro: true },
  json: { label: 'JSON', ext: 'json', mime: 'application/json', pro: true },
};

/** One entry point for the UI. Returns { name, mime, data } where data is a string or Uint8Array. */
export function exportAs(format, txns, result, opts = {}) {
  const f = FORMATS[format];
  const base = (opts.source || 'statement').replace(/\.pdf$/i, '').replace(/[^\w.\- ]+/g, '_');
  const acct = (result.meta.accounts || [])[(txns[0] ? txns[0].account : 1) - 1] || {};
  const o = { kind: result.meta.kind, currency: result.meta.currency, closing: acct.closing, ...opts };
  const data = format === 'csv' ? toCSV(txns, o) : format === 'xlsx' ? toXLSX(txns, result, o) : format === 'qif' ? toQIF(txns, { ...o, dateStyle: opts.dateStyle || result.meta.dateOrder }) : format === 'json' ? toJSON({ ...result, transactions: txns }) : toOFX(txns, o, format);
  return { name: `${base}.${f.ext}`, mime: f.mime, data };
}
