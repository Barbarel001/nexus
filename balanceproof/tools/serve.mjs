#!/usr/bin/env node
// serve.mjs — a small static server for looking at the built site.
//   node tools/serve.mjs [dir=dist] [--port 4173] [--base /nexus/]
// --base serves the site under a sub-path, the way a GitHub Pages project site is served.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, d) => { const i = args.indexOf(name); return i < 0 ? d : args[i + 1]; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(root, args[0] && !args[0].startsWith('--') ? args[0] : 'dist');
const port = Number(flag('--port', 4173));
let base = flag('--base', '/'); if (!base.endsWith('/')) base += '/';
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', pdf: 'application/pdf', xml: 'application/xml', txt: 'text/plain; charset=utf-8', wasm: 'application/wasm' };

http.createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const send = async (file, status = 200) => { const data = await fs.readFile(file); res.writeHead(status, { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); };
  try {
    if (!url.startsWith(base)) throw new Error('outside base');
    let file = path.join(dir, url.slice(base.length));
    if (!file.startsWith(dir)) throw new Error('outside dir');
    const st = await fs.stat(file).catch(() => null);
    if (st && st.isDirectory()) { if (!url.endsWith('/')) { res.writeHead(301, { Location: url + '/' }); return res.end(); } file = path.join(file, 'index.html'); }
    await send(file);
  } catch { await send(path.join(dir, '404.html'), 404).catch(() => { res.writeHead(404); res.end('not found'); }); }
}).listen(port, () => console.log(`serving ${path.relative(root, dir)}/ at http://localhost:${port}${base}`));
