// landings.mjs — pages for banks, export formats, audiences and guides.
// Bank pages describe compatibility by country-level layout facts. They never claim a
// bank-specific test that was not run, and each one says that no real statement from that bank has been tested.
// A bank whose layout is known not to work gets no page. TD Canada Trust prints the date after the amounts: that
// order is read since layout 23, which is modelled on it without a real statement to confirm.
import { entry, tool, faq, faqLd, esc } from './layout.mjs';

const COUNTRY = {
  US: { name: 'United States', layout: 'US statements usually print dates as month and day, often without the year, and many split the month into separate lists of deposits, withdrawals and cheques instead of one running table.', handles: 'takes the year from the statement period and the direction of each row from the section it sits in' },
  UK: { name: 'United Kingdom', layout: 'UK current-account statements usually have Paid out, Paid in and Balance columns, print the date once for all of a day\'s transactions, and carry "balance brought forward" lines between pages.', handles: 'carries the date down to every row, joins entries that run over several lines, and treats the forward lines as checkpoints instead of transactions' },
  CA: { name: 'Canada', layout: 'Canadian statements usually list withdrawals and deposits in separate columns beside a running balance, with dates written as a month name and day, in English or French. Some print the date after the amounts instead of at the start of the row.', handles: 'reads both column headings, finds the date wherever its column sits, and uses the running balance to confirm the direction of every row' },
  AU: { name: 'Australia', layout: 'Australian statements usually show Debit, Credit and Balance columns, write dates as day and month name, and mark balances CR or DR.', handles: 'reads the CR and DR markers and proves each row against the balance beside it' },
  IN: { name: 'India', layout: 'Indian statements usually use day/month/year dates, group digits in lakhs and crores (1,23,456.78), and carry a cheque or reference number and a value date on each row. E-statements sent by email are often password-protected.', handles: 'reads lakh grouping, moves reference numbers into their own column, and opens password-protected files with the password you type, on your device' },
  INTL: { name: 'International', layout: 'Statements from multi-currency and app-based accounts are usually simple tables with a date, a description, an amount and a balance, sometimes newest first.', handles: 'detects newest-first order and puts the rows back in date order before proving them' },
};

export const BANKS = [
  ['Chase', 'chase', 'US'], ['Bank of America', 'bank-of-america', 'US'], ['Wells Fargo', 'wells-fargo', 'US'], ['Citibank', 'citibank', 'US'], ['Capital One', 'capital-one', 'US'], ['U.S. Bank', 'us-bank', 'US'], ['PNC', 'pnc', 'US'], ['TD Bank', 'td-bank', 'US'], ['Truist', 'truist', 'US'], ['American Express', 'american-express', 'US', 'card'], ['Discover', 'discover', 'US', 'card'], ['Navy Federal Credit Union', 'navy-federal', 'US'], ['USAA', 'usaa', 'US'], ['Charles Schwab', 'charles-schwab', 'US'], ['Ally Bank', 'ally', 'US'], ['Regions Bank', 'regions', 'US'], ['Fifth Third Bank', 'fifth-third', 'US'], ['Citizens Bank', 'citizens', 'US'], ['KeyBank', 'keybank', 'US'], ['Huntington', 'huntington', 'US'],
  ['Barclays', 'barclays', 'UK'], ['HSBC', 'hsbc', 'UK'], ['Lloyds Bank', 'lloyds', 'UK'], ['NatWest', 'natwest', 'UK'], ['Santander', 'santander', 'UK'], ['Nationwide', 'nationwide', 'UK'], ['Halifax', 'halifax', 'UK'], ['TSB', 'tsb', 'UK'], ['Monzo', 'monzo', 'UK'], ['Starling Bank', 'starling', 'UK'],
  ['RBC Royal Bank', 'rbc', 'CA'], ['TD Canada Trust', 'td-canada-trust', 'CA'], ['Scotiabank', 'scotiabank', 'CA'], ['BMO', 'bmo', 'CA'], ['CIBC', 'cibc', 'CA'],
  ['Commonwealth Bank', 'commonwealth-bank', 'AU'], ['Westpac', 'westpac', 'AU'], ['ANZ', 'anz', 'AU'], ['NAB', 'nab', 'AU'],
  ['HDFC Bank', 'hdfc-bank', 'IN'], ['ICICI Bank', 'icici-bank', 'IN'], ['State Bank of India', 'sbi', 'IN'], ['Axis Bank', 'axis-bank', 'IN'], ['Kotak Mahindra Bank', 'kotak', 'IN'],
  ['Wise', 'wise', 'INTL'], ['Revolut', 'revolut', 'INTL'],
].map(([name, slug, country, kind]) => ({ name, slug, country, kind: kind || 'bank' }));

function bankPage(b, cfg) {
  const B = esc(cfg.brand), N = esc(b.name), c = COUNTRY[b.country];
  const card = b.kind === 'card';
  const qs = [
    [`Does ${B} work with ${N} statements?`, `${B} reads text-based PDF statements, which is what online banking normally provides when you download a statement. It has not been tested on real ${N} statements, so let the proof decide, free: drop your statement in. If the stamp says Reconciled, every transaction was captured. If it says anything else, that statement did not convert completely and you have paid nothing.`],
    [`How do I get my ${N} statement as a PDF?`, `Sign in to ${N} online or in the app, open the statements or documents section, pick the statement period and download it as a PDF. Download the file instead of printing and scanning it, so it keeps its text.`],
    [`Is it safe to convert a ${N} statement here?`, `Your statement is read by code in your browser and is never uploaded. You can disconnect from the internet after the page loads and the conversion still works.`],
    b.country === 'IN' ? [`My ${N} statement asks for a password. Will that work?`, 'Yes. Type the password when asked. It is used in your browser to open the file and is not sent anywhere.'] : [`Can I import ${N} transactions into QuickBooks or Xero?`, `Yes. Export a QBO file for QuickBooks, or use the Xero CSV layout. Both are part of Pro. Plain CSV is free.`],
  ];
  return {
    path: `convert/${b.slug}/`, app: true, crumbs: [['Banks', 'convert/'], [b.name]],
    title: `Convert ${b.name} ${card ? 'card ' : ''}statements to CSV, Excel or QuickBooks | ${cfg.brand}`,
    description: `Turn a ${b.name} PDF statement into CSV, Excel, QBO or OFX in your browser. Nothing is uploaded, and every row is checked against the balances on the statement.`,
    jsonld: [faqLd(qs)],
    body: `<div class="hero"><h1>${N} statement to CSV, Excel or QuickBooks, <em>checked to the penny</em></h1>
<p class="lede">Drop your ${N} PDF statement below. It is converted on your device, and the result is added up against the ${card ? 'previous and new balance' : 'opening and closing balance'} printed on the statement.</p>
${tool}</div>
${entry(c.name, `<h2>What ${N} statements look like to a converter</h2>
<p>${c.layout}</p>
<p>${B} ${c.handles}.</p>
${card ? `<p>On a card statement the printed balance is what you owe, and payments are listed apart from purchases. ${B} treats purchases as money out and payments as money in, then proves the new balance from the previous one.</p>` : ''}
<p class="note">${B} is independent of ${N} and has not been certified by it. The balance check tells you whether your own statement converted completely.</p>`)}
${entry('Steps', `<h2>From ${N} PDF to your books</h2>
<ol class="steps"><li><p>Download the statement as a PDF from ${N} online banking.</p></li><li><p>Drop it on this page and read the stamp.</p></li><li><p>Export CSV, Excel, QBO, OFX, QFX or QIF.</p></li></ol>
<ul class="chips"><li><a href="{rel}to/csv/">CSV</a></li><li><a href="{rel}to/excel/">Excel</a></li><li><a href="{rel}to/qbo/">QuickBooks</a></li><li><a href="{rel}to/xero/">Xero</a></li><li><a href="{rel}to/ofx/">OFX</a></li></ul>`)}
${entry('Questions', faq(qs))}`,
  };
}

// ---------------------------------------------------------------- formats
const FORMATS = [
  { slug: 'csv', name: 'CSV', h1: 'Bank statement PDF to <em>CSV</em>', lede: 'One row per transaction, in a file every spreadsheet and accounting system can open.',
    what: 'CSV is the plainest route from a statement to a spreadsheet: one row per transaction, columns separated by commas. The standard layout has Date, Description, Amount, Balance and Reference.',
    notes: ['Dates are written as 2026-01-31 by default, which no program misreads as the wrong month.', 'You can split Amount into separate Debit and Credit columns.', 'Text that starts with =, +, - or @ is neutralised, so a spreadsheet never runs part of a description as a formula.', 'The file is UTF-8 with a byte-order mark, so Excel shows accented names correctly.'],
    how: ['Drop the PDF and check the stamp.', 'Choose a CSV layout: standard, separate debit and credit, QuickBooks Online, Xero or YNAB.', 'Press CSV.'], free: true },
  { slug: 'excel', name: 'Excel', h1: 'Bank statement PDF to <em>Excel</em>', lede: 'A real .xlsx workbook: dates that filter, amounts that add up, and a sheet that shows the proof.',
    what: 'The Excel export is a native .xlsx file. Dates are stored as dates and amounts as numbers, so SUM, filters and pivot tables work the moment you open it. The header row is frozen.',
    notes: ['A second sheet, Reconciliation, lists the opening balance, money in, money out, the closing balance on the statement and the computed closing balance.', 'A Checked column marks each row the balance proved.', 'The file opens in Excel, Google Sheets, Numbers and LibreOffice.'],
    how: ['Drop the PDF and check the stamp.', 'Press Excel.', 'Open the Reconciliation sheet to see the proof alongside the data.'] },
  { slug: 'qbo', name: 'QuickBooks (QBO)', h1: 'Bank statement PDF to <em>QBO</em> for QuickBooks', lede: 'A Web Connect file QuickBooks imports as bank transactions, built from a statement you have already proven.',
    what: 'A .qbo file is a Web Connect file, the format QuickBooks uses to bring in bank transactions. QuickBooks Desktop imports bank data through Web Connect files. QuickBooks Online accepts .qbo files as well as CSV.',
    notes: ['Every transaction carries a stable ID, so importing the same file twice does not double your entries.', 'A .qbo file must name a bank by a number QuickBooks recognises. The file uses 3000 by default, a number conversion tools commonly use. If QuickBooks refuses your file, tell us which version you use.', 'QuickBooks Desktop imports Web Connect files only in versions Intuit still supports.', 'Credit card statements are written as credit card accounts.'],
    how: ['Drop the PDF and check the stamp.', 'Press QuickBooks (QBO).', 'In QuickBooks Desktop choose Banking, Bank Feeds, Import Web Connect File. In QuickBooks Online open Bank transactions and choose Upload from file.'] },
  { slug: 'ofx', name: 'OFX', h1: 'Bank statement PDF to <em>OFX</em>', lede: 'The open bank-data format read by GnuCash, Xero, YNAB and many other money apps.',
    what: 'OFX, Open Financial Exchange, is the open format for bank transactions. It carries the account, the currency, each transaction with a unique ID, and the closing balance.',
    notes: ['The closing balance from the statement is written into the file as the ledger balance.', 'Cheques keep their cheque numbers.', 'Use QBO for QuickBooks and QFX for Quicken. They are OFX with one extra field those programs require.'],
    how: ['Drop the PDF and check the stamp.', 'Press OFX.', 'Use your app\'s import or upload-statement screen.'] },
  { slug: 'qfx', name: 'Quicken (QFX)', h1: 'Bank statement PDF to <em>QFX</em> for Quicken', lede: 'A Web Connect file for Quicken, with unique transaction IDs and the statement\'s closing balance.',
    what: 'QFX is Quicken\'s version of OFX. Quicken imports it through File, File Import, Web Connect File.',
    notes: ['Like QBO, a QFX file names a bank by number, and Quicken checks it. The default is 3000.', 'Importing the same file twice does not create duplicates, because each transaction has a stable ID.'],
    how: ['Drop the PDF and check the stamp.', 'Press Quicken (QFX).', 'In Quicken choose File, File Import, Web Connect File.'] },
  { slug: 'qif', name: 'QIF', h1: 'Bank statement PDF to <em>QIF</em>', lede: 'The older Quicken Interchange Format, still the way into many desktop finance programs.',
    what: 'QIF is a simple text format from the 1990s that many desktop programs still import. Each transaction lists a date, an amount and a payee.',
    notes: ['QIF has no way to say whether a date is month/day or day/month. The export follows the order found on your statement, so match your program\'s region setting.', 'QIF carries no transaction IDs, so importing a file twice creates duplicates. Prefer OFX where your program accepts it.'],
    how: ['Drop the PDF and check the stamp.', 'Press QIF.', 'Import the file and choose the account it belongs to.'] },
  { slug: 'xero', name: 'Xero', h1: 'Bank statement PDF to <em>Xero</em>', lede: 'A CSV in the column order Xero\'s statement import expects, or an OFX file if you prefer.',
    what: 'Xero imports bank statements from CSV, OFX and QIF files. The Xero CSV layout writes the columns Date, Amount, Payee, Description and Reference, with money out as negative amounts.',
    notes: ['Dates are written day/month/year. If your Xero organisation uses month/day, use the standard CSV and map the columns on import.', 'Xero can skip rows it has already imported when you use OFX, because OFX rows carry IDs.'],
    how: ['Drop the PDF and check the stamp.', 'Choose the Xero layout and press CSV.', 'In Xero open the bank account, choose Manage Account, then Import a Statement.'] },
  { slug: 'ynab', name: 'YNAB', h1: 'Bank statement PDF to <em>YNAB</em>', lede: 'A CSV with Date, Payee, Memo, Outflow and Inflow, the columns YNAB reads directly.',
    what: 'YNAB imports CSV, OFX, QFX and QIF files into an account. The YNAB layout writes Date, Payee, Memo, Outflow and Inflow.',
    notes: ['Useful where your bank offers no direct connection to YNAB, or only a few months of history.', 'OFX also works and lets YNAB match duplicates by ID.'],
    how: ['Drop the PDF and check the stamp.', 'Choose the YNAB layout and press CSV.', 'In YNAB open the account and choose File Import.'] },
];

function formatPage(f, cfg) {
  const B = esc(cfg.brand);
  const qs = [
    [`Is ${f.name} export free?`, f.free ? `Yes. Standard CSV export is free for ${cfg.free.statementsPerDay} statements a day. The accounting-software layouts are part of Pro.` : `${f.name} export is part of Pro, a single payment of ${esc(cfg.price.pro)}. The preview and the balance proof are free, so you can confirm your statement converts before you buy.`],
    ['How do I know nothing was lost in conversion?', 'The transactions are added to the opening balance and compared with the closing balance printed on the statement. If they agree, every row is present and correct.'],
    ['Is my statement uploaded to create the file?', 'No. The file is built in your browser from a PDF that never leaves your device.'],
  ];
  return {
    path: `to/${f.slug}/`, app: true, crumbs: [['Formats', 'to/'], [f.name]],
    title: `Convert a bank statement PDF to ${f.name} | ${cfg.brand}`,
    description: `${f.lede} Converted in your browser, nothing uploaded, and checked against the statement balances.`,
    jsonld: [faqLd(qs)],
    body: `<div class="hero"><h1>${f.h1}</h1><p class="lede">${f.lede}</p>${tool}</div>
${entry('Format', `<h2>What you get</h2><p>${f.what}</p><ul>${f.notes.map((n) => `<li>${n}</li>`).join('')}</ul>`)}
${entry('Steps', `<h2>How to do it</h2><ol class="steps">${f.how.map((s) => `<li><p>${s}</p></li>`).join('')}</ol><p class="note">Menu names in other software change over time. If yours differs, look for an import or upload-statement option.</p>`)}
${entry('Questions', faq(qs))}`,
  };
}

// ---------------------------------------------------------------- audiences
const AUDIENCES = [
  { slug: 'bookkeepers', name: 'Bookkeepers and accountants', h1: 'For bookkeepers: statements in, <em>proven data</em> out',
    lede: 'Clients send PDFs. Your software wants transactions. The step between is where rows go missing.',
    sections: [['The job', '<h2>Catch-up work without the re-keying</h2><p>A new client arrives with eight months of statements and no bank feed. Drop the whole stack in at once, read the stamps, and export one combined file. Each statement is proven separately, so a problem in March does not hide in a year of data.</p>'],
      ['The proof', '<h2>A workpaper, not just a file</h2><p>The Excel export carries a reconciliation sheet: opening balance, money in, money out, closing balance on the statement and the computed figure. Save it to the client file as evidence that the import was complete.</p>'],
      ['Client data', '<h2>Nothing leaves your machine</h2><p>Client statements are read in your browser and are never uploaded. There is no third party receiving client data, which keeps the tool out of your list of data processors to assess.</p>']] },
  { slug: 'tax-preparers', name: 'Tax preparers', h1: 'For tax season: a year of statements, <em>added up and checked</em>',
    lede: 'Self-employed clients bring bank statements instead of books. Turn them into a categorisable spreadsheet without typing a row.',
    sections: [['The job', '<h2>Twelve statements, one spreadsheet</h2><p>Drop a full year of statements. Each month is checked against its own opening and closing balance, then the months are combined into one file in date order, ready to sort and categorise.</p>'],
      ['Client data', '<h2>Client documents stay local</h2><p>Tax preparers are expected to safeguard client financial records. A converter that runs on your own computer and uploads nothing adds no outside party to that responsibility.</p>'],
      ['Limits', '<h2>What it will not do</h2><p>It does not categorise transactions or decide what is deductible. It gives you complete, correct rows to work from. Scanned statements are not supported, so ask clients for the PDF downloaded from online banking.</p>']] },
  { slug: 'small-business', name: 'Small business owners', h1: 'For owners: your bank statement in a spreadsheet, <em>without the retyping</em>',
    lede: 'When the bank only offers PDFs, or the download you need is older than its export goes back.',
    sections: [['The job', '<h2>Get the numbers out of the PDF</h2><p>Many banks export only a few months of transactions but keep years of PDF statements. Convert the PDFs and you have the full history as a spreadsheet for your accountant, a loan application or your own records.</p>'],
      ['Cost', `<h2>Free for the occasional statement</h2><p>The preview, the proof and a few CSV exports a day are free. If you need QuickBooks files or a year of statements in one go, Pro is a single payment.</p>`],
      ['Privacy', '<h2>Your finances are not uploaded</h2><p>The statement is read on your device. It is not sent to a server, stored or used to train anything.</p>']] },
];

function audiencePage(a, cfg) {
  return {
    path: `for/${a.slug}/`, app: true, crumbs: [[a.name]],
    title: `${cfg.brand} for ${a.name.toLowerCase()}: bank statements converted and proven`,
    description: `${a.lede} Converted in your browser and checked against the statement balances.`,
    body: `<div class="hero"><h1>${a.h1}</h1><p class="lede">${a.lede}</p>${tool}</div>${a.sections.map(([label, html]) => entry(label, html)).join('\n')}`,
  };
}

// ---------------------------------------------------------------- guides
const GUIDES = [
  { slug: 'check-a-converted-bank-statement', title: 'How to check a converted bank statement in two minutes', lede: 'One equation tells you whether a conversion kept every transaction. It works on any tool\'s output.',
    body: `<h2>The equation</h2><p>Every statement prints an opening balance and a closing balance. Between them sit the transactions. So:</p><pre>opening balance + money in − money out = closing balance</pre>
<p>If a converter dropped a row, doubled a row or misread a digit, the left side will not equal the right. If it does equal, the set of amounts is complete and correct.</p>
<h2>Do it in a spreadsheet</h2><ol><li>Put the converted amounts in one column, money out as negative numbers.</li><li>In an empty cell type the opening balance from the statement.</li><li>Add <code>=SUM()</code> of the amounts to it.</li><li>Compare the answer with the closing balance on the statement.</li></ol>
<h2>If it does not match</h2><p>The size of the difference is a clue. A difference equal to one transaction means that row is missing or doubled. A difference of twice a transaction means its sign is flipped. A difference divisible by 9 often means two digits were swapped.</p>
<p>Where the statement prints a running balance on each line, work down it. The first line where your running total and the printed balance part ways is the row with the problem.</p>
<h2>What the check cannot tell you</h2><p>It proves amounts. It does not prove dates or descriptions, and two errors that cancel exactly would slip through, which is rare. A statement with no balances at all cannot be checked this way.</p>` },
  { slug: 'bank-statement-pdf-to-excel', title: 'How to convert a bank statement PDF to Excel', lede: 'Four ways to do it, what each costs you, and how to tell the result is right.',
    body: `<h2>1. Copy and paste</h2><p>Select the table in your PDF reader and paste it into Excel. It is free and works for a page or two. Columns often collapse into one, multi-line descriptions break rows apart, and negative amounts can arrive as text.</p>
<h2>2. Excel's own PDF import</h2><p>Recent versions of Excel for Windows can read tables from a PDF through Data, Get Data, From File, From PDF. It finds tables page by page, so a long statement arrives as many pieces to stitch together, and headers repeat inside the data.</p>
<h2>3. A chatbot</h2><p>Upload the PDF and ask for a table. It is quick and often right on short statements. On long ones rows can be skipped or summarised, and the file goes to the AI provider. Check the total afterwards.</p>
<h2>4. A statement converter</h2><p>A tool built for statements understands dates carried down the page, entries that wrap over several lines, and separate money-in and money-out columns. The one on this site runs in your browser and proves the result against the statement's balances.</p>
<h2>Whichever you use, check it</h2><p>Add the amounts to the opening balance and compare with the closing balance. <a href="{rel}guides/check-a-converted-bank-statement/">The two-minute check</a> explains how.</p>` },
  { slug: 'import-pdf-bank-statement-into-quickbooks', title: 'How to import a PDF bank statement into QuickBooks', lede: 'QuickBooks does not read PDFs. Here is the route from a PDF statement to transactions in your bank register.',
    body: `<h2>What QuickBooks accepts</h2><p>QuickBooks Online takes bank transactions from CSV, QBO, QFX and OFX files. QuickBooks Desktop takes them from QBO (Web Connect) files. Neither reads a PDF, so the statement has to be converted first.</p>
<h2>QuickBooks Online</h2><ol><li>Convert the statement and export either a QBO file or the QuickBooks Online CSV layout (Date, Description, Amount).</li><li>In QuickBooks Online open Bank transactions and choose Upload from file.</li><li>Pick the file, choose the account, and confirm the column mapping if you used CSV.</li><li>Review the transactions in the For review tab.</li></ol>
<h2>QuickBooks Desktop</h2><ol><li>Convert the statement and export a QBO file.</li><li>Choose Banking, Bank Feeds, Import Web Connect File.</li><li>Select the file and link it to the right bank account.</li></ol>
<h2>Things that trip people up</h2><ul><li><b>Duplicates.</b> A QBO file gives each transaction an ID, so re-importing the same file adds nothing twice. CSV has no IDs, so importing a CSV twice doubles the entries.</li><li><b>The bank number.</b> A QBO file names a bank by number and QuickBooks checks it against its list. If an import is refused, this is the usual cause.</li><li><b>Date ranges.</b> Do not import a period that a live bank feed already covers.</li></ul>
<h2>Reconcile afterwards</h2><p>After importing, run QuickBooks' own reconciliation for the statement period. If the conversion was proven against the statement balances first, the reconciliation should clear on the first pass.</p>` },
  { slug: 'scanned-vs-digital-pdf-statements', title: 'Scanned or digital? How to tell what kind of PDF statement you have', lede: 'Two PDFs can look identical and behave completely differently in a converter.',
    body: `<h2>The quick test</h2><p>Open the PDF and try to select a line of text with your mouse. If the words highlight, the PDF is digital: it contains real text. If the whole page highlights as one block, or nothing does, it is a scan: a picture of a statement.</p>
<h2>Why it matters</h2><p>A digital PDF holds every character exactly, so a converter can read amounts with no chance of mistaking a 3 for an 8. A scan has to go through OCR, which guesses characters from pixels and gets some wrong.</p>
<h2>How to get a digital copy</h2><p>Statements downloaded from online banking are digital. If a client sends a scan or a phone photo, ask them to sign in to their bank, open the statements section and download the PDF. Most banks keep several years available.</p>
<h2>If a scan is all you have</h2><p>Use a tool with OCR, then check the result against the statement balances. The converter on this site does not read scans. <a href="{rel}guides/check-a-converted-bank-statement/">The two-minute check</a> works on any tool's output and matters most after OCR.</p>` },
  { slug: 'password-protected-bank-statement-pdf', title: 'Converting a password-protected bank statement PDF', lede: 'Many banks email statements locked with a password. You can convert them without removing the lock first.',
    body: `<h2>Why statements are locked</h2><p>Banks that send statements by email often encrypt the PDF so that only the account holder can open it. The password is usually built from details you know, and the email or the bank's website explains the pattern.</p>
<h2>Convert it directly</h2><p>Drop the locked PDF on the converter. It asks for the password, opens the file in your browser and converts it. The password and the statement both stay on your device.</p>
<h2>Avoid unlock websites</h2><p>Sites that remove PDF passwords need you to upload both the file and its password. For a bank statement that hands a stranger your full account history. A converter that opens the file locally avoids that.</p>
<h2>If the password is refused</h2><p>Check for capital letters and leading zeros, and whether the pattern uses a date in day-month or month-day order. Some banks change the pattern between account types.</p>` },
  { slug: 'what-is-bank-reconciliation', title: 'Bank reconciliation in plain words', lede: 'What it is, why bookkeepers insist on it, and where a converted statement fits.',
    body: `<h2>The idea</h2><p>A bank reconciliation compares two records of the same money: the bank's statement and your own books. When both agree on the closing balance, you know nothing was missed, doubled or mistyped.</p>
<h2>Why differences appear</h2><ul><li>A transaction is in the books and has not reached the bank yet, such as a cheque not yet cashed.</li><li>A transaction is on the statement and missing from the books, such as a bank fee.</li><li>An amount was entered wrongly on one side.</li></ul>
<h2>Where conversion fits</h2><p>Importing a converted statement puts the bank's record into your software. If the conversion lost a row, your reconciliation will fail and you will hunt for an error that came from the import. Proving the conversion first removes that whole class of problem.</p>
<h2>Two checks, two purposes</h2><p>The conversion check asks whether the file matches the statement. The reconciliation asks whether your books match the bank. Do the first so the second means something.</p>` },
];

function guidePage(g, cfg) {
  return {
    path: `guides/${g.slug}/`, app: true, crumbs: [['Guides', 'guides/'], [g.title]],
    title: `${g.title} | ${cfg.brand}`, description: g.lede,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'Article', headline: g.title, description: g.lede, author: { '@type': 'Organization', name: cfg.brand }, publisher: { '@type': 'Organization', name: cfg.brand }, mainEntityOfPage: cfg.siteUrl + `guides/${g.slug}/` }],
    body: `<div class="hero"><h1>${esc(g.title)}</h1><p class="lede">${g.lede}</p></div>
${entry('Guide', `<div class="prose">${g.body}</div>`)}
${entry('Try it', `<h2>Convert a statement and see the proof</h2>${tool}`)}`,
  };
}

export function landingPages(cfg) {
  const B = esc(cfg.brand);
  const byCountry = Object.keys(COUNTRY).map((k) => [COUNTRY[k].name, BANKS.filter((b) => b.country === k)]).filter(([, l]) => l.length);
  const banksIndex = {
    path: 'convert/', app: true, crumbs: [['Banks']],
    title: `Convert bank statements by bank | ${cfg.brand}`,
    description: 'Convert PDF statements from banks in the US, UK, Canada, Australia and India to CSV, Excel and QuickBooks. Nothing is uploaded and every row is checked.',
    body: `<div class="hero"><h1>Statements <em>by bank</em></h1><p class="lede">${B} reads the layout of the statement, so it is not limited to a list. These pages describe what to expect for well-known banks. Your bank is not here? Drop the statement in and read the proof.</p>${tool}</div>
${byCountry.map(([name, list]) => entry(name, `<ul class="chips">${list.map((b) => `<li><a href="{rel}convert/${b.slug}/">${esc(b.name)}</a></li>`).join('')}</ul>`)).join('\n')}`,
  };
  const formatsIndex = {
    path: 'to/', crumbs: [['Formats']],
    title: `Export formats: CSV, Excel, QBO, OFX, QFX, QIF | ${cfg.brand}`,
    description: 'Every file format the converter writes, what each is for and which software imports it.',
    body: `<div class="hero"><h1>Export <em>formats</em></h1><p class="lede">Pick the format your software imports. All of them are built from the same proven set of transactions.</p></div>
${entry('Formats', `<div class="cols">${FORMATS.map((f) => `<div><h3><a href="{rel}to/${f.slug}/">${esc(f.name)}</a></h3><p>${f.lede}</p></div>`).join('')}</div>`)}`,
  };
  const guidesIndex = {
    path: 'guides/', crumbs: [['Guides']],
    title: `Guides to converting and checking bank statements | ${cfg.brand}`,
    description: 'Short, practical guides: converting statements to Excel, importing into QuickBooks, checking a conversion, and handling scanned or password-protected PDFs.',
    body: `<div class="hero"><h1>Guides</h1><p class="lede">Short and practical. Most apply whichever tool you use.</p></div>
${entry('Guides', `<div class="cols">${GUIDES.map((g) => `<div><h3><a href="{rel}guides/${g.slug}/">${esc(g.title)}</a></h3><p>${g.lede}</p></div>`).join('')}</div>`)}
${entry('Who it is for', `<ul class="chips">${AUDIENCES.map((a) => `<li><a href="{rel}for/${a.slug}/">${esc(a.name)}</a></li>`).join('')}</ul>`)}`,
  };
  return [banksIndex, ...BANKS.map((b) => bankPage(b, cfg)), formatsIndex, ...FORMATS.map((f) => formatPage(f, cfg)), ...AUDIENCES.map((a) => audiencePage(a, cfg)), guidesIndex, ...GUIDES.map((g) => guidePage(g, cfg))];
}
