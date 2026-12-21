// activate.js — licence activation. With Polar or Gumroad this is the only script on the site that contacts another
// service, and the only thing it sends is the licence key. The converter pages cannot make these requests at all:
// their Content-Security-Policy limits them to their own origin. With the "key" provider (a plain checkout link that
// sends the buyer back here) the key is checked on this device and this page contacts nobody either.
import CONFIG from './config.js';
import { hashKey, pretty } from './key.js';

const KEY = 'bp.license';
const $ = (id) => document.getElementById(id);
const form = $('bp-activate'), input = $('bp-key'), out = $('bp-activate-result'), off = $('bp-deactivate');
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const lic = CONFIG.license || {};
const local = lic.provider === 'key';
const configured = local ? !!(lic.keyHashes && lic.keyHashes.length) : lic.provider === 'gumroad' ? !!lic.gumroadProductId : !!lic.polarOrganizationId;
const keep = (key) => ` Your key is ${key}. Keep it: you enter it once in each other browser you use.`;

function show(msg, ok) { out.textContent = msg; out.className = ok ? 'result-ok' : 'result-bad'; }
function refresh() {
  const l = read(), active = !!(l && l.status === 'active' && (!l.expires || Date.parse(l.expires) > Date.now()));
  off.hidden = !active;
  if (active && !out.textContent) show(`Pro is active in this browser${l.expires ? ` until ${l.expires.slice(0, 10)}` : ''}.${local && l.key ? keep(l.key) : ''}`, true);
}

// "key" provider: the site holds the SHA-256 of each valid key. Nothing is sent anywhere.
async function checkLocal(key) {
  return lic.keyHashes.includes(await hashKey(key)) ? { ok: true, expires: null } : { ok: false, why: 'That key was not recognised. Check it against the key you saved when you bought.' };
}

// Polar: POST /v1/customer-portal/license-keys/validate needs no token and is callable from a browser.
async function checkPolar(key) {
  const res = await fetch(`${lic.polarApi || 'https://api.polar.sh'}/v1/customer-portal/license-keys/validate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, organization_id: lic.polarOrganizationId }),
  });
  if (res.status === 404 || res.status === 422) return { ok: false, why: 'That key was not recognised. Check it against your purchase email.' };
  if (!res.ok) throw new Error(`licence service answered ${res.status}`);
  const d = await res.json();
  if (d.status !== 'granted') return { ok: false, why: 'That licence is no longer active.' };
  if (d.expires_at && Date.parse(d.expires_at) < Date.now()) return { ok: false, why: 'That licence has expired.' };
  return { ok: true, expires: d.expires_at || null };
}

// Gumroad: POST /v2/licenses/verify with the product id and the key.
async function checkGumroad(key) {
  const res = await fetch('https://api.gumroad.com/v2/licenses/verify', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ product_id: lic.gumroadProductId, license_key: key, increment_uses_count: 'false' }),
  });
  const d = await res.json().catch(() => null);
  if (!d || !d.success) {
    if (res.status === 404 || (d && d.success === false)) return { ok: false, why: 'That key was not recognised. Check it against your purchase email.' };
    throw new Error(`licence service answered ${res.status}`);
  }
  const p = d.purchase || {};
  if (p.refunded || p.chargebacked || p.disputed) return { ok: false, why: 'That purchase was refunded, so its licence is no longer active.' };
  return { ok: true, expires: null };
}

async function activate(key) {
  show('Checking…', true);
  form.querySelector('button').disabled = true;
  try {
    const r = await (local ? checkLocal(key) : lic.provider === 'gumroad' ? checkGumroad(key) : checkPolar(key));
    if (!r.ok) return show(r.why, false);
    if (local) key = pretty(key);
    localStorage.setItem(KEY, JSON.stringify({ status: 'active', provider: lic.provider || 'polar', key, expires: r.expires, checked: new Date().toISOString() }));
    out.textContent = '';
    show(`Licence activated. Pro is unlocked in this browser.${local ? keep(key) : ' You can go back to the converter.'}`, true);
    off.hidden = false;
  } catch (e) {
    console.error(e);
    show(local ? 'The key could not be checked in this browser. Open this page over https in a current browser and try again.' : 'The licence service could not be reached. Check your connection and try again.', false);
  } finally { form.querySelector('button').disabled = false; }
}

if (form) {
  if (!configured) {
    show(`Licence activation is not switched on yet.${CONFIG.supportEmail ? ` If you have bought a licence, write to ${CONFIG.supportEmail}.` : ''}`, false);
    input.disabled = true; form.querySelector('button').disabled = true;
  } else {
    // A key may arrive as ?key=… (or #key=…) from a purchase link. Take it out of the address bar straight away.
    // With the "key" provider that link is where the checkout sends a buyer, so the key is checked at once.
    const q = new URLSearchParams(location.search).get('key') || new URLSearchParams(location.hash.slice(1)).get('key');
    if (q) { input.value = q.trim(); history.replaceState(null, '', location.pathname); }
    form.addEventListener('submit', (e) => { e.preventDefault(); const k = input.value.trim(); if (k) activate(k); });
    if (q && local) activate(q.trim());
  }
  off.addEventListener('click', () => { localStorage.removeItem(KEY); out.textContent = ''; show('The licence was removed from this browser.', true); off.hidden = true; });
  refresh();
}
