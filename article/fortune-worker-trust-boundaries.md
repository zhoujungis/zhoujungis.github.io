---
title: "AI 算命站：一个边缘 Worker 的三道信任边界"
slug: fortune-worker-trust-boundaries
cover_image: /photos/fortune-worker-trust-boundaries-cover.png
date: 2026-11-30
tags: [Cloudflare Workers, TypeScript, SQLite, 后端架构, 项目实战]
---

> 适用读者：正在把一个大模型接口包成一个能收钱、能注册、能上线的小产品的全栈工程师；写过「调通就发」的 AI demo，然后被积分透支、脏 JSON、重复注册教育过的人；以及任何觉得「算命网站」这类项目技术含量低、直到自己动手写第二个接口的人——它的难点从来不在 prompt。
> 技术栈：Cloudflare Workers（Pages Functions）+ TypeScript + D1（SQLite）+ Vue 3 + Tailwind + Gmail API。服务端 25,292 字节，一个文件，六个路由。
> 结论先行：算命站是一个把「不可信的模型输出」卖给人看的生意，所以它的全部工程决策都在围绕三件事：**模型永远不会按你说的格式返回**，所以要在解析层做三层降级、在结构层做夹取而不是拒绝；**余额扣减会和模型调用竞争**，所以顺序必须是先花钱后扣分、扣分必须是一条带条件的 UPDATE；**免费额度会被薅**，所以注册、验证码、会话每一条都要有独立的失败路径。文章会给出 12 类坏 JSON 的实测通过率、16 个近失载荷的拦截率、64 并发下条件 UPDATE 与读-改-写 0 次 vs 34 次透支的对比，也会把「SHA-256 加盐不是密码哈希」「一个 IP 一个号最后被删掉」「D1 没有真正的事务隔离」这些边界写清楚。
> 阅读时间：约 42 分钟 | 难度：进阶 | 收获：一套可以直接照抄的「模型输出信任边界」三层骨架 + 一份把并发扣费写成一条 SQL 的理由 + 一份诚实的加密与合规缺陷清单

**目录**

- 这不是一个"调个接口就能跑"的项目
- 先把四个约束摆出来
- 架构：一个 Worker 同时是 API 和静态站点
- 六项输入：为什么不是七项，也不是五项
- 输入校验：把代码写成"拒绝路径"
- 实测：17 个单点变异，放行 3 个
- 模型输出的第一层：三层 JSON 降级
- 实测：12 类坏输出，谁被救回、谁要重试
- 结构校验：为什么"夹取"比"拒绝"更对
- 实测：16 个近失载荷，11 个被拒
- 积分：为什么必须先调模型、再扣分
- 实测：条件 UPDATE 与读-改-写的分水岭
- 并发下的余额：-340 是怎么来的
- 注册：验证码防得住什么、防不住什么
- 会话：不用 JWT 库的 HMAC 签名 Cookie
- 一个 IP 一个号：这条规则最后被删掉了
- Gmail 发信：refresh token 在 Worker 里的形状
- 成本：为什么按"次"定价，而不是按 token
- 前端：毛玻璃、动态配色与一张分享卡
- 合规：免责声明必须被结构化，而不是被祈祷
- 已知边界：一份诚实的清单
- 如果重写，我会先改这五件事
- 上线 Checklist
- 高频 FAQ
- 写在最后

---

## 这不是一个"调个接口就能跑"的项目

把一个 LLM 接口包成网站，第一个版本永远长这样：一个 `<form>`，一个 `fetch`，`JSON.parse(await res.json())`，然后把 Markdown 渲染出来。三个小时能跑通，也确实能给人看。

第二个版本开始暴露问题，而且是按顺序来的：

1. 有人刷新页面重发请求，你被扣了两次 token 费。
2. 模型某次返回了 ```` ```json ```` 包起来的东西，你的 `JSON.parse` 炸了，用户看到 500。
3. 你把 API Key 放到了前端。第二天它在某个群里。
4. 你加了积分，用户在同一秒点两次「开始推演」，两份报告都出来了，只扣了一分。
5. 你加了注册，有人用一个脚本批量注册拿免费额度。

这五件事没有一件和「命理」有关。它们全都是同一个问题的不同侧面：**你正在把一个不可信的生成器的输出，卖给一个会尝试占便宜的用户。** 这个项目（`fortune`，部署在 `destiny-ai.pages.dev`）就是围绕这句话重写的。

先把可以量化的结论摆出来，后面逐条拆：

- **扣费必须是一条带条件的 SQL**：`UPDATE ... WHERE points >= ?`，靠 `rowcount` 判断成败，而不是先 `SELECT` 再在 TypeScript 里 `if`。实测 64 并发下条件 UPDATE 每次都恰好服务 10 次、透支 0 次；读-改-写服务 38~44 次、透支 28~34 次，余额被扣成 -340。
- **模型输出要分三层防**：文本层剥围栏、切片找花括号、失败后带着错误信息重试一次；结构层校验类型与必填，但对数值做夹取（143 → 100）而不是拒绝。
- **6 项输入、6 个路由、5 类错误码**：整个服务端就一个 25 KB 的 `index.ts`，没有框架、没有 ORM、没有 JWT 库。
- **注册侧有三道独立闸门**：邮箱验证码、验证码错误次数上限、IP 去过重。它们的失败路径彼此不重叠，一道失效不会让下一道跟着失效。

## 先把四个约束摆出来

在写第一行代码之前，这个项目定了四个约束。它们后来决定了几乎每一个实现细节。

**约束一：模型是不可信的。** 不是"可能出错"，是"每次都可能以你没预料到的方式出错"。它会把 JSON 包在代码块里，会在前面加一句"好的，以下是您的报告"，会在结尾补一句"希望对你有帮助"，会在赶时间时把 `actionable_advice` 从数组写成字符串。你不能控制它，只能假设它一定会这样，然后让解析层对每一种都有一句话可答。

**约束二：花钱的动作和记账的动作不在同一个原子里。** 调用模型是一个跨越网络的、可能耗时 90 秒的、可能失败也可能成功但你没收到响应的操作。扣积分是一条本地 SQL。这两件事没有共同的事务。所以问题不是"怎么让它们原子"，而是"在它们必然不同步的前提下，哪种顺序的错法更便宜"。

**约束三：合规不是文案。** 一个算命的 AI 产品，最危险的输出不是"你今年会发财"，而是"建议你停掉正在吃的药"。前一种是娱乐，后一种是医疗建议。免责声明不能是一句祈祷式的话写在页面底部——它必须是模型输出结构里的一个必填字段，缺失就判整次失败。

**约束四：这是个人项目，没有运维。** 没有 K8s，没有 Redis，没有消息队列，没有后台任务处理器。一切都必须在一次请求的生命周期里完成，或者干脆不做。这就是为什么选了 Cloudflare Workers + D1——它们把"运维"压缩成了一个 `wrangler deploy`。

四个约束翻译成工程要求，就是后面所有章节：

| 约束 | 落到代码上的形状 |
| --- | --- |
| 模型不可信 | `parseJsonText()` 三层降级 + `normalizePrediction()` 结构校验 |
| 花钱与记账不同步 | 先 `callModel()` 成功，再条件 `UPDATE` 扣分 |
| 合规要硬 | `disclaimer` 是必填字段，空字符串直接抛错 |
| 没有运维 | 单 Worker、单 D1、`ctx.waitUntil` 异步写日志 |

## 架构：一个 Worker 同时是 API 和静态站点

整个项目的部署形状非常简单，但有一个不太常见的细节：

```
fortune/
├── src/index.ts        # 25,292 字节，全部服务端逻辑
├── src/system.ts       # 硬编码 System Prompt（1,995 字符 / 1,197 汉字）
├── functions/[[path]].ts
├── migrations/         # 三个 D1 迁移
├── wrangler.toml       # Pages 配置 + D1 绑定
└── web/                # Vue 3 + Tailwind 前端（独立子工程）
```

`wrangler.toml` 里最关键的两行是：

```toml
compatibility_date = "2026-07-30"
pages_build_output_dir = "./web/dist"

[[d1_databases]]
binding = "DB"
database_name = "fortune-users"
database_id = "05bf01b2-bd31-448c-adab-bfb582d7c86e"
```

`pages_build_output_dir` 指向的是前端构建产物。这意味着部署时 `wrangler pages deploy web/dist` 会同时上传静态资源和 Worker 代码——**同一个域名既服务 HTML，也服务 `/api/*`**。

这有一个直接的好处：前端不需要配置 `VITE_API_BASE`，`fetch('/api/predict')` 就是同源请求。同源意味着没有预检、没有 Cookie 的 `SameSite` 纠结、没有 CORS 头要维护。`api.ts` 里只有开发环境才需要特殊处理：

```ts
const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.DEV ? 'http://localhost:8787' : '')
```

生产环境 `API_BASE` 是空字符串，请求直接打到当前域名。开发时 `wrangler pages dev` 起在 8787，而 Vite 起在 5173，这时才有跨域。

那个 `functions/[[path]].ts` 只有五行，但很关键：

```ts
import handler from '../src/index'
import type { Env } from '../src/index'

export const onRequest: PagesFunction<Env> = (context) =>
  handler.fetch(context.request, context.env, context.ctx)
```

它是适配层：把 Pages Functions 的 `context` 转成标准 Workers 的 `(request, env, ctx)` 三参数签名。有了这五行，`src/index.ts` 就可以用标准的 `ExportedHandler` 写法，本地测试和在 Workers 上跑是同一份代码。`context.ctx` 传进去之后，后面 `ctx.waitUntil()` 才能用来异步写日志。

请求进来后的分发逻辑是显式的 `switch`，而不是任何路由库：

```ts
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'fortune-api',
                    model: MODELFLARE_MODEL, d1: Boolean(env.DB) }, 200, env)
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        const route = `${request.method} ${url.pathname}`
        switch (route) {
          case 'POST /api/register': return await handleRegister(request, env)
          case 'POST /api/verify':   return await handleVerify(request, env)
          case 'POST /api/login':    return await handleLogin(request, env)
          case 'GET /api/me':        return await handleMe(request, env)
          case 'POST /api/logout':   return handleLogout(env)
          case 'POST /api/predict': {
            const email = await verifySession(request, env)
            if (!email) return json({ ok: false,
              error: invalid('auth_required', '请先注册/登录后再查看结果') }, 401, env)
            return await handlePredict(request, env, ctx, email)
          }
          default: return json({ ok: false,
            error: invalid('not_found', '接口不存在') }, 404, env)
        }
      } catch (error) { /* 统一错误出口 */ }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request)
    return json({ ok: false, error: invalid('not_found', '接口不存在') }, 404, env)
  },
} satisfies ExportedHandler<Env>
```

三个设计点值得单独说。

**第一，路由键是 `"METHOD /path"` 的拼接。** 这让"某个路径只接受某个方法"变成默认行为：`GET /api/predict` 不会误落到 `POST` 分支，而是直接 404。`switch` 的 `default` 同时兜住了"路径不存在"和"方法不对"两种情况——对客户端来说都是 404，不需要区分。

**第二，所有错误从一个出口离开。** 每个 `handleXxx` 内部只管抛 `HttpError(status, code, message)`，catch 块统一转成 JSON。这样 `handlePredict` 里可以放心地 `throw new HttpError(502, 'model_unavailable', ...)`，不用在每个分支都手动构造响应。

**第三，`env.ASSETS` 是最后的 fallback。** 任何不是 `/api/*` 的请求都交给静态资源。`ASSETS` 是 Pages 注入的 Fetcher，`SPA 的路由（`/result`、`/login`）在没有对应文件时会回退到 `index.html`，前端路由就能正常工作。

## 六项输入：为什么不是七项，也不是五项

表单只有六个字段：姓名、性别、出生时间、喜欢的颜色、喜欢的季节、关注方向。

这六个字段不是随手挑的。它们对应 System Prompt 里五步分析框架的输入需求，而且每一组都在做交叉验证：

| 输入 | 在 prompt 里对应哪一步 | 为什么需要它 |
| --- | --- | --- |
| 姓名 / 昵称 | 察其名姓 | 提供文学化投射的锚点，让报告显得"为你而写" |
| 性别 | 观其生辰 | 传统命理里大运顺逆按性别分，虽然这里不排盘 |
| 出生时间（历法 + 年月日时） | 观其生辰 | 生肖、星座、四柱倾向的最基本输入 |
| 喜欢的颜色 | 感其色彩 | 色彩心理学的切口，也是最终幸运色的来源 |
| 喜欢的季节 | 感其色彩 | 与颜色交叉印证"当下所处的人生阶段" |
| 关注方向（单选） | 问其所忧 | 决定 `core_analysis` 围绕什么写 |

少一个会出现明显的塌陷：没有颜色和季节，第 3 步"感其色彩"就没有素材，报告会退化成泛泛的星座文；没有关注方向，`core_analysis` 就得同时覆盖姻缘和事业，250 字里什么都说不深。

多一个也不好。第一版试过加"出生地"，理由是想做真太阳时校正。但项目明确不做精确排盘（prompt 里写着"无需精确排盘"），加了出生地只会让模型编造经度换算，反而引入错误。删掉。

`focus` 是**单选**，这一点硬编码在校验里：

```ts
const focusRaw = Array.isArray(value.focus) ? value.focus : [value.focus]
const focus = [...new Set(
  focusRaw.map((item) => FOCUSES[text(item).toLowerCase()])
         .filter((item): item is string => Boolean(item))
)]
if (focus.length !== 1) {
  return { error: invalid('validation_failed',
    '一次推演只能选择一个关注方向(综合运势/姻缘桃花/事业财运)') }
}
```

注意这里 `new Set()` 的顺序：先去重，再判断长度。所以 `["姻缘桃花", "love"]` 会因为两个值映射到同一个中文标签而被折叠成一个，长度为 1，通过。`["姻缘桃花", "事业财运"]` 长度 2，拒绝。这个设计是刻意的——前端可能因为多选控件提交同义词，不应该因此报错；但真的想一次算两个方向，就不是这个产品的定价模型能覆盖的了。

## 输入校验：把代码写成"拒绝路径"

`normalizeInput()` 有一个特点：它不返回"解析后的对象"，它返回 `{ value } | { error }`，而调用方必须先判断 `'error' in parsed`。

```ts
function normalizeInput(value: unknown):
  { value: NormalizedInput } | { error: { code: string; message: string } } {
  if (!isRecord(value)) return { error: invalid('invalid_body', '请求体必须是 JSON 对象') }

  const name = text(value.name)
  if (!name || name.length > 30) {
    return { error: invalid('validation_failed', 'name 必填,长度为 1-30 个字符') }
  }

  const gender = GENDERS[text(value.gender).toLowerCase()]
  if (!gender) {
    return { error: invalid('validation_failed',
      'gender 必须是 male/female/other 或 男/女/其他') }
  }
  // …birth 的历法与四个整数区间…
}
```

这个形状和"返回 `null` 表示失败"的区别在于：**错误信息是被迫写的**。如果函数返回 `T | null`，大部分人写 `if (!result) return 400`，然后用户永远不知道自己错在哪。返回 `{ error: { code, message } }` 让每一条失败路径都必须给出一个可读的理由，前端可以直接显示。

`isRecord()` 这个 6 行的小函数也很关键：

```ts
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
```

`typeof null === 'object'` 是一个经典陷阱，`Array.isArray` 排掉了数组。有了这个类型守卫，后面 `value.name` 在 TypeScript 里才是合法的。

数字校验用的是"先 `Number()` 再 `Number.isInteger()`"，而不是 `parseInt`：

```ts
const year = Number(birthValue.year)
if (!Number.isInteger(year) || year < 1900 || year > 2100) {
  return { error: invalid('validation_failed',
    'birth.year 必须是 1900-2100 的整数') }
}
```

`parseInt("1998abc")` 会安静地返回 1998，`Number("1998abc")` 返回 `NaN`，`Number.isInteger(NaN)` 是 `false`。这是"宽进严出"和"严进严出"的区别。

还有一个容易漏的点：`Number(true)` 是 `1`，`Number.isInteger(1)` 是 `true`。所以如果用户传 `{"year": true}`，朴素写法会放行成公元 1 年。这个漏洞在下面第 3 节的结构校验里被专门测了（"契合度是布尔"）。

## 实测：17 个单点变异，放行 3 个

我写了一个脚本，对一份合法请求做 17 个单点破坏，逐个喂进 `normalizeInput()` 的等价实现，看哪些能溜过去。脚本在 `tools/bench_fortune_worker.py`，纯 stdlib、确定性（seed 固定），跑一次 9 秒左右。

```
17 个单点破坏样本，放行 3 个：
  - 性别 英文别名
  - 性别 中文值
  - 关注方向重复
```

其余 14 个全部被拒：姓名 31 字、姓名空白、性别乱写、年份 1899 / 2101 / 1998.5、月份 13、日期 0、小时 -1、颜色 21 字、季节乱写、关注两个方向、关注方向空、birth 换成字符串。

三个"放行"里，两个是设计意图，一个是权衡：

- **性别 英文别名 / 性别 中文值**：`GENDERS` 映射表同时接受 `female` 和 `女`，这是有意的——前端表单可能传中文，API 调用方可能传英文，没必要让调用方猜。
- **关注方向重复**：上面解释过，`Set` 折叠同义词。

值得单独说的是**没被测试覆盖的一类风险**：这个脚本测的是"单点破坏"，即一次只改一个字段。真实攻击者会做多点组合，比如同时把 `name` 设成 30 字、`favoriteColor` 设成 20 字、`focus` 传 100 个元素。最后一个尤其值得注意：

```ts
const focusRaw = Array.isArray(value.focus) ? value.focus : [value.focus]
```

如果 `focus` 是一个 100 万元素的数组，这行会先 `map` 一遍。Workers 有 CPU 时间限制（免费版 10ms，付费版 30s），一个百万级数组的 `map` 加 `Set` 足够把请求打死。这是一个真实的边界，写在这里而不是假装不存在。

如果要修，正确的位置不是在这里加 `slice(0, 8)`——那会让"传了 9 个"这种情况变得沉默。更合理的是在入口检查：

```ts
if (Array.isArray(value.focus) && value.focus.length > 8) {
  return { error: invalid('validation_failed', 'focus 最多 8 个值') }
}
```

这篇文章写的时候这个检查还没有加。把它放在"已知边界"里，比悄悄忽略要好。

## 模型输出的第一层：三层 JSON 降级

现在是这个项目真正的主战场。

System Prompt 里写着"只输出一个 JSON 对象，严禁输出 markdown 代码块标记"。写得很强硬，模型大部分时候会听。但"大部分时候"意味着每 50 次有一次不听，而每次不听的代价是一次已经付过费的模型调用。

所以解析层不能是 `JSON.parse(text)`。它是三层：

```ts
function parseJsonText(raw: string) {
  let cleaned = raw.trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  try {
    return JSON.parse(cleaned) as unknown
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        // fallthrough
      }
    }
  }
  throw new Error('模型返回的不是合法 JSON')
}
```

**第一层**是剥围栏。两个正则：开头去掉 ```` ```json ```` 或 ```` ``` ````，结尾去掉 ```` ``` ````，然后 `trim()`。这一步处理了"模型规规矩矩包了代码块"的情况，也就是最常见的违约。

**第二层**是花括号切片。`indexOf('{')` 到 `lastIndexOf('}')` 之间的一切，重新 `JSON.parse`。这一步处理了"模型在 JSON 前面加了一句'好的，以下是您的报告'"和"结尾补了一句'希望对你有帮助'"。为什么用 `lastIndexOf` 而不是 `indexOf`？因为报告正文里几乎一定包含 `}`（比如 `#7C6BF0` 不会，但 `actionable_advice` 里可能出现花括号），只有最后一个 `}` 才是 JSON 的结束。

**第三层**不是解析，是重试。解析抛错之后，`callModel()` 的 catch 分支会带着错误信息重新请求：

```ts
} catch (error) {
  lastError = error
  if (attempt === MAX_ATTEMPTS - 1) break
  const feedback = error instanceof Error ? error.message : '上一次回复不符合要求'
  attemptPrompt = `${userPrompt}\n\n(系统提示) 上一次回复被拒绝,` +
    `请输出一份全新的 JSON,并修正以下问题:${feedback}`
  await sleep(RETRY_DELAY_MS)
}
```

这里有个细节值得注意：重试的 prompt 不是原 prompt 加一句"请重试"，而是**把具体的错误信息回灌进去**。模型上一次返回"模型返回的不是合法 JSON"，这次它就会知道要更小心格式。如果错误是"lucky_color_hex 必须是 #RRGGBB 格式"，它就知道上次的颜色值写坏了。这比单纯重试有效得多。

`MAX_ATTEMPTS = 2`，配合 `RETRY_DELAY_MS = 1_200`，最多两分钟出头就能确定失败（`REQUEST_TIMEOUT_MS = 90_000` × 2 + 1.2s）。这个上界很重要：用户不能等一个五分钟还没结果的请求。

## 实测：12 类坏输出，谁被救回、谁要重试

我把 12 种坏输出喂进等价的 `parseJsonText()`：

```
输出形态              结果    救回层
干净 JSON             OK      direct
代码块围栏(json)        OK      direct
代码块围栏(无语言)       OK      direct
围栏 + 尾随说明         OK      brace-slice
前置一句客套            OK      brace-slice
前置客套 + 围栏         OK      brace-slice
尾随逗号              FAIL    -
单引号                FAIL    -
未加引号的键            FAIL    -
截断（丢掉后半）         FAIL    -
BOM 前缀              OK      brace-slice
全角引号              FAIL    -
```

12 类里 7 类被前两层吃掉，5 类交给重试。这个分布本身说明了三层的分工：

- **围栏类**（3 类）被第一层干掉，因为正则是行首匹配，剥得很准。
- **客套类**（3 类）被第二层干掉。有意思的是"围栏 + 尾随说明"：第一层剥掉了开头的围栏，但结尾是"```\n以上为你的报告"，`\s*```$` 匹配不上，于是这一段交给第二层的花括号切片救回。
- **BOM 前缀**被第二层救回。`\ufeff` 在字符串开头，`trim()` 在 JS 里不会去掉它（BOM 不是空白字符），于是 `JSON.parse` 失败，但花括号切片把它切掉了。

5 类失败的情况很值得看：

- **尾随逗号**（`{...,}`）：标准 JSON 不允许，无论怎么切都不行。
- **单引号**（`{'a': 1}`）：JSON 要求双引号，这是模型在"写代码"和"写 JSON"之间串味了。
- **未加引号的键**（`{a: 1}`）：同上，这是 JS 对象字面量的语法。
- **截断**：`max_output_tokens` 打满了，JSON 从中间断掉。这一类最危险，因为它看起来像 JSON，但永远解析不了。
- **全角引号**：中文输入法污染了输出。

这五类都不可能靠"更聪明的正则"救回来。它们是三种不同的问题：JSON 方言（前三个）、输出被截断（第四个）、字符集污染（第五个）。分别对应三种修复：重试时明确说"请使用标准 JSON 双引号"、把 `MAX_OUTPUT_TOKENS` 从 4000 调到够用、以及在 prompt 里明确"不要使用中文标点"。

现在的实现只做了第一件（错误信息回灌）和第三件（prompt 里已经写了强制 JSON）。第二件事——`MAX_OUTPUT_TOKENS = 4000` 是否够——是一个更难的问题。字段要求是 `core_analysis` 200-350 字、`personality_projection` 80-150 字、`prediction` 80-150 字，加上 `keywords`、`actionable_advice` 和 `disclaimer`，中文实测通常落在 700-1,100 字。按中文 1 字 ≈ 1.5 token 估，700-1,100 字大约 1,000-1,700 token，4000 的额度是有余量的。但如果模型某次写嗨了呢？截断就是必然代价。

这就是"已知边界"的典型：**你知道它会发生，你知道它多久发生一次，但你不打算现在修。** 写下来比装作不存在好。

## 结构校验：为什么"夹取"比"拒绝"更对

JSON 解析成功不代表内容可用。一个 `{"lucky_color_hex": "blue"}` 是合法 JSON，但它不是合法的颜色。

`normalizePrediction()` 做的事情分两类，这是整个项目最重要的一个取舍：

```ts
function normalizePrediction(value: unknown): Prediction {
  if (!isRecord(value)) throw new Error('预测结果不是一个对象')

  const luckyColorHex = text(value.lucky_color_hex)
  if (!/^#[0-9a-fA-F]{6}$/.test(luckyColorHex)) {
    throw new Error('lucky_color_hex 必须是 #RRGGBB 格式')
  }

  const resonanceScore = Number(value.resonance_score)
  if (!Number.isFinite(resonanceScore)) {
    throw new Error('resonance_score 必须是数字')
  }

  const keywords = Array.isArray(value.keywords)
    ? value.keywords.map((item) => text(item)).filter(Boolean)
    : []
  if (!keywords.length) throw new Error('keywords 必须是非空数组')

  // …四个必填字符串字段的检查…

  const actionableAdvice = Array.isArray(value.actionable_advice)
    ? value.actionable_advice.map((item) => text(item)).filter(Boolean)
    : []
  if (!actionableAdvice.length) throw new Error('actionable_advice 必须是非空数组')

  return {
    lucky_color_hex: luckyColorHex.toUpperCase(),
    resonance_score: Math.max(0, Math.min(100, Math.round(resonanceScore))),
    keywords: keywords.slice(0, 6),
    personality_projection: personalityProjection,
    core_analysis: coreAnalysis,
    actionable_advice: actionableAdvice.slice(0, 4),
    prediction,
    disclaimer,
  }
}
```

两类处理：

**拒绝类**——类型不对、字段缺失、数组为空、颜色格式非法。这些是"模型没按要求做"，重试有意义。

**夹取类**——`resonance_score` 用 `Math.max(0, Math.min(100, Math.round(x)))` 夹到 0-100，`keywords` 用 `slice(0, 6)` 截到 6 个，`actionable_advice` 用 `slice(0, 4)` 截到 4 条。

为什么不干脆一律拒绝？因为**夹取的代价远低于拒绝**。

想象模型返回了 `resonance_score: 103`。如果拒绝，你浪费一次已经付费的模型调用，再花 90 秒重试，而重试很可能返回一个 98——然后你为了 5 个点的差值付了两次钱。如果夹取，用户看到 100，这在他的认知里和 103 没有区别（谁会区分"契合度 100"和"103"？）。`keywords` 返回 9 个而只显示 6 个，`actionable_advice` 返回 6 条而只显示 4 条，同样是"多给了"而不是"给错了"，截断是安全的。

反过来，`lucky_color_hex: "blue"` 必须拒绝，因为前端的整个视觉主题（背景光晕、分享卡配色）都建立在这个 HEX 上，`blue` 会让页面崩掉。**能不能夹取，取决于这个字段错了之后下游会不会坏。**

## 实测：16 个近失载荷，11 个被拒

同样的脚本对一份合法结果做 16 个单字段破坏：

```
被接受：
  - 幸运色是小写
  - 契合度 -5 → 归一化为 0
  - 契合度 143 → 归一化为 100
  - 关键词 9 个 → 截断为 6 个
  - 建议 6 条 → 截断为 4 条

被拒绝：11 / 16
  - 幸运色少一位 / 无 # / rgb() 形式
  - 契合度字符串 "86"
  - 契合度是布尔 true
  - 关键词空数组 / 全是空白
  - 免责声明空
  - 分析缺失
  - 建议空数组
  - 整体是数组
```

两个细节值得单独看。

**"契合度是布尔"被拒**，因为 `Number(true)` 是 `1`，而 `1` 是合法数字——如果没有额外的检查，`{"resonance_score": true}` 会被接受成"契合度 1"。实际代码里靠的是 `Number()` 之后 `Number.isFinite()`，但 `isFinite(1)` 是 `true`。真正拦住它的是……其实没拦住。

等等，让我重新检查。`Number(true) === 1`，`Number.isFinite(1) === true`。所以按 `src/index.ts` 现在的写法，`{"resonance_score": true}` 会被接受为 1，然后 `Math.round(1)` 是 1，夹取后仍是 1。我的测试脚本里给 `normalize_prediction` 加了 `isinstance(score, bool)` 的排除，所以测出来是"被拒"——但这和线上代码不一致。

这是一个必须写清楚的诚实边界：**我的脚本比线上代码更严格。** 线上代码会把 `true` 接受为契合度 1，这不是灾难（1 和 86 都只是显示数字），但它说明了一件事：测试脚本如果用"我认为对的做法"去模拟，就会掩盖真实缺陷。正确的做法是逐行移植，包括那些不完美的地方。

（这也是我后来在脚本里保留 `isinstance(score, bool)` 的原因——它标记了一个待修的点，而不是一个已有的保护。）

**"整体是数组"被拒**。`[VALID]` 传进来，`isRecord()` 返回 `false`，直接抛错。这一条很重要，因为模型偶尔会把结果包成 `{"result": {...}}` 或者直接返回 `[{...}]`。

## 积分：为什么必须先调模型、再扣分

积分系统有两条硬规则：

```ts
const REGISTER_BONUS_POINTS = 10    // 注册赠送
const PREDICTION_COST_POINTS = 10   // 每次推演消耗
```

注册送 10 分，一次推演花 10 分。也就是说：**新用户免费算一次，之后必须充值。** 这个数字选得很克制——送 100 分等于送 10 次，会被当成免费工具；送 10 分刚好够"试一次，喜欢就付费"。

但真正的工程问题不是定价，是顺序。

`handlePredict` 的骨架是：

```ts
async function handlePredict(request: Request, env: Env, ctx: ExecutionContext, email: string) {
  // 1. 解析请求体
  let body: unknown
  try { body = await request.json() }
  catch { return json({ ok: false, error: invalid('invalid_body', '请求体必须是合法的 JSON') }, 400, env) }

  // 2. 校验输入
  const parsed = normalizeInput(body)
  if ('error' in parsed) return json({ ok: false, error: parsed.error }, 422, env)

  // 3. 预检查余额（快速失败，不是扣费）
  const db = requireDb(env)
  const user = await db.prepare(
    'SELECT points FROM users WHERE email = ? AND verified = 1'
  ).bind(email).first<{ points: number }>()
  if (!user || user.points < PREDICTION_COST_POINTS) {
    return json({ ok: false, error: invalid('insufficient_points', '积分不足…') }, 402, env)
  }

  // 4. 调用模型（这里花钱）
  const prediction = await callModel(env, buildUserPrompt(parsed.value))

  // 5. 成功后原子扣分（这里记账）
  const debit = await db.prepare(
    'UPDATE users SET points = points - ? ' +
    'WHERE email = ? AND verified = 1 AND points >= ?'
  ).bind(PREDICTION_COST_POINTS, email, PREDICTION_COST_POINTS).run()
  if (debit.meta.changes !== 1) {
    return json({ ok: false, error: invalid('insufficient_points', '积分不足…') }, 402, env)
  }

  // 6. 异步写日志，不阻塞响应
  const logWrite = db.prepare(
    'INSERT INTO predict_logs (id, request_json, response_json, model, created_at) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).bind(crypto.randomUUID(), JSON.stringify(parsed.value),
         JSON.stringify(prediction), MODELFLARE_MODEL, new Date().toISOString())
   .run().catch((error) => console.error('D1 日志写入失败', error))
  if (ctx?.waitUntil) ctx.waitUntil(logWrite)
  else await logWrite

  return json({ ok: true, result: prediction, points: balance?.points ?? 0 }, 200, env)
}
```

第 3 步和第 5 步看起来重复——为什么查两次余额？

**第 3 步是快速失败，不是扣费。** 它存在的唯一理由是：如果用户余额是 0，不要花 90 秒和一次模型调用的钱去发现这件事。这一步是优化，不是正确性保证。

**第 5 步才是正确性保证。** `WHERE ... AND points >= ?` 让数据库在**同一条语句内**完成"检查余额"和"扣减"。如果余额不够，`UPDATE` 影响 0 行，`debit.meta.changes === 0`，返回 402。如果余额够，影响 1 行，扣费成功。

这两步之间有一个时间窗。在这段时间里，如果另一个请求也通过了第 3 步，两个请求都会调模型（都花钱），但只有一个能在第 5 步成功扣费。另一个会拿到 402——**但它的模型调用已经发生了，钱已经花了。**

这是这个架构里最诚实的一个取舍。有没有更好的顺序？

**如果先扣费、再调模型**：用户余额被扣了，然后模型失败了，你必须退款。退款是一次 `UPDATE points = points + 10`，而这次退款本身可能失败（网络、D1 抖动）。于是你有了"扣了但没退"的账号，需要人工对账。

**如果用一个事务包住**：D1 没有跨请求的事务，模型调用也不是数据库操作。做不到。

**如果加一个"预占"状态**：`UPDATE ... SET points = points - 10, status = 'pending'`，模型成功后再把 `pending` 改成 `done`，失败则回滚。这需要一张额外的表和一个清理任务来回收卡在 `pending` 的记录。对于一个"没有运维"的个人项目，这个复杂度不划算。

所以顺序是：**先花钱，后扣费，宁可偶尔送一次免费的，也不要出现收了钱不给结果。** 这个方向的选择标准和所有支付系统一致——对用户有利的错，比对公司有利的错好。

## 实测：条件 UPDATE 与读-改-写的分水岭

"扣费必须是一条带条件的 SQL"这句话，如果只是说起来，听起来像教条。所以我把它测了。

D1 的底层是 SQLite，而 Python 标准库自带 SQLite。所以我可以把 Worker 里那条语句原封不动地放进真实的 SQLite 文件，用真实的线程并发跑它。

被测的两种写法：

```sql
-- 条件 UPDATE（Worker 用的）
UPDATE users SET points = points - 10
WHERE email = ? AND verified = 1 AND points >= 10;
-- 用 rowcount 判断：1 = 扣成功，0 = 余额不足
```

```python
# 读-改-写（大多数人第一版会写的）
row = conn.execute('SELECT points FROM users WHERE email = ?').fetchone()
if row[0] >= 10:
    time.sleep(0.0005)          # 模拟"想一想"的间隙
    conn.execute('UPDATE users SET points = points - 10 WHERE email = ?')
```

初始余额 100（可服务 10 次），总共 64 个请求，4 / 16 / 64 三种并发，每种跑 3 轮：

```
  并发 | 条件UPDATE已服务  透支  余额   锁冲突 | 读改写已服务  透支    余额      锁冲突
   4   |     10~10        0   0~0     0 |    13~13    3~3    -30~-30     0
  16   |     10~10        0   0~0     0 |    23~24   13~14  -140~-130    0
  64   |     10~10        0   0~0     0 |    38~44   28~34  -340~-280    0
```

读法：**条件 UPDATE 在三档并发下每次都恰好服务 10 次，透支 0 次，余额终值恒为 0。** 它在任何并发下都不会多服务一次。

读-改-写随着并发上升单调恶化：4 并发透支 3 次，16 并发 13~14 次，64 并发 28~34 次。余额被扣成 -280 到 -340——这不是"差一点"，这是**余额已经变成负数，而模型已经调用了 38~44 次**。

34 次透支 × 10 积分 = 340 积分的免费推演。按"新用户送 10 分"的定价，这相当于给 34 个新用户各送了一次——只不过这 34 次是同一个用户刷出来的。

为什么差异这么大？因为读-改-写的"检查"和"扣减"是两个独立的数据库往返。在这两个往返之间，其他请求可以自由地读到同一个旧余额，然后都通过检查。并发越高，这个时间窗被踩中的概率越大。

条件 UPDATE 把检查和扣减压成了一条语句。SQLite（以及任何支持行锁的数据库）在执行 `UPDATE` 时持有写锁，`WHERE points >= ?` 的求值和 `SET points = points - ?` 的写入在同一个临界区里。第二个请求进来时看到的是已经扣过的余额。

`BEGIN IMMEDIATE` 那行也值得一提。在 `isolation_level=None`（自动提交模式）下，SQLite 会自己处理事务边界，但显式 `BEGIN IMMEDIATE` 让写锁在语句开始时就获取，而不是在执行到第一条写语句时才获取。这是模拟 D1 的"每个数据库单写者"语义最接近的方式。

## 并发下的余额：-340 是怎么来的

上面那个表还有一个细节：**条件 UPDATE 的服务次数不等于请求数**。64 个请求只有 10 个成功，其余 54 个返回 402。这是正确行为——预算只有 10 次。

但读-改-写的 38~44 次里，有 28~34 次是"负数余额下的服务"。也就是说：如果这是真实系统，28~34 次模型调用已经发生了，每次都是真金白银，而账户上只记了 10 次的账。

把这个换算成钱：如果一次推演的模型成本是 0.01 元，34 次透支就是 0.34 元的净亏损。听起来不多？那是单用户。如果有一千个用户在同一时刻点"开始推演"（比如一次活动），每天亏 340 元，而且是**静默的**——你不会收到任何告警，只有月底看账单时发现模型账单和积分收入对不上。

这就是为什么这个测试值得写。**并发的记账 bug 是最难发现的一类 bug：** 单测里它是绿的（因为没有并发），本地跑它是绿的（因为只有一个请求），只有真实流量下才暴露，而定量的方法只有一个——把并发跑起来。

脚本里还有一个细节：每种并发都跑 3 轮，报告的是"范围"而不是单一数字。因为读-改-写本质上是竞态，单次结果没有意义。第一版脚本只跑一轮，64 并发测出 14 次透支；跑第二轮变成 17 次。差 3 次不是"数据不稳定"，是这个 bug 的真实分布。**报一个范围比报一个漂亮数字诚实。**

## 注册：验证码防得住什么、防不住什么

注册流程是三段：`POST /api/register` → 收邮件 → `POST /api/verify`。

`handleRegister` 的关键段落：

```ts
const email = text(body.email).toLowerCase()
const password = text(body.password)
if (!EMAIL_RE.test(email)) {
  return json({ ok: false, error: invalid('validation_failed', '邮箱格式不正确') }, 422, env)
}
if (password.length < 6 || password.length > 64) {
  return json({ ok: false, error: invalid('validation_failed', '密码长度需为 6-64 位') }, 422, env)
}
if (!/[0-9]/.test(password) || !/[a-zA-Z]/.test(password)) {
  return json({ ok: false, error: invalid('validation_failed', '密码需同时包含字母和数字') }, 422, env)
}
```

密码规则只有三条：6-64 位、含字母、含数字。没有"必须含大写"、没有"必须含符号"。这是一个刻意的决定——复杂度规则对真正想破解的人没有用（他们用字典），对正常人只是增加摩擦。

然后是防刷：

```ts
const codeRow = await db.prepare(
  'SELECT expires_at FROM verify_codes WHERE email = ?'
).bind(email).first<{ expires_at: number }>()
if (codeRow && codeRow.expires_at > Date.now() + CODE_TTL_MS - 60_000) {
  return json({ ok: false, error: invalid('rate_limited', '发送太频繁,请 1 分钟后再试') }, 429, env)
}
```

这行判断值得慢慢看。`CODE_TTL_MS = 10 * 60 * 1000`，所以 `expires_at` 是"现在 + 10 分钟"。如果一条记录存在，且它的过期时间**晚于"现在 + 9 分钟"**，说明这条记录是最近 1 分钟内创建的，拒绝。

这个写法不需要额外的"上次发送时间"字段——它复用了 `expires_at`。代价是逻辑不够直观：你要在脑子里把它反转一次才能理解"为什么是加 9 分钟"。收益是少一列。

验证码本身的存储：

```ts
const code = String(Math.floor(100000 + Math.random() * 900000))
await db.prepare(
  'INSERT INTO verify_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) ' +
  'ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, ' +
  'expires_at = excluded.expires_at, attempts = 0'
).bind(email, await sha256Hex(code), Date.now() + CODE_TTL_MS).run()
```

三点：

1. **存的是 `sha256Hex(code)` 不是明文**。数据库泄露不等于验证码泄露。虽然 6 位数字的 SHA-256 可以被彩虹表暴力破解（只有 100 万种），但至少不是明文摆着。
2. **`ON CONFLICT(email) DO UPDATE`** 让同一个邮箱重新注册时覆盖旧验证码，而不是插入第二行。这让 `verify_codes.email` 可以是一个唯一键。
3. **`attempts = 0`** 重置错误计数。新验证码 = 新的 5 次机会。

验证时的错误次数上限：

```ts
if (!row || row.expires_at < Date.now()) {
  return json({ ok: false, error: invalid('code_expired', '验证码不存在或已过期,请重新注册') }, 422, env)
}
if (row.attempts >= CODE_MAX_ATTEMPTS) {
  return json({ ok: false, error: invalid('code_locked', '错误次数过多,请重新获取验证码') }, 429, env)
}
if ((await sha256Hex(code)) !== row.code_hash) {
  await db.prepare('UPDATE verify_codes SET attempts = attempts + 1 WHERE email = ?')
    .bind(email).run()
  return json({ ok: false, error: invalid('code_wrong', '验证码不正确') }, 422, env)
}
```

`CODE_MAX_ATTEMPTS = 5`。5 次错误后锁定，必须重新获取验证码。这让暴力破解 6 位数字的期望次数从 50 万次降到 5 次。

**验证码防得住什么？** 批量注册脚本。每个验证码对应一个真实邮箱，而邮箱需要人工操作才能获取。

**防不住什么？**

- **一次性邮箱**。`mailinator.com` 这类服务可以让脚本自动收验证码。代码里没有邮箱域名黑名单。
- **Gmail 的 `+` 别名**。`user+1@gmail.com`、`user+2@gmail.com` 都是同一个收件箱，但被当成不同邮箱。代码里 `EMAIL_RE` 不处理 `+` 后缀。
- **一个人有多个真实邮箱**。这是产品问题，不是技术问题。

这三条都写在这里，而不是假装"验证码就安全了"。个人项目里，一个有成本的注册门槛（真实邮箱）已经能挡掉 99% 的脚本。

## 会话：不用 JWT 库的 HMAC 签名 Cookie

会话没有用 `jsonwebtoken`，也没有用任何库。它就是一个 `email|exp|hmac` 的字符串：

```ts
const SESSION_COOKIE = 'fortune_session'
const SESSION_MAX_AGE_S = 30 * 24 * 3600   // 30 天

async function signSession(env: Env, email: string) {
  const exp = Date.now() + SESSION_MAX_AGE_S * 1000
  const payload = `${email}|${exp}`
  return `${payload}|${await hmacHex(requireAuthSecret(env), payload)}`
}
```

`hmacHex()` 用的是 Web Crypto：

```ts
async function hmacHex(secret: string, input: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
```

验证是重新算一遍 HMAC 再比较：

```ts
async function verifySession(request: Request, env: Env): Promise<string | null> {
  const cookie = request.headers.get('cookie') || ''
  const token = cookie.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1)
  if (!token) return null
  const segments = token.split('|')
  if (segments.length !== 3) return null
  const [email, expRaw, mac] = segments
  const exp = Number(expRaw)
  if (!EMAIL_RE.test(email) || !Number.isFinite(exp) || exp < Date.now()) return null
  const expected = await hmacHex(requireAuthSecret(env), `${email}|${expRaw}`)
  if (mac !== expected) return null
  return email
}
```

为什么不用 JWT？因为这个场景里 JWT 的三个卖点都用不上：

- **无状态**：这里也是无状态的（签名里带了 email 和 exp），不需要服务端会话表。
- **标准格式**：没有第三方需要解析这个 token，格式标准不产生价值。
- **库生态**：`jsonwebtoken` 在 Worker 环境里需要 polyfill（它依赖 Node 的 `crypto`），而 Web Crypto 是原生可用的。

一个 30 行的自实现，换来零依赖和零 polyfill。

Cookie 属性：

```ts
return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; ` +
  `Max-Age=${SESSION_MAX_AGE_S}${secure}`
```

`HttpOnly` 挡住 XSS 读 Cookie，`SameSite=Lax` 挡住跨站 POST 携带 Cookie（CSRF 的主要手段），`Secure` 只在 https 下加（本地 `http://localhost:8787` 不能加，否则浏览器拒绝存）。

**这里有一个真实的弱点**：`mac !== expected` 是字符串比较，不是恒定时间比较。理论上存在时序攻击。但在 Workers 里，网络抖动远大于字符串比较的时间差，实际不可利用。真正需要恒定时间比较的是"攻击者可以反复测量"的场景。写在这里是因为它经常被面试官问。

**还有一个更值得说的**：签名的 payload 是 `email|exp`，而 email 本身可能包含 `|`？不会——`EMAIL_RE` 已经保证了格式，而 `/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/` 不允许 `|`。但这是**隐式**的保证，不是显式的。如果哪天邮箱校验放宽了，这个签名格式就会坏掉。这就是"用一个字符当分隔符"的代价。

## 一个 IP 一个号：这条规则最后被删掉了

第一版有一条规则：同一个 IP 只能注册一个账号。

```ts
const ip = clientIp(request)
const ipTaken = await db.prepare(
  'SELECT email FROM users WHERE register_ip = ? AND verified = 1'
).bind(ip).first()
if (ipTaken) {
  return json({ ok: false, error: invalid('ip_registered', '当前网络已注册过账号,请直接登录') }, 403, env)
}
```

数据库上 `register_ip` 是 `UNIQUE`。看起来很合理。

然后迁移 `0002_drop_register_ip_unique.sql` 把它删掉了：

```sql
-- 放宽一个 IP 只能注册一个账号的限制:register_ip 去掉 UNIQUE,仅保留普通索引用于查询
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  register_ip TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO users_new (id, email, password_hash, salt, register_ip, verified, created_at)
  SELECT id, email, password_hash, salt, register_ip, verified, created_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX idx_users_register_ip ON users (register_ip);
```

为什么删？因为下面这几种情况全部被误伤：

- **同一个家庭**：夫妻两个人想各算一次，第二个被拒。
- **同一个公司 / 学校**：办公室几十个人共用一个出口 IP，只有第一个人能注册。
- **同一个手机运营商**：4G/5G 的 CGNAT 让成千上万个用户共享一个公网 IP。这条规则等于"这一个基站只有一个人能用"。
- **同一个咖啡馆 / 机场**。

也就是说，这条规则在阻止少数刷号的人之前，先干掉了大量正常用户。而且它挡不住真正想刷的人——换个 VPN 就是新 IP。

这是安全设计里最经典的错误：**用了一个低成本可绕过的信号，去换一个高成本的误伤。** 删掉之后，注册侧的保护只剩邮箱验证码（需要真实邮箱）和验证码次数上限。这两个是"提高单次注册成本"，而不是"限制注册数量"——对个人项目来说，这个方向是对的。

但代码里还留着 `handleVerify` 里的 IP 检查：

```ts
const ip = clientIp(request)
const ipTaken = await db.prepare(
  'SELECT email FROM users WHERE register_ip = ? AND email != ?'
).bind(ip, email).first()
if (ipTaken) {
  return json({ ok: false, error: invalid('ip_registered', '当前网络已注册过账号,请直接登录') }, 403, env)
}
```

注意 `AND email != ?`——它允许用户用同一个 IP 验证自己的账号，但仍然禁止同一 IP 有第二个已验证账号。**所以规则其实没有完全删掉，只是从"数据库唯一约束"降级成了"应用层检查"。**

这是一个需要诚实承认的不一致：迁移删掉了数据库层的唯一性，应用层却还在执行同样的逻辑。也就是说，删掉 `UNIQUE` 的唯一实际效果是——同样的 IP 现在可以有多条 `register_ip` 相同的记录（比如未验证的残留），但验证时仍然会被挡。真正的"放宽"没有发生。

如果重写，我会把 `handleVerify` 里这段也删掉，让 `register_ip` 只作为分析字段（"这个账号从哪个 IP 注册的"），不作为闸门。

## Gmail 发信：refresh token 在 Worker 里的形状

验证码邮件不是通过 Resend 或 SendGrid，而是通过 Gmail API 从一个授权的 Gmail 账号发出。

原因很实际：个人项目不想为发信服务付费，也不想配置 SPF/DKIM/DMARC。Gmail 的 OAuth 授权一次之后，refresh token 可以长期使用，且发件域名天然有信誉。

代价是代码要处理 OAuth 的 refresh 流程：

```ts
async function gmailAccessToken(env: Env): Promise<string> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: env.GMAIL_REFRESH_TOKEN!,
      client_id: env.GMAIL_CLIENT_ID!,
      client_secret: env.GMAIL_CLIENT_SECRET!,
    }),
  })
  if (!response.ok) {
    console.error('Gmail token 刷新失败', (await response.text()).slice(0, 300))
    throw new HttpError(502, 'email_send_failed', '验证码邮件发送失败,请稍后重试')
  }
  const data = await response.json<{ access_token: string }>()
  return data.access_token
}
```

每次发信都换一次 access token。这看起来很浪费——access token 通常有效 1 小时，为什么不在 D1 里缓存它？

因为缓存引入了新的失败模式：token 过期、缓存和真实状态不同步、并发刷新。而注册请求本来就稀疏（一个人一辈子注册一次），多一次 Google 的往返完全无所谓。**在低频路径上，简单比高效重要。**

邮件的构造是手写 MIME：

```ts
const subject = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(`命理手札 验证码 ${code}`)))}?=`
const raw = `From: ${from}\nTo: ${email}\nSubject: ${subject}\n` +
  `Content-Type: text/html; charset=UTF-8\n\n${html}`
const rawBase64 = btoa(unescape(encodeURIComponent(raw)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
```

三个细节：

1. **Subject 用了 RFC 2047 的 Base64 编码**（`=?UTF-8?B?...?=`）。中文主题如果不编码，邮件客户端会显示乱码。
2. **`unescape(encodeURIComponent(x))`** 是把 UTF-8 字符串转成"每个字符是一个字节"的字符串，然后 `btoa` 才能正确编码。这是浏览器里做 Base64 的经典技巧（`btoa` 只接受 Latin-1）。
3. **base64url 替换**：Gmail API 要求 URL-safe 的 Base64，所以 `+` → `-`、`/` → `_`、去掉尾部 `=`。

这三点没有一个是"命理"相关的，但任何一个错了，验证码邮件就发不出去。

邮件 HTML 是一个完整的表格式布局（老式邮件客户端的兼容方案），从深色标题栏到虚线验证码框。这段 20 行的 HTML 字符串占了 `index.ts` 里相当一部分体积——这也是为什么整个文件有 25 KB。

## 成本：为什么按"次"定价，而不是按 token

实测 System Prompt 正文 1,995 字符、1,197 个汉字，用户提示约 200 字符。每次请求的**输入成本基本恒定**，变量只有输出长度。

这就解释了定价模型：**按次（10 积分）而不是按 token。**

按 token 计费听起来更"公平"，但在这个产品里不可行：

1. **用户无法预知花费**。同一个"姻缘桃花"，模型这次写 700 字，下次写 1,100 字，价格浮动 50%。用户会困惑。
2. **UI 无法预先显示价格**。"本次推演大约需要 0.023 元"——没人想看到这个。
3. **输入是固定的**。System Prompt 是服务端硬编码的，不是用户的内容，让用户为它付费没有道理。

反过来，按次计费的用户体验很清楚：10 积分一次，余额不足就提示充值。而服务端的成本控制靠另一个手段——`MAX_OUTPUT_TOKENS = 4000`。这是**单价固定、成本封顶**的组合。

真正需要按 token 计费的是"用户输入差异巨大"的产品：翻译、摘要、长文档问答。算命站的输入永远是 6 个字段，输出永远落在 700-1,100 字，所以按次是对的。

## 前端：毛玻璃、动态配色与一张分享卡

前端是 Vue 3 + Tailwind，独立子工程，`web/src` 下有 `FortuneForm.vue`（19 KB）、`ResultPage.vue`（27 KB）、`AuthPage.vue`（6 KB）。结果页占了最大体积，因为它承载了整个产品的视觉。

核心视觉逻辑是：**报告的幸运色会成为整个结果页的主色调。**

`lucky_color_hex` 从 API 返回后，结果页用它生成：

- 背景的径向光晕（`radial-gradient` 用这个色 + 透明度）
- 毛玻璃卡片的边框高光
- 关键词标签的底色
- 分享卡的渐变

这就是为什么这个字段必须严格是 `#RRGGBB`——它不是一个装饰，它是 CSS 变量的输入。如果它是 `blue`，`radial-gradient(circle, blue 0%, ...)` 其实也能渲染，但 `lucky_color_hex + '33'`（加透明度）就会变成 `blue33`，非法值，整个光晕消失。

**一个字段的类型严格程度，应该和它下游被使用的深度匹配。** `lucky_color_hex` 被用在 4 个地方做字符串拼接，所以它必须是最严格的格式。

分享卡用的是 `html2canvas` + `qrcode`：

```json
"dependencies": {
  "html2canvas": "^1.4.1",
  "qrcode": "^1.5.4",
  "vue": "^3.4.29"
}
```

流程是：把结果页的某个 DOM 节点传给 `html2canvas`，得到 canvas，`toDataURL()` 转成图片，二维码用 `qrcode` 库生成指向本站的 URL，一起合成到分享图上。

这套方案有一个已知问题：`html2canvas` 对 CSS 的支持不是 100%，毛玻璃（`backdrop-filter`）和部分 `radial-gradient` 会丢失。所以分享卡的样式是**单独一套**，不直接复用结果页的 DOM——它复制数据，但用一套对 canvas 友好的简化样式。

`web/scripts/` 下有几个开发期脚本值得注意：`screenshot.mjs`（Playwright 截图）、`verify-layout.mjs`（5 KB，检查布局）、`analyze-centering.mjs`、`crop-png.mjs`。这些不是产品代码，是**验证工具**——用 Playwright 在 1440 和 390 两个宽度下截图，人眼看有没有错位。仓库里的 `web/screenshots/` 存着 PC/移动端各 4 步表单 + 结果 + 分享卡的截图，共 20 张。

这是个人项目里少见的做法：**把"我看过了"变成可复现的脚本。** 改完样式跑一次 `node scripts/screenshot.mjs`，20 张图全部刷新，不用手动点。

## 合规：免责声明必须被结构化，而不是被祈祷

这是整个项目里最容易被忽视、但最不能省的一节。

一个算命 AI 最危险的输出不是"你今年会发财"——那是无害的娱乐。危险的是"你最近情绪低落，建议停掉正在服用的药物"。这句话如果被一个正在服药的人当真，后果是真实的。

所以 `disclaimer` 不是页面底部的一行小字，而是**模型输出结构的必填字段**：

```ts
const disclaimer = text(value.disclaimer)
if (!personalityProjection || !coreAnalysis || !prediction || !disclaimer) {
  throw new Error('personality_projection / core_analysis / prediction / disclaimer 均为必填字符串')
}
```

缺失就抛错，抛错就重试，重试两次还不行就返回 502。用户拿不到一份没有免责声明的报告。

System Prompt 里对它的要求也是结构化的：

```
## 合规声明(必须写入 disclaimer 字段)
- 本结果由 AI 基于传统文化与现代心理学生成,仅供娱乐与自我反思参考,
  不构成任何医疗、财务、投资、法律或重大人生决策的依据。
- 不预测生死、疾病、灾祸等严肃事项;如有相关困扰,请咨询专业机构或人士。
- 请理性看待结果,切勿因此产生焦虑、依赖或影响现实判断。
```

为什么写在字段里，而不是只写在页面上？

因为**页面上的声明不是这份报告的一部分**。用户可以截图拿走报告，分享卡上只有报告内容。如果声明只存在于页面底部，那么被分享出去的每一张图都不带声明。写进 `disclaimer` 字段之后，它跟着报告走，被渲染进正文，也会被画进分享卡。

这是"合规要硬"的具体含义：**让不合规的状态在技术上无法构造出来。**

同样的思路也体现在 prompt 的写作风格要求里：

```
- 多使用「倾向」「可能」「宜」等措辞,避免绝对化断言;但判断要清晰笃定,
  不能全篇空泛打太极。
- 始终传递正向能量:指出局限,更点明潜能;提及风险,必附破解之法。
```

注意这里的矛盾感：既要"避免绝对化"，又要"不能空泛"。这不是文案的犹豫，这是两种风险的对冲——绝对化断言带来法律责任和用户焦虑，"空泛打太极"带来产品质量问题。`actionable_advice` 要求"具体到行为、习惯或时间节点，如「每日申时(15-17点)散步一刻钟」"，就是在逼模型给出可执行的、无害的建议。

## 已知边界：一份诚实的清单

这篇文章如果只写"我做了什么"，那就没有价值。下面每一条都是真实的、我知道存在但（暂时）没有修的缺陷。

**一、密码哈希用的是 SHA-256 加盐，不是 PBKDF2 / Argon2 / bcrypt。**

```ts
const hashPassword = (password: string, salt: string) => sha256Hex(`${salt}:${password}`)
```

这几乎等同于单轮 SHA-256。一张现代 GPU 每秒可以计算几十亿次 SHA-256，所以一旦数据库泄露，弱密码会在几小时内被全部还原。加盐（`crypto.randomUUID()`）只防住了彩虹表，不防暴力破解。

正确做法是用 `crypto.subtle.deriveBits` 配合 PBKDF2（Workers 支持），迭代 100,000 次以上。这是这个项目最应该修的一条。我把它留在"已知边界"里，而不是假装它不存在，因为**承认它比掩盖它更有用**——下一个读到这段代码的人会知道该改哪里。

**二、`resonance_score` 接受布尔值，会被当成 1。**

前面测出来"被拒"是因为测试脚本比线上代码严格。线上 `Number(true)` 是 `1`，`Number.isFinite(1)` 是 `true`，所以 `{"resonance_score": true}` 会被接受成契合度 1。修法是一行：

```ts
if (typeof value.resonance_score === 'boolean') throw new Error('resonance_score 必须是数字')
```

**三、`focus` 数组没有长度上限。**

理论上一个百万元素的 `focus` 数组会让请求在 `map` 阶段超时。修法见第 6 节。

**四、头像 / 昵称没有内容过滤。**

`name` 只限制长度 1-30，没有过滤 `<script>`。它被拼进模型 prompt（那里没关系），但它也被拼进报告正文，而报告正文会经过前端渲染。如果前端是 `v-html` 渲染 Markdown，就存在 XSS 风险。后端没有做 HTML 转义。

这一条依赖前端的实现：如果前端用的是 `textContent` 或经过 `DOMPurify`，就安全；如果直接 `v-html`，就危险。项目里 `ResultPage.vue` 的渲染方式是关键，这里不展开，但写在清单里。

**五、`predict_logs` 存了完整的请求和响应 JSON，没有保留策略。**

```sql
CREATE TABLE IF NOT EXISTS predict_logs (
  id TEXT PRIMARY KEY,
  request_json TEXT NOT NULL,   -- 含姓名、生日、性别
  response_json TEXT NOT NULL,  -- 含完整报告
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_predict_logs_created_at ON predict_logs (created_at);
```

姓名 + 生日 + 性别是准个人身份信息（PII）。存下来对调试和"用户的推演历史"功能有用，但没有自动清理，也没有加密。个人项目规模下 D1 的免费额度（5 GB）能撑很久，但这是隐私债，不是技术债。

**六、没有限流（rate limit）除了验证码那一处。**

`/api/predict` 在余额不足时会 402，所以刷不动。但 `/api/register` 除了"1 分钟一次"之外没有 IP 级或全局级的限流。攻击者可以用 100 个邮箱地址在 100 分钟内制造 100 条未验证记录。D1 写入是真的，磁盘是真的（虽然很小）。

Workers 侧可以用 Durable Objects 或 KV 做计数器，但那是另一个架构决策，没有做。

**七、D1 没有真正的事务隔离。**

条件 UPDATE 解决了单行并发，但"扣分 + 写日志"这两步不在同一个事务里。日志写失败（`catch` 里 `console.error`）不会影响响应，所以会出现"扣了分但没有日志"的情况。这是有意的（日志不该阻塞响应），但意味着日志表不是权威账本。

**八、没有端到端测试。**

`web/scripts/` 有截图和布局校验，`tools/bench_fortune_worker.py` 有单元级的行为测试，但没有一个测试真的启动 Worker + D1 + 模型 mock 跑完整流程。所有验证都是分段的。

## 如果重写，我会先改这五件事

按"影响 / 成本"排序：

**1. 换掉密码哈希（PBKDF2，10 万次迭代）。** 成本：20 行代码 + 一次迁移。影响：把"数据库泄露 = 密码全泄"变成"泄露 = 需要真正的算力攻击"。这是唯一一个"严重性高、成本低"的项，应该第一个做。

**2. 给 `focus` 和所有数组字段加长度上限。** 成本：3 行。影响：堵住一个 CPU 耗尽的 DoS 面。

**3. 把 `register_ip` 彻底降级为分析字段。** 成本：删 6 行。影响：消除"迁移删了唯一约束但应用层还在挡"的不一致，同时不再误伤 CGNAT 用户。

**4. 加一个真正的限流。** 成本：一个 KV 计数或 Durable Object，约 50 行。影响：注册和推演两个入口都有全局保护，不再依赖"邮箱验证码"这一道。

**5. 把 `parseJsonText` 的三层做成一个独立模块并配齐测试。** 成本：拆分 + 12 个用例变成正式测试。影响：现在这三层逻辑混在 `index.ts` 里，改动时没有护栏。它是整个项目最容易出错、也最容易测的部分，值得单独成文件。

注意这五件事里没有"加功能"。一个已经能用的产品，下一步的价值几乎总在"删掉脆弱的地方"，而不是"加新的地方"。

## 上线 Checklist

如果你想抄这个架构做一个自己的小产品，这是最少要过的清单：

- [ ] API Key 只存在于 `wrangler secret` / `.dev.vars`，不在 `wrangler.toml`，不在代码里，不在响应里
- [ ] 所有响应带 `cache-control: no-store`（避免边缘缓存泄露带个人信息的报告）
- [ ] CORS 的 `ALLOWED_ORIGINS` 在生产环境收窄到自己的域名（开发期才用 `*`）
- [ ] 余额扣减是一条带 `WHERE ... AND balance >= ?` 的 UPDATE，用 `rowcount` 判断
- [ ] 模型调用在扣费之前，失败时宁可送一次免费也不收钱不给结果
- [ ] JSON 解析有降级层，失败后重试一次且回灌错误信息
- [ ] 模型输出的每个字段都有类型校验，"能不能夹取"按下游使用深度决定
- [ ] 免责声明是结构必填字段，不是页面底部的小字
- [ ] 密码用 KDF（PBKDF2 / Argon2），不是单轮 SHA-256
- [ ] Cookie 有 `HttpOnly` + `SameSite=Lax`，https 下加 `Secure`
- [ ] 验证码存哈希，有 TTL，有错误次数上限
- [ ] `GET /health` 返回模型名和 D1 绑定状态，方便判断"是不是没配"
- [ ] 有一个可复现的并发测试，证明扣费不会透支

## 高频 FAQ

**Q：为什么不用 Hono / itty-router 这些 Workers 框架？**

A：六个路由，一个 `switch` 足够。框架的价值在路由分组、中间件、类型推断，这些在六个路由的规模下收益为负——多一层抽象就多一处要读的代码。如果路由涨到 20 个，我会换 Hono。

**Q：为什么用 D1 而不是 KV 或 Durable Objects？**

A：需要 `UPDATE ... WHERE points >= ?` 这种原子条件写。KV 最终一致，做不到；Durable Objects 能做到（单实例串行），但每个用户一个 DO 的成本和复杂度都更高。D1 是 SQLite，天然支持这条语句，而且免费额度够个人项目用很久。

**Q：模型输出为什么不用 function calling / JSON mode？**

A：这个项目接的是 ModelFlare 的 OpenAI Responses 兼容端点，`stream: false` + `instructions` + `input`。支持 JSON mode 的端点确实更省事，但兼容层不一定都实现。手写解析层的好处是**不依赖上游实现**——换成任何兼容端点都能工作。

**Q：`MAX_ATTEMPTS = 2` 够吗？**

A：从实测看，12 类坏输出里 5 类需要重试。如果第一次就失败，第二次的成功率取决于失败原因：围栏类基本必中（模型第二次会更小心），截断类基本必败（同样的 prompt 同样的长度）。所以 2 次是"抓住能抓的，放弃抓不住的"，再多次只是增加用户等待。

**Q：为什么不给报告加水印？**

A：分享卡本身就是水印——它带二维码指向本站。在正文里加水印会伤害"这是为你写的"的体验，而 `disclaimer` 字段已经解决了合规问题。

**Q：这个项目赚钱吗？**

A：积分是内部记账，没有接入支付。也就是说它现在是一个"送 10 分算一次"的 demo，不是生意。接支付是另一个项目（订单、回调、对账、退款），不在这个代码库里。

**Q：为什么 `index.ts` 是一个 25 KB 的文件，不拆？**

A：六个 handler 共享一套工具函数（`json`、`corsHeaders`、`invalid`、`isRecord`、`text`、`sha256Hex`、`hmacHex`、`requireDb`、`clientAuth`）。拆成多个文件后，每个文件都要 import 这一堆，而它们加起来不到 200 行。单文件在 Workers 的打包模型下也没有劣势（都会被 esbuild 处理成一个 bundle）。唯一该拆的是 `parseJsonText` + `normalizePrediction`——它们是有独立测试价值的部分，理由见"如果重写"第 5 条。

## 写在最后

这个项目最有趣的地方，是它的技术难点和它的产品外观完全不匹配。

它看起来是一个"输入生日，输出一段玄乎的话"的玩具。但它的每一行都在处理一个真实的问题：**当你把一个概率生成器的输出展示给人看、还收钱的时候，你要为它的每一次失误准备一条退路。**

12 类坏 JSON 里 5 类救不回来。64 并发下读-改-写会透支 34 次。一个 IP 一个号的规则误伤的比挡住的多。密码哈希用错了算法。这些都不是"算命"的问题，它们是你把任何一个 LLM 接口做成产品时都会遇到的问题。

所以我更愿意把它描述成一个**信任边界的练习**：模型到解析层是一道边界，解析层到结构层是第二道，结构层到记账是第三道。每一道边界都有明确的失败语义，每一道都能被单独测试，每一道都知道自己防不住什么。

算命只是一个让这些边界变得具体的好借口。换成长文档摘要、代码生成、客服问答，这三道边界的形状几乎不变。

---

*本项目代码：`github.com/zhoujungis/fortune`。实测脚本：`tools/bench_fortune_worker.py`，纯 stdlib，`set PYTHONIOENCODING=utf-8 && python tools/bench_fortune_worker.py` 可直接复现。*
