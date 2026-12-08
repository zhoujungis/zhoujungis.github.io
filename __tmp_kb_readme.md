<div align="center">

# 書閣 ShuGe · 智能知识库引擎

> 一个构建在 **Cloudflare 全家桶** 之上的现代化 AI 知识库（RAG）系统 —— 上传文档、自动解析分块、向量化索引、混合检索、流式问答，全部托管在全球边缘网络。

![version](https://img.shields.io/badge/version-2.0.0-8b5cf6?style=flat-square&logo=semver)
![platform](https://img.shields.io/badge/platform-Cloudflare%20Pages-f6821f?style=flat-square&logo=cloudflare)
![runtime](https://img.shields.io/badge/runtime-Pages%20Functions%20%26%20D1-000000?style=flat-square&logo=wrangler)
![frontend](https://img.shields.io/badge/frontend-React%2018%20%2B%20Vite%206-61dafb?style=flat-square&logo=react)
![backend](https://img.shields.io/badge/backend-Hono-ff9800?style=flat-square&logo=hono)
![ai](https://img.shields.io/badge/AI-OpenAI%20兼容%20%7C%20本地回退-8b5cf6?style=flat-square&logo=openai)
![license](https://img.shields.io/badge/license-MIT-green?style=flat-square)

</div>

---

## 📖 目录

- [📌 项目简介](#-项目简介)
- [✨ 功能特性](#-功能特性)
- [🏗️ 技术架构](#️-技术架构)
- [🧱 核心技术](#-核心技术)
- [🚀 快速开始](#-快速开始)
- [🖥️ 界面预览](#️-界面预览)
- [📁 项目结构](#-项目结构)
- [🔌 API 总览](#-api-总览)
- [☁️ 部署到 Cloudflare](#️-部署到-cloudflare)
- [🔒 安全设计](#-安全设计)
- [❓ 常见问题](#-常见问题)
- [🗺️ 路线图](#️-路线图)

---

## 📌 项目简介

**書閣 ShuGe** 是一款面向个人与团队的中文 AI 知识库系统。它把「资料管理」与「AI 问答」打通成一条完整流水线：

把 PDF、Word、PPT、Excel、Markdown、网页链接甚至 GitHub 仓库扔进知识库，系统自动完成 **解析 → 清洗 → 结构检测 → 智能分块 → 向量化 → 关键词索引**，之后你就可以用自然语言向自己的知识库提问，AI 会带着**精确到页码的引用**回答你。

整个系统 100% 运行在 Cloudflare 的边缘网络上，**零服务器**、零运维，天然全球加速。

```text
  上传资料                    自动加工                         智能问答
┌──────────────┐   ┌──────────────────────────┐   ┌──────────────────────┐
│ PDF / Word   │   │  解析 → 清洗 → 分块       │   │  混合检索(向量+BM25)  │
│ PPT / Excel  │──▶│  → Embedding → 索引       │──▶│  → Rerank → 引用回答  │
│ 网页 / 仓库  │   │  异步队列 · 失败自动重试   │   │  流式输出 · 标注来源   │
└──────────────┘   └──────────────────────────┘   └──────────────────────┘
```

### 适用场景

| 场景 | 用法 |
|---|---|
| 📚 个人知识管理 | 读书笔记、技术文档、资料收藏，随问随答 |
| 👥 团队协作知识库 | 共享知识库 + 成员权限（查看 / 编辑 / 管理） |
| 📄 企业资料问答 | 把制度、SOP、产品手册喂给 AI，秒查答案 |
| 🧑💻 开发者利器 | 把 GitHub 仓库 README 直接导入，问项目问题 |
| 🎓 研究辅助 | 论文、史料、行业报告，带页码引用地检索 |

---

## ✨ 功能特性

### 🗂️ 知识库管理

- 创建**多个知识库**，支持图标、主题色、描述与标签
- 成员协作：`owner`（所有者）/ `editor`（编辑）/ `viewer`（查看者）三级角色
- 通过邮箱邀请成员加入知识库，权限即时生效

### 📄 多格式文档解析

内置纯 JS 解析器（无 Node 依赖，可在 Pages Functions 原生运行），单文件上限 **50MB**：

| 格式 | 支持 | 说明 |
|---|---|---|
| PDF | ✅ | 逐页抽取文本，保留页码信息 |
| DOCX / DOC | ✅ / ⚠️ | Word 文档；旧版 .doc 需另存为 .docx |
| PPTX / XLSX | ✅ | 按幻灯片 / 工作表组织内容 |
| CSV / TXT / MD | ✅ | 文本类，自动识别 UTF-8 / GB18030 |
| HTML / JSON / XML | ✅ | 自动剥离标签与脚本 |
| EPUB | ✅ | 电子书逐章解析 |
| 图片 | ⚠️ | 当前版本暂未启用 OCR |
| 网页 URL | ✅ | 抓取正文，自动识别标题 |
| YouTube | ✅ | oEmbed 拉取视频元信息 |
| GitHub 仓库 | ✅ | 自动抓取 README + 仓库描述 |
| RSS / 微信公众号 | ✅ | 文章正文解析 |

### 🔍 混合检索（Hybrid Search）

- **向量检索**：Vectorize 语义相似度检索（生产） / D1 本地余弦计算（开发回退）
- **BM25 关键词检索**：基于倒排索引的经典相关性算法，专为中文优化（CJK 单字 + 双字分词）
- **RRF 融合**：两种排序结果加权融合，兼顾语义与字面
- **Rerank 重排**：向量分 × 0.55 + 关键词覆盖 × 0.38 + 结构匹配（标题/章节），最终精排
- **范围限定**：可按知识库、单文档限定检索范围

### 💬 AI 对话（三种模式）

| 模式 | 说明 |
|---|---|
| `rag` 知识库模式 | 只基于检索到的资料回答，带 `[n]` 引用标注 |
| `plain` 普通模式 | 不使用知识库的通用对话 |
| `hybrid` 混合模式 | 检索 + 模型兜底 |

- **SSE 流式输出**，逐字渲染，回答过程中实时展示「正在检索 → 正在生成」
- 回答自动附带**引用来源**（文档名 / 章节 / 页码 / 相似度分），可跳转查看
- 支持**重新生成**回答，可置顶对话、调整温度、自定义系统提示词
- **单文档追问**：进入文档详情页直接针对该文档提问

### 🤖 AI 策略（Pages 版）

```text
已配置外部模型（OpenAI/DeepSeek/Gemini…）  ──▶ 走兼容接口，流式生成
未配置外部模型                           ──▶ 哈希向量 + 抽取式流式回答（全链路可跑）
```

- 管理后台可视化配置模型：名称、供应商、Base URL、API Key（**AES-GCM 加密存储**）、温度、max_tokens、top_k、分块大小与重叠、**单价**（用于成本核算）
- 内置模型**连通性测试**（一键 ping）

### 🛡️ 安全与防护

- 密码 **PBKDF2-SHA256（120k 迭代）** 加盐哈希，绝不存明文
- JWT（HS256）Access Token（2h）+ 轮换式 Refresh Token（30d），会话可撤销
- **提示词注入检测**：检测到「忽略指令 / 输出密钥」等恶意特征时，自动启用防护并提醒用户，注入内容在回答中被隔离
- **限流**：登录/注册接口 20 次/分钟，上传 20 次/分钟
- API Key 体系（`sg_` 前缀，仅展示一次）、完整**审计日志**（登录、上传、删除等全记录）

### 📊 管理后台

- **总览**：用户/知识库/文档/向量/存储量/今日 AI 调用与成本，14 天趋势图
- **用户管理**：搜索、禁用/启用、角色调整
- **知识库 / 文档 / 任务**：全局视角，失败任务一键重试
- **AI 用量**：按日、按模型、按用户的 Token 与费用统计
- **模型管理**：增删改查 + 连接测试 + 加密 API Key
- **Prompt 管理**：全部提示词模板化、**版本化**（可追溯每次修改），禁止硬编码
- **审计日志 / 检索日志**：全平台操作可追溯

### 🧩 其他

- 完整的用户体系：注册（首次初始化需携带 `BOOTSTRAP_TOKEN` 才授予管理员）、邮箱验证、忘记密码、修改密码（强制全端下线）、个人资料与头像
- 模拟邮箱收件箱：验证码邮件直接内置展示，演示零配置
- 一键**演示数据初始化**：预置三国 / 编程 / 游戏开发 / 私人资料四个知识库 + 演示账号
- 复古「書」主题 UI，衬线字体 + 竖排印章 Logo，全响应式

---

## 🏗️ 技术架构

### 总体架构

```mermaid
flowchart LR
    U[浏览器 React SPA] -->|HTTPS| W[Cloudflare Pages Function<br/>Hono 路由框架]

    subgraph CF[Cloudflare Pages 边缘网络]
        W -->|静态资源| A[Pages<br/>frontend/dist]
        W -->|SQL 读写| D1[(D1 数据库<br/>SQLite)]
        W -->|原始文件| R2[(R2 对象存储)]
        W -->|异步处理| Q[Pages waitUntil<br/>文档流水线]
        W -->|向量检索| V[(Vectorize<br/>shuge-chunks)]
    end

    Q -->|执行| W
    W -->|外部模型| EXT[OpenAI / DeepSeek<br/>等兼容接口]
```

### 请求流转

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant W as Pages Function (Hono)
    participant D as D1
    participant R as R2
    participant V as Vectorize

    B->>W: POST /api/docs/upload (multipart)
    W->>R: 存储原始文件 (kbId/docId.ext)
    W->>D: 写入 documents 记录 (queued)
    W->>Q: waitUntil { documentId }
    Q-->>W: 异步触发 runPipeline
    W->>R: 读取文件 → 解析文本
    W->>W: 清洗 → 结构检测 → smartChunk 分块
    W->>W: 逐块生成本地 Embedding 或调用外部兼容 API
    W->>D: 写入 document_chunks + chunk_keywords
    W->>V: upsert 向量 (批量 100)
    W->>D: documents.status = completed

    B->>W: POST /api/chat/conversations/:id/messages (SSE)
    W->>V: 向量检索 topK×3
    W->>D: BM25 关键词检索
    W->>W: RRF 融合 → Rerank → 注入检测
    W->>A: 组装 Prompt（含引用上下文）流式生成
    W-->>B: SSE: status → sources → delta → done
```

### 文档处理流水线

```mermaid
flowchart TD
    A[上传 / URL 导入] --> B{来源}
    B -->|file| C[R2 读取原始文件]
    B -->|url| D[网络抓取<br/>YouTube / GitHub / RSS / 网页]
    C --> E[格式解析<br/>pdf-parse / mammoth / fflate]
    D --> E
    E --> F[文本清洗<br/>去零宽字符 / 压缩空白]
    F --> G[结构检测<br/>Markdown 标题 / 第X章 / 编号小节]
    G --> H[智能分块<br/>贪心合并 + 重叠 60 字]
    H --> I{逐块}
    I -->|1| J[本地哈希 Embedding<br/>1024 维]
    I -->|2| K[关键词抽取<br/>CJK 单双字 + 拉丁词]
    J --> L[写入 D1 chunks<br/>embedding BLOB]
    K --> M[批量写入 chunk_keywords<br/>倒排索引]
    L --> N[Vectorize upsert]
    M --> N
    N --> O[任务完成<br/>progress 100% · 日志落库]
    O -.失败.-> P[Pages waitUntil 记录失败<br/>管理员手动重试]
```

---

## 🧱 核心技术

### 智能分块（`worker/chunker.mjs`）

识别标题层级后按「标题 → 章节 → 段落 → 句子」贪心合并分块，并携带结构元数据：

```mermaid
graph LR
    T[第3章 三分天下] --> C1[3.1 刘备入蜀]
    C1 --> P1[段落 A]
    C1 --> P2[段落 B]
    P1 -->|标题块| K1[chunk: 标题+首段]
    P2 -->|内容块| K2[chunk: 贪心合并 ≤400 字]
    K2 -.->|重叠 60 字| K3[chunk: 续接 + 上块尾部]
```

每个 chunk 记录 `chapter / section / page / paragraph / title_path`，这些元数据最终成为回答引用的「页码定位」来源。

### BM25 公式（`worker/search.mjs`）

D1 上用倒排索引表 `chunk_keywords` 实现 SQLite FTS5 的替代方案，稳定可控：

```
BM25(q, c) = Σ log(1 + (N - n + 0.5) / (n + 0.5)) × f(K1+1) / (f + K1(1 - B + B·len/avgLen))
            K1 = 1.4   B = 0.75   RRF_K = 60
```

### 混合检索融合

```mermaid
flowchart LR
    Q["用户问题"] --> V["向量检索<br/>语义相似度"]
    Q --> B["BM25 检索<br/>字面关键词"]
    V --> R["RRF 融合<br/>1 / (60 + rank)"]
    B --> R
    R --> S["Rerank 精排<br/>向量 0.55 + 覆盖 0.38 + 结构"]
    S --> O["Top-K 结果"]
```

---

## 🚀 快速开始

### 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 22 | Wrangler 4 当前运行时要求 |
| npm | ≥ 9 | |
| Wrangler | ≥ 4（随项目安装） | Cloudflare CLI |
| Cloudflare 账号 | 免费即可 | 本地开发无需账号 |

### 1️⃣ 安装依赖

```bash
# 根目录（Worker）
npm install

# 前端
cd frontend && npm install && cd ..
```

### 2️⃣ 本地开发

```bash
npm run dev
```

这会构建前端并启动 `wrangler pages dev`（脚本会显式覆盖 `ENV=development`）。Pages 静态资源来自 `frontend/dist`，API 由 `functions/api/[[path]].mjs` 转发到 Pages Function；`frontend/public/_redirects` 负责 React Router 深链接回退。

> 无需任何 Cloudflare 账号或云资源即可完整体验：AI 层自动回退到「哈希向量 + 模板化流式回答」，检索链路（混合检索、引用、注入检测）全部真实可用。

### 3️⃣ 初始化演示数据

本地服务启动后，另开终端执行：

```bash
npm run db:seed
```

即调用带 `X-Shuge-Bootstrap` 令牌的 `POST /api/bootstrap/init-demo`，自动创建：

| 项目 | 内容 |
|---|---|
| 管理员 | `admin@shuge.dev` / `admin12345` |
| 演示用户 | `demo@shuge.dev` / `demo12345` |
| 知识库 ×4 | ⚔️ 三国研究 · 🧑💻 编程笔记 · 🎮 游戏开发 · 🔒 私人资料 |
| 文档 ×4 | 三国时代全史 · 武帝纪节选 · 前端工程化实践 · 独立游戏设计札记 |
| 模型 ×3 | Llama 3.1 8B（默认）· BGE-M3 嵌入 · GPT-5.x（示例未启用） |

文档写入 R2 并通过 `waitUntil` 异步处理，完成解析 → 分块 → 向量化。

### 4️⃣ 打开浏览器

访问 <http://localhost:8788>，用 `demo@shuge.dev` 登录，即可：

- 📖 浏览「三国研究」知识库，查看已完成的文档与 Chunks
- 💬 打开 AI 对话，选择该知识库提问，例如：
  > *官渡之战曹操取胜的关键策略是什么？*

- 🔍 体验带引用、带页码的流式回答

---

## 🖥️ 界面预览

> 以下结构图对应系统各页面的组织方式：

```mermaid
flowchart TD
    L[登录 / 注册] --> D[仪表盘 Dashboard]
    D --> K[知识库列表]
    K --> KD[知识库详情]
    KD --> KDD[文档列表]
    KD --> KDS[知识库内检索]
    KD --> KDC[知识库内对话]
    KD --> KDM[成员管理]
    KD --> KDT[知识库设置]
    D --> C[AI 对话中心]
    D --> DOC[文档中心]
    DOC --> DD[文档详情<br/>预览 / Chunks / 任务日志]
    D --> P[个人资料]
    D --> S[偏好设置]
    D --> A[管理后台]
    A --> AO[总览 Overview]
    A --> AU[用户管理]
    A --> AK[知识库]
    A --> AD[文档]
    A --> AT[任务队列]
    A --> AIU[AI 用量]
    A --> AL[审计日志]
    A --> AM[模型管理]
    A --> AP[Prompt 管理]
```

| 区域 | 页面 | 说明 |
|---|---|---|
| Workspace | 仪表盘 | 全局统计、最近文档、快捷入口 |
| Workspace | 知识库 | 卡片式知识库列表 + 新建 |
| Workspace | AI 对话 | 多会话、三模式、流式引用 |
| Workspace | 文档中心 | 全部文档 + 上传 / URL 导入 |
| Admin | 管理后台 | 9 个管理页签，含 14 天趋势图 |

---

## 📁 项目结构

```text
ai_db/
├── package.json            # Pages Functions 依赖与脚本
├── functions/api/          # Pages Functions API catch-all
├── wrangler.toml           # Cloudflare Pages 配置：D1 / R2 / Vectorize
├── migrations/
│   └── 0001_init.sql       # D1 全量 Schema（21 张表 + 索引）
├── worker/                 # 后端业务模块（Pages Function 使用，纯 ESM）
│   ├── index.mjs           # Hono API 入口与鉴权守卫
│   ├── auth.mjs            # 用户系统：注册/登录/JWT/刷新/验证码/API Keys
│   ├── db.mjs              # D1 异步数据访问层（wrap / withTx）
│   ├── util.mjs            # WebCrypto 工具：JWT、PBKDF2、AES-GCM、限流、审计
│   ├── parsers.mjs         # 多格式解析器：PDF/DOCX/PPTX/XLSX/EPUB/URL/YouTube/GitHub/RSS
│   ├── chunker.mjs         # 智能分块：标题层级识别 + 贪心合并 + 重叠
│   ├── pipeline.mjs        # 文档处理流水线（Pages waitUntil）
│   ├── search.mjs          # 混合检索：Vectorize × BM25 → RRF → Rerank
│   ├── ai.mjs              # AI 层：OpenAI-compatible / 本地回退
│   ├── prompts.mjs         # Prompt 模板 + 版本管理（7 个内置模板）
│   ├── seed.mjs            # 演示数据初始化（三国/编程/游戏知识库）
│   └── routes/
│       ├── kb.mjs          # 知识库 CRUD + 成员权限
│       ├── docs.mjs        # 文档上传/URL导入/列表/摘要/预览/重处理
│       ├── chat.mjs        # 会话 + SSE 流式问答 + 引用落库
│       ├── manage.mjs      # 模型管理 / Prompt 管理 / 搜索 / 前端配置
│       └── admin.mjs       # 管理后台：统计/用户/任务/用量/日志/设置
└── frontend/               # 前端（React 18 + Vite 6 + Tailwind 4）
    ├── index.html
    ├── vite.config.mjs     # /api 代理到 :8787
    └── src/
        ├── main.jsx        # 路由 + 鉴权守卫
        ├── lib/            # api 客户端(带 Token 刷新/SSE)、auth 上下文、Markdown、UI 组件
        ├── components/     # Layout、ChatPanel、DocUploader
        └── pages/          # Dashboard / Knowledge / Chat / Documents / Admin 等 10 个页面
```

### 数据模型（D1 · 21 张表）

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "refresh tokens"
    USERS ||--o{ API_KEYS : ""
    USERS ||--o{ KNOWLEDGE_BASES : "owner"
    KNOWLEDGE_BASES ||--o{ KNOWLEDGE_MEMBERS : "collaboration"
    KNOWLEDGE_BASES ||--o{ DOCUMENTS : "contains"
    DOCUMENTS ||--o{ DOCUMENT_CHUNKS : "split into"
    DOCUMENTS ||--o{ DOCUMENT_TASKS : "pipeline"
    DOCUMENT_TASKS ||--o{ DOCUMENT_TASK_LOGS : "logs"
    DOCUMENT_CHUNKS ||--o{ CHUNK_KEYWORDS : "inverted index"
    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : "version history"
    USERS ||--o{ CONVERSATIONS : "chats"
    CONVERSATIONS ||--o{ MESSAGES : "history"
    MESSAGES ||--o{ MESSAGE_SOURCES : "citations"
    AI_MODELS ||--o{ AI_REQUESTS : "usage"
    AI_REQUESTS ||--o{ AI_USAGE : "daily rollup"
    PROMPTS ||--o{ PROMPT_VERSIONS : "versioning"
    USERS ||--o{ AUDIT_LOGS : "audit trail"
```

---

## 🔌 API 总览

| 分组 | 方法 | 路径 | 说明 |
|---|---|---|---|
| 健康检查 | GET | `/api/health` | 服务状态与版本 |
| 认证 | POST | `/api/auth/register` `/login` `/refresh` `/logout` | 注册 / 登录 / 刷新 / 退出 |
| 认证 | POST | `/api/auth/forgot-password` `/reset-password` | 忘记密码 / 重置 |
| 认证 | POST | `/api/auth/verify-email` `/resend-verify` | 邮箱验证 |
| 认证 | GET | `/api/auth/me` `/mailbox` | 当前用户 / 模拟收件箱 |
| 认证 | GET/POST/DELETE | `/api/auth/api-keys` | API Key 管理 |
| 知识库 | GET/POST | `/api/kb` `/api/kb/:id` | 列表 / 详情 / 创建 / 更新 / 删除 |
| 知识库 | GET/POST/PUT/DELETE | `/api/kb/:id/members` | 成员管理 |
| 文档 | POST | `/api/docs/upload` | multipart 上传（≤50MB） |
| 文档 | POST | `/api/docs/import-url` | URL / YouTube / GitHub / RSS 导入 |
| 文档 | GET | `/api/docs` `/api/docs/:id` | 列表 / 详情 |
| 文档 | GET | `/api/docs/:id/chunks` `/tasks` `/status` | Chunks / 任务日志 / 处理状态 |
| 文档 | POST | `/api/docs/:id/reprocess` `/summary` | 重新处理 / 生成摘要 |
| 文档 | GET | `/api/docs/:id/raw` | 原始文件预览 / 下载 |
| 对话 | GET/POST | `/api/chat/conversations` | 会话列表 / 创建 |
| 对话 | GET/PUT/DELETE | `/api/chat/conversations/:id` | 会话详情 / 更新 / 删除 |
| 对话 | POST | `/api/chat/conversations/:id/messages` | **SSE 流式问答**（含重新生成） |
| 检索 | POST | `/api/manage/search` | 独立混合检索接口 |
| 模型 | GET/POST/PUT/DELETE | `/api/manage/models` | 模型管理 |
| 模型 | POST | `/api/manage/models/:id/test` | 模型连通性测试 |
| Prompt | GET/PUT | `/api/manage/prompts` | Prompt 管理（版本化） |
| 管理 | GET | `/api/admin/dashboard` `/users` `/knowledge` `/documents` | 后台统计与列表 |
| 管理 | GET/POST | `/api/admin/tasks` `/tasks/:id/retry` | 任务队列与重试 |
| 管理 | GET | `/api/admin/ai-usage` `/logs` `/search-logs` | 用量 / 审计 / 检索日志 |
| 管理 | GET/PUT | `/api/admin/settings` | 系统设置 |
| 管理 | POST | `/api/admin/init-demo` | 初始化演示数据 |

> 除 `/api/health` 与 `/api/auth` 公开路由外，其余全部要求 `Authorization: Bearer <JWT>`；`/api/admin/*` 额外要求 `admin` 角色。

---

## ☁️ 部署到 Cloudflare

### 1. 创建资源

```bash
# D1 数据库（创建后把返回的 database_id 填入 wrangler.toml）
wrangler d1 create shuge

# R2 存储桶
wrangler r2 bucket create shuge-files

# Vectorize 向量索引（1024 维 · 余弦相似度）
wrangler vectorize create shuge-chunks --dimensions=1024 --metric=cosine

# Pages 项目由 Cloudflare Dashboard 创建，项目名需与 `wrangler.toml` 一致
```

在 Pages 项目的 Production 环境变量中确认 `ENV=production`；如果前端和 API 使用不同域名，再把前端完整来源（例如 `https://app.example.com`）写入 `ALLOWED_ORIGINS`，多个来源用逗号分隔。同源部署无需额外配置 CORS。

### 2. 配置密钥

```bash
# 生产环境签名/加密密钥（必须设置！）
wrangler pages secret put SHUGE_SECRET --project-name shuge
wrangler pages secret put BOOTSTRAP_TOKEN --project-name shuge
# 首次初始化使用的管理员与演示账号密码（生产环境必须设置）
wrangler pages secret put BOOTSTRAP_ADMIN_PASSWORD --project-name shuge
wrangler pages secret put BOOTSTRAP_DEMO_PASSWORD --project-name shuge
```

本地开发可在 `.dev.vars` 中覆盖：

```text
SHUGE_SECRET=your-local-dev-secret
```

### 3. 构建前端并部署

```bash
npm run build:front    # 构建 React SPA 到 frontend/dist
npm run deploy         # wrangler pages deploy frontend/dist --project-name shuge
```

### 4. 应用数据库迁移

```bash
npm run db:migrate:prod   # 生产 D1 迁移
npm run db:migrate        # 本地开发 D1 迁移
```

### 5. 初始化演示数据（可选）

```bash
curl -X POST https://<your-pages-domain>/api/bootstrap/init-demo -H "X-Shuge-Bootstrap: <BOOTSTRAP_TOKEN>"
```

部署完成后访问你的 Pages 域名即可使用。

### 6. 定期清理（可选）

Pages 不提供本项目内置的定时 Worker；可在外部 CI / cron 中定期执行管理员清理接口：

```bash
SHUGE_API_URL=https://<your-pages-domain> SHUGE_ADMIN_TOKEN=<管理员 JWT 或 sg_ API Key> npm run cron:cleanup
```

---

## 🔒 安全设计

| 维度 | 实现 |
|---|---|
| 密码存储 | PBKDF2-SHA256，120,000 次迭代，随机 16 字节盐 |
| 会话 | Access JWT（2h）+ Refresh 令牌（30d）哈希入库，可撤销轮换 |
| 密钥存储 | 外部模型 API Key 使用 AES-GCM（密钥派生自 SHUGE_SECRET）加密落库 |
| 提示词注入 | 中文/英文注入特征正则库 + 检索结果二次检测 + 上下文隔离标签 |
| 越权防护 | 知识库成员三级角色校验、管理员守卫、资源归属校验 |
| 限流 | D1 原子计数：auth 20/min、api 300/min、upload 20/min |
| 审计 | 登录/注册/上传/删除/用户管理等关键操作全量写审计日志 |
| 前端 Token | localStorage 存取 + 401 自动刷新重放 + 会话过期强制登出 |

> ⚠️ 生产部署**必须**设置 `SHUGE_SECRET`、`BOOTSTRAP_TOKEN`、`BOOTSTRAP_ADMIN_PASSWORD` 与 `BOOTSTRAP_DEMO_PASSWORD`。

---

## ❓ 常见问题

### Q1：本地开发时 AI 回答是模板式的，不是真 AI？

正常现象。未配置外部模型时自动回退到「哈希向量 + 抽取式模板回答」；在管理后台配置 OpenAI/DeepSeek 兼容接口（含 Base URL 与 API Key）后即可使用真实模型。

### Q2：文档一直停在「排队中 / 处理中」？

Pages 版本使用 `waitUntil` 执行文档处理；若任务失败，查看文档详情的「任务日志」页签，并在管理后台 → 任务队列中手动重试。

### Q3：`.doc` 文件传不了？

旧版 Word 格式未实现解析器，请用 Word 另存为 `.docx` 后上传。

### Q4：如何重置演示数据？

先清空 D1 数据库再重新调用 `init-demo`：

```bash
wrangler d1 execute shuge --command "DELETE FROM users"
```

### Q5：向量维度为什么是 1024？

Pages 版本默认使用 1024 维本地哈希向量；如果配置外部 embedding API，必须返回 1024 维向量并与 Vectorize 索引保持一致。

### Q6：如何给团队开通账号？

注册用户即可使用；首次初始化需通过 `BOOTSTRAP_TOKEN` 创建管理员，后续用户默认是普通用户。知识库所有者可在「成员管理」中通过邮箱添加成员并分配 `viewer` / `editor` 角色。

---

## 🗺️ 路线图

- [ ] 图片 OCR（外部 OCR API）
- [ ] 文档增量更新（版本对比 + 差异索引）
- [ ] 知识库公开分享（`visibility = public`）
- [ ] 检索结果分页与筛选
- [ ] 多租户配额与套餐
- [ ] 对话导出（Markdown / PDF）

---

## 📄 许可证

MIT License · 書閣 ShuGe

<p align="center"><sub>以書为阁，以智为藏 —— 把知识还给提问的人。</sub></p>
