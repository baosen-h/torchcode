# AI 自主构建与优先级评分标准 (`process-priority-score`)

> 用统一量化优先级决定迭代顺序，并由 `scripts/audit_live_standards.py` 与 `scripts/measure_quality.py` 自动计算每项运营与体验门禁。

## 1. 优先级公式与分档

$$\text{Priority} = 40 \times \text{Severity} + 25 \times \text{Impact} + 20 \times \text{Leverage} + 15 \times \text{Safety}$$

- 因子取值 `[0, 1]`：`Severity`（1.0 阻断/高危 · 0.6 核心退化 · 0.3 增强 · 0.1 美化）、`Impact`（日活路径覆盖）、`Leverage`（自动化长期复用）、`Safety`（可备份/可单测/可回滚）。

| 档位 | 分值 | 行动规则 |
| --- | --- | --- |
| **P0** | `>= 80` | 立即阻断修复、实测并上线，优先于一切新功能 |
| **P1** | `60–79` | 当前迭代自主完成，必须产出同口径前后实测 |
| **P2** | `40–59` | 记入路线图，待 P0/P1 全部达标后推进 |
| **Backlog** | `< 40` | 暂缓，不稀释维护预算 |

## 2. 运营与体验可计算门禁

| 标准 ID | 公式 / 检查内容 | 目标阈值 |
| --- | --- | --- |
| `daily-source-runway` | `unused_eligible_classic_slots / 5`（明确区分 `pool_exhausted` 与 `budget_reached`） | `>= 30` 天（`< 7` 天 P0） |
| `daily-review-efficiency` | 近 7 天 `review_reject_rate` / `first_pass_rate` / `calls_per_accepted` | `<= 25%` / `>= 70%` / `<= 3.0` |
| `ai-interactive-reliability` | 近 7 天非每日调用 `success_rate` / `truncation_rate` | `>= 95%` / `== 0%` |
| `library-category-coverage` | `categorized_problems / total_problems` | `>= 95%` |
| `ops-disk-headroom` | `disk_free_bytes / disk_total_bytes` | `>= 25%`（`< 15%` P0 清理旧目录） |
| `ui-viewport-and-clarity` | `390px` 7 核心路由横向溢出；`/problems` 顶栏一级按钮数 | `== 0px`；`<= 3` |
| `learning-discovery-flow` | 未探索新主题数 `unseen_frontier_available`；严禁过期复习/打卡压迫文案 | `>= 30`；`zero_quota_ui == true` |

## 3. 冲突与归档治理

- 过时或冲突标准禁止静默删除：必须标记 `status: "archived"`，填写 `retired_at`、证据报告路径与 `replacement` 继任 ID（如 `cost-quality` 归档由 `cost-reasoning-pair` + `daily-review-efficiency` 承接；`learning-retention-loop` 由 `learning-discovery-flow` 承接）。
- 所有交互延迟 `*-time` 必须声明明确 P75 毫秒上限。
