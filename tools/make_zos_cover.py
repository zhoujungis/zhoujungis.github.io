# -*- coding: utf-8 -*-
"""Cover for the Z OS portal article.

The layout is the argument: three snapshots on the left (each with the rule it
enforces), the measured numbers on the right, and the three honest gaps along
the bottom. Palette is the product's own print language: paper, ink, vermilion.
"""

import os

from PIL import Image, ImageDraw, ImageFont

W, H = 1100, 620
BG = (250, 248, 243)
PAPER = (243, 239, 230)
INK = (34, 31, 27)
MUTED = (128, 120, 106)
BORDER = (214, 206, 190)
VERMILION = (199, 62, 29)
VERMILION_FILL = (250, 235, 227)
GREEN = (46, 94, 78)
GREEN_FILL = (231, 241, 236)
BLUE = (37, 71, 122)
BLUE_FILL = (231, 236, 246)
WHITE = (255, 255, 255)

FONT_DIR = "C:/Windows/Fonts"


def font(name, size):
    return ImageFont.truetype(f"{FONT_DIR}/{name}", size)


title_font = font("msyhbd.ttc", 26)
tiny_font = font("msyh.ttc", 15)
micro_font = font("msyh.ttc", 12.5)
card_title = font("msyhbd.ttc", 17)
row_label = font("msyhbd.ttc", 13.5)
code_font = font("consola.ttf", 14)
num_font = font("consolab.ttf", 21)

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

checks = []


def mixed(cx, cy, parts, anchor="mm"):
    widths = [d.textlength(t, font=f) for t, f, _ in parts]
    total = sum(widths)
    x = cx - total / 2 if anchor == "mm" else cx
    checks.append((int(cy), int(x), int(total)))
    for (text, f, color), w in zip(parts, widths):
        d.text((int(x), int(cy)), text, font=f, fill=color, anchor="lm")
        x += w
    return x


def right_text(x_right, y, text, f, color):
    w = d.textlength(text, font=f)
    d.text((int(x_right - w), int(y)), text, font=f, fill=color, anchor="lm")
    checks.append((int(y), int(x_right - w), int(w)))


def card(x0, y0, x1, y1, fill, outline, width=2, radius=9):
    d.rounded_rectangle((int(x0), int(y0), int(x1), int(y1)), radius=radius,
                        fill=fill, outline=outline, width=width)


d.text((W / 2, 36), "30 个应用的门户：快照同步与中文检索",
       font=title_font, fill=INK, anchor="mm")
mixed(W / 2, 72, [
    ("Astro 7", tiny_font, VERMILION),
    (" + TypeScript ", tiny_font, MUTED),
    ("·", tiny_font, BORDER),
    (" 76 路由 / 140 文件 / 构建不访问外网", tiny_font, MUTED),
])

d.line((64, 102, W - 64, 102), fill=BORDER, width=2)

mixed(296, 124, [("三份快照，三条不许违反的规则", card_title, INK)])
mixed(812, 124, [("每条都有实测数字", card_title, VERMILION)])

# ── Left: the three snapshots ──────────────────────────────────────────────
LX0, LX1 = 60, 540
rows = [
    ("① GitHub 快照", "1,215,354 B → 0 B", "60/60 命中 304", VERMILION, VERMILION_FILL),
    ("② 博客 feed", "只认页面声明的 alternate", "RSS + Atom 双格式", BLUE, BLUE_FILL),
    ("③ 状态探测", "重定向只许白名单 origin", "6 服务 / 3 档状态", GREEN, GREEN_FILL),
]
y = 152
for name, metric, detail, accent, fill in rows:
    card(LX0, y, LX1, y + 50, fill, accent, width=2, radius=9)
    d.text((int(LX0 + 15), int(y + 15)), name, font=row_label, fill=accent, anchor="lm")
    d.text((int(LX0 + 15), int(y + 35)), metric, font=tiny_font, fill=INK, anchor="lm")
    right_text(LX1 - 15, y + 35, detail, micro_font, MUTED)
    checks.append((int(y), int(LX0), int(LX1 - LX0)))
    y += 58

mixed(LX0, 338, [("构建期只读快照 · 运行时不发一个请求 · CSP connect-src 'self'", micro_font, MUTED)], anchor="lm")

# ── Right: measured numbers ────────────────────────────────────────────────
RX0, RX1 = 600, 1040
stats = [
    ("中文检索 整词 / 二元组", [("3/12", code_font, MUTED), (" → ", row_label, MUTED), ("11/12", code_font, GREEN)], VERMILION),
    ("短词假命中  门控 / 全开", [("0", code_font, GREEN), (" / ", row_label, MUTED), ("14", code_font, VERMILION)], GREEN),
    ("索引体积  整词 / 二元组 / 当前", [("57K", code_font, MUTED), (" / 79K / ", row_label, MUTED), ("90K", code_font, BLUE)], BLUE),
    ("下发给浏览器的索引", [("30,367", code_font, BLUE), (" B · ", row_label, MUTED), ("82", code_font, BLUE), (" 文档", row_label, MUTED)], BLUE),
    ("无 JS 首页正文", [("2,128", code_font, GREEN), (" 字符 · 与开 JS 相同", row_label, MUTED)], GREEN),
    ("首屏脚本", [("9", code_font, VERMILION), (" 个 · ", row_label, MUTED), ("113,345", code_font, VERMILION), (" B", row_label, MUTED)], VERMILION),
]
y = 150
for name, parts, accent in stats:
    card(RX0, y, RX1, y + 26, WHITE, accent, width=2, radius=6)
    d.text((int(RX0 + 14), int(y + 13)), name, font=row_label, fill=INK, anchor="lm")
    total_w = sum(d.textlength(t, font=f) for t, f, _ in parts)
    x = RX1 - 14 - total_w
    for text, f, color in parts:
        d.text((int(x), int(y + 13)), text, font=f, fill=color, anchor="lm")
        x += d.textlength(text, font=f)
    checks.append((int(y), int(RX1 - 14 - total_w), int(total_w)))
    y += 30

mixed(RX0, 338, [("MiniSearch 7 · 82 文档建索引 11.5~12.1 ms · 懒加载", micro_font, MUTED)], anchor="lm")

# ── Bottom: the three honest gaps ──────────────────────────────────────────
CARD_Y = 372
CARD_H = 186
CARD_W = 316
GAPX = 24
LEFT_X = (W - CARD_W * 3 - GAPX * 2) / 2


def bottom_card(x, accent, badge, lines):
    card(x, CARD_Y, x + CARD_W, CARD_Y + CARD_H, WHITE, accent, width=2, radius=11)
    tw = int(d.textlength(badge, font=card_title)) + 22
    d.rounded_rectangle((int(x + 14), CARD_Y - 13, int(x + 14 + tw), CARD_Y + 11),
                        radius=6, fill=accent)
    d.text((int(x + 14 + tw / 2), CARD_Y - 1), badge, font=card_title,
           fill=WHITE, anchor="mm")
    y = CARD_Y + 40
    for parts in lines:
        mixed(x + 20, y, parts, anchor="lm")
        y += 30


bottom_card(LEFT_X, GREEN, "做对了的", [
    [("快照　", tiny_font, INK), ("构建不碰外网，可复现", tiny_font, MUTED)],
    [("空值　", tiny_font, INK), ("null，不是 0", tiny_font, MUTED)],
    [("可用率　", tiny_font, INK), ("样本不够就不显示", tiny_font, MUTED)],
    [("正文　", tiny_font, INK), ("默认可见，JS 只增强", tiny_font, MUTED)],
])
bottom_card(LEFT_X + CARD_W + GAPX, BLUE, "分词三层", [
    [("中文　", tiny_font, INK), ("整串 + 二元组", tiny_font, MUTED)],
    [("索引　", tiny_font, INK), ("拆复合标识符", tiny_font, MUTED)],
    [("查询　", tiny_font, INK), ("保持完整不扩散", tiny_font, MUTED)],
    [("模糊　", tiny_font, INK), ("≥6 字符才开 0.2", tiny_font, MUTED)],
])
bottom_card(LEFT_X + (CARD_W + GAPX) * 2, VERMILION, "还没做完的", [
    [("整串　", tiny_font, INK), ("冗余 token，+13% 体积", tiny_font, MUTED)],
    [("高亮　", tiny_font, INK), ("分词与检索不一致", tiny_font, MUTED)],
    [("首屏　", tiny_font, INK), ("23.9 KB 命令面板可推迟", tiny_font, MUTED)],
    [("运行时　", tiny_font, INK), ("Vue 81 KB 绕不开", tiny_font, MUTED)],
])

d.text((W / 2, H - 16),
       "github.com/zhoujungis/z-os · Astro 7 + MiniSearch 7 · 静态站不是没有后端",
       font=micro_font, fill=MUTED, anchor="mm")

assert 36 + 14 < 72 - 8, "title overlaps subtitle"
assert 72 + 8 < 102, "subtitle overlaps divider"
assert 152 + 3 * 58 - 8 <= 336, "left stack overflows"
assert 338 + 8 < CARD_Y - 18, "captions overlap cards"
assert CARD_Y + CARD_H + 10 < H - 26, "cards overlap footer"
for cy, x, w in checks:
    assert x >= 0 and x + w <= W, f"horizontal overflow: y={cy} x={x} w={w}"

os.makedirs("frontend/public/photos", exist_ok=True)
os.makedirs("photos", exist_ok=True)
for out in ("frontend/public/photos/z-os-portal-cover.png",
            "photos/z-os-portal-cover.png"):
    img.save(out)
    print(f"  wrote {out} ({os.path.getsize(out)} bytes)")
print(f"SELF-CHECK OK: W={W} H={H}")
