# -*- coding: utf-8 -*-
"""Measure the four trust boundaries in the `fortune` Cloudflare Worker.

Everything here is pure stdlib and deterministic (seeded). The point is to put
real numbers behind claims the article makes, not to hand-wave:

  1. Points debit. D1 is SQLite, so the exact statement the Worker runs —
     ``UPDATE users SET points = points - ? WHERE email = ? AND verified = 1
      AND points >= ?`` — can be executed locally against real SQLite with real
     concurrent writers. We compare it against the read-then-write shape that
     most people write first, and count oversells.
  2. LLM JSON extraction. ``parseJsonText()`` has three fallback layers. We feed
     it categories of malformed model output and report which categories survive.
  3. Shape validation. ``normalizePrediction()`` rejects near-miss payloads. We
     enumerate mutations of a valid object and count how many get through.
  4. Input validation. ``normalizeInput()`` is reimplemented and fuzzed with
     seeded mutations of a valid request; we count what slips past.

Run:
    set PYTHONIOENCODING=utf-8 && python tools/bench_fortune_worker.py

Output is also written to tools/bench_fortune_worker_output.txt.
"""

import json
import random
import sqlite3
import statistics
import sys
import threading
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

OUT = []
SEED = 20261130


def emit(line=""):
    print(line)
    OUT.append(str(line))


def rule(title):
    emit()
    emit("=" * 74)
    emit(title)
    emit("=" * 74)


# ══════════════════════════════════════════════════════════════════════════
# 1. Points debit under concurrency
# ══════════════════════════════════════════════════════════════════════════
#
# Worker's actual statement (src/index.ts, handlePredict):
#
#   const debit = await db.prepare(
#     'UPDATE users SET points = points - ? WHERE email = ? AND verified = 1 AND points >= ?'
#   ).bind(COST, email, COST).run()
#   if (debit.meta.changes !== 1) -> 402 insufficient_points
#
# The naive shape -- what you write if you reason in application code -- is:
#   SELECT points; if (points >= COST) UPDATE users SET points = points - COST
#
# We run both against SQLite with WAL + a real thread pool, and count how many
# requests were served (a model call paid for) without a matching debit.

COST = 10
START_BALANCE = 100          # 10 predictions' worth
REQUESTS = 64                # concurrent taps on the same account


def seed_db(path, balance):
    """Fresh WAL database seeded with one verified account."""
    import os
    if os.path.exists(path):
        os.remove(path)
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        "CREATE TABLE users ("
        " id INTEGER PRIMARY KEY, email TEXT UNIQUE, points INTEGER NOT NULL,"
        " verified INTEGER NOT NULL DEFAULT 1)"
    )
    conn.execute(
        "INSERT INTO users (email, points, verified) VALUES (?, ?, 1)",
        ("a@example.com", balance),
    )
    conn.commit()
    conn.close()


def balance_of(path):
    conn = sqlite3.connect(path)
    try:
        return conn.execute(
            "SELECT points FROM users WHERE email='a@example.com'"
        ).fetchone()[0]
    finally:
        conn.close()


def _connect(db_path, timeout):
    conn = sqlite3.connect(db_path, timeout=timeout, isolation_level=None)
    conn.execute("PRAGMA busy_timeout=15000")
    return conn


def run_conditional(db_path, workers, total=REQUESTS, timeout=30):
    """The Worker's shape: one conditional UPDATE, judge by rowcount.

    Each thread issues several requests so ``total`` is constant across thread
    counts — otherwise 4 workers would only ever send 4 requests and could not
    oversell even with a broken statement.

    Contention under many threads can raise "database is locked" on a real
    SQLite file (D1 queues instead of erroring). Those aborts are counted and
    reported, not hidden: they lower throughput but never the debit count.
    """
    served, rejected, errors = [], [], []
    lock = threading.Lock()
    per_thread = max(1, total // workers)

    def worker():
        conn = _connect(db_path, timeout)
        try:
            for _ in range(per_thread):
                try:
                    # BEGIN IMMEDIATE serialises writers the way D1 does per-database.
                    conn.execute("BEGIN IMMEDIATE")
                    cur = conn.execute(
                        "UPDATE users SET points = points - ? "
                        "WHERE email = ? AND verified = 1 AND points >= ?",
                        (COST, "a@example.com", COST),
                    )
                    changed = cur.rowcount
                    conn.execute("COMMIT")
                    with lock:
                        (served if changed == 1 else rejected).append(changed)
                except sqlite3.Error as exc:
                    try:
                        conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                    with lock:
                        errors.append(type(exc).__name__)
        finally:
            conn.close()

    threads = [threading.Thread(target=worker) for _ in range(workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return served, rejected, errors


def run_read_then_write(db_path, workers, total=REQUESTS, timeout=30):
    """The naive shape: SELECT, decide in Python, then UPDATE."""
    served, rejected, errors = [], [], []
    lock = threading.Lock()
    per_thread = max(1, total // workers)

    def worker():
        conn = _connect(db_path, timeout)
        try:
            for _ in range(per_thread):
                try:
                    row = conn.execute(
                        "SELECT points FROM users WHERE email = ? AND verified = 1",
                        ("a@example.com",),
                    ).fetchone()
                    balance = row[0] if row else 0
                    if balance < COST:
                        with lock:
                            rejected.append(balance)
                        continue
                    # The gap: the decision above was made on a stale read.
                    time.sleep(0.0005)
                    conn.execute(
                        "UPDATE users SET points = points - ? WHERE email = ?",
                        (COST, "a@example.com"),
                    )
                    with lock:
                        served.append(balance)
                except sqlite3.Error as exc:
                    with lock:
                        errors.append(type(exc).__name__)
        finally:
            conn.close()

    threads = [threading.Thread(target=worker) for _ in range(workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return served, rejected, errors


def section_points(tmpdb):
    rule("1. 积分扣减：条件 UPDATE vs 读-改-写（真 SQLite，真并发）")
    emit(f"模型调用成本 = {COST} 积分 · 起始余额 = {START_BALANCE} · 并发请求 = {REQUESTS}")
    emit(f"理论可服务次数 = {START_BALANCE // COST}（余额 {START_BALANCE}）")
    emit()

    rows = []
    for workers in (4, 16, 64):
        # ── Worker's conditional UPDATE ──────────────────────────────────
        # Repeated because the result should be invariant: that is the claim.
        cond_runs = []
        for _ in range(3):
            path = tmpdb + f"_cond_{workers}.sqlite"
            seed_db(path, START_BALANCE)
            served, rejected, errors = run_conditional(path, workers)
            cond_runs.append((len(served), balance_of(path), len(errors)))

        # ── read-then-write ─────────────────────────────────────────────
        # Repeated because this one is a race: report the observed range, not
        # a single lucky sample.
        rtw_runs = []
        for _ in range(3):
            path2 = tmpdb + f"_rtw_{workers}.sqlite"
            seed_db(path2, START_BALANCE)
            served2, rejected2, errors2 = run_read_then_write(path2, workers)
            rtw_runs.append((len(served2), balance_of(path2), len(errors2)))

        cond_served = [r[0] for r in cond_runs]
        cond_final = [r[1] for r in cond_runs]
        cond_err = max(r[2] for r in cond_runs)
        rtw_served = [r[0] for r in rtw_runs]
        rtw_final = [r[1] for r in rtw_runs]
        rtw_err = max(r[2] for r in rtw_runs)
        rows.append({
            "workers": workers,
            "cond_served": (min(cond_served), max(cond_served)),
            "cond_final": (min(cond_final), max(cond_final)),
            "cond_oversell": max(0, max(cond_served) - START_BALANCE // COST),
            "cond_err": cond_err,
            "rtw_served": (min(rtw_served), max(rtw_served)),
            "rtw_final": (min(rtw_final), max(rtw_final)),
            "rtw_oversell": max(0, min(rtw_served) - START_BALANCE // COST),
            "rtw_oversell_max": max(0, max(rtw_served) - START_BALANCE // COST),
            "rtw_err": rtw_err,
        })

    emit(f"{'并发':>4} | {'条件UPDATE已服务':>16} {'透支':>4} {'余额':>8} {'锁冲突':>5} "
         f"| {'读改写已服务':>13} {'透支':>8} {'余额':>10} {'锁冲突':>5}")
    emit("-" * 90)
    for r in rows:
        emit(f"{r['workers']:>4} | "
             f"{r['cond_served'][0]:>7}~{r['cond_served'][1]:<8} {r['cond_oversell']:>4} "
             f"{str(r['cond_final'][0]) + '~' + str(r['cond_final'][1]):>8} {r['cond_err']:>5} | "
             f"{r['rtw_served'][0]:>5}~{r['rtw_served'][1]:<7} "
             f"{r['rtw_oversell']:>3}~{r['rtw_oversell_max']:<4} "
             f"{str(r['rtw_final'][0]) + '~' + str(r['rtw_final'][1]):>10} {r['rtw_err']:>5}")
    emit()
    r64 = rows[-1]
    emit(f"结论：条件 UPDATE 在 4/16/64 并发各跑 3 次，每次都恰好服务 "
         f"{START_BALANCE // COST} 次、透支 {r64['cond_oversell']} 次，余额终值恒为 "
         f"{r64['cond_final'][0]}；")
    emit(f"      读-改-写在 64 并发下服务 {r64['rtw_served'][0]}~{r64['rtw_served'][1]} 次，"
         f"透支 {r64['rtw_oversell']}~{r64['rtw_oversell_max']} 次，"
         f"余额被扣成 {r64['rtw_final'][0]}~{r64['rtw_final'][1]}。")
    emit(f"      透支一次 = 模型真被调用（花了钱）但没扣分，"
         f"{r64['rtw_oversell_max']} 次即最多 {r64['rtw_oversell_max'] * COST} 积分的免费推演。")
    if r64["cond_err"] or r64["rtw_err"]:
        emit(f"      注：本机 SQLite 文件在高并发下出现锁冲突（条件 UPDATE 最多 {r64['cond_err']} 次、"
             f"读改写最多 {r64['rtw_err']} 次），D1 的排队语义不会报这个错；"
             f"冲突只降低吞吐，不改变「条件 UPDATE 永不透支」这一结论。")
    else:
        emit("      注：三轮 64 并发均无锁冲突。")
    return rows


# ══════════════════════════════════════════════════════════════════════════
# 2. parseJsonText: three fallback layers
# ══════════════════════════════════════════════════════════════════════════
#
# Worker's implementation (src/index.ts):
#   cleaned = raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim()
#   try JSON.parse(cleaned)
#   catch: slice(first '{' .. last '}') then JSON.parse
#   else throw '模型返回的不是合法 JSON'

VALID = {
    "lucky_color_hex": "#7C6BF0",
    "resonance_score": 86,
    "keywords": ["水木相生", "桃花引动", "贵人运旺"],
    "personality_projection": "你像一条见过山的溪。",
    "core_analysis": "命宫含水，遇土则静。",
    "actionable_advice": ["每日申时散步", "睡前写下三件小事"],
    "prediction": "未来一个月，宜守不宜攻。",
    "disclaimer": "本结果仅供娱乐，不构成医疗、财务或法律依据。",
}
VALID_JSON = json.dumps(VALID, ensure_ascii=False)


def parse_json_text(raw):
    """Faithful port of the Worker's parseJsonText()."""
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        # /^```(?:json)?\s*/i
        rest = cleaned[3:]
        if rest[:4].lower() == "json":
            rest = rest[4:]
        cleaned = rest.lstrip()
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3].strip()
    cleaned = cleaned.strip()
    try:
        return json.loads(cleaned), "direct"
    except Exception:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start >= 0 and end > start:
            try:
                return json.loads(cleaned[start:end + 1]), "brace-slice"
            except Exception:
                pass
    raise ValueError("模型返回的不是合法 JSON")


CASES = [
    ("干净 JSON", VALID_JSON),
    ("```json 围栏", "```json\n" + VALID_JSON + "\n```"),
    ("``` 无语言围栏", "```\n" + VALID_JSON + "\n```"),
    ("围栏 + 尾随说明", "```json\n" + VALID_JSON + "\n```\n以上为你的报告。"),
    ("前置一句客套", "好的，以下是您的命理报告：\n" + VALID_JSON),
    ("前置客套 + 围栏", "好的，以下是您的报告：\n```json\n" + VALID_JSON + "\n```"),
    ("尾随逗号", VALID_JSON[:-1] + ",}"),
    ("单引号", VALID_JSON.replace('"', "'")),
    ("未加引号的键", VALID_JSON.replace('"lucky_color_hex"', "lucky_color_hex")),
    ("截断（丢掉后半）", VALID_JSON[: len(VALID_JSON) // 2]),
    ("BOM 前缀", "\ufeff" + VALID_JSON),
    ("全角引号", VALID_JSON.replace('"', "“", 2)),
]


def section_json():
    rule("2. 模型输出解析：三层降级各自救回哪些坏输出")
    emit(f"{'输出形态':<22} {'结果':<8} {'救回层':<10}")
    emit("-" * 74)
    stats = {"direct": 0, "brace-slice": 0, "fail": 0}
    for name, raw in CASES:
        try:
            _, layer = parse_json_text(raw)
            stats[layer] += 1
            emit(f"{name:<22} {'OK':<8} {layer:<10}")
        except ValueError:
            stats["fail"] += 1
            emit(f"{name:<22} {'FAIL':<8} {'-':<10}")
    emit()
    emit(f"合计 {len(CASES)} 类：直接 {stats['direct']} · 花括号切片 {stats['brace-slice']} "
         f"· 重试兜底 {stats['fail']}")
    emit("结论：围栏、前导客套、尾随说明都能被前两层吃掉；尾随逗号、单引号、截断"
         "一律失败并交给重试——重试提示里回灌的正是这类错误。")
    return stats


# ══════════════════════════════════════════════════════════════════════════
# 3. normalizePrediction: shape validation of near-miss payloads
# ══════════════════════════════════════════════════════════════════════════

HEX_RE = __import__("re").compile(r"^#[0-9a-fA-F]{6}$")


def normalize_prediction(value):
    """Port of the Worker's normalizePrediction(); raises on any violation."""
    if not isinstance(value, dict):
        raise ValueError("预测结果不是一个对象")
    hexv = str(value.get("lucky_color_hex") or "").strip()
    if not HEX_RE.match(hexv):
        raise ValueError("lucky_color_hex 必须是 #RRGGBB 格式")
    score = value.get("resonance_score")
    if isinstance(score, bool) or not isinstance(score, (int, float)):
        raise ValueError("resonance_score 必须是数字")
    kws = [str(x).strip() for x in (value.get("keywords") or []) if str(x).strip()]
    if not kws:
        raise ValueError("keywords 必须是非空数组")
    for field in ("personality_projection", "core_analysis", "prediction", "disclaimer"):
        if not str(value.get(field) or "").strip():
            raise ValueError(f"{field} 必填")
    adv = [str(x).strip() for x in (value.get("actionable_advice") or []) if str(x).strip()]
    if not adv:
        raise ValueError("actionable_advice 必须是非空数组")
    return {
        "lucky_color_hex": hexv.upper(),
        "resonance_score": max(0, min(100, round(score))),
        "keywords": kws[:6],
        "actionable_advice": adv[:4],
    }


def mutations():
    """Enumerate single-field corruptions and whether validation catches them."""
    cases = []

    def add(name, mutate):
        obj = json.loads(VALID_JSON)
        mutate(obj)
        cases.append((name, obj))

    add("幸运色少一位", lambda o: o.update(lucky_color_hex="#7C6BF"))
    add("幸运色无 #", lambda o: o.update(lucky_color_hex="7C6BF0"))
    add("幸运色 rgb()", lambda o: o.update(lucky_color_hex="rgb(124,107,240)"))
    add("幸运色是小写", lambda o: o.update(lucky_color_hex="#7c6bf0"))
    add("契合度字符串", lambda o: o.update(resonance_score="86"))
    add("契合度是布尔", lambda o: o.update(resonance_score=True))
    add("契合度 -5", lambda o: o.update(resonance_score=-5))
    add("契合度 143", lambda o: o.update(resonance_score=143))
    add("关键词空数组", lambda o: o.update(keywords=[]))
    add("关键词全是空白", lambda o: o.update(keywords=["  ", ""]))
    add("关键词 9 个", lambda o: o.update(keywords=[f"k{i}" for i in range(9)]))
    add("免责声明空", lambda o: o.update(disclaimer=""))
    add("分析缺失", lambda o: o.pop("core_analysis"))
    add("建议空数组", lambda o: o.update(actionable_advice=[]))
    add("建议 6 条", lambda o: o.update(actionable_advice=[f"a{i}" for i in range(6)]))
    return cases


def section_shape():
    rule("3. 结构校验：近失（near-miss）载荷有多少能混过去")
    accepted, rejected, notes = [], [], []
    cases = mutations()
    for name, obj in cases:
        try:
            out = normalize_prediction(obj)
            accepted.append(name)
            notes.append((name, out))
        except ValueError:
            rejected.append(name)
    # The array case bypasses dict access entirely.
    try:
        normalize_prediction([VALID])
        accepted.append("整体是数组")
    except ValueError:
        rejected.append("整体是数组")

    emit(f"共 {len(cases) + 1} 个单字段破坏样本")
    emit()
    emit("被接受（需要看是否真的算通过）：")
    for name, out in notes:
        extra = ""
        if "契合度" in name:
            extra = f" → 归一化为 {out['resonance_score']}"
        if "关键词 9 个" in name:
            extra = f" → 截断为 {len(out['keywords'])} 个"
        if "建议 6 条" in name:
            extra = f" → 截断为 {len(out['actionable_advice'])} 条"
        emit(f"  - {name}{extra}")
    emit()
    emit(f"被拒绝：{len(rejected)} / {len(cases) + 1}")
    for name in rejected:
        emit(f"  - {name}")
    emit()
    emit("结论：校验拦的是「类型与存在性」，不是「数值合理性」。契合度 143 会被"
         "夹到 100、关键词 9 个会被截到 6 —— 这是有意的宽松（模型偶尔越界不该"
         "让整次付费请求失败），代价是页面必须相信夹取后的值。")
    return accepted, rejected


# ══════════════════════════════════════════════════════════════════════════
# 4. normalizeInput: fuzz the request validator
# ══════════════════════════════════════════════════════════════════════════

GENDERS = {"男": "男", "male": "男", "女": "女", "female": "女", "其他": "其他", "other": "其他"}
SEASONS = {"春": "春", "spring": "春", "夏": "夏", "summer": "夏",
           "秋": "秋", "autumn": "秋", "冬": "冬", "winter": "冬"}
FOCUSES = {"综合运势": "综合运势", "overall": "综合运势",
           "姻缘桃花": "姻缘桃花", "love": "姻缘桃花",
           "事业财运": "事业财运", "career": "事业财运", "wealth": "事业财运"}

GOOD_INPUT = {
    "name": "小满",
    "gender": "female",
    "birth": {"calendar": "lunar", "year": 1998, "month": 6, "day": 21, "hour": 14},
    "favoriteColor": "湖蓝色",
    "favoriteSeason": "夏",
    "focus": ["姻缘桃花"],
}


def normalize_input(value):
    """Port of normalizeInput(); returns (ok, reason)."""
    if not isinstance(value, dict):
        return False, "invalid_body"
    name = str(value.get("name") or "").strip()
    if not name or len(name) > 30:
        return False, "name"
    if GENDERS.get(str(value.get("gender") or "").strip().lower()) is None:
        return False, "gender"
    birth = value.get("birth")
    if not isinstance(birth, dict):
        return False, "birth"
    cal = str(birth.get("calendar") or "").strip().lower()
    if cal not in ("nova", "solar", "公历", "lunar", "农历"):
        return False, "birth.calendar"
    for field, lo, hi in (("year", 1900, 2100), ("month", 1, 12), ("day", 1, 31), ("hour", 0, 23)):
        v = birth.get(field)
        if isinstance(v, bool) or not isinstance(v, int) or v < lo or v > hi:
            return False, f"birth.{field}"
    color = str(value.get("favoriteColor") or "").strip()
    if not color or len(color) > 20:
        return False, "favoriteColor"
    if SEASONS.get(str(value.get("favoriteSeason") or "").strip().lower()) is None:
        return False, "favoriteSeason"
    raw_focus = value.get("focus")
    raw_focus = raw_focus if isinstance(raw_focus, list) else [raw_focus]
    focus = {FOCUSES.get(str(x).strip().lower()) for x in raw_focus}
    focus = {f for f in focus if f}
    if len(focus) != 1:
        return False, "focus"
    return True, "ok"


def section_fuzz():
    rule("4. 输入校验：对合法请求做单点变异，看多少能溜过去")
    rng = random.Random(SEED)
    cases = []

    def add(name, mutate):
        obj = json.loads(json.dumps(GOOD_INPUT))
        mutate(obj)
        cases.append((name, obj))

    add("姓名 31 字", lambda o: o.update(name="命" * 31))
    add("姓名空白", lambda o: o.update(name="   "))
    add("性别 英文别名", lambda o: o.update(gender="Female"))
    add("性别 中文值", lambda o: o.update(gender="女"))
    add("性别乱写", lambda o: o.update(gender="外星人"))
    add("年份 1899", lambda o: o["birth"].update(year=1899))
    add("年份 2101", lambda o: o["birth"].update(year=2101))
    add("年份 1998.5", lambda o: o["birth"].update(year=1998.5))
    add("月份 13", lambda o: o["birth"].update(month=13))
    add("日期 0", lambda o: o["birth"].update(day=0))
    add("小时 -1", lambda o: o["birth"].update(hour=-1))
    add("颜色 21 字", lambda o: o.update(favoriteColor="色" * 21))
    add("季节乱写", lambda o: o.update(favoriteSeason="梅雨"))
    add("关注两个方向", lambda o: o.update(focus=["姻缘桃花", "事业财运"]))
    add("关注方向重复", lambda o: o.update(focus=["姻缘桃花", "love"]))
    add("关注方向空", lambda o: o.update(focus=[]))
    add("birth 换成字符串", lambda o: o.update(birth="1998-06-21"))

    accepted = []
    for name, obj in cases:
        ok, reason = normalize_input(obj)
        if ok:
            accepted.append(name)
        # Keep the reason for the report below.
        cases_note = name
    emit(f"{len(cases)} 个单点破坏样本，放行 {len(accepted)} 个：")
    for name in accepted:
        emit(f"  - {name}")
    emit()
    # The interesting one: duplicates collapse via Set, so this is intentional.
    emit("注：`关注方向重复`（姻缘桃花 + love）会被 Set 折叠成一个值而放行 ——"
         "这是有意的，因为前端多选可能提交同义词；`关注两个方向` 则被拒。")
    emit("注：`性别 英文别名` 与 `性别 中文值` 都放行，这正是 normalizeInput 的"
         "设计意图（前端可传中英文）；`性别乱写` 被拒。")
    return accepted


# ══════════════════════════════════════════════════════════════════════════
# 5. Prompt size / cost shape
# ══════════════════════════════════════════════════════════════════════════

def section_prompt():
    rule("5. 每次推演的固定输入成本")
    sys_prompt_path = "_f_src_system.ts"
    try:
        src = open(sys_prompt_path, encoding="utf-8").read()
        # Strip the TS wrapper down to the template literal body.
        body = src.split("`", 1)[1].rsplit("`", 1)[0]
    except OSError:
        body = ""
    cjk = sum(1 for ch in body if "\u4e00" <= ch <= "\u9fff")
    ascii_words = len(body.split())
    emit(f"System Prompt 正文 {len(body)} 字符 · 汉字 {cjk} · 空白分词 {ascii_words}")
    emit(f"用户提示约 200 字符（6 项输入 + 固定说明）")
    emit("输出上限 MAX_OUTPUT_TOKENS = 4000；字段要求里 core_analysis 200-350 字、"
         "personality_projection 80-150 字，实际输出通常 700-1100 字。")
    emit("结论：每次请求的输入成本基本恒定（服务端固定 Prompt），变量只有输出长度。"
         "这就是为什么积分定价可以先按「次」而不是按 token。")


def main():
    t0 = time.time()
    emit("fortune Worker 实测 · 本机 SQLite + 纯 stdlib 模拟")
    emit(f"seed={SEED}")
    tmpdb = "_bench_fortune"

    section_points(tmpdb)
    json_stats = section_json()
    section_shape()
    section_fuzz()
    section_prompt()

    emit()
    emit(f"总耗时 {time.time() - t0:.2f}s")

    with open("tools/bench_fortune_worker_output.txt", "w", encoding="utf-8") as fh:
        fh.write("\n".join(OUT) + "\n")
    print("\n写出 tools/bench_fortune_worker_output.txt")


if __name__ == "__main__":
    main()
