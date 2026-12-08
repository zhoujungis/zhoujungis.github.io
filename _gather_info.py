import json, pathlib, io, sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
root = pathlib.Path(r'D:\zhoujungis.github.io')
out = {}

# articles.json
d = json.loads((root / 'articles.json').read_text(encoding='utf-8'))
out['count'] = d['count']
out['generated_at'] = d.get('generated_at')
out['top'] = [(i, r['slug'], r.get('title'), r.get('created_at'), r.get('is_top')) for i, r in enumerate(d['results'][:12])]
for slug in ['test-manage-system-vue-django','halo-music-square-architecture','crash-recovery-redo-undo','blog-tech-stack','happy-games-24-games-zero-framework-guide','welcome']:
    for i, r in enumerate(d['results']):
        if r['slug'] == slug:
            out['meta_'+slug] = r
            out['idx_'+slug] = i
            break

tags = {}
for r in d['results']:
    for t in (r.get('tags') or []):
        tags[t['slug']] = t
out['tags'] = {k: tags[k] for k in sorted(tags)}

# sitemap
s = (root / 'sitemap.xml').read_text(encoding='utf-8')
for needle in [
    'article/test-manage-system-vue-django/',
    'en/article/test-manage-system-vue-django/',
    'article/halo-music-square-architecture/',
    'en/article/halo-music-square-architecture/',
    'article/crash-recovery-redo-undo/',
    'en/article/crash-recovery-redo-undo/',
    'article/blog-tech-stack/',
    'en/article/blog-tech-stack/',
]:
    i = s.find(needle)
    if i != -1:
        st = s.rfind('<url>', 0, i)
        en = s.find('</url>', i) + 6
        out['sm_'+needle] = s[st:en]
    else:
        out['sm_'+needle] = None
out['sm_head'] = s[:350]

# rss
rxml = (root / 'rss.xml').read_text(encoding='utf-8')
for needle in [
    'article/test-manage-system-vue-django/',
    'article/halo-music-square-architecture/',
    'article/crash-recovery-redo-undo/',
    'article/blog-tech-stack/',
]:
    i = rxml.find(needle)
    if i != -1:
        st = rxml.rfind('<item>', 0, i)
        en = rxml.find('</item>', i) + 7
        out['rss_'+needle] = rxml[st:en]
    else:
        out['rss_'+needle] = None
out['rss_head'] = rxml[:1100]
out['rss_tail'] = rxml.rstrip()[-200:]

# en
en_idx = (root / 'en/index.html').read_text(encoding='utf-8')
en_art = (root / 'en/articles/index.html').read_text(encoding='utf-8')
for token in ['142 English posts', 'Showing the newest 6 of 142 English posts']:
    i = en_idx.find(token)
    out['en_idx_'+token] = i
i = en_idx.find('<section><h2>Latest</h2>')
j = en_idx.find('</ul></section>', i)
out['en_latest_block'] = en_idx[i:j+16] if i!=-1 else None

i = en_art.find('<ul>')
j = en_art.find('</ul>', i)
ul = en_art[i:j+5]
# first 2 and last 2 li
import re
lis = re.findall(r'<li>.*?</li>', ul, flags=re.S)
out['en_articles_li_count'] = len(lis)
out['en_articles_first2'] = lis[:2]
out['en_articles_last2'] = lis[-2:]
out['en_articles_ul_start'] = ul[:1500]
out['en_articles_ul_end'] = ul[-900:]

# counts
en_dir = root / 'en' / 'article'
out['en_article_dir_count'] = len([x for x in en_dir.iterdir() if x.is_dir()]) if en_dir.exists() else 0

(root / '_info_gathered.json').write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding='utf-8')
print('WROTE', (root / '_info_gathered.json').stat().st_size)
