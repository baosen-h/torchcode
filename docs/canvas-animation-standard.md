# Canvas 动画图解与卡片排版标准 (`canvas-animation-quality` v1)

> **核心目标**：每一段 ` ```viz ` Canvas 动画都必须让学习者「不看代码也能用眼睛看懂这一步发生了什么」，彻底告别静止不动的三根灰色柱子、没有高亮点、解说与画面数值脱节的伪动画；同时让题面里的「可用工具箱」与「契约」以**每条独立卡片**呈现，一眼扫清概念定义、示例与边界规则。

---

## 1. 冻结基线（2026-12-05 测得，线上 229 道自定义题 / 74 道含合法 `viz` 块）

在线上数据库首次按新标准巡检全部 ` ```viz ` 动画块（实测脚本 `scripts/audit_live_standards.py`）：

- **含 3 帧及以上合法 `viz` 块**：`74 / 229` 题
- **帧间状态真实演进（`frame_progression`）**：`74 / 74`（`100.0%`）
- **显式视觉焦点（`visual_focus`：高亮/指针/窗口/激活边）**：`65 / 74`（`87.8%`）→ 9 题缺失显式高亮（典型如 GPTQ 残差接力：三帧 `values: [5,5,5]` 无 `highlights`，画面呈现 3 根静止灰柱）
- **字幕与画面数据一致（`caption_data_alignment`）**：`66 / 74`（`89.2%`）
- **上下文状态条/标签齐全（`context_richness`）**：`65 / 74`（`87.8%`）
- **全门禁通过率（基线）**：`57 / 74`（`77.0%`）→ **待通过标准提示词 + 渲染器自动增强推进至 ≥ 90%**

---

## 2. Canvas 动画五项可计算门禁 (`canvas-animation-quality`)

所有新出题（Web AI `format.md`、站内出题助手 `api/problem_content.py`、每日见闻 `api/daily_lessons.py`）生成的 ` ```viz ` JSON 动画必须满足以下 5 项可自动验收门禁：

### Gate 1 — 叙事弧线与最低帧数（`min_frames >= 3`）
- 合法 JSON，至少 3 帧 `frames`（完整覆盖 **初始态 Setup → 关键变化 Transition → 最终结果/边界验证 Outcome**），直接采用 **示例 1 的真实数据**，每帧配 1 句清晰短解说 `caption`。
- 不限制画布类型名：优先选用 `tree` / `linked_list` / `array` / `bars` / `matrix` / `graph` / `steps` 或自由元素画布 `canvas`（`elements`），前端自适应渲染器确保零空白。

### Gate 2 — 帧间真实演进（`frame_progression`）
- 任意相邻两帧的**非字幕渲染字段**必须发生真实变化（数值更新、节点/柱条状态切换、指针移动、窗口缩放、激活边推进或 `state` 变量演化）。
- **反例禁止**：3 帧反复写同一个 `values: [5, 5, 5]` 却既不更新数值也不切换 `highlights` / `pointers` / `state`。

### Gate 3 — 显式视觉焦点（`visual_focus`）
- 至少 `max(2, N - 1)` 帧必须显式标出「此刻正在处理哪里」，使用以下任一焦点字段：
  - `highlights`（`{"0": "done", "1": "active", "2": "muted"}`）
  - `active` / `queued` / `visited` / `found` / `masked`
  - `pointers`（如 `{"i": 1}`、`{"L": 0, "R": 2}`、`{"cur": "n2"}`）
  - `window` / `cutoff_index` / `threshold` / `active_edges` / `highlight_edges`
  - `stages[].status`（`"done"` / `"active"` / `"queued"` / `"danger"`）或 `elements`
- 统一语义色：`active`（橙色当前操作）、`queued`（蓝色待处理/窗口）、`done`/`visited`/`match`（绿色已完成）、`found`（紫色最终命中）、`danger`（红色失败/越界）、`muted`（灰暗忽略）。

### Gate 4 — 解说与画面同源一致（`caption_data_alignment`）
- `caption` 中提到的关键数字或阶段名称，必须在当前帧的渲染数据、`labels` 或 `state` 中**肉眼可见**。
- **反例禁止**：画面只有未标注的 `[5, 5, 5]`，而 `caption` 写 `5 取整到 4，残差 +1`——学习者在画布上完全看不到 `4` 与 `+1`。
- **正例示范**：在 `bars` / `array` 中同步给出更新后的值或 `highlights` + `pointers` + `state: {"carry": "+1", "current": 6, "chosen": 8}`，让画面与字幕一一对应。

### Gate 5 — 上下文变量栏与清晰标签（`context_richness`）
- 至少 `max(2, N - 1)` 帧包含可读上下文：`state` 键值对状态栏（如 `{"carry": "+1", "need": 20, "count": 1}`）、`labels` 坐标/项标签、`pointers` 或 `aux` 辅助轨。
- 避免匿名裸数字堆砌，让学习者 3 秒内核对每个中间变量。

---

## 3. 前端渲染器自动保底能力（零空白 + 自动差异聚焦）

为了同步提升历史存量题目的观看体验，`web/src/components/canvas-visualizer.tsx` 内置两项无损增强：
1. **散落标量自动升级为状态栏（`extractEffectiveState`）**：当旧题把 `carry`、`current`、`chosen`、`label`、`need`、`ok` 等状态字段直接写在帧顶层而非 `state` 对象内时，渲染器自动将其汇总为底部 `state` 胶囊显示。
2. **帧间自动差异高亮与指针聚焦（`enrichFrameWithVisualFocus`）**：当某帧遗漏 `highlights` / `pointers` 时，自动对比上一帧高亮发生变化的元素；若数组/柱值保持不变，则按当前步骤索引自动将已处理项标为 `done`（绿）、当前项标为 `active`（橙）并标注 `cur` 指针。

---

## 4. 工具箱与契约「每条一卡」排版规范

在题面 Markdown 中，`### 可用工具箱`（`API & Definition Toolbox`）与 `### 契约 / 规则与契约 / 任务与规则`（`Contract`）严禁混成密密麻麻的普通无序列表：
- **前端结构化卡片渲染（`web/src/lib/markdown-section-cards.ts`）**：自动识别工具箱（暖橙色左竖条）与契约（冷天蓝色左竖条）小节，把每一条列表项渲染为独立间距卡片；自动提炼前置术语/维度徽章，并将工具箱中的 `例：...` / `e.g. ...` 放入卡片底部的清晰示例条。
- **编写格式建议**：
  - 工具箱每条：`` - `术语或API`：一句话大白话定义（是什么/为什么用）。例：`输入` → `输出`。 ``
  - 契约每条：`- 维度标签（如 输入 / 返回 / 空输入 / 边界 / 简化）：一条独立约束或规则。`
