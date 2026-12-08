/**
 * Insert/replace the English edition of the z-os portal article in
 * frontend/src/data/en/articles.js.
 *
 * Idempotent: replaces the entry if the slug exists, appends otherwise.
 * Reads the rendered HTML produced by tools/render_article_html.py.
 *
 * Reading time uses the site's own formula (CJK chars + English words / 250,
 * code stripped) so the number readers see matches the Chinese edition.
 */
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const ROOT = 'D:/zhoujungis.github.io'
const DATA = `${ROOT}/frontend/src/data/en/articles.js`
const SRC_MD = `${ROOT}/article/z-os-static-portal-snapshots-and-cjk-search-en.md`
const RENDERED = `${ROOT}/tools/en_zos_portal.html`

const entry = {
  slug: 'z-os-static-portal-snapshots-and-cjk-search',
  zhSlug: 'z-os-static-portal-snapshots-and-cjk-search',
  topicSlug: 'projects',
  title: 'A portal for 30 projects: build-time snapshots and CJK search',
  excerpt:
    'An Astro static portal that reads only build-time snapshots, so every number needs a source. The GitHub sync drops from 1,215,354 bytes to 0 under ETag revalidation with 60 out of 60 requests returning 304. Chinese search moves from 3/12 first-hit with a whole-token index to 11/12 hit-at-five once bigrams are added, with a measured 1.83 noise results per query. Six core routes still render 2,128 to 6,500 characters of readable text with JavaScript disabled. 30 applications, 76 indexable routes, a 140-file 4.9 MB build, and three honest gaps left in the open.',
  date: '2026-12-08',
  file: RENDERED,
}

execFileSync(`${ROOT}/backend/venv/Scripts/python.exe`, [`${ROOT}/tools/render_article_html.py`, SRC_MD, RENDERED], {
  stdio: 'inherit',
})

function readingTime(html) {
  const text = html
    .replace(/<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<code[\s\S]*?<\/code>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
  const chinese = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length
  const english = (text.match(/[a-zA-Z]+/g) || []).length
  return Math.max(1, Math.ceil((chinese + english) / 250))
}

function block(entry) {
  const rawHtml = fs.readFileSync(entry.file, 'utf8').trim()
  const minutes = readingTime(rawHtml)
  console.log(`${entry.slug}: ${rawHtml.length} chars, ~${minutes} min`)
  const html = rawHtml.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
  return `  {
    slug: '${entry.slug}',
    zhSlug: '${entry.zhSlug}',
    topicSlug: '${entry.topicSlug}',
    title: ${JSON.stringify(entry.title)},
    excerpt:
      ${JSON.stringify(entry.excerpt)},
    date: '${entry.date}',
    readingTime: ${minutes},
    html: \`${html}\`,
  },
`
}

let source = fs.readFileSync(DATA, 'utf8')

const marker = `slug: '${entry.slug}',`
const existing = source.indexOf(marker)
if (existing !== -1) {
  const start = source.lastIndexOf('  {', existing)
  const end = source.indexOf('\n  },', existing) + '\n  },\n'.length
  source = source.slice(0, start) + block(entry) + source.slice(end)
  console.log('  replaced existing entry')
} else {
  const anchor = source.match(/\r?\n\]\r?\n\r?\n\/\/ 列表页/)
  if (!anchor) throw new Error('could not find array terminator')
  const at = anchor.index
  source = source.slice(0, at) + '\n' + block(entry).replace(/\n/g, '\r\n') + source.slice(at)
  console.log('  appended')
}

fs.writeFileSync(DATA, source)
console.log('wrote', DATA)
