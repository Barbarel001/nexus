# Launch copy, ready to adapt

Replace `SITE` with the live address. Post these yourself, in your own voice, and only keep sentences that are true for you on the day you post. Lines marked ⚠ depend on something you have to do first.

## Show HN

**Title**

> Show HN: BalanceProof – bank statement PDF to CSV/QBO, checked against the balances

**Text**

> I wanted to get transactions out of PDF bank statements without uploading them anywhere, and without wondering whether the converter dropped a row.
>
> BalanceProof runs entirely in the browser (pdf.js for text extraction, plain JS for the rest). There is no backend. The converter pages ship a CSP with `connect-src 'self'`, so the page cannot send your statement anywhere even if it wanted to. You can load it, go offline, and convert.
>
> The part I care about is the check. A statement carries its own answer key: an opening balance, a closing balance, often a running balance per row. After parsing, the tool verifies every row against the running balance and checks that opening + credits − debits equals the closing balance. If a row is missing or a digit is wrong, you get a red stamp and the size of the difference instead of a tidy file that is quietly wrong. The same arithmetic also settles whether an unsigned amount is a debit or a credit.
>
> It handles separate debit/credit columns, section-style US statements, decimal commas, lakh grouping, dates printed once per day, multi-line descriptions, and credit card statements. It does not do OCR, so scans are out.
>
> How it was built: I pointed an AI coding agent at the problem and reviewed what came out. The parser is tested against 23 generated layouts. ⚠ I have since run it on N real statements from M banks; X reconciled first time.
>
> Free: preview, the proof, and CSV. Paid (one-time): Excel, QBO/OFX/QIF, batch.
>
> I would most like to hear about statements that fail. The red stamp tells you it failed; I want to know which layouts cause it.
>
> SITE

Notes: answer every comment for the first few hours. Expect "why not just ask ChatGPT" (answer: try it on a 30-page statement and add up the result) and "client-side licence checks are bypassable" (answer: yes, deliberately; a server would mean receiving people's financial traffic).

## The 45-second demo

It is recorded: `marketing/assets/demo.mp4` (45 seconds, 1280×720, captions, no sound). `npm run demo` records it
again from the built site, so it stays true to the page after every change.

| File | What it is | Where it goes |
|---|---|---|
| `demo.mp4` | the whole film | Product Hunt, LinkedIn, X, the landing page |
| `demo-short.gif` | 20 seconds: the drop, the proof, the missing row | Reddit and forum posts, the README, email |
| `stamp-reconciled.png`, `stamp-missing-row.png` | the two stamps, sharp | any post that takes one picture |

What the film shows, in order:

1. A bank statement PDF. Caption: "Converters hand you a tidy file. But is it complete?"
2. The PDF is dropped on the page. The green stamp lands: "Reconciled to the penny". Hold on the equation.
3. "Here is what a missing row looks like." One row is deleted. The stamp turns red and names the difference, which is
   the amount of the row that went.
4. The network is switched off and the same statement is dropped again. It converts and reconciles.

Say this when you post it, because someone will ask:

- The page in the film is the real page and the conversion is real. The captions, the pointer ring and the last card
  are drawn on top. The "Network: off" badge prints what the browser reports.
- The statement is a generated sample ("Northwind Bank"), not a real bank's. Do not caption it as any real bank.
- The film does not show a file going into QuickBooks, because that import has not been tested. Add that scene only
  after you have done the import yourself.

## Product Hunt

- **Name:** BalanceProof
- **Tagline:** Bank statement PDFs to Excel, proven to the penny
- **Description:** Convert bank statement PDFs to CSV, Excel and QuickBooks files in your browser. Nothing is uploaded. Every row is checked against the balances printed on the statement, so a missing or misread transaction shows up before it reaches your books.
- **Topics:** Accounting, Fintech, Productivity, Privacy
- **First comment:** use the Show HN text, shortened to three paragraphs.

## Indie Hackers / builder communities

> **I launched a bank statement converter into a shrinking category. Here is the bet.**
>
> The category leader said this year that revenue is down because chatbots handle the easy cases. So why build another one?
>
> Because the chatbot answer has a hole: it can drop a row from a long statement and you will not know. My converter checks its own output against the statement's balances and refuses to look confident when the numbers do not add up. It also runs in the browser, so the statement never leaves the device.
>
> Stack: static site, no backend, pdf.js, about 2,500 lines of plain JavaScript, hosted free. Pricing: free CSV, $49 one-time for accounting formats.
>
> I will share the numbers either way. SITE

## Reddit and forum replies

Do not post announcements in r/Accounting, r/Bookkeeping or r/personalfinance. They remove self-promotion. Reply where someone has asked the question, and say it is yours:

> I built a tool for this, so take the recommendation with that in mind. It converts the PDF in your browser (nothing is uploaded) and checks the result against the opening and closing balance on the statement, so you can see whether any row was missed. Free for CSV: SITE
>
> Whatever you use, do the same check yourself: opening balance plus all the amounts should equal the closing balance. If it does not, a row is missing or misread.

Launch posts are fine in r/SideProject, r/SaaS and r/indiehackers. Check each community's rules on the day.

## Short posts

> Every bank statement converter says it is accurate. This one shows its arithmetic: opening balance + every row = closing balance, or it tells you by how much it is off. Runs in your browser, nothing uploaded. SITE

> Asked a chatbot to convert a 40-page bank statement? Add the result up against the closing balance before you import it. Two minutes: SITE/guides/check-a-converted-bank-statement/

> For bookkeepers doing catch-up work: drop a year of PDF statements, get one QuickBooks file, with each month proven against its own closing balance. No upload, no subscription. SITE/for/bookkeepers/
