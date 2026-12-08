---
title: "30 个应用的门户：快照同步与中文检索"
slug: z-os-static-portal-snapshots-and-cjk-search
cover_image: /photos/z-os-portal-cover.png
date: 2026-12-08
tags: [Astro, TypeScript, 静态站点, 检索, 项目实战]
---

> 适用读者：手上有一堆散落的项目、想把它们收进一个自己站得住的门户的人；正在给中文站点做站内搜索，被「输入两个字搜不到」教育过的人；以及任何想搞清楚「静态站到底能不能不撒谎」的人——这个项目的答案是可以，但代价是每条数据都要有来源。
> 技术栈：Astro 7（`output: 'static'`）+ TypeScript 严格模式 + Zod 4 内容 schema + Vue 3 岛屿 + MiniSearch 7 + Tailwind v4 + Cloudflare Pages。构建期只读仓库内的快照文件，运行时不发一个请求。
> 结论先行：这个门户有 30 个应用、5 个工具、76 个可索引路由，构建产物 140 个文件、4.9 MB。它的三条硬规则是：**构建不访问外网**（快照在 CI 里同步好再提交）、**没有可靠来源的模块就隐藏**（不伪造 Logo、截图、可用率）、**正文不依赖 JavaScript**（JS 只负责水合岛屿）。三组实测撑着这三个结论：GitHub 快照在 ETag 加持下从 1,215,354 字节降到 0 字节、60 个请求全部 304；中文检索把整词索引的 3/12 首位命中率抬到 11/12 前五命中；六个核心路由在 `JavaScriptEnabled=false` 下依然各自渲染出 2,128 到 6,500 字符的可读正文，首页 h1 文本长度与开 JS 时完全相同。
> 阅读时间：约 44 分钟 | 难度：进阶 | 收获：一套「构建期快照 + 失效兜底」的同步骨架、一份可复算的中文检索分词对照实验（含索引体积与噪音比）、一份把静态站首屏讲清楚的字节账，以及一条我后来才想明白的原则——静态站不是「没有后端」，而是「后端被搬到了构建期」。

**目录**

- 已经有博客了，为什么还要写一个门户
- 三条不许违反的规则
- 内容模型：用 Zod 把 JSON 变成编译期契约
- 什么时候信任一个快照：测试与 CI
- 快照一：GitHub 的白名单
- 实测：1,215,354 字节到 0 字节
- 同步失败时的三种状态
- 快照二：博客 RSS，只认页面声明的 feed
- 快照三：状态探测与重定向白名单
- 为什么状态页敢写「数据收集中」
- 检索第一层：中文从来不是一个「词」
- 实测：整词 3/12，二元组 11/12
- 检索第二层：复合标识符不许扩散
- 检索第三层：模糊匹配要设门槛
- 实测：拼写错误救回 2/4，短词噪音 0 对 14
- 索引体积：90 KB、79 KB、57 KB 的取舍
- 检索第四层：高亮与它没做完的部分
- 无 JS：把正文从 JavaScript 里救出来
- 实测：六个路由，两套浏览器配置
- 水合的真实代价：110 KB 换到了什么
- 双语：一份实现，两套路由
- 82 个文档：构建期索引的形状
- CSP 与 `_headers`：静态站也不是零攻击面
- 上线 Checklist
- 高频 FAQ
- 写在最后

---

## 已经有博客了，为什么还要写一个门户

我有一个博客，它写长文。长文的问题是它只擅长一件事：把一件事讲深。它不擅长告诉你「这个人一共做了多少东西、现在哪些能用、最近在动什么」。

于是这些信息散在三个地方：GitHub 主页（仓库和 Release）、博客（文章）、若干个各自部署的 Cloudflare Pages 站点（在线体验）。想给别人看「我一共做了 30 个东西」的时候，你得让人点开三个地方。

门户要解决的是这个。它要回答四个问题，每个都要有可核实的数据来源：

1. **一共有哪些东西？** 30 个应用，分六个家族（`Nano/` 轻量桌面工具、`Z/` 本地优先 AI、`Halo/` 音乐与沉浸式体验、`Cloud/` Cloudflare 原生、`Play/` 游戏与 3D、`Craft/` 工程效率与质量）。
2. **哪些现在真的能用？** 有 `websiteUrl` 的才算能点开，没上线的不给假的下载链接。
3. **最近在动什么？** GitHub 各仓库的最新 Release 和最近一次公开推送，加上人工确认的里程碑。
4. **这些服务现在活着吗？** 六个白名单服务的低频探测记录。

这四个问题有一个共同点：**答案都不在产品代码里，在外部世界**。而静态站最不能做的事，就是「在构建的时候去问外部世界」。

于是这个项目的第一条规则就出来了：构建期只读快照。

先把结论摊开，后面逐条验：

- **快照必须能在 CI 里增量同步**。GitHub API 的无条件请求一次要拉 1,215,354 字节，但加上 `If-None-Match` 之后变成 0 字节、60 个请求全部 304，四万毫秒的往返时间变成了纯延迟。
- **同步失败不能阻断构建**。每个仓库有 `success` / `stale` / `unavailable` 三种状态，从没成功过的仓库字段是 `null`，不是 0。
- **中文检索不能按「词」切**。整词索引在 12 条中文查询上只拿到 3/12 的首位命中；加上二元组之后是 9/12 首位、11/12 前五。
- **正文必须在没有 JS 的时候还在**。80 个构建出来的 HTML 里，没有一个把正文藏在客户端渲染后面；六个核心路由在 JS 关闭时分别渲染出 2,128 / 3,947 / 4,507 / 6,500 / 1,159 / 203 个字符。

## 三条不许违反的规则

在写第一行代码之前，这个项目定了三条规则。它们后来决定了几乎每一个实现细节。

**规则一：构建不访问外网。**

`output: 'static'` 的 Astro 构建应该是一个纯函数：同样的输入，同样的输出。一旦构建里有一个 `fetch`，这句话就不成立了——网络抖一下，产物就变一次，而且你没法复现三天前的那次构建。

所以所有外部数据都走快照：`src/data/github.json`、`src/data/blog.json`、`src/data/status.json`。构建只读这三个文件。同步发生在 GitHub Actions 里，跑完之后把变化提交回仓库。

**规则二：没有可靠来源的模块就隐藏。**

这条规则最容易被自己破坏。页面空着不好看，于是你想「随便放一个占位 Logo」「估算一个可用率」「写一个大概的下载链接」。

这个项目里，`lab` 和 `milestones` 两个集合在很长一段时间里都是空的——目录存在、schema 存在、页面存在，但一条记录都没有。页面就显示空状态。`logo` 和 `cover` 是可选字段，缺了就退化成名称字标，不用框架默认图标代替，也不生成一个假的产品界面截图。

状态页同理。它不叫「SLA」，它叫「观测记录」。没有足够历史的时候，可用率字段就是 `null`，页面上显示「数据收集中」。

**规则三：正文不依赖 JavaScript。**

这一条决定了组件架构。Astro 的岛屿模型很容易滑向「全站上 Vue」：反正都写 Vue 更顺手。但那样一来，页面内容就进了 JS bundle，禁用 JS 或者 JS 加载失败的时候，用户看到的是空白。

所以页面实现（`src/views/`）全部是 Astro 组件，输出静态 HTML。只有四个东西是 Vue 岛屿：主题切换、移动端菜单、命令面板、项目筛选。它们的共同点是——**没有它们页面仍然可读**。

三条规则听起来像洁癖，但它们各自对应一个具体的故障：构建不可复现、数据说谎、页面白屏。

## 内容模型：用 Zod 把 JSON 变成编译期契约

30 个项目存在 30 个 JSON 文件里，用 Astro 的 `glob` loader 读进来，用 Zod 校验：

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

这段 schema 有四处在干活，不是装饰：

**`series` 是枚举，不是字符串。** 写错一个家族名，构建直接失败。三十个文件里手写 `"Halo"` 和 `"halo"` 的差别，靠人眼是查不出来的，靠枚举是一秒钟的事。

**`repository` 是 `z.url()`，不是 `z.string()`。** 而且这个字段不只是展示用——GitHub 同步脚本会**从这 30 个文件里反推白名单**（后面细讲）。字段格式错，白名单就少一个仓库，而且不会报错。

**`accent` 有正则。** 每个项目有一个品牌色，用 `#RRGGBB`。这个颜色会被写进内联 `style`，所以它必须是一个安全的字面量。用正则约束的是一个实际的安全边界，不是格式强迫症。

**`logo` 和 `cover` 是可选的。** 这就是规则二在类型系统里的表达：没有素材的项目在类型上是合法的，不需要你硬塞一个假路径。

关键的一点是：**任何字段不合法都会让构建失败**。这是 Zod 在这个项目里最大的价值——它把一个运行时才会暴露的问题（页面上少了一个字段）变成了构建期的问题。

而 schema 旁边还有一层：`src/i18n/content.ts` 的翻译覆盖层。中文可以只覆盖需要调整的字段，英文必须为每个项目提供 `category`、`tagline`、`description`、`features`、`architecture`，否则单元测试失败。这一层不看页面，只看数据：`tests/unit/i18n.test.ts` 会遍历 30 个项目，确认中英两种语言都有覆盖层。

这套约束生效之后，30 个文件的真实分布是这样的：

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

这组数字里有四处值得读：

**一、`logo` 只有 8/30，`cover` 只有 12/30。** 也就是说 22 个项目没有 Logo、18 个项目没有封面。如果可选字段不是真的可选，这 40 个缺口会变成 40 个假的占位图标或 40 个编造的截图。**规则二不是洁癖，它是这些缺口唯一的正确出路。**

**二、`downloadUrl` 是 0/30。** 所有项目要么是网页应用、要么从 Release 分发，没有一个需要「下载」按钮。这个字段留在 schema 里，是为了将来真有桌面安装包的时候有地方放，而不是为了现在填满它。

**三、`status` 只用到 5 个枚举值里的 2 个**（`released` 17 个、`active` 13 个），`experimental` / `archived` / `planned` 目前是空的。这同样是诚实的：没有实验性项目就不该有 experimental 状态的条目。

**四、`displayOrder` 范围 10..300、无重复。** 之所以留出 10 的间隔（10、20、30……），是为了将来在中间插入一个项目时不用重排所有数字。`duplicates=0` 是当前状态，但它不是被 schema 保证的——schema 只约束 `z.number().int()`，重复值是合法的。**这是一个我选择不去强制的约束**，因为「重排权重」比「插入一个重复值然后手动改」便宜得多。真要强制，就得在测试里加一条断言，而 30 个项目里插入一次就会失败，反而不方便。

## 什么时候信任一个快照：测试与 CI

前面所有关于「构建期快照」的说法，都依赖一个前提：**快照里的每个字段都被一个测试或一个 schema 盯着**。否则「构建不访问外网」只是把不确定性从运行时搬到了构建时。

这个项目有 30 个单元测试、22 个 E2E 用例。跑一遍的真实输出：

```
 ✓ tests/unit/status.test.ts     (4 tests)   17ms
 ✓ tests/unit/search.test.ts     (9 tests)   39ms
 ✓ tests/unit/i18n.test.ts       (8 tests)   67ms
 ✓ tests/unit/snapshots.test.ts  (9 tests)   59ms

 Test Files  4 passed (4)
      Tests  30 passed (30)
   Duration  607ms
```

四个文件的分工，正好对应前面四节：

**`snapshots.test.ts`（9 个）** 盯的是三个同步脚本的纯函数部分。它测的是「GitHub 字段归一化保留 0 值、不泄漏私有字段」「忽略草稿 Release，选择最新非草稿」「失败时保留旧快照或标记不可用」「只发现声明的 Feed 链接」「摘要去标签、去脚本、解码实体」「状态探测拒绝白名单外重定向」。**注意这些都是纯函数**——测试不需要真的发请求，因为 `normalizeRelease`、`normalizeSummary`、`findFeedLinks` 都是不依赖网络的。

这是这个项目里最重要的可测试性决定：**把「发请求」和「解释响应」分开**。同步脚本的 `main` 部分（`syncGitHub`、`syncBlog`）会真的联网，但所有容易出错的逻辑都在纯函数里。所以测试跑 59 ms，不需要 mock fetch，也不会因为 GitHub 限流而失败。

**`search.test.ts`（9 个）** 盯的是分词与检索。它测的内容和我前面做的对照实验高度重合：中文整词 + 二元组、英文驼峰与连字符拆分、按名称 / 技术栈 / 中文描述检索、短词不模糊、复合词不扩散、标题权重高于正文、空查询返回空、高亮片段切分。

**`i18n.test.ts`（8 个）** 盯的是双语。最关键的一条是遍历 `ui.en` 的所有值，**任何空字符串都失败**。还有一条是遍历 30 个项目，确认两种语言都有覆盖层。这就是前面「zh=30 en=30、missing=0」那个数据被守住的方式——不是靠我每次记得填。

**`status.test.ts`（4 个）** 盯的是那三个常量。无数据保持 `unknown`、超过 26 小时视为过期、未覆盖 5 天不显示可用率、完整窗口按 `operational + degraded` 计算。**这四个用例正好是我在「为什么敢写数据收集中」那一节讲的四个判断**，一条不多一条不少。

E2E 是 22 个用例，跑在 Desktop Chrome 和 Pixel 5 两套配置上，所以实际是 44 次。它们覆盖的东西更偏「最终用户能看到什么」：全部核心路由可渲染且标题 / 语言 / canonical / hreflang 正确、语言切换保留路径与查询参数、中英两版都暴露 30 个应用与 8 个精选、项目筛选可组合可重置、命令面板可键盘检索且 Escape 关闭、`/search?q=` 可分享、主题刷新后持久化、移动端菜单可通过背景 / 按钮 / Escape 关闭、320px 下控件仍可用、禁用 JavaScript 时正文仍可读、`prefers-reduced-motion` 下内容完整、状态页不伪造可用率、浅色深色中英双语下通过 axe 基础无障碍检查。

最后两条和我前面手工做的浏览器测量是同一件事——**只不过 CI 每次提交都做一遍，而我只做了一次**。

CI 的分工是这样的：

```
verify:  npm ci → npm run check → npm run lint → npm test → npm run build
         → npx playwright install --with-deps chromium → npm run test:e2e
         → (失败时上传 test-results，保留 7 天)
         → (main 分支上传 dist，保留 1 天)

deploy:  needs: verify，仅 push/workflow_dispatch 且 ref == refs/heads/main
         → 下载 verify 产出的 dist（不重复构建）
         → cloudflare/wrangler-action@v3 pages deploy dist
```

三个细节值得抄：

**一、`deploy` 下载 `verify` 的 `dist`，不重新构建。** 这样「部署的产物」和「测试过的产物」是同一份。如果 `deploy` 里再跑一次 `npm run build`，你测试的是 A，上线的是 B，而这中间的差别可能只是时间戳。

**二、`concurrency: ci-${{ github.ref }}` 加 `cancel-in-progress: true`。** 同一分支连续推两次，第一次会被取消。省的是 runner 时间，更重要的是避免「旧的那次先跑完、把新的覆盖掉」。

**三、PR 只测试不部署。** `deploy` 的 `if` 里有 `github.event_name == 'push' || 'workflow_dispatch'`，所以 PR 触发的 `verify` 跑完之后就结束了。

同步和探测各自有独立的工作流，跟 CI 分开：

```
sync-content.yml   每天 01:43 UTC：npm run sync → 有变化才 commit + push
                   → 有变化才 build → 有变化才 deploy
probe-status.yml   每天 01:17 UTC：npm run status:probe → 有变化才 commit + push
                   → 有变化才 build → 有变化才 deploy
```

这里的「有变化才做后面的事」是一个关键设计：

```bash
git add -- src/data/github.json src/data/blog.json scripts/github-cache.json
if git diff --cached --quiet; then
  echo "Snapshots unchanged"
  echo "changed=false" >> "$GITHUB_OUTPUT"
  exit 0
fi
```

`git diff --cached --quiet` 在没有暂存差异时返回 0。所以「快照没变」是一个正常退出，不提交、不构建、不部署。

**为什么这很重要？** 因为 Cloudflare Pages 免费版有部署配额。如果每天两次定时任务都无条件部署，一个月就是 60 次部署，而其中大部分部署的产物和上一次**完全相同**。这个判断把它降到「只在数据真的变了的时候部署」。

但这里也有一个必须说清楚的代价：**定时提交会触发 `ci.yml` 的 `verify`（因为 push 到 main）**。所以一次「快照有变化」的同步，实际会跑两遍完整的检查链：一遍在同步工作流内部的 `npm run build`，一遍在 push 触发的 `ci.yml`。这个重复我没有优化掉，因为它换来的保证是「连定时任务提交的产物也经过完整 E2E」。如果要省，可以把 `sync-content.yml` 的 commit 加上 `[skip ci]`，但那等于放弃对快照提交的验证。

## 快照一：GitHub 的白名单

第一个快照是 GitHub。它的输入端不是一份单独的配置，而是那 30 个项目的 `repository` 字段：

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
  // 大小写不敏感去重
  const dedupeKey = fullName.toLowerCase();
  if (!sources.has(dedupeKey)) sources.set(dedupeKey, { key, fullName });
}
```

这段代码看起来平淡，但每一行都在挡一种具体的错误：

- `hostname` 必须是 `github.com` 或 `www.github.com`。这挡住了 `gitlab.com`、`gitee.com`，也挡住了伪造的 `github.com.evil.tld`——因为比较的是 `hostname` 而不是字符串包含。
- `parts.length !== 2` 挡住了 `github.com/owner`、`github.com/owner/repo/tree/main`、`github.com/owner/repo/issues`。只有标准的 `owner/repo` 才算数。
- `.git` 后缀被剥掉，因为从命令行复制来的地址经常带它。
- `dedupeKey` 用小写，因为 GitHub 的 owner/repo 是大小写不敏感的。同一个仓库在 30 个文件里写两种大小写是很容易发生的事，而重复请求会被 API 计数。

**这里有一个设计上的取舍值得说清楚**：白名单来自内容文件，不是一个单独的 `repos.json`。好处是不需要维护两份清单——加一个项目就自动加一个仓库同步。坏处是**项目文件写错不会报错，只会静默地少同步一个仓库**。

我的处理是在同步脚本里打日志：任何一个文件解析失败，`console.warn('Skipping ${file}: ...')`，然后继续。这条日志在 CI 的输出里能看见。它不阻止构建，但也不假装没事。

对每个仓库，请求两件事：

```ts
const repositoryResponse = await requestGitHub(`${API_ROOT}/repos/${source.fullName}`, ...);
const releaseResponse = await requestGitHub(
  `${API_ROOT}/repos/${source.fullName}/releases?per_page=100`, ...
);
```

`releases?per_page=100` 这个细节很关键。不加参数的话，GitHub 默认只返回 30 条 Release。对绝大多数项目来说够用，但这个项目里有一个仓库的 Release 是持续自动打的（后面实测会看到，它一个仓库的响应就占了总量的 74%）。100 是 GitHub 允许的单页上限，所以这是「一次请求拿全」的正确写法。

## 实测：1,215,354 字节到 0 字节

这是这个项目里我最有把握的一个数字，因为它不依赖任何模拟。

场景：30 个仓库，每个两请求（仓库元数据 + Release 列表），共 60 个请求。第一次不带缓存头（等价于 CI 第一次跑，或者缓存文件丢了），第二次带 `If-None-Match`。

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

三个观察：

**第一，响应体的节省是 100%，不是 98%。** 60 个请求全部返回 304，全部零字节。这不是巧合——`If-None-Match` 命中时，GitHub 返回 304 并且没有 body。我第一次跑这个测量时用的是匿名请求，被限流打成 403，得到了一个「节省 98.5%、0 个 304」的假数据。限流之后每个请求返回的是 560 字节的 403 错误体，看起来像「省了很多」，实际上是全错了。**匿名测出来的缓存命中率没有意义，必须先确认 `X-RateLimit-Remaining` 还有余量。**

**第二，1.16 MB 里有 74% 来自一个仓库。** `halo_music` 的 Release 列表是 899,814 字节。这是一个很实际的提醒：如果你的同步脚本对每个仓库用同样的策略，总量会被最活跃的那一个仓库主导。这也解释了为什么 `per_page=100` 是对的——它把这 900 KB 压成了一请求，而不是十请求。

**第三，往返时间并没有省下来。** 第一次 40,730 ms，第二次 34,749 ms。节省的是 15% 左右的时间，但节省的是 100% 的带宽。原因很简单：304 仍然是一次完整的 HTTP 往返（DNS、TLS、请求、响应头），只是没有 body。**ETag 优化的是带宽和解析开销，不是延迟。**

这个区别在 CI 里的意义是：60 个请求的延迟是串行累加的，所以脚本用 `Promise.all` 并发。带宽省下来之后，真正的瓶颈变成了「60 个请求的并发窗口」，而不是「1.16 MB 的下载」。

再补一个反面数据：如果关掉 ETag 缓存、每次都全量拉，按当前仓库活跃度，一天一次的定时同步在 30 天里会重复下载大约 36 MB 的完全相同的内容。这个数字不大，但它说明的是同一件事——**缓存不是性能技巧，是「不要重复问同一个问题」的基本礼貌**。

## 同步失败时的三种状态

ETag 缓存有一个容易被忽略的边界：**收到 304，但你手上没有旧数据**。

这可能发生在：缓存文件被提交了，但快照文件被误删；或者 CI 里 `scripts/github-cache.json` 恢复了、`src/data/github.json` 没恢复。这时候如果直接把 304 当成「成功」，你就会得到一个空快照，页面上所有 Release 消失。

脚本显式挡住了这个情况：

```ts
if (repositoryResponse.notModified && !previousRepository) {
  throw new Error('Received 304 without a previous repository snapshot');
}
```

抛出去之后被外层的 `catch` 接住，走兜底逻辑。兜底分三条路径：

```ts
export function mergeRepositorySnapshot(previous, source, next) {
  if (next) return next;              // 成功：用新数据
  if (previous) return copyRepository(previous, 'stale');  // 有旧数据：标成 stale
  return { /* 全 null 字段 */ syncStatus: 'unavailable' };  // 从没成功过：标成 unavailable
}
```

`stale` 和 `unavailable` 的区别非常重要：

- **`stale`**：我们有数据，但它可能是旧的。页面照常显示 Star 数、Release 版本，但这些数字旁边有一个时间戳（`lastSuccessfulAt`），你能看出它有多旧。
- **`unavailable`**：我们从来没有拿到过这个仓库的任何数据。所以 `stars: null`、`forks: null`、`language: null`、`latestRelease: null`。

**为什么不是 0？** 因为 `stars: 0` 和 `stars: null` 在用户眼里是两件完全不同的事。前者说「这个仓库没人 Star」，后者说「我们不知道」。把「不知道」渲染成「零」，就是规则二要禁止的那件事。

这个设计在类型层面也是自洽的：`stars: number | null`，而不是 `number`。TypeScript 会强迫你在渲染的时候处理 `null`。

还有一个细节：**空值不参与排序与聚合**。如果页面上有一个「总 Star 数」，它必须只累加非 null 的值，并且注明「N 个仓库不可用」。否则一个同步失败就会让总数忽然变小，而这个变化看起来像是「有人取消了 Star」。

## 快照二：博客 RSS，只认页面声明的 feed

第二个快照是博客文章列表。它比 GitHub 简单，但有一个设计选择值得说。

一般做法是硬编码 feed 地址：`https://blog.zhoujun.dev/rss.xml`。这个项目没有这么做，而是先抓博客首页，再从 HTML 里找 `<link rel="alternate">`：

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

`FEED_TYPES` 是 `application/rss+xml` 和 `application/atom+xml`。

这么写有三个好处：

**第一，RSS 和 Atom 都能接。** 博客后来换过一次 feed 格式，这个脚本不用改。

**第二，`rel` 用 `split(/\s+/)` 而不是等值比较。** `<link rel="alternate stylesheet">` 这种多值写法也能正确处理。用 `rel === 'alternate'` 会漏掉。

**第三，`type` 切掉 `; charset=utf-8` 再比较。** 这是最容易踩的一个坑：`application/rss+xml; charset=utf-8` 和 `application/rss+xml` 在字符串比较里不相等，但在 MIME 语义里是同一个类型。

然后是一个「多候选」循环：找到的每个 feed 地址都试一遍，任何一个成功就写快照：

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

**为什么不是「抓第一个」？** 因为首页上可能同时声明多个 feed（全站 feed、分类 feed、评论 feed）。顺序不确定，而且第一个不一定能用。全试一遍的成本是几个请求，换来的是「不会因为一个坏链接就整个同步失败」。

摘要的处理也值得看一眼：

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

顺序是：先去 `<script>` 和 `<style>`（**包括它们的内容**），再去所有标签，再解码实体，最后压缩空白。

先删 `<script>`/`<style>` 的内容而不是只删标签，是因为 feed 里的 `content:encoded` 经常带着内联脚本和样式表——如果只剥标签，脚本源码会变成正文的一部分，然后在门户的搜索结果里出现一堆 `function(){...}`。

这一条在单元测试里是有断言的：`tests/unit/snapshots.test.ts` 检查「摘要去标签、去脚本、解码实体」。

## 快照三：状态探测与重定向白名单

第三个快照是服务状态。它比前两个危险，因为**它在主动发请求**，而且请求的是自己控制之外的服务。

配置是一份白名单：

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

`as const satisfies` 这个写法的用处是：`id` 和 `url` 都保持字面量类型（`'blog'` 而不是 `string`），同时仍然受 `ServiceDefinition` 的形状约束。前者让 `ALLOWED_ORIGINS` 能被精确推导，后者让「少写一个 `url` 字段」在编译期就报错。

真正的防线在 `getWithLimitedRedirects`：

```ts
const nextUrl = new URL(location, currentUrl);
if (nextUrl.protocol !== 'https:' || !ALLOWED_ORIGINS.has(nextUrl.origin)) {
  throw new Error('Redirect outside service whitelist');
}
```

这段代码要挡的是一个具体的攻击：**你的服务返回 302，跳到别人家**。

如果探测脚本跟随重定向，那么「我探测的是自己的博客」，实际可能变成「我探测的是攻击者选定的任意 URL」。把它写成一个 SSRF 的玩具是很容易的事：攻击者只要让 `blog.zhoujun.dev` 返回一个 302 到内网地址，探测脚本就会替他发那个请求。

所以这里有四层约束叠在一起：

1. `redirect: 'manual'` —— 不自动跟随，自己处理。
2. 每一步都检查 `protocol === 'https:'` —— 挡住降级到 http。
3. 每一步都检查 `origin` 在白名单里 —— 挡住跳到外部域名。
4. 最多 5 次 —— 挡住重定向环。

而且 `await cancelBody(response)` 在每次丢弃重定向响应之前都被调用：

```ts
async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}
```

不 cancel 的话，未读完的响应体会一直占着连接，探测六个服务、每个可能有五次重定向，很快就堆出一批僵尸连接。

超时是 `AbortController` 加 10 秒：

```ts
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
```

这里有一个容易写错的地方：`finally` 里必须 `clearTimeout(timeout)`。否则即使请求提前完成，定时器仍然活着，Node 进程会一直等到它触发才退出——探测脚本看起来「跑完了」，实际进程挂在那里。

## 为什么状态页敢写「数据收集中」

这是整个项目里我最喜欢的一个设计，因为它是一次「拒绝做一个更好看的页面」的决定。

探测结果是三档：

```ts
export function classifyStatus(responseOk, responseMs) {
  if (responseOk === null) return 'unknown';
  if (!responseOk) return 'outage';
  if (responseMs === null) return 'unknown';
  return responseMs > 3000 ? 'degraded' : 'operational';
}
```

`3000 ms` 这个阈值不是拍出来的：一个静态页面在 Cloudflare 边缘的 TTFB 通常在几十毫秒到几百毫秒，3 秒已经是「有明显等待感」的量级。

然后页面对这些原始数据做三件事：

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

三个常量：`STALE_AFTER_MS = 26 小时`、`FULL_WINDOW_MIN_SPAN_MS = 5 天`、`OBSERVATION_WINDOW_MS = 7 天`。

于是有三种情况，页面必须显示不同的东西：

**情况一：样本太旧。** 探测任务挂了 26 小时以上，最后一次记录看起来还是 `operational`，但它已经不能代表现在。所以状态被强制改写成 `unknown`，`responseMs` 也置为 `null`。**不显示一个可能是错的绿灯。**

**情况二：历史跨度不够。** 有 10 条样本，但全在最近 2 小时里。这时候算「可用率」是没意义的——2 小时里 100% 可用，不代表任何东西。所以 `availability` 是 `null`，页面显示「数据收集中」。5 天是门槛，7 天是窗口。

**情况三：`degraded` 算不算可用？** 算。`operational` 和 `degraded` 都计入可用样本。这是一个明确的口径选择：**「慢」是可用的一种，「挂」才是不可用**。如果只算 `operational`，一次 3.1 秒的抖动就会让可用率掉一截，而用户其实拿到了页面。

这个页面的实际状态，按当前快照：

```
services=6
  blog        status=operational checks=1 span=partial availability=null (collecting)
  music       status=operational checks=1 span=partial availability=null (collecting)
  routewise   status=operational checks=1 span=partial availability=null (collecting)
  happy-games status=operational checks=1 span=partial availability=null (collecting)
  block-world status=operational checks=1 span=partial availability=null (collecting)
  echo-space  status=operational checks=1 span=partial availability=null (collecting)
```

六个服务都是 `operational`（刚刚探测的），但每个只有 1 条样本，跨度 0 小时。所以**可用率一个都不显示，全部是「数据收集中」**。

这才是诚实的做法。如果我按「1 条样本，全部 operational」算一个 100%，页面会看起来很漂亮，但那个数字没有任何信息量——它只是「我们探测了一次，那次成功了」。

顺带说一个实现上必须注意的点：**历史裁剪**。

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

注意 `checkedAt <= end` 这一半。如果不检查上界，一条时间在未来的脏数据（时钟回拨、时区写错）会永远留在窗口里，而且会把「跨度」算得很大，直接让 `hasFullWindow` 变成 `true`。**窗口是一个双向区间，不是「大于起点」这么简单。**

## 检索第一层：中文从来不是一个「词」

中文站内搜索最容易犯的错，是把空格分词那套直觉搬过来。

英文是 `the quick brown fox`，按空格切就是词。中文是「桌面浏览器」，中间没有空格——那么它应该是一个词，还是三个词？

MiniSearch 默认的分词器按空白和标点切。对「桌面浏览器」来说，它切出来的是**一个** token：`桌面浏览器`。于是索引里只有这整个字符串。

后果是：你搜「浏览器」，命中 0 条。因为你索引的是 `桌面浏览器`，查询的是 `浏览器`，没有前缀关系（前缀是「桌面浏…」），前缀匹配救不了它。

这就是整词索引的根本问题：**它要求用户输入的字符串，恰好是索引时记住的那个完整字符串**。

这个项目的处理是双轨：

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

一个中文串同时产出**整串**和**所有二元组**：

```
桌面浏览器 (5 chars) -> 5 tokens: 桌面浏览器 桌面 面浏 浏览 览器
知识库     (3 chars) -> 3 tokens: 知识库 知识 识库
音乐       (2 chars) -> 1 tokens: 音乐
块状世界   (4 chars) -> 4 tokens: 块状世界 块状 状世 世界
看板娘     (3 chars) -> 3 tokens: 看板娘 看板 板娘
```

几个细节值得注意：

**长度 2 的串不产生二元组**，因为它自己就是。所以「音乐」只有一个 token，而不是两个。

**二元组是按字符滑动的，不按词。**「桌面浏览器」的二元组是「桌面」「面浏」「浏览」「览器」。其中「面浏」不是一个词，这是二元组方案的固有代价——它用一部分噪音换召回。但注意「浏览」和「览器」是两个真实有用的片段：搜「浏览」能命中，搜「览器」也能命中。

**查询侧也要展开**，而且展开逻辑是独立的：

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

中文查询展开成整串 + 二元组，英文查询**保持完整**（`token.toLowerCase()`）。这个不对称是故意的，下一节讲。

`[\u3400-\u9fff]` 这个范围也值得说一句。它不是只有「CJK 统一表意文字」（`\u4e00-\u9fff`），还包含了扩展 A 区（`\u3400-\u4dbf`）。生僻字、部分方言用字在扩展 A 区里。用 `\u4e00-\u9fff` 会让它们掉进「英文分支」，变成一个完整的 token，然后又搜不到。

## 实测：整词 3/12，二元组 11/12

我做了三套分词策略的对照，用同一批 52 个文档、同一批 12 条中文查询、同一份人工标注的期望结果。

三套策略：

- **A. shipped**：整串 + 二元组 + 门控模糊（就是上面的实现）
- **B. bigram**：只用二元组，不要整串
- **C. whole**：只用整串，不要二元组（「朴素国际化」写法）

12 条查询的期望结果是按内容人工标注的，不是按「哪个分词器返回了什么」反推的。比如「桌面浏览器」应该命中 `nanobrowser` 和 `z-desktop`；「日志分析」应该命中 `bigboom` 和 `serial-log-agent`。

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

四个可以读出来的结论：

**一、整词索引的召回是灾难性的。** `3/12` 首位命中、`3/12` 前五命中、MRR 0.250。也就是说 12 条查询里有 9 条，前五条结果里**一条相关的都没有**。`avgReturned 0.3` 说明大多数查询干脆返回空。

**二、加二元组把前五命中从 3 条抬到 11 条。** 唯一没命中的那条是「番茄钟」——这个查询的期望结果是 `kaoyan-workbench`，而那个项目的描述里写的是「专注」「白噪音」，没有「番茄钟」三个字。这不是分词问题，是**内容里没有这个词**，任何分词器都救不了。这条查询反而是个有用的提醒：**检索的上限是内容，不是算法。**

**三、shipped 和 bigram 完全一样。** 这是一个诚实的负面结果：在这个数据集上，保留「整串」这个 token **没有带来任何收益**。原因很直接——整串 token 只有在用户输入完整字符串时才命中，而这种情况下二元组也一定命中（因为二元组是整串的子串，MiniSearch 的前缀匹配和 `AND` 逻辑会同时满足）。所以整串是一个冗余 token。

那为什么还留着？因为它对**高亮**有用（下一节讲），而且在只有 2 个字符的中文串上它就是唯一 token。留着它的成本是索引体积多 13%——这笔账在最后一节算。

**四、噪音比 1.83。** 每条查询平均返回 3.2 个结果，其中 1.83 个不是标注的相关结果。这个数字看起来不低，但要放到上下文里看：`avgReturned 3.2` 意味着结果列表本来就很短，不存在「翻三页都找不到」的情况。相比之下 `whole` 的 `0.00` 噪音一点都不值得骄傲——它平均只返回 0.3 个结果，噪音低是因为它几乎什么都不返回。

**零结果和零噪音是两件完全不同的事**，这个区别在检索评测里最容易被混淆。

## 检索第二层：复合标识符不许扩散

英文侧的问题是相反的：切得太碎。

`NanoBrowser` 如果按「所有大写字母切」处理，会得到 `nano` 和 `browser`。这对索引是好事——搜 `browser` 应该能找到它。但对查询是灾难：

```ts
// Queries keep compound identifiers intact so "NanoBrowser" does not also
// match every unrelated "Nano" project; the index still stores the parts.
```

所以索引和查询用了两个不同的分词器：

**索引侧**（`expandToken`）拆开：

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

实测：

```
NanoBrowser      -> ["nanobrowser","nano","browser"]
block_world_3d   -> ["block_world_3d","block","world","3d"]
WebView2         -> ["webview2","web","view2"]
Cloudflare Workers -> ["cloudflare","workers"]
MCP              -> ["mcp"]
```

两个正则的分工是标准的驼峰拆分：

- `([a-z0-9])([A-Z])` → 在小写/数字和大写之间断开。`nanoBrowser` → `nano Browser`。
- `([A-Z]+)([A-Z][a-z])` → 在连续大写和「大写+小写」之间断开。`HTTPServer` → `HTTP Server`。没有这一条，`HTTPServer` 会变成 `HTTPServer` 一整块。

`filter((part) => part.length >= 2)` 过滤掉单字符片段。`block_world_3d` 的 `d` 不是有用的检索词。

**查询侧**（`queryTokenize`）不拆：

```ts
tokens.flatMap((token) =>
  /^[\u3400-\u9fff]+$/.test(token) ? expandCjk(token) : [token.toLowerCase()],
)
```

英文查询保持原样（只小写）。于是：

```
query "NanoBrowser" -> 2 hits: NanoBrowser, zhoujungis/NanoBrowser v0.0.4
```

只有两条：项目本身，和一个 Release 条目。如果查询也被拆成 `nano` + `browser`，结果会扩散到所有 `Nano*` 项目——这个仓库里有 6 个标题以 `Nano` 开头（NanoAPI / NanoBrowser / NanoDB / NanoHermes / NanoQA / NanoSSH）。

**这是一个「索引负责召回，查询负责精度」的分工。** 索引里存冗余的片段，是为了让「搜 browser」能召回到 `NanoBrowser`；查询不拆，是为了让「搜 NanoBrowser」精确命中那一个。

`compoundPattern` 是 `[\s_+.#-]+`，也值得记一下：连字符、下划线、加号、点号、井号都当作分隔符。于是 `z-os`、`block_world_3d`、`c++`、`node.js`、`#hashtag` 都能拆出有效片段。

## 检索第三层：模糊匹配要设门槛

MiniSearch 的 `fuzzy` 参数会给每个词算编辑距离。设成 `0.2` 表示允许约 20% 的编辑距离。

问题在于：**编辑距离对短词来说非常宽松**。

`rust` 是 4 个字符，20% 编辑距离允许 0 到 1 次编辑。于是 `rust` 会命中 `rest`、`rush`、`dust`、`must`。而 `rest` 在这个仓库里是有意义的词——`Django REST Framework` 出现在两个项目的技术栈里。

这个项目只对长词开放模糊：

```ts
function fuzzyForTerm(term: string): number | false {
  return /^[a-z0-9]+$/.test(term) && term.length >= 6 ? 0.2 : false;
}
```

三个条件缺一不可：

**`/^[a-z0-9]+$/` 只对纯小写字母数字生效。** 中文不参与——中文的「编辑距离」没有意义（一个字差一个偏旁就是另一个字），对中文做模糊匹配只会制造误命中。带连字符或点号的标识符也不参与，因为它们的结构信息比字符相似度更重要。

**`length >= 6` 是门槛。** 6 个字符允许 1 次编辑，是「拼错一个字母」的量级；4 个字符允许 1 次编辑，是「完全不同的词」的量级。

这条规则是读代码看出来的，但值得实测验证它到底值不值。

## 实测：拼写错误救回 2/4，短词噪音 0 对 14

我测了三种模糊策略：门控（当前实现）、永远开 `0.2`、完全关闭。

查询分两类：4 个拼写错误（应该被救回），3 个短词（是真实词，不应该被模糊扩大到假命中）。

测的是「**只因为模糊才出现的结果数**」——用「关闭模糊」的结果集做基线，减去它。这个口径很重要，因为 `rust` 本来就该命中 Rust 项目，那个命中不是噪音。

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

三个结论，其中第二个是我不太情愿承认的：

**一、门槛是对的：短词上增加 0 条假结果，永远开增加 14 条。** `rust` 从 4 条变成 9 条、`rest` 从 5 条变成 12 条。`rest` 多出来的 7 条里，多半是 `test` 相关的项目——因为这四个字母只差一个。用户在搜「REST API」的时候拿到一堆测试平台，这不是模糊匹配，这是猜。

**二、门槛救回了 2/4，但「永远开」也只救回 2/4。** 也就是说，在这个数据集上，`length >= 6` 这个门槛**没有损失任何召回**，纯粹是净收益。原因是能救回来的两个拼写错误（`nanobrwoser` 11 字符、`clodflare` 9 字符）本来就超过 6。

救不回来的两个是 `tauir`（5 字符，是 `tauri` 的字符换位）和 `voxle`（5 字符，`voxel` 少一个 e）。这两个都在门槛线下，所以被门控挡住了——**这是门槛的真实代价**，只是这个数据集里恰好没有对应的内容能证明它值得。一个 5 字符的拼写错误救不回来，是我接受这个门槛时明确的让步。

**三、`nanobrwoser` 能救回来，靠的是前缀匹配加模糊的组合。** 这个细节值得单独说：MiniSearch 的 `prefix: true` 意味着查询词会尝试匹配所有以它为前缀的索引词。`nanobrwoser` 加上一次编辑，正好能对上 `nanobrowser`。两个机制叠加才有效，只有 `prefix` 或者只有 `fuzzy` 都不够。

## 索引体积：90 KB、79 KB、57 KB 的取舍

分词不是免费的。它直接决定索引里有多少个不同的词项。

```
# in-memory index size by tokenizer
┌─────────┬───────────┬───────┬───────┐
│ (index) │ mode      │ bytes │
├─────────┼───────────┼───────┼───────┤
│ 0       │ 'shipped' │ 90643 │
│ 1       │ 'bigram'  │ 79676 │
│ 2       │ 'whole'   │ 57272 │
└─────────┴───────────┴───────┴───────┘
```

整词索引 57,272 字节，纯二元组 79,676 字节，当前实现 90,643 字节。

也就是说：

- 二元组比整词贵 **39%**
- 整串 token 比纯二元组又贵 **13%**（79,676 → 90,643）

这个 13% 对应的就是我前面说的「整串 token 没有带来任何召回收益」。**它是一笔纯粹为了高亮和 2 字短串付的钱。**

但要注意，这些是**内存中的索引对象**体积，不是发给浏览器的字节数。实际产物是这样的：

```
# shipped search index
  search-index.json:    30367 B, 82 documents
    {"page":8,"project":30,"tool":5,"activity":39}; serialized=30367 B of which 1249 B is titles
  en/search-index.json: 31527 B, 82 documents
    {"page":8,"project":30,"tool":5,"activity":39}; serialized=31527 B of which 1422 B is titles
```

30 KB。这 30 KB 是**构建期生成的静态 JSON**，包含 82 个文档的标题、描述、URL、标签。

三个数字的区别很重要：

- **90,643 字节**是运行时的 MiniSearch 对象（倒排索引、词频表、字段长度表）。
- **30,367 字节**是浏览器实际下载的文档数组（`search-index.json`）。
- 索引对象是**客户端从这 30 KB 现场构建**的，构建耗时 11.5 到 12.1 毫秒。

所以「索引体积」和「下载体积」是两个数量级的问题。30 KB 的 JSON 在边缘网络上大概 100 毫秒，而现场构建 12 毫秒——**这个成本完全可以在用户打开命令面板的那一刻付**。

这就解释了为什么索引是懒加载的：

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

实测确认它确实不在空闲时加载：

```
search-index.json fetched during idle page load: false
```

**首屏不下载索引，用户按 `⌘K` 或 `Ctrl+K` 才下载。** 这是一个很直接的取舍：绝大多数访问者不会用搜索，让他们为搜索付 30 KB 是浪费。

## 检索第四层：高亮与它没做完的部分

高亮是一个容易被低估的部分，因为它决定了「用户为什么相信这个结果是对的」。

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

四个设计点：

**`escapeRegExp` 是必须的。** 用户输入 `c++` 或者 `node.js`，不转义的话正则会直接抛异常或者匹配到错误的东西。

**`.slice(0, 6)` 限制高亮词数。** 用户粘贴一整段话进来的时候，不要把每个词都高亮。

**`length >= 2` 过滤掉单字符。** 高亮一个单字符会让整段文本变成一片高亮。

**`.split(pattern)` 加捕获组，然后按奇偶判断。** 这是 JS 里做分段高亮的标准技巧：`String.split` 带捕获组时，捕获的内容也会出现在结果数组里，并且和普通片段交替。所以索引为奇数的就是匹配项。

实测输出：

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

**这里有一个我没做完的部分，值得写出来**：高亮的分词器是**独立实现**的，它没有复用 `tokenize`。它按标点切开查询，然后做子串匹配。

这意味着一个不一致：检索时「桌面浏览器」被展开成整串 + 二元组，命中靠的是二元组；高亮时「桌面浏览器」被切成一个词，所以在正文里它会高亮 `桌面浏览器` 这五个连着的字——但如果正文里写的是「桌面端浏览器」，高亮就匹配不上，尽管检索是命中的。

**结果是：一个结果可能被检索命中，但高亮不出来。** 这不是 bug（列表照样显示，只是没有黄色背景），但它是一个真实的体验裂缝。

正确的做法是让高亮也用二元组去匹配，代价是「桌面浏览器」这样的查询会把「桌面」和「浏览」都高亮成两段，视觉上更碎。我暂时选择了「高亮更保守」，代价是偶尔没有高亮。这个取舍我写在这里，而不是假装它是完美的。

## 无 JS：把正文从 JavaScript 里救出来

这一节是整个项目里最容易被误解的部分。

Astro 的岛屿模型有一个隐藏的诱惑：既然 Vue 组件能写页面，为什么不干脆全都用 Vue 写？答案在「JS 加载失败」这个场景里。

所以这个项目的页面实现全部在 `src/views/`，是 `.astro` 组件，输出静态 HTML。只有四个岛屿：

```
src/layouts/BaseLayout.astro:102:      client:only="vue"
```

四个岛屿的清单（从构建产物里读出来的）：

```
/_astro/ThemeToggle.rtf7hqSu.js
/_astro/MobileNavigation.n8cH2-PC.js
/_astro/CommandPalette.DCWosUJ4.js
/_astro/ProjectFilters.C2EuU_wH.js
```

注意它们的共同点：**没有一个是渲染正文的**。主题切换在没有 JS 时退化成浅色（默认值），移动端菜单导航退化成一个普通链接列表，命令面板消失但 `/search` 页面还在，项目筛选消失但全部项目照样列出。

为了让「没有 JS」不变成一个空页面，还有两个细节。

**第一个：首屏主题脚本是内联的，而且是同步的。**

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

`classList.add('js')` 这一行是渐显动效的开关：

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

**没有 `js` class 的时候，`[data-reveal]` 元素是完全可见的。** 有 `js` class 的时候，它们先被藏起来，然后由 `IntersectionObserver` 加 `is-visible`。

这个顺序反过来就是灾难：如果默认 `opacity: 0`，然后靠 JS 显示，那么 JS 失败的时候整页都是空的。**默认可见、JS 增强**，是唯一安全的写法。

同时也照顾了 `prefers-reduced-motion`：

```ts
if (reduce || !('IntersectionObserver' in window)) {
  items.forEach((item) => item.classList.add('is-visible'));
  return;
}
```

**第二个：`localStorage` 用 `try/catch` 包着。** 这在 Safari 无痕模式、以及某些企业策略下会直接抛异常。不包的话，整个内联脚本会在第一行之后挂掉，然后 `classList.add('js')` 也没了，`data-theme` 也没了。

顺序上也有一点讲究：`classList.add('js')` 放在 `try` **外面**。因为它不会失败，而且它是所有动效的前提——如果它跟着 `localStorage` 的异常一起被跳过，页面会「没有动效但也没有内容」吗？不会，因为默认是可见的。但它会失去渐显，这不是问题。**关键是这一行必须在 `try` 之前，让「有没有 JS」和「能不能读 localStorage」这两件事解耦。**

## 实测：六个路由，两套浏览器配置

理论说完，测一遍。用本机 Chrome、关闭/开启 JavaScript、起一个静态服务器喂 `dist/`，读每个路由的正文长度和链接数。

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

最重要的三列在两种配置下**完全相同**：`text` 长度、`links` 数量、`h` 标题文本。

- 首页：2,128 字符、73 个链接，开 JS 和关 JS 一模一样。
- `/projects`：4,507 字符、63 个链接，一模一样。
- 英文 `/en/projects`：6,500 字符、63 个链接，一模一样。

**唯一有差异的是 `/search`：203 字符对 174 字符。** 这次差异就是「搜索框本身」——JS 关闭时搜索输入框不可用，但它周围的说明文字还在，而且页面明确写了「无 JS 时搜索不可用」。这是设计过的降级，不是一个漏洞。

再补一组构建产物的数据：

```
# dist payload
files=140 html=80 js=11 css=12
html total=3714171 B, js total=122815 B, css total=115484 B
all files=4922083 B

# sitemap: 76 URLs
  zh=38 en=38
```

80 个 HTML（76 个可索引路由 + 2 个 `404` 页 + 2 个搜索页），11 个 JS chunk 共 122,815 字节，12 个 CSS 共 115,484 字节，总计 4.9 MB（绝大部分是项目封面图）。

一个值得写出来的负面数据：**80 个 HTML 里，0 个完全没有 `<script src>`。**

```
0 / 80 html files have no external <script src>
```

也就是说，没有一个页面是「真正零 JS」的。每页都挂 3 个岛屿（主题切换、移动端菜单、命令面板），至少加载那个 2,479 字节的 `page.js`。`/search` 是 4 个（多一个搜索结果的渲染组件）。**这不是疏忽，是布局决定的**——主题切换和命令面板挂在全局布局里，所以每一页都有它们。

要真正做到「零 JS 页面」，得把主题切换的成本从布局里拿掉（比如默认只跟随系统主题、不做持久化）。我选择了保留主题切换，因此接受了「每页至少 2.5 KB + 三个岛屿」这个底线。

## 水合的真实代价：110 KB 换到了什么

上一节证明了内容不依赖 JS。但 HTML 里那些 islands 仍然会**下载并执行** JavaScript。这就产生一个必须测量的成本。

首页在浏览器里实际发出的请求，按类型分：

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

九个脚本，113,345 字节，其中 **71,839 字节是 Vue 的 runtime-core**。剩下的是 runtime-dom 9,438、search 18,742（MiniSearch）、命令面板 5,144、主题 1,931、移动端菜单 2,628、page 2,479。

这条账值得仔细看：**为了三个岛屿，付了一整个 Vue 运行时**。

然后测「水合到底花了多少时间」。这里有一个测量陷阱：`first-contentful-paint` 在 JS 关闭时经常取不到值（没有脚本去调度观察者），所以拿 FCP 做对比会得到一个反直觉的结论。改用 `DOMContentLoaded` 这个确定性事件，每档跑 7 次取中位数：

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

三行可比的数据：

**本地网络**：`DOMContentLoaded` 从 20 ms 变成 351 ms，也就是水合让「DOM 就绪」晚了 331 ms。这是纯 CPU 成本（下载是本地零延迟），主要是 Vue 运行时初始化加三个岛屿挂载。

**Fast 3G**：`load` 事件从 2,632 ms 变成 3,202 ms，晚了 570 ms。这次是网络成本占主导——110.7 KB 的 JS 在 1.6 Mbps 下大约 550 ms。

**Fast 3G 上的 DCL 反而变早了**（1358 → 1119 ms）。这不是测量错误，是一个真实的机制：`DOMContentLoaded` 要等 HTML 解析完，而解析器碰到 `<script>` 会停下来等脚本。JS 关闭时没有这些阻塞，但浏览器对纯 HTML 的首帧调度更慢（没有脚本触发渲染时机）。所以这个数字**不能**用来证明「加 JS 更快」，它只说明 DCL 不是衡量水合成本的好指标。

结论是诚实的：**这三个岛屿的代价是本地约 330 ms 的 CPU 时间，或者慢网约 570 ms 的加载延迟**。成本不小。

值不值？取决于你怎么看。如果这个门户是「一篇文章」，不值得。如果它是「一个有 30 个可筛选项目、需要一个命令面板、需要记住主题偏好」的产品，那就值得——但这笔账必须明确地付，而不是「反正都写 Vue 更方便」。

顺带说一个真实的优化空间，我写在这里而不是假装已经做了：首页那 9 个脚本里，命令面板（5,144 字节）和它带进来的 `search.js`（18,742 字节，MiniSearch）共 23,886 字节，全部只在用户按 `⌘K` 之后才需要。`client:only` 只是跳过服务端渲染，**没有跳过下载**——它仍然在页面加载时就请求这些 chunk。真正该做的是 `client:visible` 或者用交互触发加载。这个改动还没做，所以现在的首屏为一个可能永远不会被打开的对话框付了 23.9 KB。

顺便说清楚一个绕不开的成本：只要有**一个**岛屿，Vue 运行时（`runtime-core` 71,839 + `runtime-dom` 9,438 = 81,277 字节）就必然进场，而且它被所有岛屿共享。所以「推迟命令面板」省下的是 23.9 KB 的组件代码，省不下那 81 KB 的运行时。要彻底去掉它，只能不用 Vue 写岛屿——用原生 JS 手写主题切换和移动端菜单，大概是 60 行代码的事。这是一个我认为值得做、但还没做的决定。

## 双语：一份实现，两套路由

中英双语最容易做成两套代码，然后开始漂移。

这个项目的做法是：**页面实现只写一份**，`src/pages/` 和 `src/pages/en/` 只是传 `lang` 的路由包装。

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

`localizePath('/projects', 'en')` → `/en/projects`。`stripLangPrefix('/en/projects')` → `/projects`。两个函数互为逆运算，所以语言切换就是 `localizePath(stripLangPrefix(path), target)`。

`normalizePath` 处理两个边界：没有前导 `/` 的路径补上；末尾多余斜杠去掉（但保留根路径的 `/`）。**末尾斜杠在静态站上是个真问题**——`/projects` 和 `/projects/` 会命中同一个文件，但 canonical 和 sitemap 必须统一成一种写法，否则搜索引擎会认为是两个页面。

文案分三层：

1. `src/i18n/ui.ts`：界面文案，`zh` 和 `en` 必须键对键齐全。单元测试遍历 `en`，**任何一个空值都会失败**。
2. `src/i18n/content.ts`：项目与工具的内容覆盖层，按内容文件名索引，缺失时回退到 JSON 原值。
3. 内容 JSON：真实资料，不因为语言复制两份。

第 2 层的「缺失时回退」是这个设计的关键：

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

中文可以只覆盖需要调整的字段（比如某个项目的英文名和中文名一样），英文必须全覆盖——这个不对称由测试保证，不是由文档保证。

`??` 而不是 `||` 也有讲究：`||` 会把空字符串当成缺失，然后回退到 JSON 原值。对于「这里就是要显示空」的情况，`||` 是错的。

还有一个中文排版细节：

```css
:lang(zh) em,
:lang(zh) .serif,
:lang(zh) .eyebrow {
  font-style: normal;
}
```

**中文没有真正的斜体。** 浏览器遇到 `font-style: italic` 时会合成一个「倾斜」的字形，效果很差（尤其是思源宋体这类字体）。所以中文下强制直立，斜体衬线只用于拉丁文。

日期也是：

```ts
export function formatDate(value, lang, options) {
  return new Intl.DateTimeFormat(dateLocale[lang], {
    timeZone: 'UTC',
    ...options,
  }).format(new Date(value));
}
```

`timeZone: 'UTC'` 是必须的。不加的话，同一篇文章在中国的构建机上显示「12 月 8 日」，在 CI 的 UTC 机器上可能显示「12 月 7 日」。**宵夜的提交会让日期不一致，而这个 bug 只在特定时间出现。**

## 82 个文档：构建期索引的形状

搜索索引是构建期生成的：

```
src/pages/search-index.json.ts
src/pages/en/search-index.json.ts
```

两个文件，因为索引也分语言。构建时读同一份内容，按语言组装：

```
{"page":8,"project":30,"tool":5,"activity":39}
```

8 个固定页面、30 个项目、5 个工具、39 条动态。总共 82 个文档，30,367 字节。

动态只取最近 40 条：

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

`.slice(0, 40)` 是一个实际的决定。动态是无界的（每次推送都产生一条），如果不截断，索引会随着时间无限增长，而用户搜索「2024 年的某次更新」的需求基本不存在。40 条大约覆盖最近几个月的活动。

`description: item.summary ?? pages.activityFallback` 这个兜底也值得注意：动态的 `summary` 是可选的，缺失时用一个固定的回退文案，而不是空字符串。**空字符串会让这个文档在搜索里几乎不可见（没有可检索的描述），而这恰恰是「有内容但没摘要」的条目。**

## CSP 与 `_headers`：静态站也不是零攻击面

静态站容易被当成「没有攻击面」。这句话只在「没有用户输入」的前提下成立，而这个项目有三个地方接收外部数据：GitHub API、博客 feed、状态探测。

`public/_headers` 是 Cloudflare Pages 的头部配置：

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

逐条说清楚为什么这么写：

**`default-src 'self'`** —— 默认只允许同源。任何没被单独列出的资源类型都被这一条兜住。

**`script-src 'self' 'unsafe-inline'`** —— 这里的 `'unsafe-inline'` 是**首屏主题脚本**需要的。那个脚本必须内联且同步，否则主题会在首帧之后才生效（闪白）。

这是一个真实的妥协，值得写清楚：`'unsafe-inline'` 意味着内联脚本的 XSS 防护弱了。缓解手段是 `script-src` 里没有 `'unsafe-eval'`，也没有任何外部域。而且这个站**没有用户生成内容**——所有 HTML 都是构建期生成的，不存在「把用户输入拼进 HTML」的路径。

如果将来要加评论，这一行必须换成 nonce 或者 hash。

**`connect-src 'self'`** —— 运行时不能向任何第三方发请求。这一条直接对应规则一：快照在构建期同步，运行时不 fetch。**CSP 在这里不是装饰，它是规则一的强制实现。**

**`object-src 'none'`** —— 禁掉 `<object>`、`<embed>`。Flash 时代的老攻击面，现在基本是免费的加固。

**`base-uri 'self'`** —— 阻止 `<base>` 标签劫持相对路径。没有这一条，一个注入的 `<base href="https://evil.tld">` 能把页面上所有相对 URL 重定向到外部。

**`frame-ancestors 'none'`** —— 禁止被 iframe 嵌套，防点击劫持。这条和 `X-Frame-Options: DENY` 是重复的（后者是给老浏览器），但两个都写是常规做法。

**`form-action 'self'`** —— 表单只能提交到同源。这个站没有表单，但写了不吃亏。

**`upgrade-insecure-requests`** —— 把所有 http 子资源请求升级成 https。

**`/_astro/*` 缓存一年且 immutable** —— Astro 的产物文件名带内容哈希，所以「永不过期」是安全的。改一个字节，文件名就变。

**`/images/*` 缓存 30 天** —— 项目封面图是手放的，没有内容哈希。30 天是一个折中：短到换了图能更新，长到不至于每次访问都重新下载。

## 上线 Checklist

如果你要照着做一个，这是我实际用过的那份清单。

**构建期**

- [ ] `output: 'static'`，确认构建过程里没有任何 `fetch`（用 `grep -r "fetch(" src/ scripts/` 检查，注意区分构建脚本和同步脚本）
- [ ] 所有外部数据都在 `src/data/*.json`，带 `schemaVersion` 字段
- [ ] 快照同步脚本能在 CI 里跑，失败时不写坏数据（保留上一份 + 标记状态）
- [ ] `npm run check`（`astro check`）通过——类型和模板
- [ ] `npm run lint` 通过
- [ ] `npm test`（Vitest）通过，特别是「英文文案没有空值」「每个项目有双语覆盖层」这两条
- [ ] `npm run build` 之后 `dist/search-index.json` 存在且条目数对得上

**内容诚实性**

- [ ] 可选字段确实是可选的：缺 `logo` 时页面不崩、不退化成框架图标
- [ ] 空集合显示空状态，不填充假数据
- [ ] 数值字段用 `number | null`，不用 `number` 加默认 0
- [ ] 「观测」和「SLA」在文案上分开
- [ ] 所有外链是真的能打开的（`downloadUrl` 尤其容易放一个没上线的地址）

**无 JS 可用性**

- [ ] 禁用 JavaScript 后，每个核心路由都能看到正文（用浏览器 DevTools 的 Disable JavaScript 手测）
- [ ] `[data-reveal]` 的默认状态是可见的，只有加了 `js` class 才隐藏
- [ ] `localStorage` 的读取在 `try/catch` 里
- [ ] 首屏主题脚本在 `<head>` 里且同步（避免闪白）
- [ ] 命令面板不可用时，`/search` 页面仍然可访问
- [ ] `<noscript>` 里说明了哪些功能不可用

**SEO**

- [ ] `sitemap.xml` 只列真的返回 200 的地址
- [ ] canonical 和 sitemap 用同一种斜杠形式
- [ ] `hreflang` 三组齐全（`zh-CN`、`en`、`x-default`）
- [ ] `og:locale` 和 `og:locale:alternate`
- [ ] 每页一个 `h1`，层级不乱跳
- [ ] JSON-LD 的 `url` 和 canonical 一致

**安全**

- [ ] `_headers` 里 CSP 的 `default-src` 是 `'self'`
- [ ] `connect-src` 是 `'self'`（这一条验证了「运行时不请求外部」）
- [ ] 没有 `'unsafe-eval'`
- [ ] 同步脚本里所有外部 URL 都经过 hostname 白名单校验
- [ ] 重定向手动处理，且校验目标 origin
- [ ] 密钥只在 CI Secrets 里，不在源码、快照、前端环境变量里

**部署**

- [ ] Cloudflare Pages 项目配置成 Direct Upload，生产分支明确
- [ ] CI 里 `verify` 和 `deploy` 分离，PR 只测试不部署
- [ ] `dist` 在 job 之间传递，不重复构建
- [ ] 首次上线后手测：canonical、sitemap、OG 图、`_headers`、全部项目详情页

## 高频 FAQ

**Q：为什么不用 Nuxt 或者 Next？**

因为这个站没有一个页面需要服务端渲染的动态数据。Astro 的默认行为是「输出 HTML，不输出 JS」，正好匹配需求。用 Next 的话，我得主动关掉很多东西才能达到同样的产物。反过来说，如果这个站有登录、有实时数据、有用户生成内容，我会选一个本来就是动态的框架，而不是在静态站上硬加。

**Q：为什么不直接在前端请求 GitHub API？**

三个原因。第一，GitHub API 有速率限制（匿名 60 次/小时），每个访客都请求一次会立刻打满。第二，那样构建产物就不再是「同样的输入同样的输出」，每次构建的 HTML 都不一样。第三，`connect-src 'self'` 会直接挡住它——这是设计的一部分。

**Q：30 KB 的搜索索引，为什么不放到一个更大的 CDN 上去做全文搜索？**

因为 30 KB、82 个文档。引入一个外部搜索服务意味着：一个额外的依赖、一个额外的故障点、一条额外的隐私边界（用户的查询会离开浏览器）。**在这个规模上，客户端搜索的正确性远高于云搜索。**

如果文档数到了几千，我会重新算这笔账——到那时候 30 KB 会变成几 MB，客户端构建索引的时间也会从 12 ms 变成几百 ms。

**Q：二元组索引会让「桌面浏览器」搜到不相关的东西吗？**

会，但程度比想象的小。实测每条查询平均 1.83 条非预期结果，而且总结果数平均只有 3.2 条。真正的问题是反过来的：整词索引会让「浏览器」搜不到「桌面浏览器」，那才是灾难。

**Q：`'unsafe-inline'` 不是不安全吗？**

是，它降低了内联脚本的防护。但这个站的 HTML 全部是构建期生成的，没有用户输入进入 HTML 的路径，所以实际风险很低。它是为首屏主题脚本付的代价。如果要加评论或者任何用户生成内容，这一行必须立刻换成 nonce。

**Q：为什么状态页不显示一个「总可用率」？**

因为一个数字必须有明确的窗口和口径。7 天窗口、至少 5 天跨度、`degraded` 计入可用——这三个条件缺一个，数字就会误导。当前 6 个服务都只有 1 条样本，所以正确的显示就是「数据收集中」。**好看的数字和有用的数字经常不是同一个。**

**Q：`as const satisfies` 相比直接写类型有什么好处？**

`as const` 保留字面量类型（`'blog'` 而不是 `string`），`satisfies` 保证形状正确但不拓宽类型。两者结合，既能从数组里精确推导 `ALLOWED_ORIGINS`，又能在漏字段时编译失败。只用 `as const` 会在数组元素少一个字段时沉默，只用 `satisfies` 会把 `id` 拓宽成 `string`。

## 写在最后

这个项目让我改变了一个看法。

以前我觉得「静态站」是一个部署选项：没有后端，所以便宜、快、不用维护。现在我觉得它是一种**架构约束**，而且这个约束非常有价值，因为它强迫你把每个问题问清楚：这个数据从哪来？它会不会变？变了之后旧数据怎么办？没有它的时候页面该显示什么？

这三个问题在动态站里很容易被「反正查一下数据库就有了」掩盖过去。而在静态站里，你必须回答它们，而且答案会变成代码。

三条规则其实就是这三个问题的答案：

- **构建不访问外网** → 数据在构建前就准备好，所以变化是显式的、可审阅的。
- **没有来源就隐藏** → 「不知道」是一种合法状态，不应该被渲染成「零」。
- **正文不依赖 JS** → 内容比交互重要，交互是增强。

三组数字是这三条规则的证据：1,215,354 字节到 0、3/12 到 11/12、六个路由在 JS 关闭时字符数不变。

而三处不完美我也没有藏起来：整串 token 是冗余的（13% 的体积换高亮）、高亮和检索的分词器不一致（会漏高亮）、首屏加载了四个本该推迟的岛屿。**一份诚实的工程记录，应该同时包含做对了什么和哪里还没做完。**

如果重做一次，我会先改这三件事：把命令面板和筛选改成 `client:visible`，让首页少四个脚本；把高亮改成复用 `tokenize`，接受更碎的高亮换来一致性；给状态快照加一个更长的窗口（30 天），这样可用率能更早地变成一个有意义的数字。

至于第 30 个项目什么时候变成第 31 个——那只需要新建一个 JSON 文件，剩下的都由 schema 和脚本接管。这大概就是这个项目最想要的效果：**加一个东西的成本，不应该等于改一次代码。**
