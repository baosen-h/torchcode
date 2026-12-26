# TorchCode (`AGENTS.md`)

## 0. TorchCode Style North Star（简短清晰 · 永远第一）

> **Every page, doc, problem, and reply must follow this aesthetic — no exceptions:**
> 1. **简短清晰（Short & Clear）**：一屏只服务 1 个核心任务；能 1 行说清绝不写 3 行，能 1 个按钮/菜单绝不并排 4 个。
> 2. **单一主焦点（1 Primary CTA）**：每屏最多 1 个暖橙主按钮（`#ed8939`）；AI 助手、详情侧栏、高级配置默认折叠或按需弹窗，不常驻抢占画布。
> 3. **列表优先、零空列（Clean Lists > Card Soup）**：数据集合用宽幅清爽列表/表格（`<= 6` 列，未填用 `—`）；拒绝孤立窄卡片、长蛇形文件名胶囊、>70% 空白列与重复操作列。
> 4. **统一深色平面框架（Unified Flat Dark + PageShell）**：统一 `--surface-0 (#141417)` / `--surface-1 (#1b1b1f)` / `--border-subtle (#2e2e35)`，拒绝花哨渐变与重复导航（顶栏 `<= 6` 项，下拉 `<= 15` 项）。
> 5. **贴右隐形滚动条（Quiet Right-Edge Scrollbar）**：外层滚动容器必须 `width: 100%` 贴浏览器最右边缘（内层限宽），使用 `6px` 透明轨道极暗滑块。
> 6. **极速原生（Fast First）**：SSR 直出、零重型动画/冗余骨架屏，守住桌面首屏 `< 180 ms`、移动端 `< 1200 ms`。

## 0.5 Agent Ownership & Agent-Friendly Contract（Agent 负责全部执行，用户只提需求）

- **全权执行**：凡是技术配置（VPS/令牌/CI/部署）、文档研究（设计系统/前端规范）、蓝图落地、页面实拍验收，**全部由 Agent 亲自完成**，绝不把动手步骤或外部阅读作业甩给用户。
- **人只提意图与感受**：许愿池中若出现 `## 体验反馈（...）` 段落，视为用户基于真实体验提出的最高优先级调优目标；Agent 必须先看实拍页面、直击体感问题完成修复并自动上线。
- **亲眼验图**：涉及 UI 改动或视觉体检时，必须由 Agent 自己启动本地/实测页面并截取 1920×1080 实拍图逐张检查后再交付。
- **Agent-Friendly Web**：保持 `/llms.txt`、`GET /api/agent/manifest` 与语义 `data-tc-route` 同步更新，确保任意外部 Agent 都能低 Token 成本、零歧义地理解与操作 TorchCode。

---

## 1. Core Invariants

> **Zero-Context Entry Map**: See [CODEBASE_MAP.md](CODEBASE_MAP.md) for entry points, directory index, and task-to-file lookup.

| Area | Hard Rule |
| --- | --- |
| **Stack & UI** | Next.js App Router + FastAPI + SQLite/LadybugDB; enforce **§0 Style North Star** & [docs/ui-and-speed-standard.md](docs/ui-and-speed-standard.md). |
| **i18n** | Mirror every new Chinese UI string in `web/src/lib/translations.ts` with zero duplicate keys (`TS1117`). |
| **Categories** | 2-level taxonomy (`domain` / `#topic` / `track`); ProblemPack `categories` use `"Domain/Topic"` and never assign `track` (`每日见闻` / `技术回顾`). |
| **Problem Style** | Follow [docs/prompt-and-learnability-standard.md](docs/prompt-and-learnability-standard.md), [web/public/problem-import/format.md](web/public/problem-import/format.md), and [web/public/problem-import/example.json](web/public/problem-import/example.json) — native concise style, `# ✏️ YOUR IMPLEMENTATION HERE` + `pass`, stable `key`, zero `viz` animations or Toolbox blocks. |
| **Docs Style** | Keep standards/docs short, scannable, table-and-gate driven (~20–35 lines, zero prose walls). |
| **Security** | Never commit or output secrets, API keys, PATs, private IPs, `.env`, or `.db` files. |

## 2. Architecture, Changelog & Release Gates

- When changing site code, deployment, or the course pack, add a ~2 KB drop-in file `docs/changes/<release-id>.json` (bilingual `change` + linked bilingual `problem`) and fold via `python scripts/apply_change_drops.py --write`.
- Validate before pushing to `main` (green `Checks` auto-deploy to VPS via `.github/workflows/deploy.yml`):
  - `python scripts/check_architecture.py`
  - `python scripts/check_release_evidence.py` (matched before/after `comparison_id` in `web/src/lib/quality-reports.json` + `docs/reports/<release>-YYYYMMDD.json`; see [docs/quality-evaluation.md](docs/quality-evaluation.md))
  - `python scripts/publish_transparency.py` (refreshes `web/public/evidence/`)
- Problem pack CLI import: `python scripts/import_problems.py PATH --apply` (format: [web/public/problem-import/format.md](web/public/problem-import/format.md)).

## 3. Wish Pool Protocol（许愿池）

1. 完成用户当前请求且 `git status` 干净后，若许愿池消费阀门处于开启状态（`auto_consume=true`），执行 `python scripts/wish.py next --model <模型名>`，按用户配置的 `max_batch_size` **一次批量认领多条已批准（`ready`）许愿**合并实现，减少重复构建与测速耗时。
2. 持续循环消费：一批完成后继续调用 `wish.py next`，**直到用户关闭自动消费阀门、额度耗尽或没有可认领条目**才停止；返回空则立刻结束，不绕过阀门。
3. 交付与自动合并：同一批许愿实现完毕后，跑通单测、`npm run build`、性能基准及全部门禁（`check_architecture.py` / `check_release_evidence.py` / `publish_transparency.py`），直接合入并推送 `main`（自动触发 VPS 部署，无需额外留置待审分支/PR），随后对本批每条许愿执行 `python scripts/wish.py done <id> --merged --note "<交付摘要>"`。
4. 遇错或明确阻塞时不死循环、不强推：执行 `python scripts/wish.py block <id> "<原因>"` 并向用户说明。

环境变量与本机凭证：`TORCHCODE_API_URL`（默认 `http://127.0.0.1:8000`）与 `TORCHCODE_WISH_TOKEN`（仅限 `/api/wishes` 的专用 Bearer 令牌）；也可通过 `python scripts/wish.py auth --url https://torchcode.duckdns.org --token <token>` 一次性保存在本机 `~/.torchcode/wish.json`（不进仓库、换电脑需重新配置，避免在对话中重复粘贴账号密码）。
