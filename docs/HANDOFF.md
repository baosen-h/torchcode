# Antigravity ↔ Web Gemini 动态交接板

> 协作规则、分支规范与上线前 6 项硬性门禁（含**强制更新网站更新日志 `/architecture`**）见 [docs/COLLABORATION_STANDARD.md](COLLABORATION_STANDARD.md)。  
> 本文件仅记录**当前主线状态、待办队列与最新交接记录**。严禁写入任何密钥、真实 IP 或私密凭据。

---

## 当前主线状态（2026-12-06）

- **最新线上发布**：`library-speed-and-autonomous-repo-mcp`（已落地 5 项题库加载优化 + `docs/changes/*.json` 小文件增量日志 + 自托管 OAuth 2.1 纯文本精准编辑 Repo MCP `/api/repo-mcp`）
- **最近已完成能力**：
  1. 两级分类体系（`domain` 一级领域 / `topic` `#二级子类` / `track` 来源专栏），含 SQLite `parent_id`+`kind` 平滑迁移、左侧可折叠两级树、二级子类快捷筛选条、父级去重汇总与三层视觉样式；
  2. 分类页「Web AI 整理」（`GET /api/categories/export` + `POST /api/categories/plan`）：支持 `summary` 摘要导出、`create_domains`、`create_topics`（按题面重建缺失子类）、增量 `add_tags`、`set_hierarchy`、`merges`、`renames`、`delete_empty`、`order`；
  3. 可编辑 `ProblemPack` 导出（`POST /api/library/export-pack`，含 `target_id`、干净还原结构化 `examples` 与 `"一级领域/二级子类"` 往返）+ 批量导入自动勾选 `target_id` 原地替换与 `__skip__` 跳过；
  4. 全站出题提示词（`format.md`、`example.json`、`QUALITY_RULES`、`problem_agent.py`、`ProblemImport` 复制指南自动附带真实两级分类树）对齐两级分类逻辑；
  5. 建立 `docs/COLLABORATION_STANDARD.md` + `docs/HANDOFF.md` 双文档协作体系，并将更新 `/architecture` 网站更新日志写入硬性发布门禁。
- **待办 / 可选方向**：
  - [ ] 可选：在 `/categories` 用「Web AI 整理」根据现有题目重建完整二级子类体系；
  - [ ] 可选：方案 B —— 为 `/api/mcp` 补齐 OAuth 2.1 自动发现与题库读写 MCP 工具，让 Web Gemini 免粘贴 JSON 直接读写线上题库。

---

## 交接记录（最新写在最上方）

- **2026-12-06 · Antigravity**：为 `/api/repo-mcp` 新增 `read_files_batch`（1 次最多读 8 个文件）与 `apply_edits_on_branch`（自动建 `gemini/*` 分支 + Git Data API 单次原子提交最多 20 处精准替换/建文件，任一不命中即整批回滚），Web Gemini 整套多文件 PR 压缩至单轮 4 次调用，不再触发单轮工具上限。
- **2026-12-06 · Antigravity**：将原 `@torchcode-co-developer` 角色设定与全自动闭环规范收口进 `AGENTS.md` + `docs/COLLABORATION_STANDARD.md` + `FastMCP(instructions=...)`，并在 `/api/repo-mcp` 新增 1 次调用即可加载完整上下文的 `get_project_context()` 工具；全部 8 份在用标准文档已统一精简为表格+硬门禁风格（移除已废弃 `canvas-animation-standard.md`）。普通 Gemini 对话只需 `@TorchCode Repo` + 任务描述即可全自动开工，无需自定义 Gem。
- **2026-12-06 · Antigravity**：落地 Web Gemini 诊断的全部 5 项题库加载优化（`library-provider.tsx` / `problem-library.tsx` / `categories.ts`）；新增 `docs/changes/*.json` 小文件增量更新日志与 `scripts/apply_change_drops.py`；上线自托管 OAuth 2.1 纯文本精准编辑 Repo MCP（`https://torchcode.duckdns.org/api/repo-mcp`，支持 `read_file_lines`、`edit_file_on_branch`、`write_file_on_branch`、`open_pull_request`、`get_pr_checks`），彻底消除 GitHub 官方 MCP 吞文件内容与整文件覆盖限制。
- **2026-12-06 · Antigravity**：升级 `.github/workflows/deploy.yml` 支持高自动化闭环：凡本仓库 `gemini/*` 分支 PR 通过全部 3 项 `Checks` 后，自动 Squash Merge 入 `main`、删除临时分支并立即无缝衔接 VPS 滚动备份、构建与重启上线（CI 未全绿则自动拦截，外部 Fork 绝不触发）。
- **2026-12-06 · Antigravity**：新增 `.github/workflows/deploy.yml`（GitHub Actions `Checks` 全绿后自动执行 VPS 滚动备份、rsync 同步、课程包幂等同步、`TORCHCODE_API_URL=http://127.0.0.1:8002` 构建重启与验活，支持手动 `workflow_dispatch`）。待用户在 GitHub Repository Secrets 配置 `VPS_HOST` / `VPS_USER` / `VPS_SSH_KEY` 后即全自动生效。
- **2026-12-06 · Antigravity**：制定 [docs/COLLABORATION_STANDARD.md](COLLABORATION_STANDARD.md)（拆分稳定规则与动态交接板，将更新 `/architecture` 网站更新日志设为上线前强制门禁）；补录近期两级分类、Web AI 整理、可编辑题包导出与出题提示词升级至 `web/src/lib/architecture-map.json`、`problem-packs/torchcode-from-zero.json` 与实测报告，验证通过并部署上线与推送 `origin/main`。**下一步**：Web Gemini 与 Antigravity 后续均按 6 项门禁协作，不再遗漏网页更新日志。
- **2026-12-06 · Antigravity**：完成方案 A，全量同步代码至 GitHub `baosen-h/torchcode` `main` 分支（`813d7ce`），协助用户完成 Web Gemini ↔ GitHub 官方远程 MCP（`https://api.githubcopilot.com/mcp/`）OAuth 连接并验证读写成功。
