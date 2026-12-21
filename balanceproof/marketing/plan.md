# BalanceProof: plan, numbers and positioning

Read the numbers section first. It decides how much of your time this deserves.

## 1. The numbers, without flattery

Confidence labels: **[Fact]** checked, **[Likely]** strong inference, **[Guess]** an assumption to replace with your own data.

- **[Fact]** Revenue so far: $0. There is no checkout connected yet.
- **[Likely]** The head search term ("bank statement converter") gets roughly 1,600 US searches a month. The long tail (bank names, "pdf to qbo", "statement to excel") is several times that.
- **[Likely]** The category is crowded and the best-known tool has said publicly that its revenue is falling because chatbots now do the easy cases. Privacy alone is not a wedge: several one-time-payment, no-upload tools already sell for $19 to $29.
- **[Guess]** A free tool with a paid tier converts 1% to 3% of the people who actually convert a file.

| Converting visitors a month | Buyers at 1.5% | Revenue at $49 |
|---|---|---|
| 300 (a launch week that went fine) | 4 or 5 | about $220 |
| 2,000 (six months of steady work) | 30 | about $1,470 |
| 10,000 (a top-three ranking for the main terms) | 150 | about $7,350 |

$1,000,000 is about 20,400 sales at $49. At 1.5% that is 1.4 million converting visitors, which is more than the whole category sees. **This product is a small, cheap, low-maintenance side income if the distribution work gets done. It is not a million-dollar business as it stands.**

What would change that: a channel with far higher value per customer. The realistic one is firms. A bookkeeping practice that processes hundreds of statements a month will pay $129 without thinking and would pay a yearly fee for OCR, support and a guarantee. Twenty practices found by direct outreach are worth more than a year of search traffic.

## 2. Positioning

**One line:** Bank statements to Excel and QuickBooks, proven to the penny.

**Who it is for, in order of value:**
1. Bookkeepers and accountants doing catch-up work for clients with no bank feed.
2. Tax preparers handling self-employed clients who bring statements instead of books.
3. Owners who need history older than their bank's CSV export goes back.

**What to say:** every converter claims accuracy. This one shows the arithmetic. If the stamp is green, opening balance plus the rows equals the closing balance on the statement, so nothing is missing.

**What not to say:**
- Do not claim it works with a named bank until you have converted a real statement from that bank. The site says "drop it in and the proof tells you" for this reason.
- Do not call it AI. The buyers' fear is an AI silently changing a number. The pitch is the opposite: exact text, checked arithmetic.
- Do not claim "bank-grade security". The honest claim is stronger: the file never leaves the device, and anyone can verify that by going offline.
- Do not claim it is the only converter that checks balances. It is not: a search of the npm registry on 21 December 2026 found other tools advertising "balance-verified" output and "balance reconciliation", and at least one that also runs on the user's own computer. What can be said truthfully is narrower: the proof is on screen for every row, it reacts when a number is edited, and it travels into the Excel file.

**Against each alternative:**
- Upload services (monthly, per page): no upload, no subscription, and a proof.
- Chatbots: they skip or alter rows on long statements and do not tell you. The proof catches exactly that. The guide "How to check a converted bank statement in two minutes" makes this case without attacking anyone.
- Cheap local converters: the proof, the accounting formats, and the reconciliation sheet in the Excel export.

## 3. Price

- **Pro, $49 once.** Subscriptions in this category run $25 to $160 a month. One-time local tools run $19 to $29. $49 sits above the cheap tools because of the proof and the QuickBooks formats, and far below a year of any subscription.
- **Practice, $129 once, up to five people.** This is the tier to sell by outreach.
- **Free:** preview, proof, and three CSV exports a day. The free tier is the marketing. Do not shrink it.
- Test later, one change at a time: $39 against $59 for two weeks each, compared in the payment dashboard.

## 4. Thirty days

**Week 1: find out whether it works on real statements.** Nothing else matters until this is done.
- Convert 20 real statements from at least 10 banks: your own, family, friends, anyone who will sit next to you while you drop the file in. Keep a table: bank, country, green or red, what went wrong.
- Fix the failures, or send the layout description to whoever maintains the code. Each fix becomes a test.
- Switch on checkout and make one real purchase yourself, then refund it.
- Only now add "tested with" claims for banks you have actually converted.

**Week 2: launch where builders are.**
- Show HN (text in `launch-posts.md`). Post Tuesday to Thursday, morning US Eastern. Stay in the thread for the day.
- Product Hunt, Indie Hackers, and the directories listed in `outreach.md`.
- The 45-second demo is recorded (`marketing/assets/demo.mp4`, a 20-second GIF and two screenshots; `npm run demo` records it again). It is the single most reusable asset: put it in every post.

**Week 3: go where the buyers are.**
- Thirty personal emails to bookkeeping practices (templates in `outreach.md`). Offer a free Practice licence for a 15-minute call after they try it. The goal is conversations, not sales.
- Answer existing questions on Reddit and the QuickBooks and Xero community forums where people ask how to convert a PDF statement. Disclose that it is your tool.

**Week 4: read the results and decide.**
- Search Console: which pages get impressions. Write two more guides for the queries that show up.
- If five or more practices used it on real work, build what they asked for (probably OCR and a yearly support plan) and price it for firms.
- If nobody outside launch-day traffic converted a file, stop putting time in. The site costs nothing to leave running.

## 5. Search

The site ships 72 pages built for specific queries: one per bank, one per export format, one per audience, and six guides. Search traffic takes months on a new address and needs links.

- Buy a domain before launch. A `github.io` subpage ranks poorly and looks temporary.
- The guides are the link magnets. "How to check a converted bank statement in two minutes" is useful to people who never use the tool.
- Earn links the slow way: answer forum questions, get listed in directories, ask any bookkeeper who likes it for a mention on their resources page.
- There are no analytics scripts on the site, by design. Use Search Console for traffic and the payment dashboard for sales.

## 6. Risks

| Risk | What to do |
|---|---|
| Real statements fail more often than the tests suggest | Week 1. The app already fails loudly: a red stamp, never a silent wrong file |
| Chatbots keep getting better at this | Sell the proof and the privacy, which a chatbot upload cannot offer |
| Other converters already check balances, so the proof alone is not a moat | Compete on the combination (nothing uploaded, one payment, proof shown per row) and on being found: the bank and format pages and the guides are the real asset |
| Real layouts keep failing | Each failure becomes a test through the "Report it" link. Budget an hour per new bank layout in the first month |
| The Pro lock is bypassed | Accepted. See the README |
| A bank objects to its name on a page | The pages are descriptive and carry a non-affiliation notice. Remove a page on request |
| Refund abuse | 14-day refunds through the payment provider. Keep the rate under watch, change nothing until it is a pattern |
