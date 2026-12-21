// layout.mjs — the page shell shared by every page.
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const MARK = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 14l7 7L27 5" fill="none" stroke="var(--tick)" stroke-width="4.2" stroke-linecap="square"/><path d="M4 26.2h24M4 30h24" stroke="currentColor" stroke-width="1.7"/></svg>';

// CSP: the converter pages may only talk to their own origin. The activation page may also reach the licence API.
const CSP_APP = "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
export const polarApi = (cfg) => (cfg.checkout.polarSandbox ? 'https://sandbox-api.polar.sh' : 'https://api.polar.sh');
// The "key" provider checks the licence key on the device, so its activation page keeps the converter's policy: own origin only.
const cspActivate = (cfg) => (cfg.checkout.provider === 'key' ? CSP_APP : CSP_APP.replace("connect-src 'self'", `connect-src 'self' ${cfg.checkout.provider === 'gumroad' ? 'https://api.gumroad.com' : polarApi(cfg)}`));

/**
 * p: { path, title, description, body, crumbs?, jsonld?, app?, activate?, noindex? }
 * path is the directory URL relative to the site root: '' for home, 'pricing/' etc.
 */
export function page(p, cfg) {
  const depth = p.path ? p.path.split('/').filter(Boolean).length : 0;
  const rel = p.rel || '../'.repeat(depth) || './';
  const url = cfg.siteUrl + p.path;
  const A = !!cfg.artifact;          // one-page preview build: no other pages to link to
  const nav = A ? '<a href="#how">How it works</a><a href="#price">Pricing</a><a href="#faq">Questions</a>'
    : [['#how', 'How it works', true], ['pricing/', 'Pricing'], ['privacy/', 'Privacy'], ['guides/', 'Guides'], ['activate/', 'Licence']]
      .map(([href, label, home]) => `<a href="${home ? (depth ? rel : '') + href : rel + href}"${p.path === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const body = p.body.replace(/\{rel\}/g, rel);
  const crumbs = p.crumbs ? `<p class="crumbs"><a href="${rel}">${esc(cfg.brand)}</a>${p.crumbs.map(([label, href]) => ` / ${href ? `<a href="${rel}${href}">${esc(label)}</a>` : esc(label)}`).join('')}</p>` : '';
  const ld = [...(p.jsonld || [])];
  if (p.crumbs) ld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: cfg.brand, item: cfg.siteUrl }, ...p.crumbs.map(([label, href], i) => ({ '@type': 'ListItem', position: i + 2, name: label, item: cfg.siteUrl + (href || p.path) }))] });
  const seoTags = `${p.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url)}">`}
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(cfg.siteUrl)}assets/og.png">
<meta name="twitter:card" content="summary_large_image">`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${A ? '' : `<meta http-equiv="Content-Security-Policy" content="${p.activate ? cspActivate(cfg) : CSP_APP}">\n`}<meta name="referrer" content="no-referrer">
<title>${esc(A ? `${cfg.brand} preview: bank statement converter` : p.title)}</title>
${A ? `<meta name="claude:search" content="${esc(cfg.brand)} is a preview of a bank statement converter that runs in the browser. Drop a PDF bank statement and it becomes rows you can export as CSV, Excel or QuickBooks files, with every row checked against the balances printed on the statement. It opens with a made-up sample statement already converted, on a pale green ledger-paper page with a green Reconciled stamp. Also called a PDF to CSV or PDF to Excel statement converter.">` : ''}
<meta name="description" content="${esc(p.description)}">
${A ? '' : seoTags}
<link rel="icon" href="${rel}assets/favicon.svg" type="image/svg+xml">
${A ? '' : `<link rel="preload" href="${rel}assets/fonts/archivo-latin-wdth-normal.woff2" as="font" type="font/woff2" crossorigin>`}
<link rel="stylesheet" href="${rel}assets/app/app.css">
${A ? '' : ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
<div class="wrap">
<header class="mast">${A ? `<span class="brand">${MARK}${esc(cfg.brand)}</span>` : `<a class="brand" href="${rel}">${MARK}${esc(cfg.brand)}</a>`}<nav aria-label="Main">${nav}</nav></header>
${A ? '<p class="note preview-note">Preview build of the hosted site. Pro features are unlocked here, and links to the other pages are switched off.</p>' : crumbs}
<main>
${A ? body.replace(/<a\b[^>]*\bhref="(?!#|https?:|mailto:)[^"]*"[^>]*>([\s\S]*?)<\/a>/g, '<span class="off">$1</span>') : body}
</main>
<footer class="foot">
${A ? '' : `<nav aria-label="Footer"><a href="${rel}">Converter</a><a href="${rel}pricing/">Pricing</a><a href="${rel}privacy/">Privacy</a><a href="${rel}terms/">Terms</a><a href="${rel}guides/">Guides</a><a href="${rel}convert/">Banks</a><a href="${rel}to/">Formats</a><a href="${rel}compare/">Compare</a><a href="${rel}activate/">Activate a licence</a>${cfg.supportEmail ? `<a href="mailto:${esc(cfg.supportEmail)}">Contact</a>` : ''}</nav>`}
<p>${esc(cfg.brand)} is an independent tool. It is not affiliated with, endorsed by or sponsored by any bank, card issuer or accounting software maker named on this site. Their names are used only to describe which statements and file formats the tool works with.</p>
<p>The balance check catches missing and misread rows. It cannot know what a transaction was for. Review converted data before you rely on it.${cfg.legal.owner ? ` © ${new Date().getFullYear()} ${esc(cfg.legal.owner)}.` : ''}</p>
</footer>
</div>
${p.app ? `<script type="module" src="${rel}assets/app/app.js"></script>` : ''}${p.activate ? `<script type="module" src="${rel}assets/app/activate.js"></script>` : ''}
</body>
</html>
`;
}

export const entry = (label, html, id) => `<section class="entry"${id ? ` id="${id}"` : ''}><div class="label">${label}</div><div class="body">${html}</div></section>`;
export const tool = '<div id="bp-app"></div>';
export const faq = (items) => items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n');
export const faqLd = (items) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q.replace(/<[^>]+>/g, ''), acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })) });
