/**
 * Render the English edition of the fortune Worker article (Markdown) into the
 * HTML body stored in frontend/src/data/en/articles.js, and insert/replace its
 * entry.
 *
 * Idempotent: if the slug already exists the script replaces that entry.
 * Reading time is computed the way the site does it (CJK chars + English words
 * / 250, code stripped) so the number readers see matches the Chinese edition.
 */
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const DATA = 'frontend/src/data/en/articles.js'
const SRC_MD = 'article/fortune-worker-trust-boundaries-en.md'
const RENDERED = 'tools/en_fortune.html'

const entry = {
  slug: 'fortune-worker-trust-boundaries',
  zhSlug: 'fortune-worker-trust-boundaries',
  topicSlug: 'projects',
  title: 'An AI fortune-telling site: three trust boundaries in one edge worker',
  excerpt:
    'A Cloudflare Workers + D1 product that sells a model\'s output, so every decision orbits three facts. The model will not return what you asked for: 12 classes of broken JSON, 7 rescued by fences and brace-slicing, 5 sent to a retry that carries the error back. The debit races the model call: at 64-way concurrency a conditional UPDATE serves exactly 10 requests with 0 oversells, while read-then-write serves 38-44 and oversells 28-34 times, driving the balance to -340. Free credit gets farmed: registration, codes, and HMAC sessions each need an independent failure path. One 25 KB index.ts, six routes, no framework, no ORM, no JWT library — plus the honest limits: salted SHA-256 is not a password hash, one-account-per-IP got deleted, and D1 has no cross-request transaction.',
  date: '2026-11-30',
  file: RENDERED,
}

// Render Markdown -> the exact HTML shape the EN module stores.
execFileSync(
  'backend/venv/Scripts/python.exe',
  ['tools/render_article_html.py', SRC_MD, RENDERED],
  { stdio: 'inherit' }
)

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
