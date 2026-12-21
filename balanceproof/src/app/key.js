// key.js — licence keys for the "key" provider: a checkout link (a Stripe Payment Link, for one) that sends the buyer
// back to /activate/ with the key in the address. Runs in the browser and in Node (tools/licence-key.mjs).
// A key looks like BP-7K2M-9QXD-4TRW-HJ6C. The site stores only the SHA-256 of each valid key, so the page can check
// a key on the buyer's device without knowing a valid one and without asking any server.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // 32 symbols, no I, L, O or U: nothing to misread

// What is hashed: capitals and digits only, with the letters people mistype put back (O for 0, I and L for 1).
export const tidy = (k) => String(k).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
export const pretty = (k) => { const t = tidy(k); return /^BP[0-9A-Z]{16}$/.test(t) ? `BP-${t.slice(2).match(/.{4}/g).join('-')}` : String(k).trim(); };

export async function hashKey(k) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tidy(k)));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 16 symbols of 5 bits each: 80 random bits, far beyond guessing.
export function newKey() {
  return pretty('BP' + [...crypto.getRandomValues(new Uint8Array(16))].map((b) => ALPHABET[b & 31]).join(''));
}
