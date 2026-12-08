/**
 * Status-observation + zero-JS payload measurements for the Z OS article.
 * Reads the real snapshots in D:\home and the real dist/ output.
 */
import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getServiceMetrics, DAY_MS, OBSERVATION_WINDOW_MS, STALE_AFTER_MS } from 'file:///D:/home/src/utils/status.ts';
import { classifyStatus } from 'file:///D:/home/scripts/probe-status.ts';

const ROOT = 'D:/home';
const j = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const status = j('src/data/status.json');
console.log('# status snapshot');
console.log(`services=${status.services.length}`);
for (const s of status.services) {
  const m = getServiceMetrics(s, Date.now());
  console.log(
    `  ${s.id.padEnd(12)} status=${String(s.status).padEnd(11)} checks=${String(s.history.length).padEnd(3)} ` +
    `span=${(m.hasFullWindow ? 'full' : 'partial').padEnd(7)} availability=${m.availability === null ? 'null (collecting)' : m.availability.toFixed(1) + '%'}`,
  );
}

// window math on the real files
console.log('\n# window constants');
console.log(`7-day window = ${OBSERVATION_WINDOW_MS} ms; min span for availability = ${5 * DAY_MS} ms; stale after = ${STALE_AFTER_MS} ms (26 h)`);
const one = status.services[0];
if (one) {
  const times = one.history.map((c: any) => Date.parse(c.checkedAt)).sort((a: number, b: number) => a - b);
  if (times.length) {
    console.log(`  ${one.id}: ${times.length} samples over ${((times[times.length - 1] - times[0]) / 3600000).toFixed(1)} h`);
  }
}

// synthetic probe of the threshold: exactly what classifyStatus does
console.log('\n# classifyStatus thresholds');
for (const ms of [120, 2999, 3000, 3001, 12000]) {
  console.log(`  ${String(ms).padStart(5)} ms -> ${classifyStatus(true, ms)}`);
}
console.log(`  ok=false -> ${classifyStatus(false, 120)};  ok=null -> ${classifyStatus(null, null)}`);

// ---- zero-JS payload: how much of a page is HTML vs JS --------------------
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const dist = join(ROOT, 'dist');
const files = walk(dist);
const html = files.filter((f) => f.endsWith('.html'));
const js = files.filter((f) => f.endsWith('.js'));
const css = files.filter((f) => f.endsWith('.css'));
const sum = (a: string[]) => a.reduce((s, f) => s + statSync(f).size, 0);
const rel = (f: string) => f.slice(dist.length + 1).replace(/\\/g, '/');

console.log('\n# dist payload');
console.log(`files=${files.length} html=${html.length} js=${js.length} css=${css.length}`);
console.log(`html total=${sum(html)} B, js total=${sum(js)} B, css total=${sum(css)} B`);
console.log(`all files=${sum(files)} B`);

for (const route of ['index.html', 'en/index.html', 'projects/index.html', 'search/index.html']) {
  const p = join(dist, route);
  if (!existsSync(p)) continue;
  const htmlBytes = statSync(p).size;
  const text = readFileSync(p, 'utf8');
  const srcs = [...text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const jsBytes = srcs.reduce((s, src) => {
    const f = join(dist, src.replace(/^\//, ''));
    return s + (existsSync(f) ? statSync(f).size : 0);
  }, 0);
  const inline = [...text.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)]
    .reduce((s, m) => s + Buffer.byteLength(m[1]), 0);
  const words = (text.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').match(/[\u4e00-\u9fff]|[A-Za-z]+/g) || []).length;
  console.log(`\n  ${route}: html=${htmlBytes} B, external js=${jsBytes} B (${srcs.length} files), inline js=${inline} B`);
  console.log(`    readable text units in HTML=${words}; JS/HTML ratio=${(jsBytes / htmlBytes).toFixed(2)}x`);
  console.log(`    hydration islands: client:only candidates = ${(text.match(/data-astro-cid|astro-island/g) || []).length} markers`);
}

// ---- shipped search index ------------------------------------------------
console.log('\n# shipped search index');
for (const p of ['search-index.json', 'en/search-index.json']) {
  const f = join(dist, p);
  if (!existsSync(f)) continue;
  const list = j(`dist/${p}`);
  console.log(`  ${p}: ${statSync(f).size} B, ${list.length} documents`);
  const types = list.reduce((acc: Record<string, number>, d: any) => ((acc[d.type] = (acc[d.type] || 0) + 1), acc), {});
  const bytes = Buffer.byteLength(JSON.stringify(list));
  const titles = list.reduce((s: number, d: any) => s + Buffer.byteLength(d.title || ''), 0);
  console.log(`    ${JSON.stringify(types)}; serialized=${bytes} B of which ${titles} B is titles`);
}
