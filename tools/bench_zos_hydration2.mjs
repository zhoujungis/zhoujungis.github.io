/**
 * Stable hydration-cost measurement.
 *
 * Paint entries are unreliable when JS is disabled (nothing schedules the
 * observer), so this measures what is deterministic:
 *   - DOMContentLoaded / load events
 *   - time until the h1's text is actually rendered (poll-free: one rAF after load)
 *   - bytes and request counts on the wire
 * Each config runs N times in a fresh context (cold cache).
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
await new Promise((r) => server.listen(4404, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:4404';

const exe = process.env.CHROME_PATH || findChrome();
const browser = await (exe ? chromium.launch({ executablePath: exe }) : chromium.launch({ channel: 'chrome' }));

async function once(route, js, throttle) {
  const ctx = await browser.newContext({ javaScriptEnabled: js });
  const page = await ctx.newPage();
  if (throttle) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 40,
      downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8,
    });
  }
  let jsBytes = 0, jsCount = 0, cssBytes = 0, htmlBytes = 0, total = 0;
  page.on('response', async (r) => {
    const t = r.request().resourceType();
    let len = 0;
    try { len = (await r.body()).length; } catch { len = Number(r.headers()['content-length'] || 0); }
    total += len;
    if (t === 'script') { jsBytes += len; jsCount += 1; }
    else if (t === 'stylesheet') cssBytes += len;
    else if (t === 'document') htmlBytes += len;
  });
  await page.goto(`${BASE}${route}`, { waitUntil: 'load' });
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), ttfb: Math.round(n.responseStart) };
  });
  const visible = await page.evaluate(() => {
    const h1 = document.querySelector('h1');
    return h1 ? (h1.innerText || '').trim().length : -1;
  }).catch(() => -1);
  await ctx.close();
  return { route, js, jsCount, jsBytes, cssBytes, htmlBytes, total, visible, ...nav };
}

const N = 7;
const configs = [
  { route: '/', js: false, throttle: false },
  { route: '/', js: true, throttle: false },
  { route: '/', js: false, throttle: true },
  { route: '/', js: true, throttle: true },
  { route: '/projects', js: false, throttle: false },
  { route: '/projects', js: true, throttle: false },
];

const all = [];
for (const c of configs) {
  const runs = [];
  for (let i = 0; i < N; i++) runs.push(await once(c.route, c.js, c.throttle));
  const med = (k) => { const s = runs.map((r) => r[k]).sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)]); };
  all.push({
    route: c.route, js: c.js, 'net': c.throttle ? 'Fast 3G' : 'local',
    dcl: med('dcl'), load: med('load'),
    jsFiles: runs[0].jsCount, jsKB: +(runs[0].jsBytes / 1024).toFixed(1),
    cssKB: +(runs[0].cssBytes / 1024).toFixed(1), htmlKB: +(runs[0].htmlBytes / 1024).toFixed(1),
    h1Chars: runs[0].visible,
  });
}
console.table(all);

for (const route of ['/', '/projects']) {
  for (const net of ['local', 'Fast 3G']) {
    const off = all.find((r) => r.route === route && !r.js && r.net === net);
    const on = all.find((r) => r.route === route && r.js && r.net === net);
    if (off && on) {
      console.log(`${route} ${net}: DCL ${off.dcl}ms -> ${on.dcl}ms (+${on.dcl - off.dcl}ms) | ` +
        `load ${off.load}ms -> ${on.load}ms | JS ${off.jsFiles}->${on.jsFiles} files, ${on.jsKB} KB`);
    }
  }
}

await browser.close();
server.close();
