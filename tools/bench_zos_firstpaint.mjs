/**
 * Measure the real first-paint network cost in a browser: which requests a
 * route actually makes before it becomes interactive, and which are lazy.
 */
import { chromium } from 'file:///D:/home/node_modules/playwright-core/index.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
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
  const file = join(DIST, p.replace(/^\//, ''));
  let body; try { body = readFileSync(file); } catch { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(body);
});
await new Promise((r) => server.listen(4401, '127.0.0.1', r));
const base = 'http://127.0.0.1:4401';

const exe = process.env.CHROME_PATH || findChrome();
const browser = await (exe ? chromium.launch({ executablePath: exe }) : chromium.launch({ channel: 'chrome' }));

for (const route of ['/', '/projects', '/status']) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const seen = [];
  page.on('response', async (r) => {
    try { const b = await r.body(); seen.push({ url: new URL(r.url()).pathname, type: r.request().resourceType(), bytes: b.length }); } catch {}
  });
  await page.goto(base + route, { waitUntil: 'networkidle' });
  const paint = await page.evaluate(() => {
    const e = performance.getEntriesByType('paint');
    const fcp = e.find((x) => x.name === 'first-contentful-paint');
    return { fcp: fcp ? Math.round(fcp.startTime) : null, dcl: Math.round(performance.now()) };
  });
  const js = seen.filter((s) => s.type === 'script');
  const total = seen.reduce((a, s) => a + s.bytes, 0);
  console.log(`\n${route}  FCP=${paint.fcp}ms  requests=${seen.length}  bytes=${total} (${(total / 1024).toFixed(1)} KB)`);
  console.log(`  scripts: ${js.length} files, ${js.reduce((a, s) => a + s.bytes, 0)} B`);
  js.forEach((s) => console.log(`    ${s.url}  ${s.bytes} B`));
  console.log(`  other: ${seen.filter((s) => s.type !== 'script').map((s) => `${s.url}(${s.bytes})`).slice(0, 8).join(' ')}`);

  // how many bytes arrive before FCP? (i.e. what blocks first paint)
  await ctx.close();
}

// --- gzip on the wire (Cloudflare serves br/gzip; approximate with gzip) ---
console.log('\n# gzip of the critical path for /');
for (const f of ['index.html', '_astro/page.Cze0mStU.js']) {
  const b = readFileSync(join(DIST, f));
  console.log(`  ${f}: ${b.length} B raw, ${gzipSync(b).length} B gzip`);
}

await browser.close();
server.close();
