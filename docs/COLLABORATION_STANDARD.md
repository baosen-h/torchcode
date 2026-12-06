# TorchCode 多 Agent 协作与发布标准（Antigravity ↔ Web Gemini）

> 本标准定义 **Antigravity（本地执行/测试/部署）** 与 **Web Gemini（GitHub 远程 MCP）** 协作时的固定规则与硬性发布门禁，避免文件冲突、破坏主分支或遗漏网站更新日志（`/architecture`）。

---

## 1. 文档职责分离（为什么不是只靠一个 `.md`）

| 文件 | 性质 | 职责与修改频率 |
| :--- | :--- | :--- |
| `docs/COLLABORATION_STANDARD.md` | **稳定规则**（本文件） | 角色分工、分支策略、代码红线与上线门禁；几乎不变，避免冲突。 |
| `docs/HANDOFF.md` | **动态交接板** | 当前主线状态、待办队列与最新交接日志；每次接力收尾必更新。 |
| `web/src/lib/architecture-map.json` | **网站公开更新日志** | 驱动线上 `/architecture`「最近的实现变更」；每次功能上线必更新。 |
| `AGENTS.md` | **总入口索引** | 约束所有 Agent 开工必读上述三处，并遵守出题与架构门禁。 |

---

## 2. 角色分工与分支协议

| 角色 | 核心职责 | 分支与提交要求 |
| :--- | :--- | :--- |
| **Web Gemini（GitHub MCP）** | 方案设计、代码 Review、改文档/提示词/题包、起草中小型前后端代码 | 基于 `main` 新建 `gemini/<short-topic>` 分支提交并开 PR；**严禁未经测试直接强推 `main`**（纯文档改动且用户明确要求除外）。 |
| **Antigravity（本地 + VPS）** | 拉取并审查 Gemini 分支、补单测、跑 `pytest` + `tsc` + 质量实测、合并 `main`、构建部署 VPS | 负责最终验收合入 `main`、更新网站更新日志与发布实测、部署上线并 `git push origin main`。 |

### 安全与代码红线（双端共同遵守）
1. **零敏感信息**：严禁提交 API Key、Token、SSH 私钥、服务器真实 IP、密码、`.env` 或 SQLite `.db` 文件。
2. **双语与主题一致**：保持暗色暖橙主题（`#ed8939` / `#3c3027` / `#ffb476`）；前端新增中文文案同步写入 `web/src/lib/translations.ts` 且不得出现重复 key。
3. **出题与分类规范**：遵循 `docs/prompt-and-learnability-standard.md` 与 `web/public/problem-import/format.md`，使用 `"一级领域/二级子类"` 两级分类，不填 `track`（`每日见闻` / `技术回顾`）。

---

## 3. 上线前硬性 6 项门禁（Definition of Done）

**任何面向线上的功能或架构发布，未完成以下全部 6 项不得宣告完成：**

1. **自动化校验通过**
   - 后端：`python -m pytest api/tests/test_backup_and_replace.py api/tests/test_study_content.py`（或服务端 `python -m unittest`）全绿。
   - 前端：`tsc --noEmit` 0 错误。
2. **同步网站更新日志（强制，禁止遗漏！）**
   - **推荐云端轻量写法（Web Gemini 专用，永不重写 100 KB 大 JSON）**：只需新建一个约 2 KB 的 `docs/changes/<release-id>.json`（包含 `change` 双语标题/摘要与配套 `problem` 练习，详见现有样例 `docs/changes/library-speed-and-autonomous-repo-mcp.json`），`scripts/check_architecture.py` 会自动校验，`.github/workflows/deploy.yml` 会在部署前自动用 `scripts/apply_change_drops.py --write` 合入 `architecture-map.json` 和 `problem-packs/torchcode-from-zero.json`。
   - **或本地直接合入**：运行 `python scripts/apply_change_drops.py --write` 后执行 `python scripts/check_architecture.py` 通过。
3. **补齐同口径实测与透明度产物**
   - 运行真实浏览器实测（`scripts/measure_quality.py`）写入 `web/src/lib/quality-reports.json` 与 `docs/reports/<release>-YYYYMMDD.json`。
   - 运行 `python scripts/check_release_evidence.py` 与 `python scripts/publish_transparency.py` 全部通过。
4. **全自动合入与安全部署至 VPS（已接入 `.github/workflows/deploy.yml`）**
   - Web Gemini 在 `gemini/<topic>` 分支提 PR 后，只要 GitHub Actions `Checks` 全部 3 项检查绿灯，`.github/workflows/deploy.yml` 会**无人值守自动 Squash Merge 该 PR 进 `main` 并删掉源分支**，紧接着直接完成：滚动 SQLite 备份 → `rsync` 同步代码 → 依赖增量更新 → 同步课程包 → `TORCHCODE_API_URL=http://127.0.0.1:8002 npm run build` → 重启 `torchcode-account-api` 与 `torchcode-account-web` → 验证 `/api/health`。
   - 若 `Checks` 任意一项失败，自动合并与部署均不会触发，保障 `main` 与线上零损坏。
   - 亦可在 GitHub Actions 页面手动点击 `Run workflow` 触发部署，或由 Antigravity 本地 SSH 执行同等流程。
5. **同步线上课程包（如有新增课程练习）**
   - 自动部署脚本已内置幂等导入 `problem-packs/torchcode-from-zero.json`，确保 `/architecture` 变更条目的「练习这道题」链接可直接打开。
6. **回写交接本并推送 GitHub**
   - 在 `docs/HANDOFF.md` 顶部追加本次发布交接记录，执行 `git push origin main`，确保 Web Gemini 下次读取与线上完全一致。
