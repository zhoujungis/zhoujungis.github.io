# AutoTest — 自动化测试平台

基于 **pytest** 的移动端自动化测试框架，配合 **Vue 3 + Vite** Web 控制台，支持在 Testbed 中选择脚本、远程执行测试、查看实时/历史报告，并在批次结束后发送汇总邮件。

---

## 架构概览

系统分为 **开发机（前端）** 与 **测试服务器（后端）** 两部分：

```
┌─────────────────────────┐         ┌──────────────────────────────┐
│  开发机 (Vite :5173)     │  proxy  │  测试服务器 (Node :3000)      │
│  ─────────────────────  │ ──────► │  ──────────────────────────  │
│  · 扫描本地 tests/ 脚本   │         │  · 执行 pytest (SSE 流式输出)  │
│  · Testbed / 配置 / 报告 UI│         │  · 读写 reports/              │
│                         │         │  · PostgreSQL 配置存储         │
│                         │         │  · Pretest 环境检查            │
└─────────────────────────┘         └──────────────────────────────┘
         │                                        │
         │  tests/debug|release/*.py              │  Python + Appium + adb
         └────────────────────────────────────────┘
```

| 能力 | 运行位置 | 说明 |
|------|----------|------|
| 脚本列表 `/api/scripts` | **本机** | 读取 `tests/debug` 或 `tests/release` |
| 执行测试 `/run-tests-stream` | **测试服务器** | 按脚本逐个启动 pytest，SSE 推送 stdout/stderr |
| 报告 `/api/reports`、`/api/report/:id` | **测试服务器** | 报告目录 `reports/YYYYMMDD-NNNNNN/` |
| 配置 `/api/config` | **测试服务器** | PostgreSQL 存储设备/手机/测试配置 |
| Pretest `/api/pretest` | **测试服务器** | 检查 DB、Appium、Python 依赖 |

前端通过环境变量 **`AUTOTEST_REMOTE_SERVER`** 代理到测试服务器（见下文「环境变量」）。

---

## 环境变量

### 前端（Vite 开发机）

在 `pytest-vue/` 下复制 `.env.example` 为 `.env`：

```bash
cd pytest-vue
copy .env.example .env
```

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `AUTOTEST_REMOTE_SERVER` | 测试服务器地址（`node server.js` 所在机器） | `http://127.0.0.1:3000` |

示例：

```env
AUTOTEST_REMOTE_SERVER=http://192.168.2.157:3000
```

修改后重启 `npm run dev`。也可在启动前临时设置：

```bash
# PowerShell
$env:AUTOTEST_REMOTE_SERVER="http://192.168.2.157:3000"; npm run dev
```

### 测试服务器（pytest / Node）

| 变量 | 说明 |
|------|------|
| `AUTOTEST_PYTHON` | Python 解释器全路径（优先于 `configs/python_path.txt`） |
| `AUTOTEST_DEFER_SESSION_MAIL` | 设为 `1` 时 pytest 进程内不发邮件（server 批量跑时自动设置） |
| `APPIUM_SKIP_START` | 设为 `1` 时跳过自动启动 Appium |

Python 路径还可写在 `configs/python_path.txt`（见 `configs/python_path.txt.example`）。

---

## PostgreSQL 初始化

`server.js` 默认连接：

| 项 | 默认值 |
|----|--------|
| host | `localhost` |
| port | `5432` |
| database | `AutoTestConfig` |
| user | `postgres` |
| password | `admin` |

可按需在 `pytest-vue/server.js` 的 `Pool` 配置中修改。

### 建库与建表

```bash
# 1. 创建数据库
psql -U postgres -c "CREATE DATABASE \"AutoTestConfig\";"

# 2. 执行建表脚本（在 AutoTest 根目录）
psql -U postgres -d AutoTestConfig -f configs/schema.sql
```

脚本路径：[configs/schema.sql](configs/schema.sql)

包含三张表，与 Web 配置页字段一一对应：

| 表名 | 对应页面 | 说明 |
|------|----------|------|
| `device_config` | 设备配置 | 产品 SN、串口、WiFi 等 |
| `test_config` | 测试设置 | 测试人员、邮箱、重试/超时 |
| `phone_config` | 手机配置 | Appium、Android/iOS 参数 |

保存逻辑为 **DELETE 全表 + INSERT 一条**，每张表始终只保留最新配置，无需主键。首次使用也可直接在 Web 配置页点「保存」，会自动写入对应列。

验证连接：

```bash
psql -U postgres -d AutoTestConfig -c "\dt"
```

或在 Testbed 点击 **Pretest 检查**，数据库项应显示正常。

---

## 目录结构

```
AutoTest/
├── pytest-vue/          # Web 前端 + Node 后端 (server.js)
│   ├── src/components/  # Testbed、Result、TestTable、配置页等
│   ├── server.js        # Express 服务（端口 3000）
│   └── vite.config.js   # 本地脚本扫描 + 远程 API 代理
├── tests/
│   ├── conftest.py      # pytest fixtures、可选结束邮件
│   ├── debug/           # Debug 模式脚本 (test_*.py)
│   └── release/         # Test/Release 模式脚本
├── drivers/             # Appium 驱动封装 (app_base.py)
├── core/                # 设备抽象、邮件、通知
├── tools/               # Appium 启动、脚本扫描等工具
├── configs/             # Python 配置读取、路径示例、数据库 schema
│   └── schema.sql       # PostgreSQL 建表脚本
└── reports/             # 测试报告（JSON，由 server 写入）
```

---

## 环境要求

### 通用

- **Node.js** 18+（运行 `server.js` 与 Vite）
- **Python** 3.10+，已安装 pytest 及项目依赖
- **PostgreSQL**，数据库名 `AutoTestConfig`（server.js 内可改连接信息）
- **Appium** 1.x（Android 需 `/wd/hub` 路径，已在驱动中处理）

### Android 测试额外要求

- Android SDK（`platform-tools/adb`）
- 已连接设备或模拟器（MuMu 等常用 `adb connect 127.0.0.1:7555`）

### Python 依赖（示例）

```bash
pip install pytest pytest-json-report appium-python-client requests
```

完整依赖以实际测试脚本为准；可在 Testbed 点击 **Pretest 检查** 查看缺失项。

---

## 快速开始

### 1. 测试服务器（执行 pytest 的机器）

在 **AutoTest 根目录的上一级或根目录** 部署完整代码，并保证 `server.js` 中 `AUTOTEST_ROOT` 指向项目根。

```bash
cd pytest-vue
npm install
node server.js
```

服务监听 `0.0.0.0:3000`。启动时会打印检测到的 Python 路径。

**PostgreSQL**：先按上文「PostgreSQL 初始化」建库建表。

**Python 路径**（Node 的 PATH 里往往没有 Python）：

```bash
# 复制示例并填写本机 python.exe 全路径
copy configs\python_path.txt.example configs\python_path.txt
```

或设置环境变量 `AUTOTEST_PYTHON=C:\path\to\python.exe`。

**Android / Appium 可选配置**：

| 文件 | 作用 |
|------|------|
| `configs/python_path.txt` | Python 解释器路径 |
| `configs/appium_cmd.txt` | Appium 可执行文件路径 |
| `configs/android_sdk.json` | Android SDK 根目录 |

示例见 `configs/*.example`。

### 2. 开发机（Web UI）

```bash
cd pytest-vue
npm install
copy .env.example .env
# 编辑 .env，设置 AUTOTEST_REMOTE_SERVER 为测试服务器地址
```

启动前端：

```bash
npm run dev
```

浏览器访问 `http://localhost:5173`（或终端提示的局域网地址）。

### 3. 首次使用流程

1. 在 **手机配置 / 设备配置 / 测试设置** 中填写并保存（数据写入 PostgreSQL）。
2. 点击 **Pretest 检查**，确认数据库、Appium、Python 依赖正常。
3. 在 Testbed 左侧加载脚本，选择 **Debug** 或 **Test** 模式，加入待运行队列。
4. 点击 **运行所选脚本**，控制台实时输出日志；可点 **实时报告** 查看进行中的结果。
5. 批次结束后在 **结果** 页查看历史报告；进行中报告会自动刷新。

---

## 测试脚本约定

- 文件名：`test_*.py`，放在 `tests/debug` 或 `tests/release`。
- 在模块内声明平台：

```python
PLATFORM = "Android"  # 或 "iOS"
```

- 使用 `conftest.py` 中的 fixture：

```python
def test_example(app_driver):
    ...
```

- 本地单独跑 pytest 时，`conftest.py` 会在会话结束发邮件；通过 Testbed 批量跑时，server 会设置 `AUTOTEST_DEFER_SESSION_MAIL=1`，**整批只发一封**汇总邮件。

---

## 报告说明

每次批次在 `reports/` 下生成目录，例如 `20260520-000084/`：

| 文件 | 说明 |
|------|------|
| `report.json` | 合并后的总报告；进行中 `status: "running"`，完成后 `"finished"` |
| `test_xxx.py.json` | 单脚本 pytest-json-report |
| `meta.json` | 可选，产品/测试人员等元数据 |

Web 页面：

| 页面 | 路径 |
|------|------|
| Testbed | `/` 或 `/testbed.html` |
| 历史报告列表 | `/resultall.html` |
| 单次报告详情 | `/testresult.html?reportId=YYYYMMDD-NNNNNN` |
| 用例日志 | `/log.html?reportId=...&nodeid=...` |

进行中的报告每 3 秒自动刷新；历史报告不轮询。

---

## 主要 API（测试服务器）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/scripts?mode=debug\|test` | 脚本列表（Vite 本机中间件也可提供） |
| GET | `/run-tests-stream?mode=&scripts=` | SSE 流式执行测试 |
| GET | `/api/reports` | 报告列表（含 `status`） |
| GET | `/api/report/:reportId` | 单份报告 JSON |
| GET | `/log?reportId=&nodeid=` | 单条用例详情与 log |
| GET/POST | `/api/config?table=device_config\|phone_config\|test_config` | 读写配置 |
| GET | `/api/pretest` | 环境检查 |
| POST | `/api/pretest/install` | 安装 Python 包 `{ "packages": ["pytest", ...] }` |

SSE 事件类型：`stdout`、`stderr`、`report`（含 `reportId`）、`close`（单脚本结束）。

---

## 常见问题

**前端报连接超时 / 报告为空**  
检查 `pytest-vue/.env` 中 `AUTOTEST_REMOTE_SERVER` 是否可达，测试服务器 `node server.js` 是否在跑。

**spawn pytest/python ENOENT**  
在测试服务器配置 `configs/python_path.txt` 或 `AUTOTEST_PYTHON`。

**Appium `/session` 404**  
Appium 1.x 需使用 `/wd/hub`，已在 `drivers/app_base.py` 中处理；确认 Appium 已启动且端口与手机配置一致（默认 4723）。

**Could not find a connected Android device**  
先 `adb devices` 确认设备在线；模拟器在手机配置中填写 `adb connect` 地址（如 `127.0.0.1:7555`）。

**ANDROID_HOME 未设置**  
填写手机配置中的 Android SDK 路径，或配置 `configs/android_sdk.json`。

**邮件未收到**  
批次邮件由 `core/finish_report_mail.py` 发送，需测试配置中有有效收件邮箱；SMTP 发件账号需与代码中登录账号一致。

**已有测试批次在执行**  
同一时刻只允许一批 `/run-tests-stream`；等待当前批次结束后再运行。

---

## 开发与构建

```bash
cd pytest-vue
npm run dev      # 开发
npm run build    # 生产构建
npm run preview  # 预览构建结果
```

生产环境可将 `dist/` 静态资源与 `server.js` 同机部署，或继续用 Vite 开发模式 + 远程 server。

---

## 相关模块

- `drivers/app_base.py` — Appium 会话、adb 设备检查、应用操作
- `tools/appium_server.py` — 自动启动/检测 Appium 服务
- `core/finish_report_mail.py` — 批次结束 HTML 汇总邮件
- `configs/config.py` — 从 API 加载 phone/device/test 配置（pytest 进程内使用）

---

## 许可证

内部项目，按需维护。
