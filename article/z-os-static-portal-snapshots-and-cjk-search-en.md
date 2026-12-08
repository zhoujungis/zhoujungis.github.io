---
title: "A portal for 30 projects: build-time snapshots and CJK search"
slug: z-os-static-portal-snapshots-and-cjk-search-en
cover_image: /photos/z-os-portal-cover.png
date: 2026-12-08
tags: [Astro, TypeScript, Static Site, Search, Project Practice]
---

> Who this is for: anyone with a pile of scattered side projects who wants a portal that can stand on its own; anyone adding site search to a Chinese-language site and getting schooled by "I typed two characters and got nothing"; and anyone who wants to know whether a static site can avoid lying to its readers. The answer is yes, but the price is that every number needs a source.
> Stack: Astro 7 (`output: 'static'`), TypeScript in strict mode, Zod 4 content schemas, Vue 3 islands, MiniSearch 7, Tailwind v4, Cloudflare Pages. The build reads only snapshot files committed to the repo. At runtime the site makes zero outbound requests.
> TL;DR: 30 applications, 5 tools, 76 indexable routes, a 140-file 4.9 MB build. Three rules hold it together: the build never touches the network, modules without a trustworthy source get hidden, and the body copy survives without JavaScript. Three measurements back those rules. The GitHub snapshot drops from 1,215,354 bytes to 0 under ETag revalidation, with all 60 requests returning 304. Chinese search lifts a whole-token index from 3/12 first-hit to 11/12 hit-at-five once bigrams are added. Six core routes still render 2,128 to 6,500 characters of readable text with `JavaScriptEnabled=false`, and the home page's h1 text length is byte-identical with JS on.
> Reading time: roughly 46 minutes. Level: advanced.

**Contents**

- Why a portal when the blog exists
- Three rules that cannot be broken
- Content model: turning JSON into a compile-time contract
- When to trust a snapshot: tests and CI
- Snapshot one: the GitHub whitelist
- Measured: 1,215,354 bytes to zero
- The three states of a failed sync
- Snapshot two: the blog feed, discovered not hardcoded
- Snapshot three: probing with a redirect whitelist
- Why the status page says "collecting data"
- Search, layer one: Chinese is not made of words
- Measured: 3/12 whole-token, 11/12 bigram
- Search, layer two: compound identifiers must not fan out
- Search, layer three: fuzzy needs a threshold
- Measured: 2/4 typos rescued, 0 versus 14 false hits
- Index size: the 90 KB / 79 KB / 57 KB trade
- Search, layer four: highlighting and where it falls short
- No JS: rescuing body copy from JavaScript
- Measured: six routes, two browser configs
- The real cost of hydration: what 110 KB buys
- Bilingual: one implementation, two route trees
- 82 documents: the shape of a build-time index
- CSP and `_headers`: static sites are not attack-free
- Launch checklist
- FAQ
- Closing

---

## Why a portal when the blog exists

I already have a blog. It writes long pieces. The trouble with long pieces is that they are good at exactly one thing: going deep on a single subject. They are bad at telling you how many things this person has actually built, which ones still work, and what has been moving lately.

So that information lives in three places: a GitHub profile (repos and releases), the blog (articles), and a handful of separately deployed Cloudflare Pages sites (the live demos). When you want to show someone "I have built 30 of these", you have to walk them through three sites.

The portal exists to fix that. It has to answer four questions, and each one needs a verifiable source:

1. **What exists?** Thirty applications across six families: `Nano/` for lightweight desktop tools, `Z/` for local-first AI, `Halo/` for music and immersive experiences, `Cloud/` for Cloudflare-native products, `Play/` for games and 3D, and `Craft/` for engineering efficiency and quality.
2. **Which ones actually work right now?** Only entries with a `websiteUrl` are clickable. Nothing gets a fake download link.
3. **What is moving?** The latest release and most recent public push for each repo, plus manually confirmed milestones.
4. **Are the services alive?** Low-frequency probe records for six whitelisted services.

All four questions share one property: **the answers do not live in the product code. They live in the outside world.** And the one thing a static site must never do is ask the outside world a question at build time.

That gives the project its first rule: the build reads snapshots, nothing else.

Here are the conclusions up front. The rest of the article proves them.

- **The snapshot must sync incrementally in CI.** An unconditional pass over the GitHub API pulls 1,215,354 bytes. With `If-None-Match` it becomes 0 bytes and 60 out of 60 requests return 304. The forty-second round trip turns into pure latency.
- **A failed sync must not block the build.** Every repo carries one of three states: `success`, `stale`, or `unavailable`. A repo that has never synced has `null` fields, not zeroes.
- **Chinese search cannot split on words.** A whole-token index manages 3/12 first-place hits across twelve Chinese queries. With bigrams it reaches 9/12 first place and 11/12 at five.
- **Body copy has to survive without JS.** Not one of the 80 built HTML files hides its content behind client rendering. Six core routes render 2,128 / 3,947 / 4,507 / 6,500 / 1,159 / 203 characters with JavaScript disabled.

## Three rules that cannot be broken

Before the first line of code, the project set three rules. They ended up dictating almost every implementation detail.

**Rule one: the build never touches the network.**

An Astro build with `output: 'static'` should be a pure function: same input, same output. The moment a `fetch` sneaks in, that stops being true. A network hiccup changes the output, and you can no longer reproduce the build you shipped three days ago.

So every piece of external data goes through a snapshot: `src/data/github.json`, `src/data/blog.json`, `src/data/status.json`. The build reads those three files. Syncing happens in GitHub Actions, and the workflow commits the changes back to the repo.

**Rule two: hide modules without a trustworthy source.**

This is the rule you are most likely to break yourself. An empty page looks bad, so you are tempted to drop in a placeholder logo, estimate an availability figure, or invent a download URL that is "coming soon".

In this project, the `lab` and `milestones` collections sat empty for a long time. The directory existed, the schema existed, the page existed, and there were zero records. The page rendered an empty state. `logo` and `cover` are optional fields. When they are missing, the card falls back to a wordmark. It does not use a framework default icon, and it does not generate a fake screenshot of a product interface.

The status page follows the same logic. It is not called an SLA. It is called an observation log. Without enough history, the availability figure is `null` and the page says "collecting data".

**Rule three: body copy does not depend on JavaScript.**

This one dictated the component architecture. Astro's island model makes it very easy to slide into "Vue everywhere", because writing Vue is more comfortable. But then the page content lives inside a JS bundle, and with JS disabled or a failed chunk load the reader gets a blank page.

So every page implementation in `src/views/` is an `.astro` component that emits static HTML. Only four things are Vue islands: the theme toggle, the mobile menu, the command palette, and the project filters. Their shared property is that **the page remains readable without them**.

The three rules sound like fussiness, but each one maps to a concrete failure: an unreproducible build, data that lies, a blank page.

## Content model: turning JSON into a compile-time contract

The thirty projects live in thirty JSON files, loaded by Astro's `glob` loader and validated with Zod:

```ts
const projects = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/projects' }),
  schema: z.object({
    name: z.string(),
    series: z.enum(['Nano', 'Z', 'Halo', 'Cloud', 'Play', 'Craft']),
    category: z.string(),
    status: z.enum(['released', 'active', 'experimental', 'archived', 'planned']),
    tagline: z.string(),
    description: z.string(),
    featured: z.boolean().default(false),
    displayOrder: z.number().int(),
    repository: z.url(),
    technologies: z.array(z.string()),
    features: z.array(z.string()),
    architecture: z.array(z.string()),
    logo: z.string().optional(),
    cover: z.string().optional(),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    websiteUrl: z.url().optional(),
    downloadUrl: z.url().optional(),
    keywords: z.array(z.string()).default([]),
  }),
});
```

Four parts of that schema do real work rather than decoration.

**`series` is an enum, not a string.** Misspell a family name and the build fails. Across thirty hand-written files, `"Halo"` versus `"halo"` is invisible to the human eye and instant to the enum.

**`repository` is `z.url()`, not `z.string()`.** And it is not just for display. The GitHub sync script derives its whitelist by reading these thirty files. A malformed value silently drops a repo from the sync, and nothing reports it.

**`accent` carries a regex.** Each project has a brand color in `#RRGGBB`, and that color lands in an inline `style` attribute. It must therefore be a safe literal. The regex enforces a real security boundary, not a formatting preference.

**`logo` and `cover` are optional.** This is rule two expressed in the type system. A project without artwork is valid, and you are not forced to invent a path for it.

The important part is that **any invalid field fails the build**. That is Zod's biggest contribution here. It converts a problem that would surface at runtime, a missing field on a page, into a build-time failure.

Alongside the schema sits a translation overlay, `src/i18n/content.ts`. Chinese may override only the fields it needs to change. English must supply `category`, `tagline`, `description`, `features`, and `architecture` for every project, or the unit test fails. That layer never looks at a page; it only looks at data. `tests/unit/i18n.test.ts` iterates all thirty projects and asserts that both languages have an overlay.

Once those constraints are in force, the real distribution across thirty files looks like this:

```
# field presence across 30 projects
  name           30/30  required
  series         30/30  required
  category       30/30  required
  status         30/30  required
  tagline        30/30  required
  description    30/30  required
  featured       30/30  required
  displayOrder   30/30  required
  repository     30/30  required
  technologies   30/30  required
  features       30/30  required
  architecture   30/30  required
  accent         30/30  required
  keywords       30/30  required
  logo            8/30  optional
  cover          12/30  optional
  websiteUrl      7/30  optional
  downloadUrl     0/30  optional

# series distribution (enum: 6 values)
  Nano     8    Craft    6    Z        5
  Cloud    5    Play     4    Halo     2

# status distribution (enum: 5 values)
  released       17
  active         13

# featured / displayOrder
  featured=true: 8
  displayOrder range 10..300, duplicates=0

# accent values: 30 present, 0 violate /^#[0-9a-fA-F]{6}$/
  distinct accents: 28

# repository whitelist: 30/30 accepted, 0 dropped
  unique repos: 30 (dedupe saved 0 duplicate request(s))

# i18n overlay keys: zh=30 en=30 (projects=30)
  projects missing from en overlay: 0
```

Four readings from that output.

**One: `logo` exists on only 8 of 30, `cover` on 12.** So twenty-two projects have no logo and eighteen have no cover art. If optional fields were not truly optional, those forty gaps would become forty placeholder icons or forty invented screenshots. **Rule two is not fussiness. It is the only correct exit from those gaps.**

**Two: `downloadUrl` is 0 of 30.** Every project is either a web app or distributed through releases, and none of them wants a download button. The field stays in the schema so there is a home for it when a desktop installer appears, not so it can be filled in today.

**Three: `status` uses only 2 of its 5 enum values** (`released` at 17, `active` at 13), leaving `experimental`, `archived`, and `planned` empty. That is honest too: with no experimental projects, there should be no entries in an experimental state.

**Four: `displayOrder` spans 10 to 300 with no duplicates.** The spacing of ten (10, 20, 30, …) exists so a future project can be inserted between two others without renumbering everything. `duplicates=0` describes the current state, but the schema does not guarantee it: `z.number().int()` accepts duplicates. **That is a constraint I deliberately did not enforce**, because renumbering weights is far cheaper than landing on a duplicate and patching it by hand. Enforcing it would mean adding a test assertion that fails the first time someone inserts a project, which mostly gets in the way.

## When to trust a snapshot: tests and CI

Everything claimed about build-time snapshots depends on one premise: **every field in a snapshot is watched by a test or a schema**. Otherwise "the build never touches the network" merely relocates uncertainty from runtime to build time.

The project has 30 unit tests and 22 E2E cases. Here is a real run:

```
 ✓ tests/unit/status.test.ts     (4 tests)   17ms
 ✓ tests/unit/search.test.ts     (9 tests)   39ms
 ✓ tests/unit/i18n.test.ts       (8 tests)   67ms
 ✓ tests/unit/snapshots.test.ts  (9 tests)   59ms

 Test Files  4 passed (4)
      Tests  30 passed (30)
   Duration  607ms
```

The four files divide the work along the same lines as the sections above.

**`snapshots.test.ts` (9 tests)** covers the pure-function halves of the three sync scripts. It checks that GitHub normalization preserves zero values without leaking private fields, that draft releases are ignored in favor of the latest non-draft, that failures keep the previous snapshot or mark it unavailable, that only declared feed links are discovered, that summaries drop tags and scripts and decode entities, and that status probing rejects redirects outside the whitelist. **All of those are pure functions.** The tests never issue a request, because `normalizeRelease`, `normalizeSummary`, and `findFeedLinks` do not depend on the network.

That is the project's most important testability decision: **separate "issue the request" from "interpret the response"**. The sync entry points (`syncGitHub`, `syncBlog`) do go online, but every part that can plausibly be wrong lives in a pure function. So the suite runs in 59 ms, needs no fetch mocking, and never fails because GitHub rate-limited us.

**`search.test.ts` (9 tests)** covers tokenization and retrieval. Its content overlaps heavily with the comparison experiment above: Chinese whole-run plus bigrams, English camel case and hyphen splitting, retrieval by name, tech stack, and Chinese description, no fuzzy on short terms, no fan-out on compounds, title weighted above body, empty query returns empty, and highlight segmentation.

**`i18n.test.ts` (8 tests)** covers bilingual correctness. The most important case iterates every value in `ui.en` and **fails on any empty string**. Another iterates all thirty projects and asserts a bilingual overlay exists. That is how the "zh=30, en=30, missing=0" result stays true: it does not depend on me remembering to fill it in.

**`status.test.ts` (4 tests)** covers the three constants. No data stays `unknown`, more than 26 hours counts as stale, less than five days of coverage shows no availability figure, and a full window counts `operational` plus `degraded`. **Those four cases are exactly the four judgments in the "collecting data" section**, no more and no fewer.

E2E adds 22 cases across Desktop Chrome and Pixel 5, so 44 runs in practice. They target what an end user can actually observe: every core route renders with correct title, language, canonical, and hreflang; language switching preserves path and query string; both editions expose 30 applications and 8 featured projects; project filters compose and reset; the command palette supports keyboard search and Escape; `/search?q=` is shareable; theme persists across reload; the mobile menu closes via backdrop, button, and Escape; controls remain usable at 320px; body copy stays readable with JavaScript disabled; content is complete under `prefers-reduced-motion`; the status page does not fake availability; and light, dark, Chinese, and English all pass the basic axe accessibility checks.

Those last two are the same checks I ran by hand earlier, **except CI runs them on every commit and I ran them once**.

The CI split looks like this:

```
verify:  npm ci → npm run check → npm run lint → npm test → npm run build
         → npx playwright install --with-deps chromium → npm run test:e2e
         → (upload test-results on failure, keep 7 days)
         → (upload dist on main, keep 1 day)

deploy:  needs: verify, only on push/workflow_dispatch where ref == refs/heads/main
         → download the dist produced by verify (no rebuild)
         → cloudflare/wrangler-action@v3 pages deploy dist
```

Three details worth copying.

**One: `deploy` downloads `verify`'s `dist` instead of rebuilding.** That makes "what was deployed" and "what was tested" the same artifact. If `deploy` ran `npm run build` again, you would test A and ship B, and the difference might be nothing more than a timestamp.

**Two: `concurrency: ci-${{ github.ref }}` with `cancel-in-progress: true`.** Two pushes to the same branch cancel the first. That saves runner minutes, and more importantly it prevents an older run from finishing last and overwriting the newer one.

**Three: pull requests test but never deploy.** The `deploy` job's `if` requires `push` or `workflow_dispatch`, so a PR-triggered `verify` stops after the E2E suite.

Sync and probing have their own workflows, separate from CI:

```
sync-content.yml   daily at 01:43 UTC: npm run sync → commit + push only if changed
                   → build only if changed → deploy only if changed
probe-status.yml   daily at 01:17 UTC: npm run status:probe → commit + push only if changed
                   → build only if changed → deploy only if changed
```

That "only do the rest if something changed" is the important design:

```bash
git add -- src/data/github.json src/data/blog.json scripts/github-cache.json
if git diff --cached --quiet; then
  echo "Snapshots unchanged"
  echo "changed=false" >> "$GITHUB_OUTPUT"
  exit 0
fi
```

`git diff --cached --quiet` exits zero when there is nothing staged. So "the snapshot did not change" is a normal exit that skips the commit, the build, and the deploy.

**Why does that matter?** Because Cloudflare Pages has a deployment quota on the free tier. If two daily jobs deployed unconditionally, that is sixty deployments a month, most of which produce a byte-identical artifact. The check cuts it down to deployments where the data actually changed.

The cost deserves stating. **A scheduled commit still triggers `ci.yml`'s `verify`, because it is a push to main.** So one sync that changes something runs the full check chain twice: once for the `npm run build` inside the sync workflow, and once in the CI run triggered by the push. I have not optimized that away, because what it buys is "even artifacts produced by the scheduled job go through the full E2E suite". To save it, the sync commit could carry `[skip ci]`, but that trades away validation of snapshot commits.

## Snapshot one: the GitHub whitelist

## Snapshot one: the GitHub whitelist

The first snapshot is GitHub. Its input is not a separate config file. It is the `repository` field of those thirty projects:

```ts
for (const file of files) {
  const project = asRecord(JSON.parse(await readFile(resolve(directory, file), 'utf8')));
  const repository = project?.repository;
  if (typeof repository !== 'string') continue;

  const url = new URL(repository);
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') continue;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) continue;

  const fullName = `${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
  // dedupe case-insensitively
  const dedupeKey = fullName.toLowerCase();
  if (!sources.has(dedupeKey)) sources.set(dedupeKey, { key, fullName });
}
```

The code looks routine, but each line blocks a specific mistake.

The `hostname` check rejects `gitlab.com` and `gitee.com`, and it also rejects a forged `github.com.evil.tld`, because it compares the parsed hostname instead of doing a substring search.

`parts.length !== 2` rejects `github.com/owner`, `github.com/owner/repo/tree/main`, and `github.com/owner/repo/issues`. Only the canonical `owner/repo` shape qualifies.

The `.git` suffix gets stripped, because addresses copied from a terminal very often carry it.

`dedupeKey` is lowercased because GitHub owner and repo names are case-insensitive. Writing the same repo in two different cases across thirty files is an easy accident, and duplicate requests still burn API quota.

**One design trade-off deserves to be stated plainly.** The whitelist comes from content files, not a separate `repos.json`. The upside is that you maintain one list instead of two: adding a project automatically adds a repo to sync. The downside is that **a malformed project file does not error out; it silently removes a repo from the sync**.

My mitigation is a log line. Any file that fails to parse gets `console.warn('Skipping ${file}: ...')` and the loop continues. That line shows up in the CI output. It does not stop the build, and it does not pretend everything is fine.

For each repo the script requests two things:

```ts
const repositoryResponse = await requestGitHub(`${API_ROOT}/repos/${source.fullName}`, ...);
const releaseResponse = await requestGitHub(
  `${API_ROOT}/repos/${source.fullName}/releases?per_page=100`, ...
);
```

The `per_page=100` detail matters more than it looks. Without it, GitHub returns 30 releases by default. That is plenty for most projects, but one repo in this set publishes releases continuously through automation, and its response alone accounts for 74% of total bytes. A hundred is GitHub's maximum page size, so this is the correct way to fetch everything in one request.

## Measured: 1,215,354 bytes to zero

This is the number I trust most in the whole project, because it involves no simulation.

The setup is thirty repos, two requests each (repository metadata plus release list), sixty requests total. The first pass carries no cache headers, which is equivalent to a cold CI run or a lost cache file. The second pass carries `If-None-Match`.

```
repos=30 requests/run=60 auth=token

# pass 1 (no etag): 1215354 bytes, 40730 ms total
# pass 2 (etag):    0 bytes, 34749 ms total, 60 x 304, 0 x 200
# body bytes saved: 1215354 (100.0%)

# largest bodies pass 1:
  zhoujungis/halo_music releases: 899814 B, 2584 ms
  zhoujungis/nanobrowser releases: 22562 B, 559 ms
  zhoujungis/nanodb releases: 21209 B, 574 ms
  zhoujungis/z-desktop releases: 21139 B, 608 ms
  zhoujungis/z-bot releases: 20642 B, 604 ms
  zhoujungis/nanohermes releases: 16150 B, 589 ms
```

Three observations.

**First, the payload saving is 100%, not 98%.** All sixty requests return 304 with an empty body. That is not a coincidence: when `If-None-Match` matches, GitHub answers 304 and sends no body. My first attempt at this measurement used anonymous requests, got rate-limited into 403s, and produced a bogus "98.5% saved, 0 out of 60 were 304" reading. After the limit kicked in, every request returned a 560-byte 403 error body that looked like a saving but was completely wrong. **A cache hit rate measured anonymously means nothing until you confirm `X-RateLimit-Remaining` still has room.**

**Second, 74% of the 1.16 MB comes from one repo.** The `halo_music` release list alone is 899,814 bytes. That is a practical reminder: if your sync applies the same policy to every repo, the total is dominated by whichever one is most active. It also explains why `per_page=100` matters. It compresses those 900 KB into one request instead of ten.

**Third, the round-trip time did not go away.** The first pass took 40,730 ms, the second 34,749 ms. That is roughly a 15% time saving against a 100% bandwidth saving. The reason is trivial: a 304 is still a full HTTP round trip through DNS, TLS, request, and response headers. Only the body is gone. **ETag optimizes bandwidth and parse cost, not latency.**

That distinction matters in CI. The latency of sixty requests accumulates serially, which is why the script wraps them in `Promise.all`. Once bandwidth is no longer the bottleneck, the real constraint becomes the concurrency window, not the 1.16 MB of downloads.

A counterfactual closes the loop. Without the ETag cache, the daily sync would re-download roughly 36 MB of byte-identical content over thirty days. That is not a large number, but it points at the same idea: **caching is not a performance trick. It is basic courtesy about not asking the same question twice.**

## The three states of a failed sync

The ETag cache has an edge case that is easy to overlook: **you receive a 304 but you have no previous data**.

This can happen when the cache file is committed but the snapshot was deleted by accident, or when CI restores `scripts/github-cache.json` but not `src/data/github.json`. Treat a 304 as success in that situation and you end up with an empty snapshot, with every release vanishing from the site.

The script blocks it explicitly:

```ts
if (repositoryResponse.notModified && !previousRepository) {
  throw new Error('Received 304 without a previous repository snapshot');
}
```

The throw lands in an outer `catch` and falls through to the fallback, which has three branches:

```ts
export function mergeRepositorySnapshot(previous, source, next) {
  if (next) return next;                                   // success: fresh data
  if (previous) return copyRepository(previous, 'stale');  // have data: mark stale
  return { /* all null fields */ syncStatus: 'unavailable' }; // never synced
}
```

The difference between `stale` and `unavailable` carries a lot of weight.

**`stale`** means we have data, but it might be old. The page still shows stars and the release version, and those numbers sit next to a timestamp (`lastSuccessfulAt`) that tells you how old they are.

**`unavailable`** means we have never obtained any data for this repo. So `stars: null`, `forks: null`, `language: null`, `latestRelease: null`.

**Why not zero?** Because `stars: 0` and `stars: null` mean entirely different things to a reader. The first says nobody starred this repo. The second says we do not know. Rendering "we do not know" as "zero" is exactly what rule two forbids.

The type system agrees: `stars: number | null`, never `number`. TypeScript forces you to handle the `null` at render time.

One more detail: **nulls stay out of sorting and aggregation.** If the page shows a total star count, it may only sum non-null values and must state how many repos are unavailable. Otherwise a single failed sync shrinks the total, and the change looks like someone unstarred the project.

## Snapshot two: the blog feed, discovered not hardcoded

The second snapshot is the blog post list. It is simpler than GitHub, but one design choice is worth explaining.

The usual approach hardcodes the feed URL, `https://blog.zhoujun.dev/rss.xml`. This project does not. It fetches the blog home page first, then looks for `<link rel="alternate">`:

```ts
for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
  const attributes: Record<string, string> = {};
  for (const attribute of match[0].matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const name = attribute[1]?.toLowerCase();
    if (name && name !== 'link') {
      attributes[name] = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
    }
  }

  const rel = attributes.rel?.toLowerCase().split(/\s+/) ?? [];
  const type = attributes.type?.toLowerCase().split(';')[0].trim();
  if (!rel.includes('alternate') || !type || !FEED_TYPES.has(type) || !attributes.href) continue;
  ...
}
```

`FEED_TYPES` holds `application/rss+xml` and `application/atom+xml`.

Three things make this worth the extra code.

**It accepts both RSS and Atom.** The blog switched feed formats once, and this script needed no change.

**`rel` is split on whitespace rather than compared for equality.** A multi-value declaration like `rel="alternate stylesheet"` is handled correctly. Using `rel === 'alternate'` would miss it.

**`type` has its `; charset=utf-8` suffix cut before comparison.** This is the easiest trap to fall into. `application/rss+xml; charset=utf-8` and `application/rss+xml` are different strings but the same MIME type.

Then comes a candidate loop. Every discovered feed URL gets tried, and the first success writes the snapshot:

```ts
for (const candidate of candidates) {
  try {
    const feed = await fetchText(candidate);
    const posts = parseFeed(feed.text, feed.url);
    await writeFile(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    return snapshot;
  } catch (error) {
    lastError = error as Error;
  }
}
```

**Why not just take the first one?** Because a home page may declare several feeds: site-wide, per-category, per-comment-stream. The order is not guaranteed, and the first is not necessarily usable. Trying them all costs a few requests and buys "one broken link does not fail the whole sync".

Summary normalization deserves a look too:

```ts
export function normalizeSummary(value: unknown): string {
  const withoutBlocks = textValue(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  return decodeEntities(withoutBlocks.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
```

The order is: remove `<script>` and `<style>` including their contents, then strip all remaining tags, then decode entities, then collapse whitespace.

Deleting the script and style contents rather than just their tags matters because `content:encoded` in a feed frequently carries inline scripts and stylesheets. Strip only the tags and the script source turns into body copy, which then shows up as a wall of `function(){...}` in the portal's search results.

There is an assertion for this: `tests/unit/snapshots.test.ts` checks that summaries drop tags, drop scripts, and decode entities.

## Snapshot three: probing with a redirect whitelist

The third snapshot is service status, and it is more dangerous than the first two because **it actively issues requests**, and it issues them against services outside my control.

The configuration is a whitelist:

```ts
export const services = [
  { id: 'blog',        name: 'Blog',          url: 'https://blog.zhoujun.dev' },
  { id: 'music',       name: 'Music',         url: 'https://music.zhoujun.dev/' },
  { id: 'routewise',   name: 'Routewise',     url: 'https://routewise-ai.pages.dev/' },
  { id: 'happy-games', name: 'Happy Games',   url: 'https://happy-games.pages.dev/' },
  { id: 'block-world', name: 'Block World 3D',url: 'https://block-world-3d.pages.dev/' },
  { id: 'echo-space',  name: 'Echo Space',    url: 'https://echo-space-run.pages.dev/' },
] as const satisfies readonly ServiceDefinition[];
```

`as const satisfies` earns its keep here. `as const` keeps `id` and `url` as literal types (`'blog'` rather than `string`), while `satisfies` still enforces the `ServiceDefinition` shape. The literal types let `ALLOWED_ORIGINS` be derived precisely, and the shape check fails compilation if a `url` goes missing.

The real defense lives in `getWithLimitedRedirects`:

```ts
const nextUrl = new URL(location, currentUrl);
if (nextUrl.protocol !== 'https:' || !ALLOWED_ORIGINS.has(nextUrl.origin)) {
  throw new Error('Redirect outside service whitelist');
}
```

This blocks one specific attack: **your service answers 302 and points somewhere else**.

If the probe follows redirects blindly, then "I am probing my own blog" can become "I am probing any URL the attacker chooses". Turning this into an SSRF toy is easy. An attacker only needs `blog.zhoujun.dev` to answer 302 toward an internal address, and the probe will issue that request on their behalf.

Four constraints stack up here:

1. `redirect: 'manual'`, so nothing follows automatically.
2. Every hop checks `protocol === 'https:'`, blocking downgrade to http.
3. Every hop checks that `origin` is in the whitelist, blocking external hosts.
4. At most five hops, blocking redirect cycles.

`await cancelBody(response)` runs before every discarded redirect response:

```ts
async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}
```

Without the cancel, an unread body holds the connection open. Six services with up to five redirects each piles up zombie connections fast.

The timeout uses `AbortController` with ten seconds:

```ts
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
```

An easy mistake hides in the cleanup: `finally` must call `clearTimeout(timeout)`. Without it, the timer survives a fast response, and the Node process refuses to exit until it fires. The probe looks done and the process just sits there.

## Why the status page says "collecting data"

This is my favorite design decision in the project, because it is a choice to refuse a prettier page.

Probe results fall into three buckets:

```ts
export function classifyStatus(responseOk, responseMs) {
  if (responseOk === null) return 'unknown';
  if (!responseOk) return 'outage';
  if (responseMs === null) return 'unknown';
  return responseMs > 3000 ? 'degraded' : 'operational';
}
```

The 3,000 ms threshold is not arbitrary. A static page on the Cloudflare edge typically shows a TTFB between tens and hundreds of milliseconds, so three seconds already feels like waiting.

The page then does three things with the raw data:

```ts
const isStale = !Number.isFinite(checkedAt) || now - checkedAt > STALE_AFTER_MS;
const status = isStale ? 'unknown' : service.status;
const hasFullWindow = history.length > 1 && last - first >= FULL_WINDOW_MIN_SPAN_MS;
const available = history.filter(
  (check) => check.status === 'operational' || check.status === 'degraded',
).length;
return {
  status,
  availability: hasFullWindow ? (available / history.length) * 100 : null,
  ...
};
```

Three constants: `STALE_AFTER_MS = 26 hours`, `FULL_WINDOW_MIN_SPAN_MS = 5 days`, `OBSERVATION_WINDOW_MS = 7 days`.

That yields three situations the page must render differently.

**Case one: the sample is too old.** The probe job died more than 26 hours ago. The last record still says `operational`, but it no longer describes the present. So the status is forced to `unknown` and `responseMs` becomes `null`. **Never show a green light that might be wrong.**

**Case two: not enough history span.** Ten samples, all from the last two hours. Computing availability here is meaningless: 100% uptime over two hours says nothing. So `availability` is `null` and the page reads "collecting data". Five days is the gate, seven days is the window.

**Case three: does `degraded` count as available?** Yes. Both `operational` and `degraded` count as available samples. That is a deliberate definition: **slow is a form of up; only down is down.** Counting only `operational` would let a single 3.1-second wobble dent the availability figure, even though the reader did get a page.

The actual state of the page, from the current snapshot:

```
services=6
  blog        status=operational checks=1 span=partial availability=null (collecting)
  music       status=operational checks=1 span=partial availability=null (collecting)
  routewise   status=operational checks=1 span=partial availability=null (collecting)
  happy-games status=operational checks=1 span=partial availability=null (collecting)
  block-world status=operational checks=1 span=partial availability=null (collecting)
  echo-space  status=operational checks=1 span=partial availability=null (collecting)
```

All six are `operational` (just probed), but each has exactly one sample spanning zero hours. So **none of them show an availability figure. All six read "collecting data".**

That is the honest rendering. Had I computed 100% from a single operational sample, the page would look great and the number would carry no information. It would only mean "we probed once and that time it worked".

One implementation detail deserves mention: **window pruning**.

```ts
export function pruneHistory(history, now = new Date()) {
  const end = now.getTime();
  const start = end - ROLLING_WINDOW_MS;
  return history
    .filter((check) => {
      const checkedAt = Date.parse(check.checkedAt);
      return Number.isFinite(checkedAt) && checkedAt >= start && checkedAt <= end;
    })
```

Note the `checkedAt <= end` half. Without an upper bound, a record timestamped in the future (clock skew, a timezone typo) stays in the window forever and inflates the span, flipping `hasFullWindow` to `true` on bad data. **A window is a two-sided interval, not just "after the start".**

## Search, layer one: Chinese is not made of words

The most common mistake in Chinese site search is importing the whitespace-tokenizer intuition.

English is `the quick brown fox`, and splitting on spaces gives you words. Chinese is 桌面浏览器, with no spaces inside. So is that one word or three?

MiniSearch's default tokenizer splits on whitespace and punctuation. For 桌面浏览器 it produces **a single token**: 桌面浏览器. The index therefore remembers only that whole string.

The consequence: search for 浏览器 and you get zero results. The index holds 桌面浏览器, the query is 浏览器, and there is no prefix relationship either (the prefix would be 桌面浏…). Prefix matching cannot save you.

That is the fundamental problem with a whole-token index: **it requires the reader's input to exactly match the string remembered at index time.**

This project runs two tracks at once:

```ts
function expandCjk(token: string): string[] {
  if (token.length < 2) return [token];
  const grams =
    token.length === 2
      ? [token]
      : Array.from({ length: token.length - 1 }, (_, i) => token.slice(i, i + 2));
  return [token, ...grams];
}
```

A Chinese run emits **the whole string plus every bigram**:

```
桌面浏览器 (5 chars) -> 5 tokens: 桌面浏览器 桌面 面浏 浏览 览器
知识库     (3 chars) -> 3 tokens: 知识库 知识 识库
音乐       (2 chars) -> 1 tokens: 音乐
块状世界   (4 chars) -> 4 tokens: 块状世界 块状 状世 世界
看板娘     (3 chars) -> 3 tokens: 看板娘 看板 板娘
```

A few details matter.

**Two-character runs produce no bigrams**, because the run is already the bigram. 音乐 is one token, not two.

**Bigrams slide by character, not by word.** The bigrams of 桌面浏览器 are 桌面, 面浏, 浏览, 览器. 面浏 is not a word, and that is the built-in cost of the approach: it trades some noise for recall. But note that 浏览 and 览器 are genuinely useful fragments. Searching 浏览 hits, and so does 览器.

**The query side expands too, with its own function:**

```ts
function queryTokenize(text: string): string[] {
  const tokens = text.match(tokenPattern) ?? [];
  return [
    ...new Set(
      tokens.flatMap((token) =>
        /^[\u3400-\u9fff]+$/.test(token) ? expandCjk(token) : [token.toLowerCase()],
      ),
    ),
  ];
}
```

Chinese queries expand to the whole string plus bigrams. English queries **stay intact** via `token.toLowerCase()`. That asymmetry is deliberate, and the next section explains it.

The `[\u3400-\u9fff]` range deserves a note. It is not just the CJK Unified Ideographs block (`\u4e00-\u9fff`); it also covers Extension A (`\u3400-\u4dbf`), where rare characters and some dialect-specific glyphs live. Using `\u4e00-\u9fff` drops them into the Latin branch as one opaque token, and then they cannot be found.

## Measured: 3/12 whole-token, 11/12 bigram

I built a three-way comparison over the same 52 documents, the same twelve Chinese queries, and the same hand-labeled expected results.

The three strategies:

- **A. shipped**: whole run plus bigrams plus gated fuzzy (the implementation above)
- **B. bigram**: bigrams only, no whole-run token
- **C. whole**: whole-run token only, no bigrams (the "naive i18n" version)

The expected results were labeled from the content itself, not inferred from whatever a tokenizer happened to return. 桌面浏览器 should surface `nanobrowser` and `z-desktop`. 日志分析 should surface `bigboom` and `serial-log-agent`.

```
┌─────────┬───────────┬───────────┬────────┬─────────┬─────────┬───────────────┬─────────────┐
│ (index) │ mode      │ fuzzyMode │ hitAt1 │ hitAt5  │ mrr     │ noisePerQuery │ avgReturned │
├─────────┼───────────┼───────────┼────────┼─────────┼─────────┼───────────────┼─────────────┤
│ 0       │ 'shipped' │ 'gated'   │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 1       │ 'shipped' │ 'always'  │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 2       │ 'shipped' │ 'off'     │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 3       │ 'bigram'  │ 'gated'   │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 4       │ 'bigram'  │ 'always'  │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 5       │ 'bigram'  │ 'off'     │ '9/12' │ '11/12' │ '0.833' │ '1.83'        │ '3.2'       │
│ 6       │ 'whole'   │ 'gated'   │ '3/12' │ '3/12'  │ '0.250' │ '0.00'        │ '0.3'       │
│ 7       │ 'whole'   │ 'always'  │ '3/12' │ '3/12'  │ '0.250' │ '0.00'        │ '0.3'       │
│ 8       │ 'whole'   │ 'off'     │ '3/12' │ '3/12'  │ '0.250' │ '0.00'        │ '0.3'       │
└─────────┴───────────┴───────────┴────────┴─────────┴─────────┴───────────────┴─────────────┘
```

Four readings.

**One: whole-token recall is catastrophic.** `3/12` first place, `3/12` at five, MRR 0.250. Nine of twelve queries return not a single relevant document in the top five. `avgReturned 0.3` says most queries return nothing at all.

**Two: bigrams lift hit-at-five from three queries to eleven.** The one miss is 番茄钟 (pomodoro). The expected result is `kaoyan-workbench`, whose description mentions focus sessions and generated white noise but never the word pomodoro. That is not a tokenization problem. **The content does not contain the term, and no tokenizer can fix that.** The query is a useful reminder that retrieval is capped by the content, not the algorithm.

**Three: shipped and bigram are identical.** That is an honest negative result. On this dataset, keeping the whole-run token **buys nothing**. The reason is direct: a whole-run token only matches when the reader types the complete string, and in that case the bigrams match too, because they are substrings of the run and MiniSearch's prefix matching plus `AND` logic satisfy it anyway. So the whole token is redundant.

Why keep it, then? Because it helps highlighting (next section), and because on two-character runs it is the only token. The cost is 13% larger index. That bill gets paid in the index-size section.

**Four: noise per query is 1.83.** Each query returns 3.2 results on average, 1.83 of which are not in the labeled set. That sounds high until you put it in context: `avgReturned 3.2` means result lists are already very short, so there is no "scroll three pages and still nothing" failure mode. Meanwhile the `whole` strategy's `0.00` noise is nothing to brag about. It returns 0.3 results on average, and the noise is low because it returns almost nothing at all.

**Zero results and zero noise are entirely different things**, and that is the easiest confusion in retrieval evaluation.

## Search, layer two: compound identifiers must not fan out

The English side has the opposite problem: over-splitting.

If `NanoBrowser` gets split on every capital letter, you get `nano` and `browser`. That is good for the index, because searching `browser` should find it. It is a disaster for queries:

```ts
// Queries keep compound identifiers intact so "NanoBrowser" does not also
// match every unrelated "Nano" project; the index still stores the parts.
```

So indexing and querying use two different tokenizers.

**Index side** (`expandToken`) splits:

```ts
const camel = token
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
const parts = camel
  .split(compoundPattern)
  .map((part) => part.toLowerCase())
  .filter((part) => part.length >= 2);
return [lower, ...parts];
```

Measured:

```
NanoBrowser        -> ["nanobrowser","nano","browser"]
block_world_3d     -> ["block_world_3d","block","world","3d"]
WebView2           -> ["webview2","web","view2"]
Cloudflare Workers -> ["cloudflare","workers"]
MCP                -> ["mcp"]
```

The two regexes split camel case the standard way. `([a-z0-9])([A-Z])` breaks between a lowercase or digit and an uppercase, so `nanoBrowser` becomes `nano Browser`. `([A-Z]+)([A-Z][a-z])` breaks between an uppercase run and an uppercase-plus-lowercase, so `HTTPServer` becomes `HTTP Server`. Without the second rule, `HTTPServer` stays as one blob.

`filter((part) => part.length >= 2)` drops single-character fragments. The `d` in `block_world_3d` is not a useful search term.

**Query side** (`queryTokenize`) does not split:

```ts
tokens.flatMap((token) =>
  /^[\u3400-\u9fff]+$/.test(token) ? expandCjk(token) : [token.toLowerCase()],
)
```

English queries pass through, lowercased only. And so:

```
query "NanoBrowser" -> 2 hits: NanoBrowser, zhoujungis/NanoBrowser v0.0.4
```

Two results: the project itself and one release entry. Had the query also split into `nano` plus `browser`, results would fan out across every `Nano*` project. Six titles in this repo start with `Nano`: NanoAPI, NanoBrowser, NanoDB, NanoHermes, NanoQA, NanoSSH.

**This is a division of labor where the index optimizes recall and the query optimizes precision.** Storing redundant fragments in the index is what lets "search browser" find `NanoBrowser`. Not splitting the query is what makes "search NanoBrowser" hit exactly the one thing.

`compoundPattern` is `[\s_+.#-]+`, worth noting alongside: hyphens, underscores, plus signs, dots, and hashes all act as separators. So `z-os`, `block_world_3d`, `c++`, `node.js`, and `#hashtag` all yield usable fragments.

## Search, layer three: fuzzy needs a threshold

MiniSearch's `fuzzy` option applies an edit-distance tolerance per term. Setting it to `0.2` permits roughly a 20% edit distance.

The problem is that **edit distance is extremely permissive on short words**.

`rust` is four characters, so 20% allows zero or one edit. That makes `rust` match `rest`, `rush`, `dust`, and `must`. And `rest` is a meaningful term in this repo: "Django REST Framework" appears in two projects' tech stacks.

So fuzzy opens only for long terms:

```ts
function fuzzyForTerm(term: string): number | false {
  return /^[a-z0-9]+$/.test(term) && term.length >= 6 ? 0.2 : false;
}
```

All three conditions are load-bearing.

**`/^[a-z0-9]+$/` limits it to lowercase alphanumerics.** Chinese never participates, because edit distance over Chinese is meaningless: change one radical and you have a different character, so fuzzy matching over Chinese only manufactures false hits. Identifiers with hyphens or dots do not participate either, because their structure carries more signal than character similarity.

**`length >= 6` is the threshold.** Six characters allowing one edit is "one mistyped letter". Four characters allowing one edit is "a completely different word".

I set that rule by reading the code, but it was worth measuring whether it pays for itself.

## Measured: 2/4 typos rescued, 0 versus 14 false hits

I tested three fuzzy strategies: gated (the current implementation), always-on at `0.2`, and fully off.

Queries split into two groups: four misspellings that should be rescued, and three short words that are real terms and should not be fanned out into false hits.

What I measured is **results that appear only because fuzzy is on**, computed against the fuzzy-off result set as a baseline. The baseline matters because `rust` legitimately matches Rust projects, and those hits are not noise.

```
┌─────────┬───────────────┬──────────────┬───────────┬───────┬────────┬─────────────────┬─────────────┬──────────────┐
│ (index) │ query         │ kind         │ fuzzy=off │ gated │ always │ gated recovered │ gated +only │ always +only │
├─────────┼───────────────┼──────────────┼───────────┼───────┼────────┼─────────────────┼─────────────┼──────────────┤
│ 0       │ 'nanobrwoser' │ 'typo'       │ 0         │ 2     │ 2      │ 'true'          │ 2           │ 2            │
│ 1       │ 'clodflare'   │ 'typo'       │ 0         │ 7     │ 7      │ 'true'          │ 7           │ 7            │
│ 2       │ 'tauir'       │ 'typo'       │ 0         │ 0     │ 0      │ 'false'         │ 0           │ 0            │
│ 3       │ 'voxle'       │ 'typo'       │ 0         │ 0     │ 0      │ 'false'         │ 0           │ 0            │
│ 4       │ 'rust'        │ 'short word' │ 4         │ 4     │ 9      │ '-'             │ 0           │ 5            │
│ 5       │ 'rest'        │ 'short word' │ 5         │ 5     │ 12     │ '-'             │ 0           │ 7            │
│ 6       │ 'test'        │ 'short word' │ 6         │ 6     │ 8      │ '-'             │ 0           │ 2            │
└─────────┴───────────────┴──────────────┴───────────┴───────┴────────┴─────────────────┴─────────────┴──────────────┘
typos resolved: off 0/4, gated 2/4, always 2/4
results added only by fuzzy on short words: gated 0, always 14
```

Three conclusions, and the second one is not entirely flattering.

**One: the threshold works. Zero extra false hits on short words versus fourteen when fuzzy is always on.** `rust` goes from 4 results to 9, `rest` from 5 to 12. Most of the seven extra hits for `rest` are test-related projects, because the two words differ by one letter. A reader searching for "REST API" and getting a pile of test platforms is not fuzzy matching. That is guessing.

**Two: the threshold rescues 2/4, and always-on also rescues 2/4.** So on this dataset the `length >= 6` gate **costs no recall at all**. It is a pure win. The reason is that the two recoverable typos, `nanobrwoser` at eleven characters and `clodflare` at nine, are already above six.

The two that fail are `tauir` (five characters, a transposition of `tauri`) and `voxle` (five characters, `voxel` missing an `e`). Both sit below the gate, so the gate blocks them. **That is the real price of the threshold.** This dataset simply has no matching content to prove the gate earns it. Losing a five-character typo is a concession I made knowingly.

**Three: `nanobrwoser` only works because prefix matching and fuzzy stack.** That detail deserves its own paragraph. MiniSearch's `prefix: true` makes a query term match every indexed term that starts with it. `nanobrwoser` plus one edit lines up with `nanobrowser`. Both mechanisms together do the job; either alone falls short.

## Index size: the 90 KB / 79 KB / 57 KB trade

Tokenization is not free. It directly determines how many distinct terms the index holds.

```
# in-memory index size by tokenizer
┌─────────┬───────────┬───────┐
│ (index) │ mode      │ bytes │
├─────────┼───────────┼───────┤
│ 0       │ 'shipped' │ 90643 │
│ 1       │ 'bigram'  │ 79676 │
│ 2       │ 'whole'   │ 57272 │
└─────────┴───────────┴───────┘
```

Whole-token is 57,272 bytes. Pure bigrams are 79,676. The current implementation is 90,643.

In other words:

- Bigrams cost **39%** more than whole-token.
- The whole-run token costs another **13%** on top of pure bigrams (79,676 to 90,643).

That 13% is exactly the redundant whole-run token from earlier, the one that produced zero recall gain. **It is money spent purely on highlighting and two-character runs.**

Careful though: these are **in-memory index objects**, not the bytes the browser downloads. The actual artifact looks like this:

```
# shipped search index
  search-index.json:    30367 B, 82 documents
    {"page":8,"project":30,"tool":5,"activity":39}; serialized=30367 B of which 1249 B is titles
  en/search-index.json: 31527 B, 82 documents
    {"page":8,"project":30,"tool":5,"activity":39}; serialized=31527 B of which 1422 B is titles
```

Thirty kilobytes. That 30 KB is **a static JSON file generated at build time**, holding the title, description, URL, and tags of 82 documents.

The distinction between the three numbers is what matters:

- **90,643 bytes** is the runtime MiniSearch object: inverted index, term frequencies, field-length table.
- **30,367 bytes** is the document array the browser actually downloads.
- The index object gets **built client-side from those 30 KB**, in 11.5 to 12.1 milliseconds.

So "index size" and "download size" are an order of magnitude apart. A 30 KB JSON over an edge network takes roughly 100 ms, and building from it takes 12. **That cost can absolutely be paid at the moment the reader opens the command palette.**

Which explains why the index loads lazily:

```ts
async function loadIndex() {
  if (index || loading.value) return;
  loading.value = true;
  try {
    const response = await fetch(props.indexUrl);
    if (!response.ok) throw new Error('Search index unavailable');
    documents.value = await response.json();
    index = createSearchIndex(documents.value);
    search();
  } catch {
    loadError.value = true;
  }
}
```

The measurement confirms it stays out of idle page loads:

```
search-index.json fetched during idle page load: false
```

**The index is not downloaded on first paint. It arrives when the reader presses `⌘K` or `Ctrl+K`.** That trade-off is easy to justify: the overwhelming majority of visitors never search, and charging them 30 KB for it is waste.

## Search, layer four: highlighting and where it falls short

Highlighting is easy to underestimate, because it is what convinces a reader that a result is actually right.

```ts
export function highlightParts(text, query) {
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[\s,+/#._\-:;()]+/)
        .filter((term) => term.length >= 2),
    ),
  ].slice(0, 6);
  if (!terms.length) return [{ text, match: false }];
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  return text
    .split(pattern)
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((part) => part.text.length > 0);
}
```

Four design points.

**`escapeRegExp` is mandatory.** A reader typing `c++` or `node.js` would otherwise throw the regex or match something unintended.

**`.slice(0, 6)` caps the number of highlighted terms.** When someone pastes a whole sentence, you do not highlight every word.

**`length >= 2` drops single characters**, which would otherwise paint an entire paragraph.

**`.split(pattern)` with a capture group, then parity.** This is the standard segmenting trick in JS: when `String.split` receives a capturing group, the captured pieces land in the result array interleaved with the plain pieces. Odd indices are matches.

Actual output:

```
[{"text":"NanoBrowser 是一个基于 ","match":false},
 {"text":"Tauri","match":true},
 {"text":" 2 的","match":false},
 {"text":"桌面","match":true},
 {"text":"浏览器","match":true},
 {"text":"，支持","match":false},
 {"text":"无头","match":true},
 {"text":"自动化","match":true},
 {"text":"与 ","match":false},
 {"text":"MCP","match":true}]
```

**Here is the part I did not finish, and it belongs in the article.** The highlighter tokenizes **independently**. It does not reuse `tokenize`. It splits the query on punctuation and does substring matching.

That creates an inconsistency. Search expands 桌面浏览器 into the whole run plus bigrams, so matching depends on bigrams. Highlighting treats 桌面浏览器 as one term, so it only finds those five characters in a row. If the body says 桌面端浏览器 (with an extra 端), highlighting misses it even though search matched.

**The result: a hit can come back from search with no highlight.** That is not a bug (the row still shows, just without the yellow background), but it is a real seam in the experience.

The correct fix is to highlight with bigrams as well, at the price of chopping 桌面浏览器 into separate 桌面 and 浏览 marks, which looks more fragmented. For now I chose conservative highlighting and accepted the occasional miss. I am writing the trade-off down instead of pretending it does not exist.

## No JS: rescuing body copy from JavaScript

This is the most easily misunderstood part of the project.

Astro's island model hides a temptation: Vue components can render pages, so why not write everything in Vue? The answer lives in the "JS failed to load" scenario.

So the page implementations live in `src/views/` as `.astro` components that emit static HTML. Only four things are islands:

```
src/layouts/BaseLayout.astro:102:      client:only="vue"
```

The roster, read straight out of the build:

```
/_astro/ThemeToggle.rtf7hqSu.js
/_astro/MobileNavigation.n8cH2-PC.js
/_astro/CommandPalette.DCWosUJ4.js
/_astro/ProjectFilters.C2EuU_wH.js
```

Their shared property is that **none of them renders body copy**. Without JS the theme toggle falls back to light (the default), the mobile menu degrades into a plain link list, the command palette disappears while `/search` remains, and the project filters disappear while every project still gets listed.

Two details keep "no JS" from meaning "blank page".

**First: the first-paint theme script is inline and synchronous.**

```html
<script>
  (() => {
    document.documentElement.classList.add('js');
    let theme;
    try {
      theme = localStorage.getItem('z-os-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      theme = 'light';
    }
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#FFFFFF' : '#15130F');
  })();
</script>
```

`classList.add('js')` is the switch for the reveal animation:

```css
/* Reveal motion, enabled only when JS is available. */
.js [data-reveal] {
  opacity: 0;
  transform: translateY(12px);
  transition: opacity 480ms ..., transform 480ms ...;
}
.js [data-reveal].is-visible {
  opacity: 1;
  transform: none;
}
```

**Without the `js` class, `[data-reveal]` elements are fully visible.** With it, they start hidden and an `IntersectionObserver` adds `is-visible`.

Reversing that order is a disaster. If the default were `opacity: 0` and JS showed the content, a JS failure would leave the entire page blank. **Visible by default, enhanced by JS** is the only safe arrangement.

`prefers-reduced-motion` gets handled too:

```ts
if (reduce || !('IntersectionObserver' in window)) {
  items.forEach((item) => item.classList.add('is-visible'));
  return;
}
```

**Second: `localStorage` access sits inside `try/catch`.** Safari private mode and some enterprise policies throw outright. Without the guard, the inline script dies after line one, taking `classList.add('js')` and `data-theme` with it.

The ordering deserves a note: `classList.add('js')` sits **outside** the `try`. It cannot fail, and it is the precondition for every animation. Keeping it before the `try` decouples "is JS available" from "can we read localStorage".

## Measured: six routes, two browser configs

Theory aside, let me measure it. Local Chrome, JavaScript disabled and enabled, a static server feeding `dist/`, reading each route's text length and link count.

```
# javaScriptEnabled=false
  /            200   683ms text= 2128 chars links= 73 h="写软件，写到能用。"
  /en/         200   146ms text= 3947 chars links= 73 h="I write softwareuntil it works."
  /projects    200   180ms text= 4507 chars links= 63 h="三十个应用，一个目录。"
  /en/projects 200   176ms text= 6500 chars links= 63 h="Thirty applications,one directory."
  /status      200    92ms text= 1159 chars links= 36 h="系统 状态。"
  /search      200    80ms text=  203 chars links= 31 h="搜索 全部内容。"

# javaScriptEnabled=true
  /            200  1302ms text= 2128 chars links= 73 h="写软件，写到能用。"
  /en/         200   698ms text= 3947 chars links= 73 h="I write softwareuntil it works."
  /projects    200   723ms text= 4507 chars links= 63 h="三十个应用，一个目录。"
  /en/projects 200   809ms text= 6500 chars links= 63 h="Thirty applications,one directory."
  /status      200   664ms text= 1159 chars links= 36 h="系统 状态。"
  /search      200   666ms text=  174 chars links= 30 h="搜索 全部内容。"
```

The three columns that matter are **identical** under both configs: `text` length, `links` count, and `h` heading text.

The home page renders 2,128 characters and 73 links, identical with JS on and off. `/projects` renders 4,507 characters and 63 links, identical. English `/en/projects` renders 6,500 characters and 63 links, identical.

**The only difference is `/search`: 203 characters versus 174.** That difference is the search input box. With JS off the box is inert, but the surrounding copy is still there, and the page says plainly that search needs JS. That is designed degradation rather than a hole.

Here is the build payload alongside it:

```
# dist payload
files=140 html=80 js=11 css=12
html total=3714171 B, js total=122815 B, css total=115484 B
all files=4922083 B

# sitemap: 76 URLs
  zh=38 en=38
```

Eighty HTML files (76 indexable routes plus two 404 pages and two search pages), eleven JS chunks totaling 122,815 bytes, twelve CSS files totaling 115,484 bytes, 4.9 MB overall, most of it project cover art.

One negative result is worth printing: **not one of the 80 HTML files is free of `<script src>`.**

```
0 / 80 html files have no external <script src>
```

So no page is truly zero-JS. Every page mounts three islands (theme toggle, mobile menu, command palette) and loads at least the 2,479-byte `page.js`. `/search` mounts four, adding the results renderer. **That is not an oversight; it is the layout's doing.** The theme toggle and command palette hang off the global layout, so every page carries them.

To get a genuinely zero-JS page, the theme toggle would have to leave the layout, for example by following the system theme only and skipping persistence. I chose to keep the toggle and accept "at least 2.5 KB plus three islands" as the floor.

## The real cost of hydration: what 110 KB buys

The previous section proves content does not depend on JS. But those islands still **download and execute** JavaScript, which creates a cost that has to be measured.

The home page's actual request set, grouped by type:

```
/  FCP=572ms  requests=23  bytes=639142 (624.2 KB)
  scripts: 9 files, 113345 B
    /_astro/page.Cze0mStU.js  2479 B
    /_astro/ThemeToggle.rtf7hqSu.js  1931 B
    /_astro/client.BRjiS_Q-.js  1060 B
    /_astro/MobileNavigation.n8cH2-PC.js  2628 B
    /_astro/CommandPalette.DCWosUJ4.js  5144 B
    /_astro/_plugin-vue_export-helper.BDNMzG2s.js  84 B
    /_astro/runtime-dom.esm-bundler.CtN3mCuh.js  9438 B
    /_astro/search.VJt2OCrP.js  18742 B
    /_astro/runtime-core.esm-bundler.BvhWeCfv.js  71839 B
```

Nine scripts, 113,345 bytes, of which **71,839 bytes are Vue's runtime-core**. The rest: runtime-dom at 9,438, search at 18,742 (MiniSearch), command palette at 5,144, theme at 1,931, mobile menu at 2,628, page at 2,479.

Read that ledger carefully: **three islands cost one full Vue runtime.**

Now for how much time hydration costs. There is a measurement trap here. `first-contentful-paint` frequently comes back empty with JS disabled, because nothing schedules the observer, and comparing FCP across configs produces a counterintuitive answer. Switching to the deterministic `DOMContentLoaded` event, seven runs per config, median:

```
┌─────────┬─────────────┬───────┬───────────┬──────┬──────┬─────────┬───────┬───────┬────────┬─────────┐
│ (index) │ route       │ js    │ net       │ dcl  │ load │ jsFiles │ jsKB  │ cssKB │ htmlKB │ h1Chars │
├─────────┼─────────────┼───────┼───────────┼──────┼──────┼─────────┼───────┼───────┼────────┼─────────┤
│ 0       │ '/'         │ false │ 'local'   │ 20   │ 370  │ 0       │ 0     │ 50.7  │ 66.5   │ 10      │
│ 1       │ '/'         │ true  │ 'local'   │ 351  │ 381  │ 9       │ 110.7 │ 50.7  │ 66.5   │ 10      │
│ 2       │ '/'         │ false │ 'Fast 3G' │ 1358 │ 2632 │ 0       │ 0     │ 50.7  │ 66.5   │ 10      │
│ 3       │ '/'         │ true  │ 'Fast 3G' │ 1119 │ 3202 │ 9       │ 110.7 │ 50.7  │ 66.5   │ 10      │
│ 4       │ '/projects' │ false │ 'local'   │ 18   │ 381  │ 0       │ 0     │ 43.7  │ 113.1  │ 12      │
│ 5       │ '/projects' │ true  │ 'local'   │ 316  │ 323  │ 10      │ 115.6 │ 43.7  │ 113.1  │ 12      │
└─────────┴─────────────┴───────┴───────────┴──────┼──────┼─────────┼───────┼───────┼────────┼─────────┤
```

Three comparable facts.

**On localhost:** `DOMContentLoaded` goes from 20 ms to 351 ms, meaning hydration delays "DOM ready" by 331 ms. That is pure CPU work (downloads are zero-latency locally), mostly Vue runtime initialization plus mounting three islands.

**On Fast 3G:** the `load` event goes from 2,632 ms to 3,202 ms, 570 ms later. Here network cost dominates: 110.7 KB of JS at 1.6 Mbps is roughly 550 ms.

**DCL on Fast 3G actually gets earlier** (1358 to 1119 ms). That is not a measurement error but a real mechanism: `DOMContentLoaded` waits for HTML parsing, and the parser stops at `<script>` to await the script. With JS off there is no blocking, but the browser schedules the first frame of plain HTML later. So this number **cannot** be used to claim "JS makes it faster". It only shows that DCL is a poor proxy for hydration cost.

The honest conclusion: **these three islands cost roughly 330 ms of CPU locally, or about 570 ms of load delay on a slow network.** That is not cheap.

Is it worth it? It depends. If the portal were a single article, no. If it is a product with thirty filterable projects, a command palette, and a remembered theme preference, yes, but that bill should be paid deliberately rather than as a side effect of "writing Vue everywhere is easier".

One real optimization space, stated rather than quietly omitted: of the nine scripts on the home page, the command palette (5,144 bytes) and the `search.js` it pulls in (18,742 bytes of MiniSearch) total 23,886 bytes, and all of it is only needed after someone presses `⌘K`. `client:only` skips server rendering, **not downloading**. Those chunks still get requested during page load. The right fix is `client:visible` or interaction-triggered loading. That change is not made yet, so the current first paint pays 23.9 KB for a dialog that may never open.

An unavoidable cost also deserves stating: the moment **one** island exists, the Vue runtime (runtime-core 71,839 plus runtime-dom 9,438, or 81,277 bytes) has to load, and every island shares it. So deferring the command palette saves the 23.9 KB of component code but not the 81 KB runtime. Removing that would mean dropping Vue for islands entirely and hand-writing the theme toggle and mobile menu in vanilla JS, which is about sixty lines. I think that is worth doing and have not done it.

## Bilingual: one implementation, two route trees

The easy way to do a bilingual site is to build the two halves separately and let them drift apart.

This project writes **one** implementation. `src/pages/` and `src/pages/en/` only hold route wrappers that pass `lang`.

```ts
export function localizePath(path: string, lang: Lang): string {
  const normalized = normalizePath(path);
  if (lang === 'zh') return normalized;
  return normalized === '/' ? '/en' : `/en${normalized}`;
}

export function stripLangPrefix(path: string): string {
  const normalized = normalizePath(path);
  if (normalized === '/en') return '/';
  if (normalized.startsWith('/en/')) return normalized.slice(3);
  return normalized;
}
```

`localizePath('/projects', 'en')` yields `/en/projects`. `stripLangPrefix('/en/projects')` yields `/projects`. The two are inverses, so switching language is `localizePath(stripLangPrefix(path), target)`.

`normalizePath` handles two edges: adding a missing leading slash, and trimming trailing slashes while preserving the root `/`. **Trailing slashes are a genuine problem on a static site.** `/projects` and `/projects/` resolve to the same file, but canonical tags and sitemaps must pick one form or a search engine will treat them as two pages.

Copy lives in three layers.

1. `src/i18n/ui.ts` holds interface strings. `zh` and `en` must be key-for-key complete. The unit test iterates `en` and fails on **any empty value**.
2. `src/i18n/content.ts` is the content overlay for projects and tools, indexed by content filename, falling back to the JSON original when a key is missing.
3. The content JSON holds the real data and is not duplicated per language.

That fallback in layer two is the heart of the design:

```ts
export function localizeProject(project, lang) {
  const base = project.data;
  const translation = projectTranslations[lang][project.id] ?? {};
  return {
    id: project.id,
    data: {
      ...base,
      category: translation.category ?? base.category,
      tagline: translation.tagline ?? base.tagline,
      description: translation.description ?? base.description,
      features: translation.features ?? base.features,
      architecture: translation.architecture ?? base.architecture,
    },
  };
}
```

Chinese may override only what it needs to change, for instance when a project's English and Chinese names coincide. English must cover everything. That asymmetry is guaranteed by tests, not by documentation.

`??` instead of `||` matters here. `||` treats an empty string as missing and falls back to the JSON original. When the intent is "show nothing here", `||` is wrong.

One typographic detail for Chinese:

```css
:lang(zh) em,
:lang(zh) .serif,
:lang(zh) .eyebrow {
  font-style: normal;
}
```

**Chinese has no true italic.** Given `font-style: italic`, browsers synthesize a slanted glyph, and the result is poor, especially with Source Han Serif. So Chinese is forced upright and italic serif is reserved for Latin text.

Dates get the same care:

```ts
export function formatDate(value, lang, options) {
  return new Intl.DateTimeFormat(dateLocale[lang], {
    timeZone: 'UTC',
    ...options,
  }).format(new Date(value));
}
```

`timeZone: 'UTC'` is mandatory. Without it, the same article shows December 8 on a build machine in China and possibly December 7 on a UTC CI runner. **A late-night commit makes dates disagree, and that bug only appears at certain hours.**

## 82 documents: the shape of a build-time index

The search index is generated at build time:

```
src/pages/search-index.json.ts
src/pages/en/search-index.json.ts
```

Two files, because the index is per language. Both read the same content and assemble per language:

```
{"page":8,"project":30,"tool":5,"activity":39}
```

Eight fixed pages, thirty projects, five tools, thirty-nine activity entries. Eighty-two documents, 30,367 bytes.

Activity keeps only the most recent forty:

```ts
...activity.slice(0, 40).map((item) => ({
  id: item.id,
  type: 'activity' as const,
  title: item.title,
  description: item.summary ?? pages.activityFallback,
  url: item.sourceUrl,
  tags: [item.type],
})),
```

`.slice(0, 40)` is a practical call. Activity is unbounded, since every push produces an entry. Without a cap the index grows forever, and almost nobody searches for "that update from 2024". Forty entries cover the last several months.

The fallback in `description: item.summary ?? pages.activityFallback` is worth noticing too. An activity summary is optional, and when it is missing the code substitutes a fixed fallback rather than an empty string. **An empty string makes the document nearly invisible in search, since there is no searchable description, and that is precisely the entry that has content but no summary.**

## CSP and `_headers`: static sites are not attack-free

It is tempting to treat a static site as having no attack surface. That holds only while there is no external input, and this project takes external data in three places: the GitHub API, the blog feed, and the status probes.

`public/_headers` is Cloudflare Pages' header configuration:

```
/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests

/_astro/*
  Cache-Control: public, max-age=31536000, immutable

/images/*
  Cache-Control: public, max-age=2592000
```

Line by line.

**`default-src 'self'`** allows only the same origin by default. Any resource type not listed separately falls under this.

**`script-src 'self' 'unsafe-inline'`**: the `'unsafe-inline'` exists for **the first-paint theme script**. That script must be inline and synchronous, otherwise the theme applies after the first frame and the page flashes.

That is a real compromise worth naming: `'unsafe-inline'` weakens protection against inline-script XSS. The mitigations are that `script-src` contains no `'unsafe-eval'` and no external origins, and the site **has no user-generated content**. Every HTML file is generated at build time, so there is no path where user input is concatenated into HTML.

Add comments later and that line must become a nonce or hash.

**`connect-src 'self'`** forbids runtime requests to any third party. This maps directly onto rule one: snapshots sync at build time, and the runtime never fetches. **The CSP here is not decoration; it is the enforcement mechanism for rule one.**

**`object-src 'none'`** kills `<object>` and `<embed>`, an old attack surface that is essentially free to close now.

**`base-uri 'self'`** blocks `<base>` hijacking of relative paths. Without it, an injected `<base href="https://evil.tld">` rewrites every relative URL on the page to an external host.

**`frame-ancestors 'none'`** forbids framing, which prevents clickjacking. It duplicates `X-Frame-Options: DENY`, which exists for older browsers, and keeping both is standard practice.

**`form-action 'self'`** restricts form submissions to the same origin. This site has no forms, but the line costs nothing.

**`upgrade-insecure-requests`** upgrades every http subresource request to https.

**`/_astro/*` cached for a year as immutable** is safe because Astro's output filenames carry a content hash. Change one byte and the filename changes.

**`/images/*` cached for thirty days** is a compromise, since project covers are placed by hand and carry no hash. Thirty days is short enough to pick up a replaced image and long enough to avoid re-downloading on every visit.

## Launch checklist

If you want to build one of these, this is the list I actually used.

**Build time**

- [ ] `output: 'static'`, and confirm no `fetch` exists in the build path (grep for `fetch(` across `src/` and `scripts/`, and separate build scripts from sync scripts)
- [ ] Every external data source lives in `src/data/*.json` with a `schemaVersion` field
- [ ] The sync scripts run in CI and never write bad data on failure (keep the previous snapshot and mark the state)
- [ ] `npm run check` (`astro check`) passes, covering types and templates
- [ ] `npm run lint` passes
- [ ] `npm test` (Vitest) passes, especially "no empty English strings" and "every project has a bilingual overlay"
- [ ] `dist/search-index.json` exists after `npm run build` with the expected document count

**Honesty of the data**

- [ ] Optional fields really are optional: a missing `logo` neither crashes the page nor falls back to a framework icon
- [ ] Empty collections render empty states, not filler
- [ ] Numeric fields are typed `number | null`, never `number` with a default of zero
- [ ] "Observation" and "SLA" are kept apart in the copy
- [ ] Every outbound link actually opens, `downloadUrl` especially, since it is the easiest place to park an unlaunched address

**Usability without JS**

- [ ] With JavaScript disabled, every core route still shows body copy (verify by hand with DevTools' Disable JavaScript)
- [ ] `[data-reveal]` is visible by default and hidden only once the `js` class lands
- [ ] `localStorage` reads sit inside `try/catch`
- [ ] The first-paint theme script is in `<head>` and synchronous, avoiding a flash
- [ ] When the command palette is unavailable, `/search` still works
- [ ] `<noscript>` explains which features are missing

**SEO**

- [ ] `sitemap.xml` lists only URLs that actually return 200
- [ ] Canonical and sitemap use the same trailing-slash convention
- [ ] `hreflang` includes all three (`zh-CN`, `en`, `x-default`)
- [ ] `og:locale` and `og:locale:alternate` are present
- [ ] One `h1` per page and no skipped heading levels
- [ ] JSON-LD `url` matches the canonical

**Security**

- [ ] CSP `default-src` is `'self'`
- [ ] `connect-src` is `'self'`, which verifies "no runtime external requests"
- [ ] No `'unsafe-eval'`
- [ ] Every external URL in the sync scripts passes a hostname whitelist
- [ ] Redirects are handled manually with an origin check
- [ ] Secrets live only in CI secrets, never in source, snapshots, or frontend env vars

**Deployment**

- [ ] The Cloudflare Pages project is Direct Upload with an explicit production branch
- [ ] CI separates `verify` from `deploy`, and pull requests only test
- [ ] `dist` is passed between jobs instead of rebuilt
- [ ] After the first launch, verify by hand: canonical, sitemap, OG image, `_headers`, and every project detail page

## FAQ

**Why not Nuxt or Next?**

Because not a single page needs server-rendered dynamic data. Astro's default behavior is "emit HTML, emit no JS", which matches the requirement. With Next I would have to switch a lot of things off to reach the same artifact. Conversely, if this site had logins, live data, or user-generated content, I would pick a framework that is dynamic by nature instead of bolting dynamism onto a static site.

**Why not fetch the GitHub API from the browser?**

Three reasons. First, the API is rate-limited (60 requests per hour anonymously), and one request per visitor would exhaust it immediately. Second, the build artifact would stop being "same input, same output", since the HTML would differ on every build. Third, `connect-src 'self'` would block it outright, and that is by design.

**Why not push a 30 KB index to a bigger CDN and do full-text search there?**

Because it is 30 KB and 82 documents. Bringing in an external search service means an extra dependency, an extra failure point, and an extra privacy boundary where the reader's queries leave the browser. **At this scale, correctness on the client beats cloud search comfortably.**

If the document count reached thousands I would redo that math. At that point 30 KB becomes a few megabytes and client-side index construction goes from 12 ms to hundreds.

**Do bigrams make 桌面浏览器 match irrelevant things?**

Somewhat, but less than you would fear. Measured, each query returns 1.83 unexpected results on average, and the average result list is only 3.2 long. The real problem runs the other way: a whole-token index cannot find 桌面浏览器 when you type 浏览器, and that is the disaster.

**Isn't `'unsafe-inline'` insecure?**

Yes, it weakens protection for inline scripts. But every HTML file on this site is generated at build time, and no user input reaches the HTML, so real risk is low. It is the price of the first-paint theme script. Add comments or any user-generated content, and that line must immediately become a nonce.

**Why does the status page not show a single overall availability number?**

Because a number needs an explicit window and definition. Seven-day window, at least five days of span, and `degraded` counted as available. Drop any one of those and the number misleads. Right now all six services have one sample each, so the correct display is "collecting data". **A good-looking number and a useful number are often not the same number.**

**What does `as const satisfies` buy over just writing the type?**

`as const` preserves literal types (`'blog'` rather than `string`), and `satisfies` enforces the shape without widening the type. Together they let `ALLOWED_ORIGINS` be derived precisely while still failing compilation when a field goes missing. `as const` alone stays silent when an array element is missing a field. `satisfies` alone widens `id` to `string`.

## Closing

This project changed how I think about static sites.

I used to treat "static" as a deployment option: no backend, therefore cheap, fast, and low-maintenance. Now I treat it as an **architectural constraint**, and a valuable one, because it forces three questions about every piece of data. Where does it come from? Does it change? What happens to the old data when it does? And what should the page show when it is missing?

On a dynamic site those questions are easily buried under "we will just query the database". On a static site you have to answer them, and the answers become code.

The three rules are those answers.

The build never touches the network, so data is prepared before the build and every change is explicit and reviewable. Hide what has no source, because "we do not know" is a legitimate state and must not render as zero. Body copy does not depend on JS, because content outranks interaction and interaction is the enhancement.

The three measurements are the evidence: 1,215,354 bytes to zero, 3/12 to 11/12, and six routes with unchanged character counts under JS-off.

Three imperfections are on the page as well. The whole-run token is redundant, spending 13% of index size on highlighting. Highlighting and search use different tokenizers, so some hits lose their highlight. The first paint loads four islands that should be deferred. **An honest engineering record includes what is not finished yet, alongside what is.**

If I rebuilt it, I would change three things first. Move the command palette and filters to `client:visible` to cut four scripts off the home page. Make highlighting reuse `tokenize`, accepting more fragmented marks for consistency. Extend the status window to thirty days so availability becomes a meaningful number sooner.

As for when the thirtieth project becomes the thirty-first, that takes one new JSON file. The schema and the scripts handle the rest. That is probably the effect this project wants most: **the cost of adding a thing should not equal editing code.**
