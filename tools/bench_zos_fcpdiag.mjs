/**
 * Diagnose why FCP differs with JS on/off. Warm-up run + alternating order +
 * richer metrics so the article only claims what is measurable.
 */
import { chromium } from 'file:///D:/home/node_modules/playwright-core/index.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';

function findChrome() {
  for (const r of [join(homedir(), 'AppData/Local/ms-playwright'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe']) {
    try {
      if (r.endsWith('.exe')) { readFileSync(r); return r; }
      for (const d of readdirSync(r)) for (const e of ['chrome-win/chrome.exe', 'chrome-win64/chrome.exe']) {
        const p = join(r, d, e); try { readFileSync(p); return p; } catch {}
      }
    } catch {}
  }
}

const DIST = 'D:/home/dist';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (!extname(p)) p = p.replace(/\/?$/, '/index.html');
  const f = join(DIST, p.replace(/^\//, ''));
  let b; try { b = readFileSync(f); } catch { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream' });
  res.end(b);
});
await new Promise((r) => server.listen(4403, '127.0.0.1', r));

const exe = process.env.CHROME_PATH || findChrome();
const browser = await (exe ? chromium.launch({ executablePath: exe }) : chromium.launch({ channel: 'chrome' }));

async function run(route, js) {
  const ctx = await browser.newContext({ javaScriptEnabled: js });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:4403${route}`, { waitUntil: 'load' });
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(
      performance.getEntriesByType('paint').map((e) => [e.name, Math.round(e.startTime)]),
    );
    const lcp = performance.getEntriesByType('largest-contentful-paint').pop();
    return {
      paints,
      lcp: lcp ? Math.round(lcp.startTime) : null,
      dcl: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      ttfb: Math.round(nav.responseStart),
      domNodes: document.getElementsByTagName('*').length,
      visibleText: (document.body.innerText || '').length,
      theme: document.documentElement.dataset.theme,
      hasJsClass: document.documentElement.classList.contains('js'),
    };
  }).catch(() => null);
  const wall = Date.now() - t0;
  await ctx.close();
  return { route, js, wall, ...(m || {}) };
}

// warm-up
await run('/', false);
await run('/', true);

const rows = [];
for (let i = 0; i < 6; i++) {
  rows.push(await run('/', i % 2 === 0 ? false : true));
  rows.push(await run('/', i % 2 === 0 ? true : false));
}
console.table(rows.map((r) => ({
  js: r.js,
  FCP: r.paints?.['first-contentful-paint'] ?? null,
  FP: r.paints?.['first-paint'] ?? null,
  LCP: r.lcp, DCL: r.dcl, load: r.load, ttfb: r.ttfb,
  nodes: r.domNodes, text: r.visibleText, jsClass: r.hasJsClass, theme: r.theme,
})));

for (const js of [false, true]) {
  const s = rows.filter((r) => r.js === js).map((r) => r.paints?.['first-contentful-paint'] ?? 0).sort((a, b) => a - b);
  console.log(`js=${js}: FCP median ${s[Math.floor(s.length / 2)]}ms  [${s[0]}..${s[s.length - 1]}]`);
}

await browser.close();
server.close();

