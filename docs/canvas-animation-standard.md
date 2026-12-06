# Canvas 动画图解与卡片渲染规范 (`canvas-animation-quality` · 历史兼容版)

> **适用范围**：新出题统一遵循 `docs/prompt-and-learnability-standard.md`（内置题原生风格，**不再要求 `viz` 动画与工具箱段落**）。本规范仅用于兼容和巡检历史存量 ` ```viz ` 题面与前端渲染器保底能力。

## 1. 历史 ` ```viz ` 块 5 项巡检门禁

| Gate | 规则 |
| --- | --- |
| **1. 叙事帧数** | 合法 JSON，`frames >= 3`（Setup → Transition → Outcome），每帧配简短 `caption` |
| **2. 帧间演进** | 相邻两帧非字幕渲染字段必须发生真实变化（数值、高亮、指针、窗口或 `state`） |
| **3. 显式焦点** | 至少 `max(2, N - 1)` 帧包含焦点字段（`highlights`/`pointers`/`active`/`window`/`stages[].status`/`elements`） |
| **4. 字幕同源** | `caption` 提及的关键数值或阶段须在当前帧数据、`labels` 或 `state` 中可见 |
| **5. 上下文完整** | 至少 `max(2, N - 1)` 帧包含 `state` 状态栏、`labels`、`pointers` 或 `aux` |

## 2. 前端无损渲染保底

- **`canvas-visualizer.tsx`**：`extractEffectiveState` 自动把帧顶层散落标量升级为底部 `state` 胶囊；`enrichFrameWithVisualFocus` 为缺高亮旧帧按帧间差异自动标注 `done`/`active`/`cur` 指针；支持无级缩放/平移/全屏与自由画布零空白适配。
- **`markdown-section-cards.ts`**：历史题面中的「可用工具箱」（暖橙条）与「契约」（冷蓝条）小节自动渲染为独立卡片并拆分术语徽章与底部示例条。
