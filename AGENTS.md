# TorchCode (`AGENTS.md`)

## 0. TorchCode Style North Star（简短清晰 · 永远第一）

> **Every page, doc, problem, and reply must follow this aesthetic — no exceptions:**
> 1. **简短清晰（Short & Clear）**：一屏只服务 1 个核心任务；能 1 行说清绝不写 3 行，能 1 个按钮/菜单绝不并排 4 个。
> 2. **单一主焦点（1 Primary CTA）**：每屏最多 1 个暖橙主按钮（`#ed8939`）；AI 助手、详情侧栏、高级配置默认折叠或按需弹窗，不常驻抢占画布。
> 3. **列表优先、零空列（Clean Lists > Card Soup）**：数据集合用宽幅清爽列表/表格（`<= 6` 列，未填用 `—`）；拒绝孤立窄卡片、长蛇形文件名胶囊、>70% 空白列与重复操作列。
> 4. **统一深色平面框架（Unified Flat Dark + PageShell）**：统一 `--surface-0 (#141417)` / `--surface-1 (#1b1b1f)` / `--border-subtle (#2e2e35)`，拒绝花哨渐变与重复导航（顶栏 `<= 6` 项，下拉 `<= 15` 项）。
> 5. **贴右隐形滚动条（Quiet Right-Edge Scrollbar）**：外层滚动容器必须 `width: 100%` 贴浏览器最右边缘（内层限宽），使用 `6px` 透明轨道极暗滑块。
> 6. **极速原生（Fast First）**：SSR 直出、零重型动画/冗余骨架屏，守住桌面首屏 `< 180 ms`、移动端 `< 1200 ms`。

---

## 1. Core Invariants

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
- Problem import MCP tools: `problem_pack_format`, `preview_problem_pack`, `import_problem_pack` ([docs/torchcode-mcp.md](docs/torchcode-mcp.md)); CLI fallback `python scripts/import_problems.py PATH --apply`.
