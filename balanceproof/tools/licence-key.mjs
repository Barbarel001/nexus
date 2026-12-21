#!/usr/bin/env node
// licence-key.mjs — makes a licence key for the "key" provider: a checkout link (a Stripe Payment Link, for one)
// that sends the buyer back to /activate/ with the key in the address.
//
//   node tools/licence-key.mjs                    a new key: prints the key, its hash and the address to give the checkout
//   node tools/licence-key.mjs --save             the same, and adds the hash to site.config.json (provider becomes "key")
//   node tools/licence-key.mjs --hash BP-XXXX-…   the hash of a key you already have (add --save to store it)
//   node tools/licence-key.mjs --drop HASH        takes a hash out of site.config.json (after a key has leaked)
//
// The key is a secret. It belongs in the payment provider's "after payment" address and nowhere else.
// Only its SHA-256 goes into site.config.json, because that file and the built site are public.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newKey, hashKey, pretty } from '../src/app/key.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), val = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const file = val('--config') ? path.resolve(val('--config')) : path.join(root, 'site.config.json');
const cfg = JSON.parse(await fs.readFile(file, 'utf8'));
const store = async () => fs.writeFile(file, JSON.stringify(cfg, null, 2) + '\n');
const hashes = () => (cfg.checkout.keyHashes = cfg.checkout.keyHashes || []);

if (args.includes('--drop')) {
  const h = val('--drop'), before = hashes().length;
  cfg.checkout.keyHashes = hashes().filter((x) => x !== h);
  if (cfg.checkout.keyHashes.length === before) { console.error('That hash is not in site.config.json.'); process.exit(1); }
  await store();
  console.log(`Removed. ${cfg.checkout.keyHashes.length} key(s) remain valid. Rebuild and publish the site for this to take effect.\nBrowsers where the old key was already activated stay unlocked until their storage is cleared.`);
  process.exit(0);
}

if (args.includes('--hash') && !val('--hash')) { console.error('Give the key after --hash.'); process.exit(2); }
const key = args.includes('--hash') ? pretty(val('--hash')) : newKey();
const hash = await hashKey(key);
const site = cfg.siteUrl.endsWith('/') ? cfg.siteUrl : cfg.siteUrl + '/';
let saved = '';
if (args.includes('--save')) {
  cfg.checkout.provider = 'key';
  if (!hashes().includes(hash)) hashes().push(hash);
  await store();
  saved = `\nSaved: the hash is in ${path.relative(process.cwd(), file) || file} and checkout.provider is "key".`;
}

console.log(`key       ${key}
hash      ${hash}
address   ${site}activate/?key=${key}
${saved}
What to do with them:
  1. Keep the key out of git, chat rooms and screenshots. Anyone who has it can unlock Pro.
  2. In your payment provider, set the page shown after payment to the address above.
     Stripe: Payment Links > your link > After payment > "Don't show confirmation page" > paste the address.
  3. ${saved ? 'Commit site.config.json' : 'Put the hash in checkout.keyHashes in site.config.json (or run this again with --hash KEY --save), commit'} and publish the site.
  4. Put the checkout link itself in checkout.proUrl (or practiceUrl).
Use one key per product, so a leak of one can be fixed without touching the other.`);
