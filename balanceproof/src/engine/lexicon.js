// lexicon.js — the vocabulary of bank statements (EN + common ES/FR/DE/IT/PT/NL terms).
// All patterns run against lower-cased, space-collapsed line text.

export const BAL_FORWARD = /\b(balance\s+)?(brought|carried)\s+(forward|fwd)\b|\bbalance\s+(b\/f|c\/f|forward|fwd)\b|\bb\/f\b|\bc\/f\b|\b(übertrag|uebertrag|report|riporto|transporte)\b/;
export const BAL_OPEN = /\b(beginning|opening|previous|starting|start|prior|last)\s+(statement\s+|account\s+|ledger\s+|day'?s?\s+|month'?s?\s+|period'?s?\s+|cycle'?s?\s+)?bal(ance)?\b|\bbalance\s+(from|on)\s+(last|previous|prior)\s+statement\b|\bbalance\s+at\s+(start|beginning)\b|\bsaldo\s+(anterior|inicial|iniziale|precedente)\b|\b(alter|vorheriger)\s+(konto)?(saldo|stand)\b|\banfangssaldo\b|\bancien\s+solde\b|\bsolde\s+(précédent|precedent|initial|au\s+d[ée]but)\b|\bvorig\s+saldo\b|\bbeginsaldo\b/;
export const BAL_CLOSE = /\b(ending|end|closing|new|final)\s+(statement\s+|account\s+|ledger\s+)?bal(ance)?\b|\btotal\s+(amount\s+)?(due|outstanding|payable)\b|\b(statement|outstanding|current)\s+bal(ance)?\b|\bbalance\s+at\s+(end|close)\b|\bsaldo\s+(final|nuevo|finale|novo|actual|atual)\b|\bneuer\s+(konto)?(saldo|stand)\b|\b(endsaldo|schlusssaldo)\b|\bnouveau\s+solde\b|\bsolde\s+(final|en\s+fin)\b|\bnieuw\s+saldo\b|\beindsaldo\b/;

export const TOTAL = /^(sub)?totals?\b|^(grand\s+)?total\b|\btotals?\s+(deposits?|withdrawals?|debits?|credits?|che(ck|que)s?|fees?|payments?|purchases?|interest|charges?|additions?|subtractions?|atm|electronic|other|card|for\s+this|this\s+period|year|ytd|paid|money|amount)\b|\btotals?\s*:|^(summe|gesamt|total\s+des|totale|totaal)\b|\byear[- ]to[- ]date\b/;

export const FOOTER = /^page\s+\d+(\s+of\s+\d+)?$|\bpage\s+\d+\s+of\s+\d+\b|^seite\s+\d+|^p[áa]gina\s+\d+|^\d+\s*\/\s*\d+$|\bcontinued\s+on\s+(the\s+)?(next|following|reverse)\b|\bmember\s+fdic\b|\bequal\s+housing\b|\bregistered\s+(office|in\s+england)\b|\bauthori[sz]ed\s+by\s+the\b|\bthis\s+page\s+(is\s+)?intentionally\b|\bplease\s+(examine|review|see|note|retain)\b|\bcustomer\s+service\b|^www\.|\bhttps?:\/\//;

// Section headings. kind: credit | debit | checks | skip | neutral
export const SECTIONS = [
  ['skip', /\bdaily\s+(ledger\s+|ending\s+|account\s+|collected\s+|closing\s+)?bal(ance)?s?\b|\b(ledger|ending)\s+balances?\s+(summary|by\s+date)\b|\bbalance\s+summary\b|\b(account|statement|activity|transaction|interest|fee|fees|rewards?|points|payment|overdraft)\s+summary\b|\bsummary\s+of\b|\binterest\s+(charge\s+calculation|rate|charged?\s+calculation)\b|\bimportant\s+(account\s+)?(information|messages?|notices?)\b|\bhow\s+to\s+(read|balance|reconcile|contact)\b|\bin\s+case\s+of\s+errors\b|\byear[- ]to[- ]date\b|\bfee\s+schedule\b|\b(overdraft|returned\s+item)\s+fees?\s+(summary|year)\b|\brewards\b|\bminimum\s+payment\s+warning\b/],
  ['checks', /^(che(ck|que)s?(\s+paid|\s+cleared|\s+presented|\s+posted)?|paid\s+che(ck|que)s|che(ck|que)s\s+and\s+(other\s+)?(debits|substitute))\b/],
  ['credit', /\bdeposits?(\s+(and|&)\s+(other\s+)?(credits?|additions?))?\b|\b(other|electronic|direct)\s+(credits?|deposits?)\b|\bcredits?\b(?!\s+(card|limit|line))|\badditions?\b|\bpayments?\s+(and|&)\s+(other\s+)?credits?\b|\bpayments?,?\s+credits?\b|\bmoney\s+in\b|\bpaid\s+in\b|\binterest\s+(paid|earned)\b|\b(eingänge|gutschriften|haben|abonos|ingresos|depósitos|crédits|entrées|accrediti|entrate)\b/],
  ['debit', /\bwithdrawals?(\s+(and|&)\s+(other\s+)?(debits?|subtractions?))?\b|\b(other|electronic|atm|card|debit\s+card|pos)\s+(debits?|withdrawals?|purchases?|payments?|subtractions?)\b|\bdebits?\b(?!\s+card\s*$)|\bsubtractions?\b|\bpurchases?(\s+(and|&)\s+(adjustments?|other\s+debits?|cash\s+advances?))?\b|\b(service\s+)?(fees?|charges?)\b|\binterest\s+charged?\b|\bcash\s+advances?\b|\bmoney\s+out\b|\bpaid\s+out\b|\b(ausgänge|lastschriften|soll|cargos|retiros|débits|sorties|addebiti|uscite)\b/],
  ['neutral', /^(transactions?|account\s+activity|transaction\s+(details?|history|activity)|activity|account\s+transactions|posted\s+transactions|standard\s+purchases)\b/],
];

// Column header vocabulary.
export const HDR = {
  date: /^(date|dates|datum|fecha|data|posted|posting|post|trans\.?|tran|txn|value|valuta|buchungstag|wertstellung|valeur|val\.?|dt\.?)$/,
  desc: /^(description|descriptions|details?|particulars|narration|narrative|transactions?|payee|memo|libell[ée]|buchungstext|verwendungszweck|text|concepto|descripci[óo]n|descrizione|descri[çc][ãa]o|omschrijving|type|activity|merchant)$/,
  ref: /^(chq\.?|che(ck|que)#?|ref\.?|reference|ref\.?no\.?|refno\.?|utr)$/,
  debit: /^(withdrawals?|withdrawal\/debits?|debits?|payments?|charges?|subtractions?|soll|cargos?|retiros?|d[ée]bits?|d[ée]bito|sorties|dare|uscite|af|lastschrift|ausgang|ausgaben|dr\.?|out)$/,
  credit: /^(deposits?|deposit\/credits?|credits?|receipts?|additions?|haben|abonos?|dep[óo]sitos?|cr[ée]dits?|cr[ée]dito|entr[ée]es|avere|entrate|bij|gutschrift|eingang|einnahmen|cr\.?|in)$/,
  balance: /^(balance|balances|saldo|solde|kontostand|bal\.?)$/,
  amount: /^(amount|amounts|amt\.?|betrag|umsatz|importe|monto|montant|importo|bedrag|valor|sum)$/,
};

export const CARD_HINTS = [/\bcredit\s+card\b/, /\bminimum\s+(payment|amount)\s+due\b/, /\bpayment\s+due\s+date\b/, /\bcredit\s+(limit|line)\b/, /\bnew\s+balance\b/, /\bprevious\s+balance\b/, /\bcash\s+advances?\b/, /\bannual\s+percentage\s+rate\b|\bapr\b/, /\bavailable\s+credit\b/, /\bcardholder\b|\bcard\s+member\b|\bcardmember\b/];

export const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
