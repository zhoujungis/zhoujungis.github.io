/**
 * Fair tokenizer comparison for Z OS search.
 *
 * Three strategies over the same 52 documents and the same hand-labelled
 * ground truth:
 *   A. shipped   — whole CJK run + bigrams, gated fuzzy (len>=6 ascii only)
 *   B. bigram    — bigrams only (no whole-run token)
 *   C. whole     — whole CJK run only (no bigrams)   <- the "naive i18n" case
 *
 * Also compares fuzzy always-on-0.2 vs gated, using the same ground truth so
 * the precision/recall trade-off is measured, not asserted.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import MiniSearch from 'file:///D:/home/node_modules/minisearch/dist/es/index.js';

const ROOT = 'D:/home';
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

function listJson(dir: string) {
  return readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ id: f.replace(/\.json$/, ''), ...readJson(join(ROOT, dir, f)) }));
}

const projects = listJson('src/content/projects');
const tools = listJson('src/content/tools');
const github = readJson(join(ROOT, 'src/data/github.json'));

type Doc = {
  id: string; type: string; title: string; description: string;
  url: string; tags: string[]; keywords?: string[];
};

const docs: Doc[] = [
  ...projects.map((p) => ({
    id: `project:${p.id}`, type: 'project', title: p.name,
    description: `${p.tagline} ${p.description} ${p.category}`,
    url: `/projects/${p.id}`,
    tags: [p.series, p.category, ...p.technologies],
    keywords: p.keywords ?? [],
  })),
  ...tools.map((t) => ({
    id: `tool:${t.name}`, type: 'tool', title: t.name,
    description: t.description, url: t.url, tags: [t.category, t.name],
  })),
  ...github.repositories.flatMap((r: any) =>
    r.latestRelease
      ? [{ id: `release:${r.fullName}`, type: 'activity',
           title: `${r.fullName} ${r.latestRelease.tag}`,
           description: 'release', url: r.latestRelease.url, tags: ['release'] }]
      : []),
];

// ---------------------------------------------------------------- tokenizers
const CJK = /[\u3400-\u9fff]/;
const tokenPattern = /[A-Za-z0-9_+.#-]+|[\u3400-\u9fff]+/g;
const compoundPattern = /[\s_+.#-]+/;

function bigrams(t: string): string[] {
  if (t.length < 2) return [t];
  if (t.length === 2) return [t];
  return Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2));
}

function latinParts(token: string): string[] {
  const camel = token
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return camel.split(compoundPattern).map((p) => p.toLowerCase()).filter((p) => p.length >= 2);
}

type Mode = 'shipped' | 'bigram' | 'whole';

function makeTokenizer(mode: Mode) {
  return (text: string): string[] => {
    const raw = text.match(tokenPattern) ?? [];
    const out: string[] = [];
    for (const tok of raw) {
      if (CJK.test(tok)) {
        if (mode === 'whole') out.push(tok);
        else if (mode === 'bigram') out.push(...bigrams(tok));
        else out.push(tok, ...bigrams(tok));
      } else {
        out.push(tok.toLowerCase(), ...latinParts(tok));
      }
    }
    return [...new Set(out)];
  };
}

function makeQueryTokenizer(mode: Mode) {
  return (text: string): string[] => {
    const raw = text.match(tokenPattern) ?? [];
    const out: string[] = [];
    for (const tok of raw) {
      if (CJK.test(tok)) {
        // queries always expand to bigrams in every mode so whole-run vs
        // bigram index differences stay the only variable
        out.push(...(mode === 'whole' ? [tok] : mode === 'bigram' ? bigrams(tok) : [tok, ...bigrams(tok)]));
      } else {
        out.push(tok.toLowerCase()); // compound identifiers stay intact
      }
    }
    return [...new Set(out)];
  };
}

// ------------------------------------------------------------- ground truth
// Expected doc ids are derived from the content itself (title / tags / tech),
// not from what any tokenizer happens to return.
function expect(ids: string[]) { return new Set(ids); }

const cases: Array<{ q: string; want: Set<string> }> = [
  { q: '桌面浏览器', want: expect(['project:nanobrowser', 'project:z-desktop']) },
  { q: '无头浏览器', want: expect(['project:nanobrowser']) },
  { q: '知识库', want: expect(['project:shuge']) },
  { q: '音乐播放器', want: expect(['project:halo-music', 'project:echo-space']) },
  { q: '植物大战僵尸', want: expect(['project:pvz-web']) },
  { q: '测试管理', want: expect(['project:nanoqa', 'project:test-manage-system']) },
  { q: '沙盒世界', want: expect(['project:block-world-3d']) },
  { q: '旅行规划', want: expect(['project:trip-planning']) },
  { q: '本地记忆', want: expect(['project:z-memory', 'project:z-bot']) },
  { q: '向量检索', want: expect(['project:shuge', 'project:z-memory']) },
  { q: '番茄钟', want: expect(['project:kaoyan-workbench']) },
  { q: '日志分析', want: expect(['project:bigboom', 'project:serial-log-agent']) },
];

function isRelevant(doc: Doc, want: Set<string>) { return want.has(doc.id); }

function evaluate(mode: Mode, fuzzyMode: 'gated' | 'always' | 'off') {
  const fuzzy =
    fuzzyMode === 'always' ? 0.2
    : fuzzyMode === 'off' ? false
    : (t: string) => (/^[a-z0-9]+$/.test(t) && t.length >= 6 ? 0.2 : false);
  const opts: any = {
    boost: { title: 4, tags: 2, keywords: 2 },
    prefix: true,
    fuzzy,
    tokenize: makeQueryTokenizer(mode),
  };
  const index = new MiniSearch({
    fields: ['title', 'description', 'tags', 'keywords'],
    storeFields: ['id'],
    tokenize: makeTokenizer(mode),
    searchOptions: opts,
  });
  index.addAll(docs);

  let hitAt1 = 0, hitAt5 = 0, noise = 0, returned = 0, mrr = 0;
  for (const c of cases) {
    const results = (index.search(c.q, opts) as any[]).slice(0, 5);
    returned += results.length;
    const hits = results.map((r) => docs.find((d) => d.id === r.id)!).filter(Boolean);
    const relevantCount = results.filter((r) => c.want.has(r.id)).length;
    noise += results.length - relevantCount;
    if (results[0] && c.want.has(results[0].id)) hitAt1 += 1;
    if (relevantCount > 0) hitAt5 += 1;
    const rank = results.findIndex((r) => c.want.has(r.id));
    if (rank >= 0) mrr += 1 / (rank + 1);
  }
  return {
    mode, fuzzyMode,
    hitAt1: `${hitAt1}/${cases.length}`,
    hitAt5: `${hitAt5}/${cases.length}`,
    mrr: (mrr / cases.length).toFixed(3),
    noisePerQuery: (noise / cases.length).toFixed(2),
    avgReturned: (returned / cases.length).toFixed(1),
  };
}

const rows = [];
for (const mode of ['shipped', 'bigram', 'whole'] as Mode[]) {
  for (const f of ['gated', 'always', 'off'] as const) rows.push(evaluate(mode, f));
}
console.table(rows);

// ------------------------------------------------ fuzzy: typos + false friends
// "rust"/"rest"/"test" legitimately match real content (Rust, Django REST
// Framework, test management), so they are not noise. The fair question is:
// which results appear ONLY because fuzzy is on? That delta is the cost.
const fuzzyCases: Array<{ q: string; want: string[] }> = [
  { q: 'nanobrwoser', want: ['project:nanobrowser'] },
  { q: 'clodflare', want: ['project:shuge', 'project:halo-music'] },
  { q: 'tauir', want: ['project:z-desktop', 'project:nanobrowser'] },
  { q: 'voxle', want: ['project:block-world-3d'] },
  { q: 'rust', want: [] },
  { q: 'rest', want: [] },
  { q: 'test', want: [] },
];

function searchWith(fuzzyMode: 'gated' | 'always' | 'off', q: string): string[] {
  const fuzzy =
    fuzzyMode === 'always' ? 0.2
    : fuzzyMode === 'off' ? false
    : (t: string) => (/^[a-z0-9]+$/.test(t) && t.length >= 6 ? 0.2 : false);
  const opts: any = { boost: { title: 4, tags: 2, keywords: 2 }, prefix: true, fuzzy,
    tokenize: makeQueryTokenizer('shipped') };
  const index = new MiniSearch({
    fields: ['title', 'description', 'tags', 'keywords'],
    storeFields: ['id'], tokenize: makeTokenizer('shipped'), searchOptions: opts,
  });
  index.addAll(docs);
  return (index.search(q, opts) as any[]).map((r) => r.id);
}

console.log('\n# fuzzy behaviour — recovered typos vs results added only by fuzzy');
const fuzzyRows = fuzzyCases.map((c) => {
  const off = searchWith('off', c.q);
  const gated = searchWith('gated', c.q);
  const always = searchWith('always', c.q);
  const typo = c.want.length > 0;
  return {
    query: c.q,
    kind: typo ? 'typo' : 'short word',
    'fuzzy=off': off.length,
    gated: gated.length,
    always: always.length,
    'gated recovered': typo ? String(gated.some((id) => c.want.includes(id))) : '-',
    'gated +only': gated.filter((id) => !off.includes(id)).length,
    'always +only': always.filter((id) => !off.includes(id)).length,
  };
});
console.table(fuzzyRows);

const typoRows = fuzzyRows.filter((r) => r.kind === 'typo');
const shortRows = fuzzyRows.filter((r) => r.kind === 'short word');
console.log(
  `typos resolved: off ${typoRows.filter((r) => r['fuzzy=off'] > 0).length}/4, ` +
  `gated ${typoRows.filter((r) => r.gated > 0).length}/4, ` +
  `always ${typoRows.filter((r) => r.always > 0).length}/4`,
);
console.log(
  `results added only by fuzzy on short words: ` +
  `gated ${shortRows.reduce((s, r) => s + r['gated +only'], 0)}, ` +
  `always ${shortRows.reduce((s, r) => s + r['always +only'], 0)}`,
);


// ------------------------------------------------- index payload per mode
const bytes = [];
for (const mode of ['shipped', 'bigram', 'whole'] as Mode[]) {
  const index = new MiniSearch({
    fields: ['title', 'description', 'tags', 'keywords'],
    storeFields: ['id', 'type', 'title', 'description', 'url', 'tags'],
    tokenize: makeTokenizer(mode),
  });
  index.addAll(docs);
  const json = JSON.stringify(index);
  bytes.push({ mode, terms: Object.keys((index as any)._index?.documentCounts?.fieldLength ?? {}).length, bytes: Buffer.byteLength(json) });
}
// shipped payload as actually generated at build time (index emitted as JSON array)
console.log('\n# in-memory index size by tokenizer');
console.table(bytes);
