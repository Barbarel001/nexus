#!/usr/bin/env node
// og.mjs — draws the social sharing image (src/site/og.png, 1200x630). Needs Playwright with Chromium.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const cfg = JSON.parse(await fs.readFile(path.join(root, 'site.config.json'), 'utf8'));
const font = (f) => pathToFileURL(path.join(root, 'node_modules', f)).href;
const html = `<!DOCTYPE html><meta charset="utf-8"><style>
@font-face { font-family: A; font-weight: 100 900; font-stretch: 62% 125%; src: url("${font('@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2')}"); }
@font-face { font-family: M; font-weight: 500; src: url("${font('@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2')}"); }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #eef3ec; color: #12261d; font-family: A; padding: 64px 72px; display: grid; grid-template-rows: auto 1fr auto; background-image: repeating-linear-gradient(to bottom, transparent 0 41px, #d3ddd2 41px 42px); }
.b { display: flex; align-items: center; gap: 14px; font: 800 34px A; font-stretch: 118%; }
.b svg { width: 44px; height: 44px; }
h1 { align-self: center; font: 800 78px/1.03 A; font-stretch: 112%; letter-spacing: -0.025em; }
h1 em { font-style: normal; color: #177148; border-bottom: 8px double #177148; }
.eq { font: 500 30px M; display: flex; gap: 22px; align-items: baseline; background: #eef3ec; padding: 8px 0; justify-self: start; }
.eq b { color: #177148; } .eq span:last-child { border-bottom: 6px double #12261d; }
</style><body>
<div class="b"><svg viewBox="0 0 32 32"><path d="M5 14l7 7L27 5" fill="none" stroke="#1c8a55" stroke-width="4.2" stroke-linecap="square"/><path d="M4 26.2h24M4 30h24" stroke="#12261d" stroke-width="1.7"/></svg>${cfg.brand}</div>
<h1>Bank statements to Excel<br>and QuickBooks,<br><em>proven to the penny</em></h1>
<div class="eq"><span>5,234.10</span><span>+</span><span>27,991.89</span><span>−</span><span>5,612.04</span><b>=</b><span>27,613.95</span></div>
</body>`;
const tmp = path.join(root, 'node_modules', '.og.html');
await fs.writeFile(tmp, html);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 } })).newPage();
await page.goto(pathToFileURL(tmp).href); await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(root, 'src/site/og.png') });
await browser.close(); await fs.rm(tmp);
console.log('wrote src/site/og.png');
