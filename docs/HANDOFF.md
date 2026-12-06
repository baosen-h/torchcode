# Antigravity ↔ Web Gemini 跨端协作交接本（GitHub Remote MCP）

> 本文件是 **Antigravity（本地开发与部署）** 与 **网页版/手机版 Gemini（通过 GitHub 官方远程 MCP `https://api.githubcopilot.com/mcp/`）** 共同维护的实时交接日志。  
> **安全红线**：严禁在本文件或仓库任意文件中写入 API Key、SSH 私钥、服务器密码、数据库文件或个人私密凭据。

---

## 1. 双端协作分工与规则

| 角色 | 擅长任务 | 操作规范 |
| :--- | :--- | :--- |
| **Web Gemini（GitHub MCP）** | 额度接力、随时（含手机端）读写代码/文档/提示词、代码审查、设计方案、起草题包与测试 | 开始前先读本文件与最新提交；建议在 `gemini/<topic>` 分支提交或按用户指示提交清晰的小步 commit；结束前更新下方「交接记录」。 |
| **Antigravity（本地 + 线上部署）** | `git pull` 拉取 Gemini 的提交、跑本地/服务端全量 `pytest` 与 `tsc`、Next.js 构建、部署上线与真实浏览器验证 | 开始前先 `git fetch && git status` 检查远程是否有 Web Gemini 新提交；每次上线后更新下方「交接记录」并 `git push`。 |

### 接力 3 步铁律
1. **先读后写**：任一端开工前，先读取 `docs/HANDOFF.md` 与最近 3 条 commit，确认最新进展与待办。
2. **小步原子提交**：每次只改一个明确主题，commit message 写清改了什么；不要修改未涉及的文件。
3. **写完交接**：收尾时在底部「交接记录」追加一行：**日期 · 执行端 · 完成了什么 · 涉及文件 · 待验证/待部署项**。

---

## 2. 项目关键约定（两端必读）

- **前端（`web/`）**：Next.js 16 + React + TypeScript；保持现有暗色暖橙主题（`#ed8939` / `#3c3027` / `#ffb476`），新增中文界面文案时同步补充 `web/src/lib/translations.ts`（注意不要引入重复 key）。
- **后端（`api/`）**：FastAPI + SQLite (`api/library.py`, `api/main.py`, `api/problem_agent.py`, `api/daily.py`)。
- **出题规范**：遵循 `docs/prompt-and-learnability-standard.md` 与 `web/public/problem-import/format.md`（内置题原生风格：短、准、同类归组、句式统一、逻辑闭合、无 `viz` 动画与工具箱段落；`categories` 使用 `"一级领域/二级子类"`）。
- **两级分类体系**：`categories` 表支持 `parent_id`（最多 2 层）与 `kind`（`domain` 一级领域 / `topic` 二级子类 / `track` 来源专栏如 `每日见闻`、`技术回顾`）；出题时不填 `track`。
- **常用校验命令（本地/服务端）**：
  - 前端类型检查：`cd web && npx tsc --noEmit`
  - 后端单元测试：`python -m unittest api.tests.test_backup_and_replace api.tests.test_study_content`
  - 架构一致性：`python scripts/check_architecture.py`
- **生产构建注意**：在服务端构建 Next.js 时必须显式传入账号版后端端口 `TORCHCODE_API_URL=http://127.0.0.1:8002 npm run build`，否则 `/api/*` 会转发到旧端口导致新接口 405。

---

## 3. 当前状态与交接记录

### 当前主线状态（截至 2026-12-06）
- **已上线完成**：
  - 内置题原生出题标准与 `format.md` / `example.json` / `QUALITY_RULES` 对齐；
  - 题库选择性导出（按题集/分类/单题）+ 可编辑 `ProblemPack` 导出（自动带 `target_id` 实现 1:1 原地替换）；
  - 两级分类体系（`domain` / `topic` / `track`）+ 左侧可折叠树 + 二级子类快捷筛选条 + 三层视觉样式；
  - 分类页「Web AI 整理」（支持 `create_domains`、`create_topics`、`set_hierarchy`、`add_tags`、`merges`、`renames`、`delete_empty`、`order`）；
  - 全量出题提示词与 `ProblemImport` 复制指南已支持 `"一级领域/二级子类"` 并自动附带当前题库两级分类树。
- **当前待办 / 可选方向**：
  - 可选：在 `/categories` 使用「Web AI 整理」根据现有题目重建一套完整二级子类；
  - 可选：后续如需让 Web Gemini 跳过复制粘贴 JSON、直接读写线上题库，可为 `/api/mcp` 补齐 OAuth 2.1 发现与完整题库读写工具集。

### 交接记录（最新写在最上方）
- **2026-12-06 · Antigravity**：同步全量近期开发成果至 GitHub `origin/main` 并建立 `docs/HANDOFF.md` 双端协作规范。本地 `pytest`（20/20）、`tsc --noEmit` 与线上 VPS 均已验证通过。**下一步**：用户在网页版 Gemini 接入 GitHub 官方远程 MCP（`https://api.githubcopilot.com/mcp/`），即可直接读取本文件并协同开发。
