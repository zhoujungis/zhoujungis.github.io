/**
 * Prove the "add a project = add a JSON file" claim by measuring what the
 * content layer actually enforces. Runs the real math: kinds of failures that
 * Zod + the i18n test would catch.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'D:/home/src/content/projects';
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
const projects = files.map((f) => ({ file: f, ...JSON.parse(readFileSync(join(dir, f), 'utf8')) }));
console.log(`projects=${projects.length}`);

// Which fields every project actually satisfies today?
const required = ['name','series','category','status','tagline','description','featured','displayOrder','repository','technologies','features','architecture','accent','keywords'];
const optional = ['logo','cover','websiteUrl','downloadUrl'];
const coverage = {};
for (const k of [...required, ...optional]) {
  coverage[k] = projects.filter((p) => p[k] !== undefined && p[k] !== null).length;
}
console.log('\n# field presence across 30 projects');
for (const [k, v] of Object.entries(coverage)) {
  const tag = required.includes(k) ? 'required' : 'optional';
  console.log(`  ${k.padEnd(14)} ${String(v).padStart(2)}/30  ${tag}`);
}

// Distributions that the enum constraints guard
const by = (k) => {
  const m = new Map();
  for (const p of projects) m.set(p[k], (m.get(p[k]) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
console.log('\n# series distribution (enum: 6 values)');
for (const [k, v] of by('series')) console.log(`  ${String(k).padEnd(8)} ${v}`);
console.log('\n# status distribution (enum: 5 values)');
for (const [k, v] of by('status')) console.log(`  ${String(k).padEnd(14)} ${v}`);

console.log('\n# featured / displayOrder');
console.log(`  featured=true: ${projects.filter((p) => p.featured).length}`);
const orders = projects.map((p) => p.displayOrder).sort((a, b) => a - b);
console.log(`  displayOrder range ${orders[0]}..${orders[orders.length-1]}, duplicates=${orders.length - new Set(orders).size}`);

// accent regex compliance + how many would break a naive #rrggbb parse
const badAccent = projects.filter((p) => !/^#[0-9a-fA-F]{6}$/.test(p.accent));
console.log(`\n# accent values: ${projects.length} present, ${badAccent.length} violate /^#[0-9a-fA-F]{6}$/`);
console.log(`  distinct accents: ${new Set(projects.map((p) => p.accent.toLowerCase())).size}`);

// repository host check: how many would be dropped by the whitelist
const dropped = projects.filter((p) => {
  try {
    const u = new URL(p.repository);
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return true;
    return u.pathname.split('/').filter(Boolean).length !== 2;
  } catch { return true; }
});
console.log(`\n# repository whitelist: ${projects.length - dropped.length}/${projects.length} accepted, ${dropped.length} dropped`);
const uniq = new Set(projects.map((p) => p.repository.toLowerCase()));
console.log(`  unique repos: ${uniq.size} (dedupe saved ${projects.length - uniq.size} duplicate request(s))`);

// translation coverage: count keys inside each language block
const contentTs = readFileSync('D:/home/src/i18n/content.ts', 'utf8');
const zhBlock = contentTs.slice(contentTs.indexOf('zh: {'), contentTs.indexOf('en: {'));
const enBlock = contentTs.slice(contentTs.indexOf('en: {'), contentTs.indexOf('export const tool'));
const ids = files.map((f) => f.replace(/\.json$/, ''));
const keyRe = /^\s{4}'?([a-z0-9-]+)'?: \{/gm;
const keysIn = (block) => new Set([...block.matchAll(keyRe)].map((m) => m[1]));
const zhKeys = keysIn(zhBlock);
const enKeys = keysIn(enBlock);
console.log(`\n# i18n overlay keys: zh=${zhKeys.size} en=${enKeys.size} (projects=${ids.length})`);
console.log(`  projects missing from zh overlay: ${ids.filter((id) => !zhKeys.has(id)).length}`);
console.log(`  projects missing from en overlay: ${ids.filter((id) => !enKeys.has(id)).length}`);
console.log(`  en is a superset of zh: ${[...zhKeys].every((k) => enKeys.has(k))}`);
