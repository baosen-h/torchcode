# AI 自主构建与优先级评分标准

## 1. 为什么需要优先级评分标准 (`process-priority-score`)

当网站同时存在内容生产、AI 交互、前端性能、界面清晰度与运维空间等多类问题时，不能依赖主观偏好决定先做什么。AI 在自主规划与执行迭代时，必须对每项候选工作计算统一的量化优先级分，按分值从高到低执行，并在变更前后用同一口径重新计算标准分。

### 评分公式

$$\text{Priority} = 40 \times \text{Severity} + 25 \times \text{Impact} + 20 \times \text{Leverage} + 15 \times \text{Safety}$$

四个因子均取值于 $[0, 1]$：

- **Severity（严重度，权重 40）**：
  - `1.0`：核心能力阻断、数据/磁盘高危或发布失败（如每日见闻无法续补、磁盘可用空间不足 15%）
  - `0.6`：核心路径明显退化或高频摩擦（如桌面 P75 退步、AI 交互成功率跌破 95%、主栏操作拥挤）
  - `0.3`：体验增强或中期结构优化
  - `0.1`：低影响美化或远期探索
- **Impact（影响面，权重 25）**：受影响的日活流程比例（每日必达路径 `0.8–1.0`，主要页面 `0.5–0.7`，低频管理页 `0.2–0.4`）。
- **Leverage（杠杆率，权重 20）**：一次性投入带来的长期持续收益与自动化程度（消除反复人工干预 `0.8–1.0`，单点局部优化 `0.3–0.6`）。
- **Safety（可验证与低风险度，权重 15）**：变更是否具备可逆备份、自动化单测与同口径前后实测（全链路可验可回滚 `0.8–1.0`，不可逆或缺少验证 `0.2–0.5`）。

### 执行分档

| 档位 | 分值区间 | 行动规则 |
| --- | --- | --- |
| **P0（立即阻断修复）** | `>= 80` | 优先于一切功能开发，AI 直接修复、实测并上线验证 |
| **P1（高收益优化）** | `60 - 79` | 在当前迭代中自主完成，必须产出前后实测对比 |
| **P2（计划增强）** | `40 - 59` | 记入路线图，待所有 P0/P1 达标后再推进 |
| **Backlog（暂缓）** | `< 40` | 不进入当前执行，避免稀释维护预算 |

---

## 2. 新增可计算运营与体验标准

每项标准均可由 `scripts/audit_live_standards.py` 或 `scripts/measure_quality.py` 自动计算：

1. **经典题源续航天数 (`daily-source-runway`)**
   - 公式：`unused_eligible_classic_slots / 5`（每日技术回顾配额为 5 篇）
   - 目标：`>= 30` 天（即至少 150 个未发布的 `(classic_id, focus_id)` 合法槽位）；低于 7 天触发 P0 预警。
   - 配套要求：当题源池耗尽时，系统状态必须明确区分 `pool_exhausted` 与 `budget_reached`，不得把池耗尽误报为预算耗尽。
2. **每日审稿效率与一次性通过率 (`daily-review-efficiency`)**
   - 公式（近 7 天已记录每日生成账本）：
     - `review_reject_rate = review_rejected / review_calls`
     - `first_pass_rate = articles_passed_without_retry / accepted_articles`
     - `calls_per_accepted = total_calls / accepted_articles`
   - 目标：`review_reject_rate <= 25%`，`first_pass_rate >= 70%`，`calls_per_accepted <= 3.0`。
   - 配套要求：正文/练习生成保持 `high` 推理以保障教学与测试严谨度；结构化 `ExerciseReview` 审稿步骤采用 `low` 推理并在单次拒绝时向定向修复传入审稿具体问题列表（复用已通过教程检查点），降低无效思考 token 浪费而不放宽任何校验门槛。
3. **非每日交互 AI 成功率 (`ai-interactive-reliability`)**
   - 公式（近 7 天 `scope != 'daily'` 用量记录）：`success_rate = ok_calls / total_calls`，`truncation_rate = truncated_calls / total_calls`。
   - 目标：`success_rate >= 95%`，`truncation_rate == 0%`（无交互 token/超时熔断拦截）。
4. **题库分类覆盖率 (`library-category-coverage`)**
   - 公式：`categorized_problems / total_problems`。
   - 目标：`>= 95%`（所有每日见闻与技术回顾自动归类，存量未分类题目支持一键 AI 归类）。
5. **生产主机磁盘余量 (`ops-disk-headroom`)**
   - 公式：`disk_free_bytes / disk_total_bytes`。
   - 目标：`>= 25%` 可用空间；低于 `15%` 触发 P0 清理旧版本目录（严格保留活跃目录、共享 `.venv` 与所有数据库备份）。
6. **移动端零溢出与主栏操作简洁度 (`ui-viewport-and-clarity`)**
   - 公式：在 390px 视口下巡检 7 条核心路由，最大横向溢出 `max(scrollWidth - innerWidth) == 0px`；`/problems` 顶部主操作区一级按钮数 `<= 3`（辅助 AI/导入入口收纳至统一菜单）。
7. **无压探索与低摩擦新主题发现 (`learning-discovery-flow`)**
   - 理念：人天生喜欢学**新东西**，让用户轻松坐下来进入心流比任何打卡数字、过期提醒或完成指标都更重要。学习者界面严禁展示“过期未复习数 / 今日必须完成 N 题 / 断签警告”等任务压迫感文案。
   - 公式：
     - `unseen_frontier_available`（题库中尚未打开且未解决的新主题数量，目标 `>= 30`）；
     - `zero_quota_ui`（Playwright 自动校验 `/problems` 顶部发现区不包含任何配额/过期数字压迫文案）；
     - 发现卡片优先推荐**从未打开过的新主题**，一键「换一个」或「开始探索」。
   - 治理变更：原 `learning-retention-loop`（强调 `>7天` 过期复习队列）已按此理念归档至 `/evidence/reports/philosophy-discovery-20261204.json`，由 `learning-discovery-flow` 正式承接。

---

## 3. 冗余与冲突标准治理规则

- **禁止静默删除**：过时、饱和或相互冲突的标准不得直接删行，必须转为 `status: "archived"`，写入 `retired_at`、指向 `docs/reports/` 的证据 JSON 与 `replacement` 继任标准 ID。
- **消除口径冲突**：`cost-quality`（要求 `思考开启 low`）与后续引入的 `cost-reasoning-pair`（要求 `Flash 默认 high` 并记录高低思考配对成本）存在直接冲突。本版将 `cost-quality` 正式归档，证据见 `/evidence/reports/standards-cleanup-20261204.json`，由 `cost-reasoning-pair` 与 `daily-review-efficiency` 共同承接。
- **补全可计算上限**：10 项 `*-time` 交互延迟指标不再只写“越低越好”，统一补充明确的 P75 毫秒上限（仍持续追求越低越好），确保每次发布都能直接判定通过或超标。
