// lexicon.js — the vocabulary of bank statements (EN + common ES/FR/DE/IT/PT/NL terms).
// All patterns run against lower-cased, space-collapsed line text.

export const BAL_FORWARD = /承前結餘|承上結餘|承前结余|承上结余|\b(balance\s+)?(brought|carried)\s+(forward|fwd)\b|\bbalance\s+(b\/f|c\/f|forward|fwd)\b|\bb\/f\b|\bc\/f\b|\b(übertrag|uebertrag|report|riporto|transporte)\b/;
export const BAL_OPEN = /\b(beginning|opening|previous|starting|start|prior|last)\s+(statement\s+|account\s+|ledger\s+|day'?s?\s+|month'?s?\s+|period'?s?\s+|cycle'?s?\s+)?bal(ance)?\b|\bbalance\s+(from|on)\s+(last|previous|prior)\s+statement\b|\bbalance\s+at\s+(start|beginning)\b|\bsaldo\s+(anterior|inicial|iniziale|precedente)\b|\b(alter|vorheriger)\s+(konto)?(saldo|stand)\b|\banfangssaldo\b|\bancien\s+solde\b|\bsolde\s+(précédent|precedent|initial|au\s+d[ée]but)\b|\bvorig\s+saldo\b|\bbeginsaldo\b/;
export const BAL_CLOSE = /今期結餘|戶口結餘|賬戶結餘|今期结余|户口结余|账户结余|帐户结余|\b(ending|end|closing|new|final)\s+(statement\s+|account\s+|ledger\s+)?bal(ance)?\b|\btotal\s+(amount\s+)?(due|outstanding|payable)\b|\b(statement|outstanding|current)\s+bal(ance)?\b|\bbalance\s+at\s+(end|close)\b|\bsaldo\s+(final|nuevo|finale|novo|actual|atual)\b|\bneuer\s+(konto)?(saldo|stand)\b|\b(endsaldo|schlusssaldo)\b|\bnouveau\s+solde\b|\bsolde\s+(final|en\s+fin)\b|\bnieuw\s+saldo\b|\beindsaldo\b/;

export const TOTAL = /^(sub)?totals?\b|^(grand\s+)?total\b|\btotals?\s+(deposits?|withdrawals?|debits?|credits?|che(ck|que)s?|fees?|payments?|purchases?|interest|charges?|additions?|subtractions?|atm|electronic|other|card|for\s+this|this\s+period|year|ytd|paid|money|amount|activity|transactions|new)\b|\btotals?\s*:|^(summe|gesamt|total\s+des|totale|totaal)\b|\byear[- ]to[- ]date\b|\btotall?ing\b|\bnumber\s+(of\s+)?(che(ck|que)s|items|transactions|deposits|withdrawals|debits|credits)\b/;

export const FOOTER = /^page\s+\d+(\s+of\s+\d+)?$|\bpage\s+\d+\s+of\s+\d+\b|^seite\s+\d+|^p[áa]gina\s+\d+|^\d+\s*\/\s*\d+$|\bcontinued?\s+(on|to|in)\s+(the\s+)?(next|following|reverse)\b|\bmember\s+fdic\b|\bequal\s+housing\b|\bregistered\s+(office|in\s+england)\b|\bauthori[sz]ed\s+by\s+the\b|\bthis\s+page\s+(is\s+)?intentionally\b|\bplease\s+(examine|review|see|note|retain)\b|\bcustomer\s+service\b|^www\.|\bhttps?:\/\//;

// Section headings. kind: credit | debit | checks | skip | pending | neutral
// pending: a list of items that are not in the balance yet. Its rows are read, and left out if the statement adds up without them.
export const SECTIONS = [
  ['pending', /^reverted\b|\bpending\s+(transactions?|items|activity|charges|debits|credits|deposits|withdrawals|payments|authori[sz]ations?)\b|\b(not\s+yet|to\s+be)\s+posted\b|\bauthori[sz]ations?\s+(on\s+hold|pending)\b|\bscheduled\s+(payments?|transfers?|transactions?)\b/],
  ['skip', /\bdaily\s+(ledger\s+|ending\s+|account\s+|collected\s+|closing\s+)?bal(ance)?s?\b|\b(ledger|ending)\s+balances?\s+(summary|by\s+date)\b|\bbalance\s+summary\b|\b(account|statement|activity|transaction|interest|fee|fees|rewards?|points|payment|overdraft)\s+summary\b|\bsummary\s+of\b|\binterest\s+(charge\s+calculation|rate|charged?\s+calculation)\b|\bimportant\s+(account\s+)?(information|messages?|notices?)\b|\bhow\s+to\s+(read|balance|reconcile|contact)\b|\bin\s+case\s+of\s+errors\b|\byear[- ]to[- ]date\b|\bfee\s+schedule\b|\b(overdraft|returned\s+item)\s+fees?\s+(summary|year)\b|\brewards\b|\bminimum\s+payment\s+warning\b/],
  ['checks', /^(che(ck|que)s?(\s+paid|\s+cleared|\s+presented|\s+posted)?|paid\s+che(ck|que)s|che(ck|que)s\s+and\s+(other\s+)?(debits|substitute))\b/],
  ['credit', /\bdeposits?(\s+(and|&)\s+(other\s+)?(credits?|additions?))?\b|\b(other|electronic|direct)\s+(credits?|deposits?)\b|\bcredits?\b(?!\s+(card|limit|line))|\badditions?\b|\bpayments?\s+(and|&)\s+(other\s+)?credits?\b|\bpayments?,?\s+credits?\b|\bmoney\s+in\b|\bpaid\s+in\b|\binterest\s+(paid|earned)\b|\b(eingänge|gutschriften|haben|abonos|ingresos|depósitos|crédits|entrées|accrediti|entrate)\b/],
  ['debit', /\bwithdrawals?(\s+(and|&)\s+(other\s+)?(debits?|subtractions?))?\b|\b(other|electronic|atm|card|debit\s+card|pos)\s+(debits?|withdrawals?|purchases?|payments?|subtractions?)\b|\bdebits?\b(?!\s+card\s*$)|\bsubtractions?\b|\bpurchases?(\s+(and|&)\s+(adjustments?|other\s+debits?|cash\s+advances?))?\b|\b(service\s+)?(fees?|charges?)\b|\binterest\s+charged?\b|\bcash\s+advances?\b|\bmoney\s+out\b|\bpaid\s+out\b|\b(ausgänge|lastschriften|soll|cargos|retiros|débits|sorties|addebiti|uscite)\b/],
  ['neutral', /^(transactions?|account\s+activity|transaction\s+(details?|history|activity)|activity|account\s+transactions|posted\s+transactions|standard\s+purchases)\b|^(new|recent|current|all)\s+(transactions?|activity)\b|^details?\s+of\s+(transactions?|activity)\b/],
];

// Column header vocabulary.
export const HDR = {
  date: /^(日期|交易日期|記賬日期|记账日期|入賬日期|date|dates|datum|fecha|data|posted|posting|post|trans\.?|tran|txn|value|valuta|buchungstag|wertstellung|valeur|val\.?|dt\.?)$/,
  desc: /^(摘要|交易摘要|交易詳情|交易详情|說明|描述|交易描述|進支詳情|description|descriptions|details?|particulars|narration|narrative|transactions?|payee|memo|libell[ée]|buchungstext|verwendungszweck|text|concepto|descripci[óo]n|descrizione|descri[çc][ãa]o|omschrijving|type|activity|merchant)$/,
  ref: /^(chq\.?|che(ck|que)#?|ref\.?|reference|ref\.?no\.?|refno\.?|utr)$/,
  debit: /^(支出|提取|支取|借方|withdrawals?|withdrawal\/debits?|debits?|payments?|charges?|subtractions?|subtracted|soll|cargos?|retiros?|d[ée]bits?|d[ée]bito|sorties|dare|uscite|af|lastschrift|ausgang|ausgaben|dr\.?|out)$/,
  credit: /^(存入|收入|貸方|贷方|deposits?|deposit\/credits?|credits?|receipts?|additions?|added|haben|abonos?|dep[óo]sitos?|cr[ée]dits?|cr[ée]dito|entr[ée]es|avere|entrate|bij|gutschrift|eingang|einnahmen|cr\.?|in)$/,
  balance: /^(結餘|餘額|余额|原幣結餘|賬戶結餘|账户余额|balance|balances|saldo|solde|kontostand|bal\.?)$/,
  amount: /^(金額|金额|交易金額|交易金额|amount|amounts|amt\.?|betrag|umsatz|importe|monto|montant|importo|bedrag|valor|sum)$/,
};

export const CARD_HINTS = [/\bcredit\s+card\b/, /\bminimum\s+(payment|amount)\s+due\b/, /\bpayment\s+due\s+date\b/, /\bcredit\s+(limit|line)\b/, /\bnew\s+balance\b/, /\bprevious\s+balance\b/, /\bcash\s+advances?\b/, /\bannual\s+percentage\s+rate\b|(?<!\d[\s\-\/.]{0,2})\bapr\b(?![\s\-\/.,]{0,2}(\d{1,2}\b(?![.,]\d)|\d{4}\b))/, /\bavailable\s+credit\b/, /\bcardholder\b|\bcard\s+member\b|\bcardmember\b/];

// Words that say which way a row goes whatever the account type. Used only to notice a statement read the wrong way round.
export const WORDS_IN = /\b(deposits?|payroll|salary|direct\s+dep|refunds?|rebates?|cash\s*back|interest\s+(paid|earned|payment|credit))\b/;
export const WORDS_OUT = /\b(withdrawals?|atm|purchases?|pos|fees?|service\s+charges?|interest\s+charged?|finance\s+charges?|debit|checkcard|cheque|overdraft)\b/;

// Wording that belongs to a deposit account. A bank statement often carries three card terms (previous balance, new balance
// and one line of marketing), so card terms only win when they clearly outnumber these.
export const BANK_HINTS = [/\bdeposits?\b/, /\bwithdrawals?\b/, /\b(checking|chequing|savings|current)\s+account\b|\bchecking\b/, /\b(sort\s+code|ifsc|bsb|routing\s+(number|no\.?))\b/, /\boverdraft\b/, /\bdirect\s+debits?\b|\bstanding\s+orders?\b/, /\binterest\s+(paid|earned)\b|\bannual\s+percentage\s+yield\b/, /\bpaid\s+(in|out)\b|\bmoney\s+(in|out)\b/, /\biban\b/, /\bbank\s+statement\b|\bkontoauszug\b|\brelevé\s+de\s+compte\b|\bestratto\s+conto\b/, /\b(value|booking)\s+date\b|\bvaluta\b|\bbuchungstag\b|\bwertstellung\b/];

// Headings under which nothing belongs to the account's own balance: a balance printed there is a points balance or a
// rate table, and column headings there do not start a transaction table.
export const SKIP_HARD = /\binterest\b|\bfees?\b|\brewards?\b|\bpoints\b|\bmiles\b|\bcash\s*back\b|\bdaily\b|\bby\s+date\b|\byear[- ]to[- ]date\b|\bminimum\s+payment\b|\boverdraft\b/;
// A heading is a title, not part of a sentence.
// a line ruled off with asterisks, dashes or the like at both ends, or made of nothing else
export const RULED = /^[*=_~#-]{3,}.*[*=_~#-]{3,}$|^[*=_~#\s-]{3,}$/;
export const FRAGMENT = /\b(you|we|our|us|if|please|will|may|must|here|any|each)\b|\b(and|or|on|of|the|to|for|with|a|an|by|at|from|is|are|be|that|this|using|about)$/;

export const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
