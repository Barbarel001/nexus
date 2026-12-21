// app.js — the converter UI. Everything happens in this tab: no uploads, no network calls.
import { parseStatement } from '../engine/statement.js';
import { recheck } from '../engine/reconcile.js';
import { exportAs, FORMATS, CSV_PRESETS } from '../engine/export.js';
import { pageFromPdfjs } from '../engine/words.js';
import { layoutReport } from '../engine/scramble.js';
import CONFIG from './config.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (c) => (c == null ? '' : `${c < 0 ? '−' : ''}${Math.floor(Math.abs(c) / 100).toLocaleString('en-US')}.${String(Math.abs(c) % 100).padStart(2, '0')}`);
const parseMoney = (s) => {
  let t = String(s).trim().replace(/[−–]/g, '-').replace(/[^\d.,()\-]/g, '');
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-') || t.endsWith('-');
  t = t.replace(/[()\-]/g, '');
  if (/,\d{2}$/.test(t) && !/\.\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/,/g, '');
  if (!/^\d*\.?\d{0,2}$/.test(t) || t === '' || t === '.') return null;
  const [i, d = ''] = t.split('.');
  return (neg ? -1 : 1) * (Number(i || 0) * 100 + Number((d + '00').slice(0, 2)));
};

// ---------------------------------------------------------------- licence + free allowance (kept on this device)
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
const SITE = new URL('../../', import.meta.url);      // site root, wherever the site is hosted
const isPro = () => { if (CONFIG.preview) return true; const l = store.get('bp.license', null); return !!(l && l.status === 'active' && (!l.expires || Date.parse(l.expires) > Date.now())); };
const freeLeft = () => { const day = new Date().toISOString().slice(0, 10); const u = store.get('bp.usage', {}); return Math.max(0, CONFIG.free.statementsPerDay - (u.day === day ? u.ids.length : 0)); };
const useFree = (id) => { const day = new Date().toISOString().slice(0, 10); let u = store.get('bp.usage', {}); if (u.day !== day) u = { day, ids: [] }; if (!u.ids.includes(id)) u.ids.push(id); store.set('bp.usage', u); };
const freeUsed = (id) => { const u = store.get('bp.usage', {}); return u.day === new Date().toISOString().slice(0, 10) && u.ids.includes(id); };

// ---------------------------------------------------------------- PDF reading (pdf.js is loaded on first use)
let pdfjsReady = null;
function loadPdfjs() {
  if (!pdfjsReady) pdfjsReady = import('../vendor/pdfjs/pdf.min.js').then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
    return { lib, worker: new lib.PDFWorker({ name: 'balanceproof' }) };   // one worker, shared by every statement
  });
  pdfjsReady.catch(() => { pdfjsReady = null; });
  return pdfjsReady;
}
async function readPdf(bytes, password) {
  const { lib, worker } = await loadPdfjs();
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  const task = lib.getDocument({ data: bytes, password, worker, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, ...(CONFIG.preview ? {} : { standardFontDataUrl: base + 'standard_fonts/', cMapUrl: base + 'cmaps/', cMapPacked: true }), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      pages.push(pageFromPdfjs(page.getViewport({ scale: 1 }), await page.getTextContent()));
    }
    return pages;
  } finally { if (typeof task.destroy === 'function') task.destroy().catch(() => {}); }
}

// ---------------------------------------------------------------- state
const state = { docs: [], seq: 0 };
const root = $('#bp-app');
const fileKey = (f) => `${f.name}|${f.size}`;

async function addFiles(files) {
  for (const file of files) {
    if (/\.json$/i.test(file.name)) {        // a scrambled copy saved by "report this statement": shows what its sender saw
      let rep = null;
      try { rep = JSON.parse(await file.text()); } catch { rep = null; }
      if (!rep || rep.format !== 'balanceproof-layout' || !Array.isArray(rep.pages)) { toast(`${file.name} is not a PDF`); continue; }
      const o = rep.options || {};
      const doc = { id: ++state.seq, key: fileKey(file), name: file.name, size: file.size, status: 'reading', opts: { dateOrder: o.dateOrder || 'auto', kind: o.kind || 'auto' }, filter: 'all', account: 0, pages: rep.pages, scrambled: true };
      state.docs.push(doc);
      try { parseDoc(doc); } catch (e) { doc.status = 'error'; doc.error = 'This report could not be read.'; console.error(e); }
      render(); continue;
    }
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast(`${file.name} is not a PDF`); continue; }
    const doc = { id: ++state.seq, key: fileKey(file), name: file.name, size: file.size, status: 'reading', opts: { dateOrder: 'auto', kind: 'auto' }, filter: 'all', account: 0 };
    state.docs.push(doc); render();
    try {
      doc.bytes = new Uint8Array(await file.arrayBuffer());
      await openDoc(doc);
    } catch (e) { doc.status = 'error'; doc.error = 'This file could not be read as a PDF.'; console.error(e); }
    render();
  }
}
async function openDoc(doc, password) {
  try {
    doc.pages = await readPdf(doc.bytes.slice(), password);
    doc.bytes = null;                       // the PDF itself is no longer needed
    parseDoc(doc);
  } catch (e) {
    if (e && e.name === 'PasswordException') { doc.status = 'password'; doc.badPassword = password !== undefined; return; }
    throw e;
  }
}
function parseDoc(doc) {
  doc.result = parseStatement(doc.pages, doc.opts);
  doc.status = 'done';
  if (doc.account > doc.result.meta.accounts.length) doc.account = 0;
}
async function loadSample(file) {
  try {
    const res = await fetch(new URL(file, SITE));
    if (!res.ok) throw new Error(res.status);
    if (/\.json$/.test(file)) {              // text already extracted from a sample PDF
      const s = await res.json();
      const doc = { id: ++state.seq, key: `sample|${file}`, name: s.name, size: 0, status: 'reading', opts: { dateOrder: 'auto', kind: 'auto' }, filter: 'all', account: 0, pages: s.pages, sample: true };
      state.docs.push(doc); parseDoc(doc); render();
    } else {
      await addFiles([new File([await res.blob()], file.split('/').pop(), { type: 'application/pdf' })]);
    }
  } catch (e) { console.error(e); toast('The sample could not be loaded.'); }
}
const rowsOf = (doc) => doc.result.transactions.filter((t) => !doc.account || t.account === doc.account);
const reverify = (doc) => { doc.result.reconciliation = recheck(doc.result.transactions, doc.result.meta); };

// ---------------------------------------------------------------- rendering
const STATUS = {
  reconciled: ['ok', 'Reconciled to the penny'],
  chain: ['ok', 'Verified against the running balance'],
  mismatch: ['bad', 'Does not reconcile'],
  unverifiable: ['na', 'Nothing to check against'],
};

function proof(doc, a, i) {
  const [cls, label] = STATUS[a.status];
  const card = doc.result.meta.kind === 'card';
  const ed = (field, v) => `<button class="bp-edit" data-act="bal" data-doc="${doc.id}" data-acct="${i}" data-field="${field}" title="Click to correct">${v == null ? 'add' : fmt(v)}</button>`;
  let eq = '';
  if (a.opening != null || a.closing != null) {
    eq = `<div class="bp-eq"><span><i>${card ? 'Previous balance' : 'Opening'}</i>${ed('opening', a.openingDerived ? null : a.opening)}</span><b>${card ? '−' : '+'}</b><span><i>${card ? 'Payments & credits' : 'Money in'}</i>${fmt(a.moneyIn)}</span><b>${card ? '+' : '−'}</b><span><i>${card ? 'Charges' : 'Money out'}</i>${fmt(a.moneyOut)}</span><b>=</b><span><i>Computed</i>${a.openingDerived ? '' : fmt(a.computedClosing)}</span><b class="${cls}">${a.difference === 0 ? '=' : a.difference == null ? '?' : '≠'}</b><span><i>${card ? 'New balance' : 'Closing'} on statement</i>${ed('closing', a.closingDerived ? null : a.closing)}</span></div>`;
  } else {
    eq = `<div class="bp-eq"><span><i>Opening</i>${ed('opening', null)}</span><b>+</b><span><i>Money in</i>${fmt(a.moneyIn)}</span><b>−</b><span><i>Money out</i>${fmt(a.moneyOut)}</span><b>=</b><span><i>Closing on statement</i>${ed('closing', null)}</span></div>`;
  }
  let note = '';
  if (a.status === 'reconciled') note = `All ${a.rows} transactions add up exactly to the closing balance printed on the statement.`;
  else if (a.status === 'chain') note = `${a.rowsVerified} of ${a.rows} rows were proven against the running balance printed beside them.${a.opening == null || a.openingDerived ? ' Type the opening and closing balance from the statement for a full proof.' : ''}`;
  else if (a.status === 'mismatch') note = `${a.difference ? `Off by ${fmt(Math.abs(a.difference))}. ` : ''}${a.rowsFailed ? `${a.rowsFailed} row(s) disagree with the balance printed beside them. ` : ''}Look for a missing row, a wrong sign or a misread amount: fix it in the table and the check re-runs.`;
  else note = 'This statement prints no balances the rows can be checked against. Enter the opening and closing balance to prove the total, or review the rows by eye.';
  const title = doc.result.meta.accounts.length > 1 ? `Account ${i + 1}: ` : '';
  return `<div class="bp-proof ${cls}"><div class="bp-stamp ${cls}">${cls === 'ok' ? '✓' : cls === 'bad' ? '✗' : '?'} ${title}${label}</div>${eq}<p>${note}</p></div>`;
}

function docCard(doc) {
  const head = `<header><h3>${esc(doc.name)}${doc.sample ? ' <span class="bp-tag">sample data, not a real account</span>' : doc.scrambled ? ' <span class="bp-tag">scrambled copy from a report</span>' : ''}</h3><button class="bp-x" data-act="remove" data-doc="${doc.id}" aria-label="Remove ${esc(doc.name)}">×</button></header>`;
  if (doc.status === 'reading') return `<article class="bp-doc">${head}<p class="bp-busy">Reading on your device…</p></article>`;
  if (doc.status === 'error') return `<article class="bp-doc">${head}<p class="bp-warn">${esc(doc.error)}</p></article>`;
  if (doc.status === 'password') return `<article class="bp-doc">${head}<form class="bp-pass" data-act="password" data-doc="${doc.id}"><label>This PDF is password-protected. ${doc.badPassword ? '<b>That password did not work.</b> ' : ''}Enter its password. It is used here, in your browser, and never sent anywhere.<input type="password" name="pw" autocomplete="off" required></label><button class="bp-btn">Open</button></form></article>`;
  const r = doc.result, m = r.meta, rows = rowsOf(doc);
  const shown = doc.filter === 'flag' ? rows.filter((t) => t.verified !== true) : rows;
  const warn = r.warnings.map((w) => `<p class="bp-warn">${esc(w.msg)}</p>`).join('');
  if (!r.transactions.length) return `<article class="bp-doc">${head}${warn}<p>${m.pages} page(s) read. ${r.warnings.some((w) => w.code === 'no-text') ? 'Scanned statements need OCR, which this version does not include.' : `If this is a statement, its layout is one we do not read yet. <button class="bp-link" data-act="report" data-doc="${doc.id}">Save a scrambled copy to report it</button>`} ${CONFIG.supportEmail ? `Tell us which bank at <a href="mailto:${esc(CONFIG.supportEmail)}">${esc(CONFIG.supportEmail)}</a> (do not send the statement itself).` : ''}</p></article>`;
  const accts = m.accounts.length > 1 ? `<label>Account <select data-act="account" data-doc="${doc.id}"><option value="0">All ${m.accounts.length}</option>${m.accounts.map((_, i) => `<option value="${i + 1}" ${doc.account === i + 1 ? 'selected' : ''}>Account ${i + 1}</option>`).join('')}</select></label>` : '';
  const sel = (name, cur, opts) => `<select data-act="opt" data-doc="${doc.id}" data-opt="${name}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const controls = `<div class="bp-controls">${accts}<label>Dates ${sel('dateOrder', doc.opts.dateOrder, [['auto', `Auto (${m.dateOrder === 'dmy' ? 'day/month' : 'month/day'})`], ['mdy', 'Month/day'], ['dmy', 'Day/month']])}</label><label>Type ${sel('kind', doc.opts.kind, [['auto', `Auto (${m.kind === 'card' ? 'credit card' : 'bank account'})`], ['bank', 'Bank account'], ['card', 'Credit card']])}</label><button class="bp-link" data-act="flipall" data-doc="${doc.id}" title="Swap money in and money out for every row">Flip all signs</button><label class="bp-check"><input type="checkbox" data-act="filter" data-doc="${doc.id}" ${doc.filter === 'flag' ? 'checked' : ''}> Only unproven rows</label></div>`;
  const body = shown.map((t) => `<tr data-id="${t.id}" class="${t.verified === false ? 'bad' : ''}"><td class="st ${t.verified === true ? 'ok' : t.verified === false ? 'bad' : 'na'}" title="${t.verified === true ? 'Proven by the statement balance' : t.verified === false ? 'Disagrees with the statement balance' : 'No balance to check this row against'}">${t.verified === true ? '✓' : t.verified === false ? '!' : '·'}</td><td class="dt" data-f="date">${esc(t.date || '—')}</td><td class="ds" data-f="description">${esc(t.description)}</td><td class="am ${t.amount < 0 ? 'neg' : 'pos'}" data-f="amount">${fmt(t.amount)}</td><td class="bl">${t.balance == null ? '' : fmt(t.balance)}</td><td class="rf">${esc(t.ref || '')}</td><td class="ac"><button data-act="flip" title="Flip sign">±</button><button data-act="del" title="Delete row">×</button></td></tr>`).join('');
  const table = `<div class="bp-tablewrap"><table class="bp-table"><thead><tr><th></th><th>Date</th><th>Description</th><th class="r">Amount</th><th class="r">Balance</th><th>Ref</th><th></th></tr></thead><tbody data-doc="${doc.id}">${body}</tbody></table></div><p class="bp-hint">Click a date, description or amount to correct it. <button class="bp-link" data-act="addrow" data-doc="${doc.id}">Add a row</button> · <button class="bp-link" data-act="report" data-doc="${doc.id}">Came out wrong? Report it without sharing the statement</button></p>`;
  const pro = isPro(), left = freeLeft(), used = freeUsed(doc.key);
  const btn = (f) => { const locked = FORMATS[f].pro && !pro; return `<button class="bp-btn ${f === 'csv' ? 'primary' : ''} ${locked ? 'locked' : ''}" data-act="export" data-doc="${doc.id}" data-format="${f}">${locked ? '<span aria-hidden="true">🔒</span> ' : ''}${FORMATS[f].label}</button>`; };
  const presets = `<select data-act="preset" data-doc="${doc.id}" aria-label="CSV layout">${Object.entries(CSV_PRESETS).map(([k, v]) => `<option value="${k}" ${doc.preset === k ? 'selected' : ''}>${v.label}${k !== 'standard' && !pro ? ' (Pro)' : ''}</option>`).join('')}</select>`;
  const quota = pro ? '<span class="bp-pro">Pro: unlimited</span>' : `<span class="bp-quota">${used ? 'Free export used for this statement: download again any time today.' : left ? `${left} free CSV export${left === 1 ? '' : 's'} left today.` : 'Free exports used for today.'} <button class="bp-link" data-act="upgrade">Unlock everything</button></span>`;
  const exports = `<div class="bp-export"><div class="bp-export-row">${btn('csv')}${presets}${['xlsx', 'qbo', 'ofx', 'qfx', 'qif', 'json'].map(btn).join('')}</div>${quota}</div>`;
  const accList = m.accounts.map((a, i) => (!doc.account || doc.account === i + 1 ? proof(doc, a, i) : '')).join('');
  const sub = `<p class="bp-sub">${rows.length} transaction${rows.length === 1 ? '' : 's'} · ${m.pages} page${m.pages === 1 ? '' : 's'}${m.periodStart && m.periodEnd ? ` · ${m.periodStart} to ${m.periodEnd}` : ''} · ${esc(m.currency)}</p>`;
  return `<article class="bp-doc">${head}${sub}${accList}${warn}${controls}${table}${exports}</article>`;
}

function render() {
  const done = state.docs.filter((d) => d.status === 'done' && d.result.transactions.length);
  const combine = done.length > 1 ? `<div class="bp-combine"><b>${done.length} statements</b> · ${done.reduce((n, d) => n + d.result.transactions.length, 0)} transactions <button class="bp-btn ${isPro() ? '' : 'locked'}" data-act="combine" data-format="csv">${isPro() ? '' : '🔒 '}Combine into one CSV</button><button class="bp-btn ${isPro() ? '' : 'locked'}" data-act="combine" data-format="xlsx">${isPro() ? '' : '🔒 '}Combine into one Excel file</button></div>` : '';
  $('#bp-docs', root).innerHTML = combine + state.docs.map(docCard).join('');
  root.classList.toggle('has-docs', state.docs.length > 0);
}

function mount() {
  const samples = (CONFIG.samples || []).map((s) => `<button class="bp-link" data-act="sample" data-file="${esc(s.file)}">${esc(s.label)}</button>`).join(' · ');
  root.innerHTML = `
    <label class="bp-drop" id="bp-drop">
      <input type="file" id="bp-file" accept="application/pdf,.pdf" multiple>
      <span class="bp-drop-icon" aria-hidden="true">⇪</span>
      <strong>Drop bank statement PDFs here</strong>
      <span>or click to choose files. They are read by this page, on your device.</span>
      <span class="bp-nolog"><b>0 bytes uploaded.</b> Turn off your Wi-Fi after the page loads and it still works.</span>
    </label>
    ${CONFIG.preview ? '<p class="note">Preview build: Pro features are unlocked so you can try every export.</p>' : ''}
    ${samples ? `<p class="bp-samples">No statement to hand? Try a sample: ${samples}</p>` : ''}
    <div id="bp-docs" aria-live="polite"></div>
    <div id="bp-toast" role="status"></div>
    <dialog id="bp-modal"></dialog>`;
  const drop = $('#bp-drop', root), input = $('#bp-file', root);
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('submit', onSubmit);
  window.addEventListener('storage', render);
  render();
  if (CONFIG.autoSample) loadSample(CONFIG.autoSample);
  // Fetch the PDF reader once the page is idle, so a statement still converts if the connection is switched off afterwards.
  if (!(navigator.connection && navigator.connection.saveData)) (window.requestIdleCallback || ((f) => setTimeout(f, 1200)))(() => { loadPdfjs().catch(() => {}); });
}

function toast(msg) { const t = $('#bp-toast', root); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 4200); }

function upgrade(reason) {
  const m = $('#bp-modal', root), c = CONFIG;
  const buy = c.checkoutUrl ? `<a class="bp-btn primary" href="${esc(c.checkoutUrl)}" target="_blank" rel="noopener">Get ${esc(c.brand)} Pro: ${esc(c.price.pro)}</a>` : '<p class="bp-warn">Checkout is not switched on yet.</p>';
  m.innerHTML = `<form method="dialog"><button class="bp-x" aria-label="Close">×</button></form><h3>${esc(reason || `Unlock ${c.brand} Pro`)}</h3><ul class="bp-feat"><li><b>Unlimited statements</b>, any length, batch-combined into one file</li><li><b>QuickBooks (QBO), OFX, Quicken (QFX), QIF</b> and <b>Excel</b> with a reconciliation sheet</li><li>CSV layouts for <b>QuickBooks Online, Xero and YNAB</b></li><li>${esc(c.price.terms)}</li></ul><div class="bp-modal-actions">${buy}<a class="bp-link" href="${esc(new URL('activate/', SITE).href)}">I have a licence key</a><a class="bp-link" href="${esc(new URL('pricing/', SITE).href)}">Plans for teams</a></div><p class="bp-fine">Free stays free: full preview, the balance proof, and ${c.free.statementsPerDay} CSV exports a day.</p>`;
  m.showModal();
}

// "Report it": a copy of the layout with names, numbers and descriptions scrambled. It is saved to the device, never sent.
function reportDialog(doc) {
  doc.report = layoutReport(doc.pages, doc.opts);
  if (!doc.report) return toast('There is no text in this PDF to report.');
  const m = $('#bp-modal', root), mail = CONFIG.supportEmail;
  m.innerHTML = `<form method="dialog"><button class="bp-x" aria-label="Close">×</button></form><h3>Report a statement that came out wrong</h3>
    <p>This saves a scrambled copy of the statement's layout to your device. Nothing is sent anywhere.</p>
    <ul class="bp-feat"><li><b>Scrambled:</b> names, addresses, account numbers, references and descriptions. Every letter and digit in them is replaced at random.</li><li><b>Kept as printed:</b> amounts and dates. The problem cannot be found without them.</li><li>It is a plain text file. Open it to see exactly what it contains before you send it to anyone.</li></ul>
    ${doc.report.faithful ? '' : '<p class="bp-warn">The scrambled copy does not reproduce this result exactly, so it may not show the problem.</p>'}
    <div class="bp-modal-actions"><button class="bp-btn primary" data-act="report-save" data-doc="${doc.id}">Save the scrambled copy</button>${mail ? `<span>Then attach it to an email to <a href="mailto:${esc(mail)}">${esc(mail)}</a>.</span>` : ''}</div>`;
  m.showModal();
}
function reportSave(doc) {
  if (!doc || !doc.report) return;
  download({ name: `${doc.name.replace(/\.(pdf|json)$/i, '')}.layout.json`, mime: 'application/json', data: JSON.stringify(doc.report) });
  $('#bp-modal', root).close();
  toast('Saved. Names, numbers and descriptions are scrambled; amounts and dates are kept.');
}

// Inside a Claude artifact preview the frame refuses browser downloads, so files are saved through the host.
const inFrame = !!(window.claude && typeof window.claude.use === 'function');
let hostDownloads;                       // undefined: not answered yet, null: not available
if (inFrame) window.claude.use('downloads').then((d) => { hostDownloads = d; }, () => { hostDownloads = null; });

async function download(file) {
  if (inFrame) {
    if (!hostDownloads) return toast(hostDownloads === null ? 'Saving files is not available in this preview.' : 'The preview is still getting ready. Try again in a moment.');
    const data = typeof file.data === 'string' ? file.data : new Blob([file.data], { type: file.mime });
    const failed = (e) => { if (!(e && e.code === 'declined')) toast('The file could not be saved from this preview.'); };
    try { await hostDownloads.save({ filename: file.name, data }); } catch (e) {
      if (!(e && e.code === 'rejected_extension')) return failed(e);
      // The preview host only saves common file types. QBO, OFX, QFX and QIF are text, so they are offered as .txt.
      try { await hostDownloads.save({ filename: `${file.name}.txt`, data }); toast(`Saved as ${file.name}.txt. Remove ".txt" from the name to import it. The hosted site downloads it normally.`); } catch (e2) { failed(e2); }
    }
    return;
  }
  const blob = new Blob([file.data], { type: file.mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function doExport(doc, format) {
  const pro = isPro(), preset = doc.preset || 'standard';
  if (FORMATS[format].pro && !pro) return upgrade(`${FORMATS[format].label} export is part of Pro`);
  if (format === 'csv' && preset !== 'standard' && !pro) return upgrade(`The ${CSV_PRESETS[preset].label} layout is part of Pro`);
  if (!pro && !freeUsed(doc.key)) { if (!freeLeft()) return upgrade(`You have used today's ${CONFIG.free.statementsPerDay} free exports`); useFree(doc.key); }
  const rows = rowsOf(doc);
  if (rows.some((t) => !t.date)) toast('Some rows have no date: they are exported with an empty date.');
  download(exportAs(format, rows, doc.result, { source: doc.name, preset, brand: CONFIG.brand }));
  render();
}

function combine(format) {
  if (!isPro()) return upgrade('Combining statements is part of Pro');
  const done = state.docs.filter((d) => d.status === 'done' && d.result.transactions.length);
  const all = [], accounts = [];
  for (const d of done) { const base = accounts.length; accounts.push(...d.result.meta.accounts); for (const t of d.result.transactions) all.push({ ...t, account: base + t.account }); }
  all.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  download(exportAs(format, all, { ...done[0].result, meta: { ...done[0].result.meta, accounts } }, { source: 'combined-statements', brand: CONFIG.brand }));
}

function editCell(td, doc) {
  if (td.querySelector('input')) return;
  const t = doc.result.transactions.find((x) => x.id === +td.parentElement.dataset.id), f = td.dataset.f;
  const input = document.createElement('input');
  input.type = f === 'date' ? 'date' : 'text';
  input.value = f === 'amount' ? (t.amount / 100).toFixed(2) : t[f] || '';
  td.textContent = ''; td.appendChild(input); input.focus(); if (input.select && f !== 'date') input.select();
  let finished = false;
  const done = (commit) => {
    if (finished) return; finished = true;
    if (commit) {
      if (f === 'amount') { const v = parseMoney(input.value); if (v === null) toast('That is not an amount.'); else t.amount = v; }
      else if (f === 'date') { if (/^\d{4}-\d{2}-\d{2}$/.test(input.value)) t.date = input.value; }
      else t.description = input.value.trim();
      t.edited = true; reverify(doc);
    }
    render();
  };
  input.addEventListener('blur', () => done(true));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } else if (e.key === 'Escape') done(false); });
}

function editBalance(btn, doc) {
  const a = doc.result.meta.accounts[+btn.dataset.acct], field = btn.dataset.field;
  const input = document.createElement('input');
  input.type = 'text'; input.inputMode = 'decimal';
  input.setAttribute('aria-label', `${field === 'opening' ? 'Opening' : 'Closing'} balance as printed on the statement`);
  input.value = a[field] == null || a[`${field}Derived`] ? '' : (a[field] / 100).toFixed(2);
  btn.replaceWith(input); input.focus(); input.select();
  let finished = false;
  const done = (commit) => {
    if (finished) return; finished = true;
    if (commit) {
      if (input.value.trim() === '') a[field] = null;
      else { const c = parseMoney(input.value); if (c === null) toast('That is not an amount.'); else a[field] = c; }
      a[`${field}Derived`] = false;
      reverify(doc);
    }
    render();
  };
  input.addEventListener('blur', () => done(true));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } else if (e.key === 'Escape') done(false); });
}

function onClick(e) {
  const el = e.target.closest('[data-act]');
  const td = e.target.closest('td[data-f]');
  if (td && !el) { const doc = state.docs.find((d) => d.id === +td.closest('tbody').dataset.doc); return editCell(td, doc); }
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'FORM') return;
  const act = el.dataset.act, doc = state.docs.find((d) => d.id === +(el.dataset.doc || (el.closest('tbody') || {}).dataset?.doc));
  if (act === 'remove') { state.docs = state.docs.filter((d) => d !== doc); render(); }
  else if (act === 'export') doExport(doc, el.dataset.format);
  else if (act === 'combine') combine(el.dataset.format);
  else if (act === 'upgrade') upgrade();
  else if (act === 'report') reportDialog(doc);
  else if (act === 'report-save') reportSave(doc);
  else if (act === 'bal') editBalance(el, doc);
  else if (act === 'sample') loadSample(el.dataset.file);
  else if (act === 'flipall') { for (const t of rowsOf(doc)) t.amount = -t.amount; reverify(doc); render(); }
  else if (act === 'addrow') { const ts = doc.result.transactions; const last = ts[ts.length - 1]; ts.push({ id: Math.max(0, ...ts.map((t) => t.id)) + 1, account: doc.account || (last ? last.account : 1), date: last ? last.date : null, description: 'New row', amount: 0, balance: null, ref: '', page: 0, verified: null, flags: [], edited: true }); reverify(doc); render(); }
  else if (act === 'flip' || act === 'del') {
    const id = +el.closest('tr').dataset.id, ts = doc.result.transactions, i = ts.findIndex((t) => t.id === id);
    if (act === 'flip') ts[i].amount = -ts[i].amount; else ts.splice(i, 1);
    reverify(doc); render();
  }
}
function onChange(e) {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const doc = state.docs.find((d) => d.id === +el.dataset.doc); if (!doc) return;
  const act = el.dataset.act;
  if (act === 'opt') { doc.opts[el.dataset.opt] = el.value; parseDoc(doc); }
  else if (act === 'account') doc.account = +el.value;
  else if (act === 'filter') doc.filter = el.checked ? 'flag' : 'all';
  else if (act === 'preset') doc.preset = el.value;
  else return;        // anything else (the password box, for one) must not redraw the card: that would wipe what was typed
  render();
}
async function onSubmit(e) {
  const form = e.target.closest('form[data-act="password"]'); if (!form) return;
  e.preventDefault();
  const doc = state.docs.find((d) => d.id === +form.dataset.doc), password = String(new FormData(form).get('pw') || '');
  doc.status = 'reading'; render();
  try { await openDoc(doc, password); } catch (err) { doc.status = 'error'; doc.error = 'This file could not be read as a PDF.'; console.error(err); }
  render();
}

if (root) mount();
