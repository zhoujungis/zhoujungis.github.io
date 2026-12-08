/**
 * Zero-JS check with a real browser: does the built page render readable
 * content with JavaScript disabled? Uses the site's own Playwright install.
 *
 *   cd D:\home
 *   node ..\zhoujungis.github.io\tools\bench_zos_nojs.mjs
 */
import { chromium } from 'file:///D:/home/node_modules/playwright-core/index.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';

function findChrome() {
  const roots = [
    join(homedir(), 'AppData/Local/ms-playwright'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ];
  for (const r of roots) {
    try {
      if (r.endsWith('.exe')) { readFileSync(r); return r; }
      for (const dir of readdirSync(r)) {
        for (const exe of ['chrome-win/chrome.exe', 'chrome-win64/chrome.exe']) {
          const p = join(r, dir, exe);
          try { readFileSync(p); return p; } catch {}
        }
      }
    } catch {}
  }
  return undefined;
}

const DIST = 'D:/home/dist';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.png': 'image/png', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain',
};

const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (!extname(p)) p = p.replace(/\/?$/, '/index.html');
  let file = join(DIST, p.replace(/^\//, ''));
  try { readFileSync(file); } catch { file = join(DIST, '404.html'); }
  const status = file.endsWith('404.html') ? 404 : 200;
  try {
    res.writeHead(status, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  } catch { res.writeHead(404); res.end('nope'); }
});

await new Promise((r) => server.listen(4399, '127.0.0.1', r));
const base = 'http://127.0.0.1:4399';

const executablePath = process.env.CHROME_PATH || findChrome();

const routes = ['/', '/en/', '/projects', '/en/projects', '/status', '/search'];

for (const jsEnabled of [false, true]) {
  const browser = executablePath
    ? await chromium.launch({ executablePath })
    : await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ javaScriptEnabled: jsEnabled });
  const page = await context.newPage();
  console.log(`\n# javaScriptEnabled=${jsEnabled}`);
  for (const route of routes) {
    const t0 = Date.now();
    const resp = await page.goto(base + route, { waitUntil: jsEnabled ? 'networkidle' : 'load' });
    const ms = Date.now() - t0;
    const text = await page.evaluate(() => {
      const el = document.querySelector('main') || document.body;
      return (el.innerText || '').replace(/\s+/g, ' ').trim();
    });
    const links = await page.$$eval('a[href]', (as) => as.length);
    const h1 = await page.$eval('h1, h2', (e) => (e.textContent || '').trim()).catch(() => '(none)');
    console.log(
      `  ${route.padEnd(12)} ${resp?.status()} ${String(ms).padStart(5)}ms ` +
      `text=${String(text.length).padStart(5)} chars links=${String(links).padStart(3)} h=${JSON.stringify(h1.slice(0, 40))}`,
    );
  }
  await browser.close();
}

server.close();
