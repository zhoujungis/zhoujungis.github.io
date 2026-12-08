/**
 * Bench the real Z OS search module (src/utils/search.ts) against the real
 * content in D:\home. Run with tsx from the z-os project so `minisearch`
 * resolves:
 *   D:\home\node_modules\.bin\tsx D:\zhoujungis.github.io\tools\bench_zos_search.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tokenize, searchDocuments, createSearchIndex, highlightParts } from 'file:///D:/home/src/utils/search.ts';

const ROOT = 'D:/home';
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

const projectsDir = join(ROOT, 'src/content/projects');
const toolsDir = join(ROOT, 'src/content/tools');
const projects = readdirSync(projectsDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ id: f.replace(/\.json$/, ''), ...readJson(join(projectsDir, f)) }));
const tools = readdirSync(toolsDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => readJson(join(toolsDir, f)));

const github = readJson(join(ROOT, 'src/data/github.json'));

const PAGES = [
  'home', 'projects', 'lab', 'tools', 'activity', 'timeline', 'about', 'status',
];

const docs: any[] = [
  ...PAGES.map((key) => ({
    id: `page:${key}`,
    type: 'page' as const,
    title: key,
    description: `${key} page`,
    url: `/${key}`,
    tags: ['page'],
  })),
  ...projects.map((p) => ({
    id: `project:${p.id}`,
    type: 'project' as const,
    title: p.name,
    description: `${p.tagline} ${p.description}`,
    url: `/projects/${p.id}`,
    tags: [p.series, p.category, ...p.technologies],
    keywords: p.keywords,
  })),
  ...tools.map((t) => ({
    id: `tool:${t.name}`,
    type: 'tool' as const,
    title: t.name,
    description: t.description,
    url: t.url,
    tags: [t.category],
  })),
  ...github.repositories.flatMap((r: any) =>
    r.latestRelease
      ? [{
          id: `activity:release:${r.fullName}`,
          type: 'activity' as const,
          title: `${r.fullName} ${r.latestRelease.tag}`,
          description: 'release',
          url: r.latestRelease.url,
          tags: ['release'],
        }]
      : [],
  ),
];

const out: string[] = [];
const log = (s: string) => out.push(s);

log(`docs=${docs.length} projects=${projects.length} tools=${tools.length} releases=${docs.length - PAGES.length - projects.length - tools.length}`);

// ---- 1. tokenization: CJK bigrams -----------------------------------------
const cjkSamples = ['桌面浏览器', '知识库', '音乐', '块状世界', '看板娘'];
log('\n# CJK bigram expansion');
for (const s of cjkSamples) {
  const toks = tokenize(s);
  log(`${s} (${s.length} chars) -> ${toks.length} tokens: ${toks.join(' ')}`);
}

// ---- 2. identifier splitting ----------------------------------------------
const idSamples = ['NanoBrowser', 'block_world_3d', 'WebView2', 'Cloudflare Workers', 'MCP'];
log('\n# identifier splitting');
for (const s of idSamples) {
  log(`${s} -> ${JSON.stringify(tokenize(s))}`);
}

// ---- 3. index build cost ---------------------------------------------------
const t0 = performance.now();
const index = createSearchIndex(docs);
const t1 = performance.now();
const serialized = JSON.stringify(index);
log(`\n# index build: ${(t1 - t0).toFixed(1)} ms, ${Buffer.byteLength(serialized)} bytes in-memory`);

// ---- 4. recall: Chinese query that must find a project ---------------------
const queries = ['桌面浏览器', '无头浏览器', '知识库', '音乐播放器', '植物大战僵尸', 'Tauri'];
log('\n# recall');
for (const q of queries) {
  const hits = searchDocuments(docs, q, 5);
  log(`${q} -> ${hits.length} hits: ${hits.map((h: any) => h.title).join(', ') || '(none)'}`);
}

// ---- 5. compound-identifier precision -------------------------------------
log('\n# compound identifier precision');
const compound = searchDocuments(docs, 'NanoBrowser', 50);
log(`query "NanoBrowser" -> ${compound.length} hits: ${compound.map((h: any) => h.title).slice(0, 8).join(', ')}`);
// counterfactual: what the naive "split everything" tokenizer would return
const naiveDocs = docs.map((d) => ({ ...d, _naive: true }));
log(`(for reference, total docs whose title starts with "Nano": ${docs.filter((d) => d.title.startsWith('Nano')).length})`);

// ---- 6. fuzzy precision on short words ------------------------------------
log('\n# fuzzy threshold');
function fuzzyCount(term: string, always: boolean) {
  const opts = {
    boost: { title: 4, tags: 2, keywords: 2 },
    prefix: true,
    fuzzy: always ? 0.2 : ((t: string) => (/^[a-z0-9]+$/.test(t) && t.length >= 6 ? 0.2 : false)) as any,
  };
  const idx = (createSearchIndex as any)(docs);
  return (idx.search(term, opts) as any[]).length;
}
for (const term of ['rust', 'rest', 'test', 'tauri', 'browser', 'docker']) {
  log(`${term} (len ${term.length}): gated=${fuzzyCount(term, false)} always-on-0.2=${fuzzyCount(term, true)}`);
}

// ---- 7. highlight budget --------------------------------------------------
log('\n# highlight');
const long = 'NanoBrowser 是一个基于 Tauri 2 的桌面浏览器，支持无头自动化与 MCP';
log(JSON.stringify(highlightParts(long, 'tauri mcp 无头 自动化 浏览器 桌面')));
log(JSON.stringify(highlightParts(long, 'tauri mcp 无头 自动化 浏览器 桌面 nano').length) + ' parts');

// ---- 8. shipped index size ------------------------------------------------
for (const p of ['dist/search-index.json', 'dist/en/search-index.json']) {
  try {
    const st = statSync(join(ROOT, p));
    log(`\n${p}: ${st.size} bytes`);
    const list = readJson(join(ROOT, p));
    log(`  entries=${Array.isArray(list) ? list.length : Object.keys(list).length}`);
  } catch {}
}

console.log(out.join('\n'));
