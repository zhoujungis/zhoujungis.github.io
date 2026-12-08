import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const D = 'D:/home/dist';
for (const f of ['index.html', 'about/index.html', 'projects/nanodb/index.html', 'search/index.html', 'en/index.html']) {
  const t = readFileSync(join(D, f), 'utf8');
  const islands = (t.match(/<astro-island\b/g) || []).length;
  const comps = [...new Set([...t.matchAll(/component-url="([^"]+)"/g)].map((m) => m[1]))];
  const srcs = [...t.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  console.log(`${f}: islands=${islands} extScripts=${srcs.length} comps=[${comps.map((c) => c.split('/').pop()).join(', ')}]`);
}
