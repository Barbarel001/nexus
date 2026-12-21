// tokens.js — recognise money amounts and dates in words.
// All money is integer minor units ("cents") to keep arithmetic exact.

const CUR_RE = /(?:US|CA|AU|NZ|HK|SG|[ACSR])?\$|[£€¥₹₱₩₪₺₦]|Rs\.?|^R(?=\d)|^(?:INR|USD|EUR|GBP|CAD|AUD|NZD|CHF|SGD|HKD|ZAR|AED|JPY|CNY|MXN|BRL|SEK|NOK|DKK|PLN|MYR|PHP|IDR|THB|SAR)(?=[-+(]?\d)|(?<=\d)(?:INR|USD|EUR|GBP|CAD|AUD|NZD|CHF|SGD|HKD|ZAR|AED)$/g;
export const CUR_WORD = /^(?:(?:US|CA|AU|NZ|HK|SG|[ACSR])?\$|[£€¥₹₱₩₪₺₦]|Rs\.?|INR|USD|EUR|GBP|CAD|AUD|NZD|CHF|SGD|HKD|ZAR)$/;

const DOT_STYLE = /^(?:\d{1,3}(?:[,'’]\d{2,3})+|\d*)\.\d{2}$/;      // 1,234.56  12,34,567.89  1'234.56  .50
const COMMA_STYLE = /^(?:\d{1,3}(?:[.'’\u00a0\u202f ]\d{3})+|\d+),\d{2}$/; // 1.234,56  1 234,56
const INT_STYLE = /^(?:\d{1,3}(?:[,.]\d{3})+|\d+)$/;               // 1,234 (zero-decimal currencies)

/**
 * Parse a single word as a money amount.
 * style: 'dot' | 'comma' | 'int'
 * returns { cents, sign: -1|0|1, marker, raw } or null. sign 0 = no explicit sign.
 */
export function parseAmount(str, style = 'dot') {
  let s = str.trim();
  if (s.length < 3 && style !== 'int') return null;
  if (!/\d/.test(s)) return null;
  let sign = 0, marker = null;
  s = s.replace(/(?<=\d)\*+$/, '');            // a footnote mark after the figure
  s = s.replace(CUR_RE, '');
  const m = /^(.*?)(CR|DR|Cr|Dr|cr|dr)$/.exec(s);
  if (m && /\d[-+)]?$/.test(m[1])) { marker = m[2].toUpperCase(); s = m[1]; }
  if (/^\(.*\)$/.test(s)) { sign = -1; marker = marker || 'paren'; s = s.slice(1, -1); }
  if (/^[-−–]/.test(s)) { sign = -1; s = s.slice(1); }
  else if (/^\+/.test(s)) { sign = 1; s = s.slice(1); }
  if (/[-−–]$/.test(s)) { sign = -1; s = s.slice(0, -1); }
  else if (/\+$/.test(s)) { sign = 1; s = s.slice(0, -1); }
  s = s.replace(CUR_RE, '');
  let cents;
  if (style === 'dot' && DOT_STYLE.test(s)) {
    const [i, d] = s.split('.');
    cents = Number((i || '0').replace(/[,'’]/g, '')) * 100 + Number(d);
  } else if (style === 'comma' && COMMA_STYLE.test(s)) {
    const [i, d] = s.split(',');
    cents = Number(i.replace(/[.'’\u00a0\u202f ]/g, '')) * 100 + Number(d);
  } else if (style === 'int' && INT_STYLE.test(s)) {
    cents = Number(s.replace(/[,.]/g, '')) * 100;
  } else return null;
  if (!Number.isFinite(cents)) return null;
  return { cents, sign, marker, raw: str };
}

/** Decide the document's number style by majority vote over all words. */
export function detectNumberStyle(lines) {
  let dot = 0, comma = 0;
  for (const ln of lines) for (const w of ln.words) {
    const s = w.str.replace(CUR_RE, '').replace(/^[-+(−–]+|[-+)−–]+$|(?:CR|DR)$/gi, '');
    if (/^(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}$/.test(s)) dot++;
    else if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(s)) comma++;
  }
  return comma > dot ? 'comma' : 'dot';
}

// ---------------------------------------------------------------- dates

const MONTHS = {};
const addMonths = (names) => names.forEach((list, i) => list.split(' ').forEach((n) => { MONTHS[n] = i + 1; }));
addMonths([
  'jan january ene enero janv janvier januar jänner gen gennaio janeiro januari',
  'feb february febrero fev févr fevr février februar febbraio fevereiro februari',
  'mar march marzo mars mär mrz märz março mrt maart',
  'apr april abr abril avr avril aprile',
  'may mayo mai mei mag maggio maio',
  'jun june junio juin juni giu giugno junho',
  'jul july julio juil juillet juli lug luglio julho',
  'aug august ago agosto août aout augustus',
  'sep sept september septiembre septembre set settembre setembro',
  'oct october octubre octobre okt oktober ott ottobre out outubro',
  'nov november noviembre novembre novembro',
  'dec december dic diciembre déc decembre décembre dez dezember dicembre dezembro',
]);
export const monthOf = (s) => MONTHS[s.toLowerCase().replace(/[.,]+$/, '')] || 0;

const fullYear = (y) => (y >= 100 ? y : y <= 79 ? 2000 + y : 1900 + y);
const okDM = (d, m) => d >= 1 && d <= 31 && m >= 1 && m <= 12;

/**
 * Try to read a date starting at words[i].
 * ctx: { style, dMonYear2: bool }
 * returns { len, kind, y?, m?, d?, a?, b? } — numeric dates keep (a,b) unresolved (D/M vs M/D).
 */
export function matchDate(words, i, ctx = {}) {
  const w0 = words[i]; if (!w0) return null;
  const s0 = w0.str.replace(/^[(*]+|[,;:)*]+$/g, '');
  let m;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s0))) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (y >= 1990 && y <= 2099 && okDM(d, mo)) return { len: 1, kind: 'ymd', y, m: mo, d };
  }
  if ((m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(s0))) {
    const a = +m[1], b = +m[3], y = fullYear(+m[4]);
    if ((okDM(a, b) || okDM(b, a)) && y >= 1990 && y <= 2099) return { len: 1, kind: 'num', a, b, y };
  }
  if ((m = /^(\d{1,2})([/-])(\d{1,2})$/.exec(s0))) {
    const a = +m[1], b = +m[3];
    if (okDM(a, b) || okDM(b, a)) return { len: 1, kind: 'num', a, b };
  }
  if ((m = /^(\d{1,2})\.(\d{1,2})(\.?)$/.exec(s0)) && (ctx.style === 'comma' || m[3])) {
    const d = +m[1], mo = +m[2];
    if (okDM(d, mo)) return { len: 1, kind: 'dm', d, m: mo };
  }
  // 15Jan, 15-Jan-2026, 15JAN26
  if ((m = /^(\d{1,2})[-/.]?([A-Za-zÀ-ÿ]{3,9})\.?(?:[-/.,]?(\d{4}|\d{2}))?$/.exec(s0))) {
    const mo = monthOf(m[2]), d = +m[1];
    if (mo && d >= 1 && d <= 31) return { len: 1, kind: 'name', d, m: mo, y: m[3] ? fullYear(+m[3]) : undefined };
  }
  // Jan-15, Jan-15-2026, and DEC03 with nothing between
  if ((m = /^([A-Za-zÀ-ÿ]{3,9})[-/.]?(\d{1,2})(?:[-/.,](\d{4}|\d{2}))?$/.exec(s0))) {
    const mo = monthOf(m[1]), d = +m[2];
    if (mo && d >= 1 && d <= 31) return { len: 1, kind: 'name', d, m: mo, y: m[3] ? fullYear(+m[3]) : undefined };
  }
  const w1 = words[i + 1], w2 = words[i + 2];
  if (!w1) return null;
  const s1 = w1.str.replace(/[,;:]+$/g, '');
  // 15 Jan [2026|26]
  if (/^\d{1,2}\.?$/.test(s0) && monthOf(s1)) {
    const d = parseInt(s0, 10), mo = monthOf(s1);
    if (d >= 1 && d <= 31) {
      if (w2 && /^\d{4}$/.test(w2.str.replace(/[,;:]+$/, '')) && +w2.str.slice(0, 4) >= 1990 && +w2.str.slice(0, 4) <= 2099)
        return { len: 3, kind: 'name', d, m: mo, y: +w2.str.slice(0, 4) };
      if (ctx.dMonYear2 && w2 && /^'?\d{2}$/.test(w2.str)) return { len: 3, kind: 'name', d, m: mo, y: fullYear(+w2.str.replace("'", '')) };
      return { len: 2, kind: 'name', d, m: mo, y2cand: w2 && /^\d{2}$/.test(w2.str) ? +w2.str : undefined };
    }
  }
  // NOV 27/26: month, then day/two-digit year
  if (monthOf(s0) && (m = /^(\d{1,2})\/(\d{2})$/.exec(s1)) && +m[1] >= 1 && +m[1] <= 31) return { len: 2, kind: 'name', d: +m[1], m: monthOf(s0), y: fullYear(+m[2]) };
  // Jan 15[,] [2026]
  if (monthOf(s0) && /^\d{1,2}(?:st|nd|rd|th)?,?$/.test(w1.str)) {
    const d = parseInt(w1.str, 10), mo = monthOf(s0);
    if (d >= 1 && d <= 31) {
      if (w2 && /^\d{4}[,.]?$/.test(w2.str) && +w2.str.slice(0, 4) >= 1990 && +w2.str.slice(0, 4) <= 2099)
        return { len: 3, kind: 'name', d, m: mo, y: +w2.str.slice(0, 4) };
      return { len: 2, kind: 'name', d, m: mo };
    }
  }
  return null;
}

export const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const isoToDays = (s) => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
export function validYMD(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
