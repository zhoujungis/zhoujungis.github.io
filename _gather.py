import json, pathlib, re, sys

root = pathlib.Path(r'D:\zhoujungis.github.io')
out = {}

# articles
d = json.loads((root / 'articles.json').read_text(encoding='utf-8'))
out['count'] = d['count']
out['generated_at'] = d.get('generated_at')
out['top'] = [{'i': i, 'slug': r['slug'], 'title': r.get('title'), 'created_at': r.get('created_at'), 'is_top': r.get('is_top')} for i, r in enumerate(d['results'][:15])]
for slug in ['test-manage-system-vue-django','halo-music-square-architecture','crash-recovery-redo-undo','blog-tech-stack','happy-games-24-games-zero-framework-guide','welcome','lsm-vs-btree-amplification']:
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
out['max_tag_id'] = max((t.get('id', 0) for t in tags.values()), default=0)

# sitemap
s = (root / 'sitemap.xml').read_text(encoding='utf-8')
out['sm_count'] = s.count('<url>')
for needle in [
    'article/crash-recovery-redo-undo/',
    'en/article/crash-recovery-redo-undo/',
    'article/lsm-vs-btree-amplification/',
    'en/article/lsm-vs-btree-amplification/',
    'article/test-manage-system-vue-django/',
    'en/article/test-manage-system-vue-django/',
]:
    i = s.find(needle)
    if i != -1:
        st = s.rfind('<url>', 0, i)
        en = s.find('</url>', i) + 6
        out['sm_'+needle] = s[st:en]
    else:
        out['sm_'+needle] = None
out['sm_head'] = s[:450]

# rss
rxml = (root / 'rss.xml').read_text(encoding='utf-8')
out['rss_count'] = rxml.count('<item>')
for needle in [
    'article/crash-recovery-redo-undo/',
    'article/lsm-vs-btree-amplification/',
    'article/test-manage-system-vue-django/',
]:
    i = rxml.find(needle)
    if i != -1:
        st = rxml.rfind('<item>', 0, i)
        en = rxml.find('</item>', i) + 7
        out['rss_'+needle] = rxml[st:en]
    else:
        out['rss_'+needle] = None
out['rss_head'] = rxml[:1200]
out['rss_tail'] = rxml.rstrip()[-200:]

# en index
en_idx = (root / 'en/index.html').read_text(encoding='utf-8')
out['en_idx_142'] = '142 English posts' in en_idx
out['en_idx_show6'] = 'Showing the newest 6 of 142 English posts' in en_idx
i = en_idx.find('<section><h2>Latest</h2>')
j = en_idx.find('</ul></section>', i)
out['en_latest'] = en_idx[i:j+16] if i != -1 else ''
# en articles page 1
en_art = (root / 'en/articles/index.html').read_text(encoding='utf-8')
i = en_art.find('<ul>')
j = en_art.find('</ul>', i)
ul = en_art[i:j+5] if i != -1 else ''
lis = re.findall(r'<li>.*?</li>', ul, flags=re.S)
out['en_p1_count'] = len(lis)
out['en_p1_items'] = lis

# en pages 2..12
for n in range(2, 13):
    p = root / 'en' / 'articles' / 'page' / str(n) / 'index.html'
    if p.exists():
        t = p.read_text(encoding='utf-8')
        ii = t.find('<ul>')
        jj = t.find('</ul>', ii)
        ul2 = t[ii:jj+5] if ii != -1 else ''
        lis2 = re.findall(r'<li>.*?</li>', ul2, flags=re.S)
        out[f'en_p{n}_count'] = len(lis2)
        out[f'en_p{n}_first'] = lis2[0] if lis2 else ''
        out[f'en_p{n}_last'] = lis2[-1] if lis2 else ''
    else:
        out[f'en_p{n}_exists'] = False

# zh listings
for name in ['articles/index.html']:
    p = root / name
    if p.exists():
        t = p.read_text(encoding='utf-8')
        out['zh_articles_size'] = len(t)
        # rough
        out['zh_articles_has_test_manage'] = 'test-manage-system-vue-django' in t
        out['zh_articles_has_halo'] = 'halo-music-square-architecture' in t

# dirs
en_dir = root / 'en' / 'article'
out['en_article_dirs'] = len([x for x in en_dir.iterdir() if x.is_dir()]) if en_dir.exists() else 0
out['en_article_dirs_list'] = sorted([x.name for x in en_dir.iterdir() if x.is_dir()]) if en_dir.exists() else []

for slug in ['shuge-cloudflare-rag-knowledge-base','autotest-pytest-vue-automation-platform','shuge-rag-knowledge-base','autotest-automation-platform']:
    out['exists_'+slug] = {'zh': (root/'article'/slug).exists(), 'en': (root/'en/article'/slug).exists()}

(root / '_ginfo.json').write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding='utf-8')
print('ok', len(json.dumps(out)))
