# -*- coding: utf-8 -*-
"""Cover for the fortune Worker article.

Palette is taken from the product itself (warm paper #efe8d8, ink #3a3226,
gold #b3a172, the lucky-color violet #7C6BF0) so the cover reads as the same
object the article describes. The layout is the argument: three trust
boundaries stacked, each with its measured failure number.
"""

import os

from PIL import Image, ImageDraw, ImageFont

W, H = 1100, 620
BG = (247, 243, 232)
PAPER = (239, 232, 216)
INK = (58, 50, 38)
MUTED = (140, 126, 100)
BORDER = (205, 194, 168)
GOLD = (179, 161, 114)
VIOLET = (124, 107, 240)
VIOLET_FILL = (236, 233, 252)
RED = (164, 85, 69)
RED_FILL = (246, 230, 224)
GREEN = (63, 107, 87)
GREEN_FILL = (233, 241, 236)
WHITE = (255, 255, 255)

FONT_DIR = "C:/Windows/Fonts"


def font(name, size):
    return ImageFont.truetype(f"{FONT_DIR}/{name}", size)


title_font = font("msyhbd.ttc", 27)
tiny_font = font("msyh.ttc", 15)
micro_font = font("msyh.ttc", 13)
card_title = font("msyhbd.ttc", 17)
row_label = font("msyhbd.ttc", 14)
code_font = font("consola.ttf", 15)
num_font = font("consolab.ttf", 22)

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


def card(x0, y0, x1, y1, fill, outline, width=2, radius=10):
    d.rounded_rectangle((int(x0), int(y0), int(x1), int(y1)), radius=radius,
                        fill=fill, outline=outline, width=width)


d.text((W / 2, 38), "AI 算命站：一个边缘 Worker 的三道信任边界",
       font=title_font, fill=INK, anchor="mm")
mixed(W / 2, 76, [
    ("Cloudflare Workers", tiny_font, VIOLET),
    (" + D1 ", tiny_font, MUTED),
    ("·", tiny_font, GOLD),
    (" 25,292 字节 / 6 个路由 / 零框架", tiny_font, MUTED),
])

d.line((70, 108, W - 70, 108), fill=BORDER, width=2)

mixed(300, 132, [("三道边界，三个实测数字", card_title, INK)])
mixed(806, 132, [("不是 prompt 问题", card_title, RED)])

# ── Left: the three boundaries ────────────────────────────────────────────
LX0, LX1 = 66, 542
rows = [
    ("① 文本 → 解析", "12 类坏 JSON", "7 类救回 · 5 类重试", VIOLET, VIOLET_FILL),
    ("② 解析 → 结构", "16 个近失载荷", "11 拒绝 · 5 夹取", GOLD, PAPER),
    ("③ 结构 → 记账", "64 并发扣费", "条件 UPDATE 透支 0", GREEN, GREEN_FILL),
]
y = 160
for name, metric, detail, accent, fill in rows:
    card(LX0, y, LX1, y + 52, fill, accent, width=2, radius=10)
    d.text((int(LX0 + 16), int(y + 16)), name, font=row_label, fill=accent, anchor="lm")
    d.text((int(LX0 + 16), int(y + 37)), metric, font=tiny_font, fill=INK, anchor="lm")
    right_text(LX1 - 16, y + 37, detail, micro_font, MUTED)
    checks.append((int(y), int(LX0), int(LX1 - LX0)))
    y += 60

mixed(LX0, 352, [("读-改-写同一场景：透支 28~34 次，余额 -340", micro_font, RED)], anchor="lm")

# ── Right: the numbers ────────────────────────────────────────────────────
RX0, RX1 = 604, 1034
stats = [
    ("条件 UPDATE 服务", [("10 / 10", code_font, GREEN)], GREEN),
    ("读-改-写服务", [("38~44", code_font, RED)], RED),
    ("单次推演消耗", [("10", code_font, GOLD), (" 积分", row_label, GOLD)], GOLD),
    ("注册赠送", [("10", code_font, GOLD), (" 积分", row_label, GOLD)], GOLD),
    ("System Prompt", [("1,995", code_font, MUTED), (" 字", row_label, MUTED)], MUTED),
    ("模型输出上限", [("4,000 tok", code_font, MUTED)], MUTED),
]
y = 158
for name, parts, accent in stats:
    card(RX0, y, RX1, y + 27, WHITE, accent, width=2, radius=7)
    d.text((int(RX0 + 16), int(y + 14)), name, font=row_label, fill=INK, anchor="lm")
    total_w = sum(d.textlength(t, font=f) for t, f, _ in parts)
    x = RX1 - 16 - total_w
    for text, f, color in parts:
        d.text((int(x), int(y + 14)), text, font=f, fill=color, anchor="lm")
        x += d.textlength(text, font=f)
    checks.append((int(y), int(RX1 - 16 - total_w), int(total_w)))
    y += 31

mixed(RX0, 352, [("Vue 3 · Tailwind · Gmail API · 单文件服务端", micro_font, MUTED)], anchor="lm")

# ── Bottom: the honest limits ─────────────────────────────────────────────
CARD_Y = 386
CARD_H = 178
CARD_W = 470
GAPX = 40
LEFT_X = (W - CARD_W * 2 - GAPX) / 2


def bottom_card(x, accent, badge, lines):
    card(x, CARD_Y, x + CARD_W, CARD_Y + CARD_H, WHITE, accent, width=2, radius=12)
    tw = int(d.textlength(badge, font=card_title)) + 24
    d.rounded_rectangle((int(x + 16), CARD_Y - 14, int(x + 16 + tw), CARD_Y + 12),
                        radius=7, fill=accent)
    d.text((int(x + 16 + tw / 2), CARD_Y - 1), badge, font=card_title,
           fill=WHITE, anchor="mm")
    y = CARD_Y + 44
    for parts in lines:
        mixed(x + 24, y, parts, anchor="lm")
        y += 33


bottom_card(LEFT_X, GREEN, "做对了的", [
    [("扣费　", tiny_font, INK), ("一条带条件的 UPDATE", tiny_font, MUTED)],
    [("顺序　", tiny_font, INK), ("先花钱，后记账", tiny_font, MUTED)],
    [("重试　", tiny_font, INK), ("把错误信息回灌给模型", tiny_font, MUTED)],
    [("合规　", tiny_font, INK), ("disclaimer 是必填字段", tiny_font, MUTED)],
])
bottom_card(LEFT_X + CARD_W + GAPX, RED, "写清楚的边界", [
    [("密码　", tiny_font, INK), ("单轮 SHA-256，不是 KDF", tiny_font, MUTED)],
    [("限流　", tiny_font, INK), ("除验证码外没有", tiny_font, MUTED)],
    [("IP 规则　", tiny_font, INK), ("迁移删了约束，应用层还挡着", tiny_font, MUTED)],
    [("日志　", tiny_font, INK), ("存 PII，无保留策略", tiny_font, MUTED)],
])

d.text((W / 2, H - 16),
       "github.com/zhoujungis/fortune · Cloudflare Workers + D1 · 先花钱后记账",
       font=micro_font, fill=MUTED, anchor="mm")

assert 38 + 15 < 76 - 9, "title overlaps subtitle"
assert 76 + 9 < 108, "subtitle overlaps divider"
assert 160 + 3 * 60 - 8 <= 344, "left stack overflows"
assert 352 + 8 < CARD_Y - 20, "captions overlap cards"
assert CARD_Y + CARD_H + 12 < H - 26, "cards overlap footer"
for cy, x, w in checks:
    assert x >= 0 and x + w <= W, f"horizontal overflow: y={cy} x={x} w={w}"

os.makedirs("frontend/public/photos", exist_ok=True)
os.makedirs("photos", exist_ok=True)
for out in ("frontend/public/photos/fortune-worker-trust-boundaries-cover.png",
            "photos/fortune-worker-trust-boundaries-cover.png"):
    img.save(out)
    print(f"  wrote {out} ({os.path.getsize(out)} bytes)")
print(f"SELF-CHECK OK: W={W} H={H}")
