/**
 * Measure what the ETag/If-None-Match cache in scripts/sync-github.ts
 * actually saves against the real GitHub API for this repo's own whitelist.
 *
 * Run:  cd D:\home && .\node_modules\.bin\tsx.cmd D:\zhoujungis.github.io\tools\bench_zos_etag.ts
 * Optional token: set GITHUB_TOKEN to compare authenticated limits.
 *
 * Uses the same two endpoints per repo as the shipped script:
 *   GET /repos/{full_name}
 *   GET /repos/{full_name}/releases?per_page=100
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'D:/home';
const TOKEN = process.env.GITHUB_TOKEN;
const API = 'https://api.github.com';

const dir = join(ROOT, 'src/content/projects');
const repos = [...new Set(
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')).repository as string)
    .filter((r) => typeof r === 'string' && /^https:\/\/(www\.)?github\.com\//.test(r))
    .map((r) => {
      const parts = new URL(r).pathname.split('/').filter(Boolean);
      return `${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    })
    .map((n) => n.toLowerCase()),
)];

const headers: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'zhoujun-dev-snapshot-sync',
  'X-GitHub-Api-Version': '2022-11-28',
};
if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

type Stat = { name: string; endpoint: string; status: number; bytes: number; ms: number };

async function hit(url: string, etag?: string): Promise<{ status: number; bytes: number; ms: number; etag: string | null }> {
  const h = { ...headers };
  if (etag) h['If-None-Match'] = etag;
  const t0 = performance.now();
  const res = await fetch(url, { headers: h, signal: AbortSignal.timeout(20000) });
  const body = await res.text();
  const ms = performance.now() - t0;
  return { status: res.status, bytes: Buffer.byteLength(body), ms, etag: res.headers.get('etag') };
}

async function main() {
const rows: Stat[] = [];
const etags = new Map<string, string>();
let firstPassBytes = 0, firstPassMs = 0;

for (const full of repos) {
  for (const [label, path] of [
    ['repo', `/repos/${full}`],
    ['releases', `/repos/${full}/releases?per_page=100`],
  ] as const) {
    try {
      const r = await hit(`${API}${path}`);
      firstPassBytes += r.bytes;
      firstPassMs += r.ms;
      if (r.etag) etags.set(`${full}|${label}`, r.etag);
      rows.push({ name: full, endpoint: label, status: r.status, bytes: r.bytes, ms: Math.round(r.ms) });
    } catch (e: any) {
      rows.push({ name: full, endpoint: label, status: 0, bytes: 0, ms: 0 });
    }
  }
}

let secondPassBytes = 0, secondPassMs = 0, notModified = 0, ok = 0;
const secondRows: Stat[] = [];
for (const full of repos) {
  for (const [label, path] of [
    ['repo', `/repos/${full}`],
    ['releases', `/repos/${full}/releases?per_page=100`],
  ] as const) {
    try {
      const r = await hit(`${API}${path}`, etags.get(`${full}|${label}`));
      secondPassBytes += r.bytes;
      secondPassMs += r.ms;
      if (r.status === 304) notModified += 1; else ok += 1;
      secondRows.push({ name: full, endpoint: label, status: r.status, bytes: r.bytes, ms: Math.round(r.ms) });
    } catch {
      secondRows.push({ name: full, endpoint: label, status: 0, bytes: 0, ms: 0 });
    }
  }
}

console.log(`repos=${repos.length} requests/run=${repos.length * 2} auth=${TOKEN ? 'token' : 'anonymous'}`);
console.log(`\n# pass 1 (no etag): ${firstPassBytes} bytes, ${Math.round(firstPassMs)} ms total`);
console.log(`# pass 2 (etag):    ${secondPassBytes} bytes, ${Math.round(secondPassMs)} ms total, ${notModified} x 304, ${ok} x 200`);
console.log(`# body bytes saved: ${firstPassBytes - secondPassBytes} (${((1 - secondPassBytes / firstPassBytes) * 100).toFixed(1)}%)`);
console.log(`# largest bodies pass 1:`);
rows.sort((a, b) => b.bytes - a.bytes).slice(0, 6).forEach((r) => console.log(`  ${r.name} ${r.endpoint}: ${r.bytes} B, ${r.ms} ms`));
console.log(`# per-repo saved (top 6):`);
const perRepo = new Map<string, { a: number; b: number }>();
for (const r of rows) { const e = perRepo.get(r.name) ?? { a: 0, b: 0 }; e.a += r.bytes; perRepo.set(r.name, e); }
for (const r of secondRows) { const e = perRepo.get(r.name) ?? { a: 0, b: 0 }; e.b += r.bytes; perRepo.set(r.name, e); }
[...perRepo.entries()].map(([n, e]) => ({ n, saved: e.a - e.b, before: e.a })).sort((x, y) => y.saved - x.saved).slice(0, 6)
  .forEach((e) => console.log(`  ${e.n}: ${e.before} -> ${e.before - e.saved} (saved ${e.saved} B)`));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
