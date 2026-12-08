/**
 * Repeatable measurement of the hydration tax: same bytes, same DOM, JS off
 * vs on. Reports medians over N runs so the number in the article is not a
 * single noisy sample.
 */
import { chromium } from 'file:///D:/home/node_modules/playwright-core/index.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';

function findChrome() {
  const roots = [join(homedir(), 'AppData/Local/ms-playwright'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
  for (const r of roots) {
    try {
      if (r.endsWith('.exe')) { readFileSync(r); return r; }
      for (const dir of readdirSync(r)) for (const exe of ['chrome-win/chrome.exe', 'chrome-win64/chrome.exe']) {
        const p = join(r, dir, exe); try { readFileSync(p); return p; } catch {}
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
await new Promise((r) => server.listen(4402, '127.0.0.1', r));
const base = 'http://127.0.0.1:4402';

const exe = process.env.CHROME_PATH || findChrome();
const browser = await (exe ? chromium.launch({ executablePath: exe }) : chromium.launch({ channel: 'chrome' }));

const N = 5;
const results = [];
for (const route of ['/', '/projects']) {
  for (const js of [false, true]) {
    const samples = [];
    let indexFetched = null;
    for (let i = 0; i < N; i++) {
      const ctx = await browser.newContext({ javaScriptEnabled: js });
      const page = await ctx.newPage();
      page.on('request', (r) => { if (r.url().includes('search-index')) indexFetched = r.url(); });
      await page.goto(base + route, { waitUntil: js ? 'networkidle' : 'load' });
      const fcp = await page.evaluate(() => {
        const e = performance.getEntriesByType('paint').find((x) => x.name === 'first-contentful-paint');
        return e ? e.startTime : null;
      });
      samples.push(fcp);
      await ctx.close();
    }
    const sorted = samples.filter((s) => s != null).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    results.push({ route, js, median: Math.round(median), min: Math.round(sorted[0]), max: Math.round(sorted[sorted.length - 1]), indexFetched: !!indexFetched });
  }
}
console.table(results);
for (const route of ['/', '/projects']) {
  const off = results.find((r) => r.route === route && !r.js).median;
  const on = results.find((r) => r.route === route && r.js).median;
  console.log(`${route}: JS off ${off}ms -> JS on ${on}ms, delta ${on - off}ms (${((on / off - 1) * 100).toFixed(0)}%)`);
}
console.log(`search-index.json fetched during idle page load: ${results.some((r) => r.indexFetched)}`);

await browser.close();
server.close();
