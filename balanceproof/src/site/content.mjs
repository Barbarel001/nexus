// content.mjs — the core pages: home, pricing, privacy, terms, activate, compare.
import { entry, tool, faq, faqLd, esc } from './layout.mjs';

export const LAYOUTS = ['one signed amount column with a running balance', 'separate withdrawals and deposits columns', 'statements split into deposits, withdrawals and cheque sections', 'credit card statements with payments and purchases', 'decimal-comma amounts such as 1.234,56', 'space-grouped thousands such as 1 234,56', 'Indian lakh grouping such as 1,23,456.78', 'dates printed once per day', 'entries whose amount sits on their last line', 'newest-first transaction exports', 'monospaced core-banking printouts', 'two accounts in one PDF', 'balances marked CR and DR', 'a cheque-number column with the balance printed once per day', 'signed amounts beside a category column', 'card statements with payments and new charges in separate sections', 'card statements with a summary row of dates and totals above the table', 'opening and closing balances printed across the page in a summary', 'entries that run over several lines with the time of day under the date', 'interest and fees listed without a date of their own', 'the amount printed before the description, with section totals written as sentences', 'cheques listed in the activity and again in a cheque summary, counted once', 'card statements with summary boxes side by side and a subtotal printed above each group of rows', 'the date printed after the amounts instead of at the start of the row'];

const buy = (cfg, which) => {
  const url = which === 'practice' ? cfg.checkout.practiceUrl : cfg.checkout.proUrl;
  return url ? `<a class="bp-btn primary" href="${esc(url)}" rel="noopener">Buy ${which === 'practice' ? 'Practice' : 'Pro'}</a>` : '<span class="note">Checkout opens soon</span>';
};

export const priceTable = (cfg) => `<div class="tablescroll"><table class="ledger">
<thead><tr><th scope="col">What you get</th><th scope="col">Free</th><th scope="col">Pro</th><th scope="col">Practice</th></tr></thead>
<tbody>
<tr><td>Full preview and the balance proof</td><td class="yes">Yes</td><td class="yes">Yes</td><td class="yes">Yes</td></tr>
<tr><td>CSV export</td><td>${cfg.free.statementsPerDay} statements a day</td><td class="yes">Unlimited</td><td class="yes">Unlimited</td></tr>
<tr><td>Excel with a reconciliation sheet</td><td>&nbsp;</td><td class="yes">Yes</td><td class="yes">Yes</td></tr>
<tr><td>QuickBooks (QBO), OFX, Quicken (QFX), QIF</td><td>&nbsp;</td><td class="yes">Yes</td><td class="yes">Yes</td></tr>
<tr><td>CSV layouts for QuickBooks Online, Xero and YNAB</td><td>&nbsp;</td><td class="yes">Yes</td><td class="yes">Yes</td></tr>
<tr><td>Combine many statements into one file</td><td>&nbsp;</td><td class="yes">Yes</td><td class="yes">Yes</td></tr>
<tr><td>People</td><td>Anyone</td><td>1</td><td>Up to 5 in one firm</td></tr>
<tr class="total"><td>Price</td><td><span class="fig">$0</span></td><td><span class="fig">${esc(cfg.price.pro)}</span><br><span class="note">${esc(cfg.price.proNote)}</span></td><td><span class="fig">${esc(cfg.price.practice)}</span><br><span class="note">${esc(cfg.price.practiceNote)}</span></td></tr>
<tr><td>&nbsp;</td><td><a href="{rel}">Use it now</a></td><td>${buy(cfg, 'pro')}</td><td>${buy(cfg, 'practice')}</td></tr>
</tbody></table></div>`;

export function corePages(cfg) {
  const B = esc(cfg.brand);
  // With the "key" provider the buyer comes back from the checkout with the key in the link, and it is checked on the device.
  const local = cfg.checkout.provider === 'key';
  const homeFaq = [
    ['Which banks does it work with?', `Any bank whose statement is a text-based PDF with a recognisable transaction table. ${B} does not keep a list of approved banks. It shows you the proof for your own statement: if the stamp says Reconciled, every transaction was captured.`],
    ['Is it really free?', `Yes. The preview, the balance proof and ${cfg.free.statementsPerDay} CSV exports a day cost nothing and need no account. Pro adds Excel, QuickBooks, OFX, Quicken and QIF files, the QuickBooks Online, Xero and YNAB layouts, and combining many statements into one file.`],
    ['Does it read scanned or photographed statements?', 'No. Those are pictures of text and need OCR, which this version does not include. Download the PDF from your online banking instead of scanning paper. A downloaded statement has a real text layer and converts exactly.'],
    ['What happens if the proof fails?', 'The stamp turns red and tells you how far off the total is. Rows that disagree with the balance printed beside them are marked. Fix the amount, sign or date in the table, or add the missing row, and the check runs again as you type.'],
    ['How is this different from asking a chatbot?', `A chatbot rewrites your statement and can skip a row or change a digit without saying so. ${B} takes the text exactly as it sits in the PDF and then checks the arithmetic. The same check works on a chatbot's output too: add it up against the closing balance.`],
    ['Where does my statement go?', 'Nowhere. The file is read by code running in your browser tab. There is no upload, no account and no server that receives your data. You can switch off your internet connection after the page loads and it still works.'],
    ['Can it open password-protected PDFs?', 'Yes. Enter the password when asked. It is used inside your browser to open the file and is never sent anywhere.'],
    ['What if my statement comes out wrong or is not read at all?', `Banks lay statements out in many ways and ${B} will not know all of them. The proof tells you when one has gone wrong. Under the table there is a link that saves a scrambled copy of the layout to your device: names, addresses, account numbers and descriptions are replaced with random letters and digits, while amounts and dates stay as printed because the fault cannot be found without them. Nothing is sent. You decide whether to pass that file on${cfg.supportEmail ? `, and if you do, send it to ${cfg.supportEmail}` : ''}.`],
    ['Can I get a refund?', `Yes. If Pro is not right for you, ask within ${cfg.legal.refundDays} days of buying and you get your money back.${cfg.supportEmail ? ` Write to ${cfg.supportEmail}.` : ''}`],
  ];
  const home = {
    path: '', app: true,
    title: `${cfg.brand}: bank statement PDF to Excel, CSV and QuickBooks, checked to the penny`,
    description: 'Convert bank statement PDFs to CSV, Excel, QBO, OFX and QIF in your browser. Nothing is uploaded, and every transaction is checked against the balances printed on the statement.',
    jsonld: [{ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: cfg.brand, applicationCategory: 'FinanceApplication', operatingSystem: 'Any modern web browser', url: cfg.siteUrl, description: 'Converts bank statement PDFs to CSV, Excel, QBO, OFX and QIF on your own device and proves the result against the statement balances.', offers: [{ '@type': 'Offer', price: '0', priceCurrency: 'USD', name: 'Free' }, { '@type': 'Offer', price: cfg.price.pro.replace(/[^\d.]/g, ''), priceCurrency: 'USD', name: 'Pro' }] }, faqLd(homeFaq)],
    body: `<div class="hero"><h1>Bank statements to Excel and QuickBooks, <em>proven to the penny</em></h1>
<p class="lede">Drop a PDF statement. ${B} reads it on your device, adds every transaction to the opening balance, and checks the result against the closing balance printed on the statement. A missing or misread row shows up before it reaches your books.</p>
${tool}</div>
${entry('Proof', `<h2>A tidy file can still be wrong</h2>
<p>Converters and chatbots hand back neat tables. A neat table can be one row short, or carry a 3 that was an 8, and nothing in the file tells you. A bank statement comes with its own answer key: the opening balance, the closing balance, and often a running balance on every line. ${B} uses all three.</p>
<div class="cols"><div><h3>Every row ticked</h3><p>Where the statement prints a running balance, each transaction is checked against the line before it. A green tick means the arithmetic agrees.</p></div>
<div><h3>The total proven</h3><p>Opening balance, plus money in, minus money out, must equal the closing balance. When it does, nothing is missing. When it does not, you see by how much.</p></div>
<div><h3>Signs settled by arithmetic</h3><p>Whether a row is money in or money out is worked out from the balance, so statements with unsigned amounts or unlabelled columns still come out right.</p></div></div>`)}
${entry('Method', `<h2>Three steps, about ten seconds</h2>
<ol class="steps"><li><p><b>Drop your statements.</b> One PDF or twenty, as downloaded from online banking.</p></li>
<li><p><b>Read the stamp.</b> Reconciled means every row is accounted for. A mismatch points at the rows to check, and you can correct them in the table.</p></li>
<li><p><b>Export.</b> CSV, Excel, QBO, OFX, QFX or QIF, ready to import into your accounting software.</p></li></ol>`, 'how')}
${entry('Privacy', `<h2>Your statements stay on your device</h2>
<p>The conversion runs inside your browser tab. There is no upload step, no account, and no server that could receive the file.</p>
<p>You do not have to take that on trust:</p>
<ul><li>Load this page, switch off your Wi-Fi, then convert a statement. It works.</li>
<li>Open your browser's developer tools, choose Network, and convert a statement. No request leaves.</li>
<li>The page's security policy only lets it contact its own address, so its scripts cannot send data to another site.</li></ul>
<p><a href="{rel}privacy/">How privacy works here</a></p>`)}
${entry('Formats', `<h2>Files your software already imports</h2>
<ul class="chips"><li><a href="{rel}to/csv/">CSV</a></li><li><a href="{rel}to/excel/">Excel</a></li><li><a href="{rel}to/qbo/">QuickBooks QBO</a></li><li><a href="{rel}to/ofx/">OFX</a></li><li><a href="{rel}to/qfx/">Quicken QFX</a></li><li><a href="{rel}to/qif/">QIF</a></li><li><a href="{rel}to/xero/">Xero</a></li><li><a href="{rel}to/ynab/">YNAB</a></li></ul>
<p>The Excel file includes a reconciliation sheet showing the opening balance, money in, money out and closing balance, so the proof travels with the data.</p>`)}
${entry('Layouts', `<h2>Statement layouts in the test suite</h2>
<p>Banks lay out statements in a handful of recurring ways. The parser's automated tests cover each of these, using generated sample statements:</p>
<ul>${LAYOUTS.map((l) => `<li>${l}</li>`).join('')}</ul>
<p class="note">It reads text-based PDFs, the kind you download from online banking. Scanned or photographed statements need OCR, which this version does not include.</p>
<p><a href="{rel}convert/">Statements by bank</a></p>`)}
${entry('Price', `<h2>Free to use. One payment for the rest.</h2>${priceTable(cfg)}<p class="note">${esc(cfg.price.terms)} Refunds within ${cfg.legal.refundDays} days.</p>`, 'price')}
${entry('Questions', `<h2>Questions people ask first</h2>${faq(homeFaq)}`, 'faq')}`,
  };

  const pricing = {
    path: 'pricing/', crumbs: [['Pricing']],
    title: `Pricing: free converter, ${cfg.price.pro} for Pro | ${cfg.brand}`,
    description: `${cfg.brand} is free for previews, the balance proof and ${cfg.free.statementsPerDay} CSV exports a day. Pro is a single payment of ${cfg.price.pro} for unlimited statements and QuickBooks, Excel, OFX and QIF export.`,
    body: `<div class="hero"><h1>Free to use. <em>One payment</em> for the rest.</h1><p class="lede">No subscription and no page counting. The converter runs on your device, so there is no per-page cost to pass on.</p></div>
${entry('Plans', priceTable(cfg))}
${entry('Licences', `<h2>How a licence works</h2>
<p>${local ? `After you pay, the checkout brings you back to the <a href="{rel}activate/">Activate</a> page and Pro unlocks in that browser. The page shows your licence key: save it, then enter it once in each other browser you use. The key is checked on your device and nothing is sent.` : `After you pay, your licence key arrives by email. Enter it once on the <a href="{rel}activate/">Activate</a> page in each browser you use. The key is checked with the payment provider. Your statements are never part of that request.`}</p>
<p>Pro covers one person. Practice covers up to five people in the same firm.</p>
<h3>Refunds</h3><p>Ask within ${cfg.legal.refundDays} days of buying and you get your money back.</p>`)}
${entry('Why one payment', `<h2>Why there is no subscription</h2>
<p>Most converters charge by the page each month because every page costs them server time. ${B} does the work in your browser, so a page costs nothing to convert. Most people also need a converter in bursts, at tax time or when taking on a client, and a monthly fee fits that badly.</p>`)}`,
  };

  const hosted = /github\.io/.test(cfg.siteUrl) ? 'GitHub Pages' : 'a static web host';
  const privacy = {
    path: 'privacy/', crumbs: [['Privacy']],
    title: `Privacy: your statements never leave your device | ${cfg.brand}`,
    description: `${cfg.brand} converts bank statements inside your browser. No upload, no account, no cookies, no analytics. Here is exactly what is and is not stored.`,
    body: `<div class="hero"><h1>Your statements <em>never leave</em> your device</h1><p class="lede">This page says what happens to your data in plain words, and how to check each claim yourself.</p></div>
${entry('Statements', `<h2>What happens to a statement</h2>
<p>When you choose a PDF, your browser hands the file to code running in the page. That code reads the text, finds the transactions and builds the file you download. The statement, its contents and the converted data stay in your browser's memory and are gone when you close the tab.</p>
<p>Nothing is uploaded, because there is nowhere to upload to. This site is a set of static files with no application server behind it.</p>`)}
${entry('Verify', `<h2>How to check this yourself</h2>
<ul><li><b>Go offline.</b> Load the converter, disconnect from the internet, then convert a statement. It works the same.</li>
<li><b>Watch the network.</b> Open developer tools, choose the Network tab, convert a statement. You will see no request carrying your data.</li>
<li><b>Read the policy.</b> View the page source. The Content-Security-Policy line limits the converter pages to their own address, so the browser itself blocks any attempt to send data elsewhere.</li>
<li><b>Read the code.</b> The converter's own scripts are served unminified and can be read in your browser. PDF files are opened with pdf.js, Mozilla's open-source PDF reader, which is served from this site as well.</li></ul>`)}
${entry('On your device', `<h2>What is stored in your browser</h2>
<p>Two small items in your browser's local storage, both readable only by this site:</p>
<ul><li>A count of the free exports you have used today.</li><li>Your licence status, if you have activated Pro.</li></ul>
<p>No cookies are set. No analytics or advertising scripts are loaded.</p>`)}
${entry('Reports', `<h2>Reporting a statement that came out wrong</h2>
<p>If a statement is read wrongly you can save a scrambled copy of its layout. It is a file on your device, in plain text, and it goes nowhere unless you send it yourself.</p>
<ul><li><b>Replaced with random letters and digits:</b> names, addresses, account numbers, references and transaction descriptions.</li>
<li><b>Kept as printed:</b> amounts, dates and the position of everything on the page. A layout fault cannot be found without them.</li></ul>
<p>Open the file in any text editor before you send it. If you would rather not share amounts and dates, do not send it.</p>`)}
${entry('The host', `<h2>What the web host sees</h2>
<p>The site is served by ${hosted}. Like any web server, the host records technical logs such as your IP address and the pages requested. Those logs never contain your statements, because your statements are never sent.</p>`)}
${entry('Payments', `<h2>Payments and licence keys</h2>
${local ? `<p>Payments are handled by the payment provider named at checkout. It collects your payment details and email address. Card details are never seen by ${B}.</p>
<p>Your licence key is checked on your own device, on the <a href="{rel}activate/">Activate</a> page. No page on this site contacts another service.</p>` : `<p>Payments are handled by the payment provider named at checkout, which acts as the seller of record. It collects your payment details and email address and sends you a licence key. Card details are never seen by ${B}.</p>
<p>The <a href="{rel}activate/">Activate</a> page is the only page that contacts another service. It sends your licence key to the payment provider to confirm it is valid. It does not handle statements.</p>`}
${cfg.supportEmail ? `<p>Questions: <a href="mailto:${esc(cfg.supportEmail)}">${esc(cfg.supportEmail)}</a></p>` : ''}`)}`,
  };

  const terms = {
    path: 'terms/', crumbs: [['Terms']],
    title: `Terms of use | ${cfg.brand}`,
    description: `The terms for using ${cfg.brand}: what the licence covers, refunds, and the limits of what a converter can promise.`,
    body: `<div class="hero"><h1>Terms of use</h1></div>
${entry('Terms', `<div class="prose">
<h2>Using the converter</h2><p>You may use the free converter for personal or business purposes. Convert only statements you have the right to handle.</p>
<h2>Licences</h2><p>A Pro licence unlocks the paid features for one person. A Practice licence covers up to five people working in the same firm. Licences are not to be resold or shared outside those limits.</p>
<h2>Refunds</h2><p>Ask within ${cfg.legal.refundDays} days of buying and your payment is refunded.${cfg.supportEmail ? ` Write to <a href="mailto:${esc(cfg.supportEmail)}">${esc(cfg.supportEmail)}</a>.` : ''}</p>
<h2>Accuracy</h2><p>${B} checks its output against the balances printed on the statement and tells you when they do not agree. That check catches missing and misread rows. It cannot confirm what a transaction was for, and a statement with no balances cannot be checked at all. You are responsible for reviewing converted data before relying on it for accounting, tax, lending or legal purposes.</p>
<h2>No professional advice</h2><p>${B} is a file conversion tool. It does not give accounting, tax or legal advice.</p>
<h2>Liability</h2><p>The tool is provided as is. To the extent the law allows, liability for any loss arising from its use is limited to the amount you paid for it.</p>
<h2>Third-party names</h2><p>${B} is independent of the banks, card issuers and software makers named on this site. Their names describe compatibility only.</p>
${cfg.legal.owner ? `<h2>Who runs this site</h2><p>${esc(cfg.legal.owner)}${cfg.supportEmail ? `, <a href="mailto:${esc(cfg.supportEmail)}">${esc(cfg.supportEmail)}</a>` : ''}.</p>` : cfg.supportEmail ? `<h2>Contact</h2><p><a href="mailto:${esc(cfg.supportEmail)}">${esc(cfg.supportEmail)}</a></p>` : ''}
</div>`)}`,
  };

  const activate = {
    path: 'activate/', crumbs: [['Activate a licence']], activate: true,
    title: `Activate your licence | ${cfg.brand}`,
    description: `Enter your ${cfg.brand} licence key to unlock Pro in this browser.`,
    body: `<div class="hero"><h1>Activate your licence</h1><p class="lede">${local ? 'If you have just paid, your key is already filled in and Pro is unlocked. Otherwise paste the key you saved when you bought.' : 'Paste the licence key from your purchase email.'} Activation is per browser, so repeat it on each device you use.</p></div>
${entry('Licence', `<form id="bp-activate" class="field"><label for="bp-key">Licence key</label><input id="bp-key" name="key" autocomplete="off" spellcheck="false" required><div><button class="bp-btn primary">Activate</button></div></form>
<p id="bp-activate-result" role="status"></p>
<p><button class="bp-link" id="bp-deactivate" hidden>Remove the licence from this browser</button></p>
<p class="note">${local ? 'Your key is checked on this device. This page sends nothing anywhere, and statements are never involved.' : 'This is the only page on the site that contacts another service. It sends your licence key to the payment provider to confirm it is valid. Statements are never involved.'}</p>
<p><a href="{rel}">Back to the converter</a></p>`)}`,
  };

  const compare = {
    path: 'compare/', crumbs: [['Compare']], app: true,
    title: `Three ways to convert a bank statement, compared | ${cfg.brand}`,
    description: 'Upload services, chatbots and on-device converters each have a place. A plain comparison of where your file goes, what it costs and how you know the result is right.',
    body: `<div class="hero"><h1>Three ways to convert a bank statement</h1><p class="lede">Each has a place. Here is what you trade with each one.</p></div>
${entry('Compared', `<div class="tablescroll"><table class="ledger">
<thead><tr><th scope="col">&nbsp;</th><th scope="col">Upload service</th><th scope="col">Chatbot</th><th scope="col">${B}</th></tr></thead>
<tbody>
<tr><td>Where the statement goes</td><td>To the service's servers</td><td>To the AI provider</td><td class="yes">Stays on your device</td></tr>
<tr><td>How you know it is complete</td><td>Varies by service</td><td>You check by hand</td><td class="yes">Proven against the statement balances</td></tr>
<tr><td>Scanned or photographed statements</td><td class="yes">Often supported</td><td class="yes">Often supported</td><td>Not supported</td></tr>
<tr><td>Long statements</td><td>Usually fine</td><td>May cut off or summarise</td><td class="yes">No length limit</td></tr>
<tr><td>QuickBooks and Quicken files</td><td>Usually on paid plans</td><td>Unreliable</td><td class="yes">Pro</td></tr>
<tr><td>Typical cost</td><td>Monthly, by the page</td><td>Subscription or free tier</td><td class="yes">Free, or ${esc(cfg.price.pro)} once</td></tr>
</tbody></table></div>
<p class="note">This table describes categories of tool in general terms. Individual products differ, so check the one you are considering.</p>`)}
${entry('Honest advice', `<h2>When to use something else</h2>
<p>If your statements are scans or phone photos, use a tool with OCR. ${B} needs a text-based PDF.</p>
<p>If you only need a rough look at one statement and privacy does not matter, a chatbot is quick. Add its output up against the closing balance before you trust it.</p>
<h2>When this is the right tool</h2>
<p>When the numbers go into books, a tax return or a client file, and you want to know that every transaction on the statement made it across.</p>`)}
${entry('Try it', `<h2>Try it on your own statement</h2>${tool}`)}`,
  };

  return [home, pricing, privacy, terms, activate, compare];
}
