import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const DIST = 'D:/home/dist';
const rows: string[] = [];
const p = (s: string) => rows.push(s);

const sitemap = readFileSync(join(DIST, 'sitemap-0.xml'), 'utf8');
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
p(`# sitemap: ${urls.length} URLs`);
p(`  zh=${urls.filter((u) => !u.includes('/en/')).length} en=${urls.filter((u) => u.includes('/en/')).length}`);
p(`  sample: ${urls.slice(0, 3).join(' | ')}`);
const idx = readFileSync(join(DIST, 'sitemap-index.xml'), 'utf8');
p(`  sitemap-index entries=${(idx.match(/<loc>/g) || []).length}`);

p('\n# gzip budget per route');
for (const route of ['index.html', 'en/index.html', 'projects/index.html', 'status/index.html', 'search/index.html']) {
  const f = join(DIST, route);
  const raw = readFileSync(f);
  const text = raw.toString('utf8');
  const srcs = [...text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const js = srcs.map((s) => join(DIST, s.replace(/^\//, '')));
  const jsRaw = js.reduce((a, f2) => a + statSync(f2).size, 0);
  const jsGz = js.reduce((a, f2) => a + gzipSync(readFileSync(f2)).length, 0);
  const css = [...text.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  p(`  ${route}: html ${raw.length} B (gz ${gzipSync(raw).length}) + js ${jsRaw} B (gz ${jsGz}, ${srcs.length} files)`);
  p(`     js files: ${srcs.map((s) => s.split('/').pop()).join(', ')}`);
  p(`     islands (astro-island): ${(text.match(/astro-island/g) || []).length}, css links: ${css.length}`);
}

p('\n# all JS chunks');
const astro = join(DIST, '_astro');
const chunks = readdirSync(astro).filter((f) => f.endsWith('.js'));
let tot = 0, gz = 0;
for (const c of chunks) {
  const b = readFileSync(join(astro, c));
  tot += b.length; gz += gzipSync(b).length;
  p(`  ${c.padEnd(52)} ${String(b.length).padStart(7)} B  gz ${String(gzipSync(b).length).padStart(6)} B`);
}
p(`  total ${chunks.length} chunks: ${tot} B, gzip ${gz} B`);

p('\n# pages that ship zero external JS');
const htmls = [];
function walk(d: string) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (f.endsWith('.html')) htmls.push(f);
  }
}
walk(DIST);
let zero = 0;
for (const f of htmls) {
  const t = readFileSync(f, 'utf8');
  if (!/<script[^>]+src=/.test(t)) zero += 1;
}
p(`  ${zero} / ${htmls.length} html files have no external <script src>`);

console.log(rows.join('\n'));
