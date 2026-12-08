"""Publish the Z OS portal article (build-time snapshots + CJK search).

Usage:
    backend/venv/Scripts/python.exe tools/publish_zos_portal_article.py --dry-run
    backend/venv/Scripts/python.exe tools/publish_zos_portal_article.py

Idempotent by slug: an existing article is updated instead of duplicated.

Source Markdown: ``article/z-os-static-portal-snapshots-and-cjk-search.md``.
Cover: ``tools/make_zos_cover.py`` writes the PNG to both
``frontend/public/photos/`` and ``photos/``.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

from _auth import API_URL, get_token

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

API = API_URL
ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "article" / "z-os-static-portal-snapshots-and-cjk-search.md"

ARTICLE_TITLE = "30 个应用的门户：快照同步与中文检索"
ARTICLE_SLUG = "z-os-static-portal-snapshots-and-cjk-search"
ARTICLE_EXCERPT = (
    "一个只读构建期快照的 Astro 静态门户，所以每个数字都要有来源："
    "GitHub 快照在 ETag 加持下从 1,215,354 字节降到 0 字节，60 个请求全部 304；"
    "中文检索用整词索引只有 3/12 首位命中，加上二元组后 11/12 前五命中，每条查询平均 1.83 条噪音；"
    "六个核心路由在 JavaScript 关闭时仍渲染 2,128 到 6,500 个字符的正文。"
    "30 个应用、76 个可索引路由、4.9 MB 产物，以及三处写在明面上的未完成。"
)
ARTICLE_COVER = "https://blog.zhoujun.dev/photos/z-os-portal-cover.png"

CATEGORY = {
    "name": "项目实战",
    "slug": "projects",
    "description": "从零实现：桌面客户端、数据流水线与本地 Agent",
}

TAGS = [
    {"slug": "astro", "name": "Astro"},
    {"slug": "typescript", "name": "TypeScript"},
    {"slug": "static-site", "name": "静态站点"},
    {"slug": "search", "name": "检索"},
    {"slug": "project-practice", "name": "项目实战"},
]

EXPECTED_FIGURES = [
    "z-os",
    "1,215,354",
    "1215354",
    "60 x 304",
    "899,814",
    "40,730",
    "If-None-Match",
    "ETag",
    "getWithLimitedRedirects",
    "cancelBody",
    "ALLOWED_ORIGINS",
    "stale",
    "unavailable",
    "expandCjk",
    "queryTokenize",
    "fuzzyForTerm",
    "highlightParts",
    "escapeRegExp",
    "3/12",
    "11/12",
    "0.833",
    "1.83",
    "57,272",
    "79,676",
    "90,643",
    "30,367",
    "82 个文档",
    "2,128",
    "6,500",
    "9/12",
    "110.7",
    "71,839",
    "26 小时",
    "数据收集中",
    "as const satisfies",
    "client:only",
    "connect-src 'self'",
    "Content-Security-Policy",
    "unsafe-inline",
    "0 / 80 html files",
    "76 个可索引路由",
    "4922083",
    "30 个单元测试",
    "22 个 E2E",
    "cancel-in-progress",
    "downloadUrl",
]

MARKDOWN_EXTENSIONS = ["fenced_code", "codehilite", "tables", "extra", "toc"]


def strip_frontmatter(md: str) -> str:
    return re.sub(r"^---\n.*?\n---\n", "", md, flags=re.S).strip()


def api(method, path, data=None):
    request = urllib.request.Request(f"{API}{path}", method=method)
    request.add_header("Content-Type", "application/json")
    request.add_header("Authorization", f"Bearer {get_token()}")
    if data is not None:
        request.data = json.dumps(data, ensure_ascii=False).encode("utf-8")
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            body = response.read()
            if not body or response.status == 204:
                return None
            return json.loads(body)
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        print(f"{method} {path} -> HTTP {error.code}: {detail[:500]}", file=sys.stderr)
        return None
    except urllib.error.URLError as error:
        print(f"{method} {path} -> connection error: {error}", file=sys.stderr)
        return None


def paginated(path):
    data = api("GET", path)
    if isinstance(data, dict) and "results" in data:
        items = list(data["results"])
        url = data.get("next")
        while url:
            request = urllib.request.Request(url, method="GET")
            request.add_header("Authorization", f"Bearer {get_token()}")
            with urllib.request.urlopen(request, timeout=60) as response:
                data = json.loads(response.read())
            items.extend(data.get("results", []))
            url = data.get("next")
        return items
    return data or []


def cover_is_live(url):
    for method in ("HEAD", "GET"):
        request = urllib.request.Request(url, method=method)
        if method == "GET":
            request.add_header("Range", "bytes=0-2048")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if 200 <= response.status < 300:
                    return True
        except (urllib.error.HTTPError, urllib.error.URLError) as error:
            print(f"  cover check ({method}) failed: {error}", file=sys.stderr)
    return False


def category_id():
    for item in paginated("/categories/"):
        if item.get("slug") == CATEGORY["slug"]:
            print(f"  category {CATEGORY['name']}: reused id={item['id']}")
            return item["id"]
    created = api("POST", "/admin/categories/", CATEGORY)
    if created:
        print(f"  category {CATEGORY['name']}: created id={created['id']}")
        return created["id"]
    return None


def tag_ids():
    existing = paginated("/tags/")
    by_slug = {item["slug"]: item["id"] for item in existing}
    by_name = {item["name"]: item["id"] for item in existing}
    ids = []
    for tag in TAGS:
        if tag["slug"] in by_slug:
            ids.append(by_slug[tag["slug"]])
            print(f"  tag {tag['name']}: reused slug {tag['slug']} (id={by_slug[tag['slug']]})")
            continue
        if tag["name"] in by_name:
            ids.append(by_name[tag["name"]])
            print(f"  tag {tag['name']}: reused name -> id={by_name[tag['name']]}")
            continue
        created = api("POST", "/admin/tags/", tag)
        if created:
            ids.append(created["id"])
            print(f"  tag {tag['name']}: created id={created['id']}")
    return ids


def _reexec_with_markdown():
    try:
        import markdown  # noqa: F401
        return
    except ImportError:
        pass

    for name in ("Scripts/python.exe", "bin/python"):
        candidate = ROOT / "backend" / "venv" / name
        if candidate.exists() and Path(sys.executable).resolve() != candidate.resolve():
            probe = subprocess.run([str(candidate), "-c", "import markdown"], capture_output=True)
            if probe.returncode == 0:
                print(f"  guards: re-running under {candidate.name}")
                os.execv(str(candidate), [str(candidate), *sys.argv])
    raise SystemExit("Refusing to publish: no interpreter with `markdown` found.")


def check_toc(content):
    bad = re.findall(r"^- \d+\.", content, flags=re.M)
    if bad:
        raise SystemExit(f"TOC bug: {len(bad)} list item(s) start with `- <number>`.")

    block = content.split("**目录**", 1)
    if len(block) != 2:
        raise SystemExit("找不到 **目录** 块")
    toc_lines = []
    started = False
    for line in block[1].splitlines():
        if line.startswith("- "):
            toc_lines.append(line[2:].strip())
            started = True
        elif started:
            break

    prose = re.sub(r"^```.*?^```", "", content, flags=re.S | re.M)
    headings = [line[3:].strip() for line in prose.splitlines() if line.startswith("## ")]
    if toc_lines != headings:
        raise SystemExit(f"目录与 H2 不一致：\n  toc={toc_lines}\n  h2={headings}")
    print(f"  TOC check: OK ({len(toc_lines)} entries)")


def check_viz(content):
    import bleach
    import markdown

    html = markdown.Markdown(extensions=MARKDOWN_EXTENSIONS).convert(content)
    cleaned = bleach.clean(
        html,
        tags=bleach.sanitizer.ALLOWED_TAGS
        | {
            "h1", "h2", "h3", "h4", "h5", "h6",
            "img", "pre", "code", "span", "div",
            "table", "thead", "tbody", "tr", "th", "td",
            "hr", "br", "sup", "sub", "figure", "figcaption",
        },
        attributes={
            **bleach.sanitizer.ALLOWED_ATTRIBUTES,
            "div": ["class"],
            "span": ["class"],
            "code": ["class"],
            "pre": ["class"],
        },
        protocols=["http", "https", "mailto"],
        strip=True,
    )

    polluted = 0
    for block in re.findall(r"<pre\b[^>]*>.*?</pre>", cleaned, flags=re.DOTALL):
        polluted += len(re.findall(r"</?(?:em|strong)\b", block))
    if polluted:
        raise SystemExit(f"Code blocks contain {polluted} <em>/<strong> tag(s).")

    prose = re.sub(r"<pre\b[^>]*>.*?</pre>", "", cleaned, flags=re.DOTALL)
    if re.search(r"\*\*", prose):
        raise SystemExit("Rendered prose still contains a bare `**`.")
    print(f"  viz check: OK ({len(re.findall('<pre', cleaned))} code blocks clean)")


def check_numbers(content):
    missing = [e for e in EXPECTED_FIGURES if e not in content]
    if missing:
        raise SystemExit(f"Number check failed — not found: {missing}")
    print(f"  number check: OK ({len(EXPECTED_FIGURES)} figures present)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cover", default=ARTICLE_COVER)
    parser.add_argument("--skip-cover-check", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    _reexec_with_markdown()

    if not SOURCE.exists():
        raise SystemExit(f"Source Markdown not found: {SOURCE}")
    content = strip_frontmatter(SOURCE.read_text(encoding="utf-8"))
    print(f"Source: {SOURCE.name} ({len(content)} chars)")

    chinese = len(re.findall(r"[一-鿿㐀-䶿]", content))
    english = len(re.findall(r"[a-zA-Z]+", content))
    print(f"Reading time (backend formula): {max(1, (chinese + english) // 250 + 1)} min")

    check_toc(content)
    check_viz(content)
    check_numbers(content)

    print(f"Cover: {args.cover}")
    if not args.skip_cover_check and not cover_is_live(args.cover):
        raise SystemExit("Cover URL is not reachable — deploy photos/z-os-portal-cover.png first.")

    if args.dry_run:
        print("\n--dry-run: local checks passed, no API calls made.")
        print(f"Would publish: {ARTICLE_SLUG} ({ARTICLE_TITLE})")
        return

    category = category_id()
    if category is None:
        raise SystemExit("No project category could be resolved; aborting.")
    tags = tag_ids()
    if not tags:
        raise SystemExit("No article tags could be resolved; aborting.")

    payload = {
        "title": ARTICLE_TITLE,
        "content": content,
        "excerpt": ARTICLE_EXCERPT,
        "cover_image": args.cover,
        "status": "published",
        "is_top": False,
        "tags_ids": tags,
        "category_id": category,
    }

    existing = api("GET", f"/articles/{ARTICLE_SLUG}/")
    if existing:
        result = api("PUT", f"/admin/articles/{existing['id']}/", payload)
        action = "updated"
    else:
        result = api("POST", "/admin/articles/", {**payload, "slug": ARTICLE_SLUG})
        action = "created"

    if not result:
        raise SystemExit("Article API request failed.")
    print(f"Article {action}: id={result.get('id')} slug={result.get('slug', ARTICLE_SLUG)}")
    print(f"Cover: {result.get('cover_image')}")
    print(f"Live URL: https://blog.zhoujun.dev/article/{ARTICLE_SLUG}/")


if __name__ == "__main__":
    main()
