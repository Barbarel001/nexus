#!/usr/bin/env node
// scramble.mjs — save a scrambled copy of a statement's layout, for a bug report or a regression test.
//   node tools/scramble.mjs statement.pdf [out.layout.json] [--password secret]
// Names, account numbers and descriptions are replaced at random. Amounts and dates are kept as printed,
// so treat the output as private unless you are happy to publish those.
import fs from 'node:fs';
import path from 'node:path';
import { loadPages } from './pdf-node.mjs';
import { layoutReport } from '../src/engine/scramble.js';

const args = process.argv.slice(2), pw = args.indexOf('--password');
const password = pw >= 0 ? args.splice(pw, 2)[1] : undefined;
const [file, outArg] = args;
if (!file) { console.error('usage: scramble.mjs statement.pdf [out.layout.json] [--password secret]'); process.exit(2); }
const rep = layoutReport(await loadPages(file, password));
if (!rep) { console.error('no text in this PDF: nothing to report'); process.exit(1); }
const out = outArg || `${path.basename(file).replace(/\.pdf$/i, '')}.layout.json`;
fs.writeFileSync(out, JSON.stringify(rep));
const r = rep.result;
console.log(`${out}: ${r.rows} rows, ${r.status}, ${r.pages} page(s)${rep.faithful ? '' : '  (warning: the scrambled copy does not reproduce this result)'}`);
