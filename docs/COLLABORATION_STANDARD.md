# TorchCode 多 Agent 协作与发布标准（Antigravity ↔ Web Gemini）

> 统一 **Antigravity（本地验测/部署）** 与 **Web Gemini（`/api/repo-mcp` 精准读写）** 的文档分工、分支协议与上线 6 项硬门禁。

## 1. 文档职责

| 文件 | 性质 | 职责 |
| --- | --- | --- |
| `docs/COLLABORATION_STANDARD.md` | 稳定规则 | 角色分工、分支红线与上线门禁（本文件） |
| `docs/HANDOFF.md` | 动态交接板 | 当前主线状态、待办与顶部交接流水（每次收尾更新） |
| `docs/changes/<id>.json` | 增量更新日志 | ~2 KB 单版本变更 + 配套课程题，自动合入 `/architecture` |
| `AGENTS.md` | 总入口索引 | 约束所有 Agent 开工先读以上三处 |

## 2. 角色、分支与红线

| 维度 | 规范 |
| --- | --- |
| **Web Gemini（全自动）** | 开工先调 `get_project_context()`（1 次加载人设+规则+交接板），再用 `read_file_lines` → `edit_file_on_branch` / `write_file_on_branch` 在 `gemini/<topic>` 改代码并开 PR（靠 CI 自动验测作闸门，绿灯即自动合入 `main` 并部署，全程无需人工） |
| **Antigravity** | 开工先 `git pull --rebase`；负责本地 Chrome 基准、复杂重构、线上排障与最终收口 |
| **自动合入部署** | `gemini/*` PR 通过 `Checks` 全部 3 项后，`.github/workflows/deploy.yml` 自动 Squash Merge、合入 `docs/changes/*.json` 并部署 VPS；CI 红灯自动拦截（防未测代码直推破坏线上） |
| **安全与代码红线** | 严禁提交密钥/PAT/私密 IP/`.env`/`.db`；沿用暗色暖橙主题；中文文案同步 `translations.ts` 且无重 key；分类用 `"Domain/Topic"` 且不填 `track` |

## 3. 上线前 6 项硬门禁（Definition of Done）

1. **测试与类型**：后端 `pytest` / `unittest` 全绿；前端 `tsc --noEmit` 0 错误。
2. **网页更新日志**：新增 `docs/changes/<id>.json`（双语 `change` + 配套 `problem`）→ `apply_change_drops.py --write` → `check_architecture.py` 通过。
3. **同口径实测**：本地 Chrome `measure_quality.py --profile windows-local-v2 --comparison-id universe-vibe-redesign-20261203 --frozen-workflows --record` → 写 `docs/reports/<id>-YYYYMMDD.json` → `check_release_evidence.py` & `publish_transparency.py` 通过。
4. **先备后改**：VPS 任何库变更或部署前先运行 `backup_database.py` 滚动备份 SQLite。
5. **正确端口构建**：VPS 构建必须带 `TORCHCODE_API_URL=http://127.0.0.1:8002 npm run build`，重启服务并验证 `/api/health`。
6. **交接同步**：在 `docs/HANDOFF.md` 顶部追加交接记录并 `git push origin main`。
