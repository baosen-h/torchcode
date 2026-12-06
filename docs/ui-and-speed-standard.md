# 整站设计总纲：分类体系、UI、字体、文档、环境与极速标准（先立标准，再做优化）

> **最高原则**：整站所有维度必须先有顶层、完整、可计算的量化标准与自动化基线测量，再按优先级实施优化，并用同一脚本复测前后差异；不再头疼医头、零散打补丁。

## 整站 7 大设计支柱总览

| 支柱 | 负责范围 | 核心可计算标准 |
| --- | --- | --- |
| **1. 信息架构与分类体系** | 分类粒度、去重、双语完整、导航层级 | `taxonomy-health`、`library-category-coverage` |
| **2. 视觉、字体与阅读工效** | 字体排版、语义色彩、空间布局、文档阅读器、无障碍 | `ui-typography-readability`、`ui-design-consistency`、`ui-document-ergonomics`、`ui-viewport-and-clarity`、`q-accessibility` |
| **3. 极速响应体验** | 桌面/手机冷加载、交互时延、传输压缩、缓存 | `speed-flash-feel`、`library-*`、`problem-*`、10 项 `*-time` |
| **4. 无压探索与能力边界** | 新主题发现、零数字压迫、题目宇宙路径、证据门控 | `learning-discovery-flow`、`ability-*` |
| **5. AI 交互与内容生产** | 提示词治理、题目易读/快学度、每日见闻续航、审稿效率、成本账本 | `content-learnability-and-prompt`、`daily-source-runway`、`daily-review-efficiency`、`ai-interactive-reliability`、`cost-*` |
| **6. 数据、灾备与运行环境** | 数据完整性、隔离、15m RPO / 5m RTO、磁盘余量、环境合理性 | `db-*`、`ops-disk-headroom`、`env-rationality` |
| **7. 治理与优先级决策** | 先立标准再优化、优先级打分、饱和封存、透明发布 | `process-priority-score`、`release-*` |

---

## 0. 分类体系健康度标准 (`taxonomy-health`)

- **目标**：分类用于帮助用户按**清晰的大知识域**发现与组织内容，绝不退化成几十上百个只有 1 道题的碎标签垃圾堆。
- **可计算验收指标**（由 `scripts/audit_live_standards.py` 实时计算）：
  1. **分类总量受控**：活跃分类总数 `10 <= total_categories <= 24`（大类清晰、一屏可扫，不再膨胀到 90+）。
  2. **零空分类**：`empty_categories == 0`（无 0 题僵尸分类）。
  3. **低碎片率**：仅含 1 道题的孤立分类占比 `singleton_ratio <= 15%`（防止把「快排/归并/堆排」「优化器/AdamW/训练循环」无限切碎）。
  4. **双语标签完整**：`bilingual_complete_ratio == 100%`（每个分类均具备非空 `name_zh` 与 `name_en`）。
  5. **防膨胀护栏**：AI 自动归类与整理提示词明确要求优先归入既有大类，禁止为单题新建细碎分类；归并整理必须「先预览、可回滚、不丢题」。

---

## 1. 字体与阅读舒适度标准 (`ui-typography-readability`)

- **目标**：让用户坐下来阅读题面、每日见闻与技术文档时清晰、舒展、不累眼，同时不引入阻塞渲染的字体闪烁。
- **可计算验收指标**（由 `scripts/audit_ui_and_ux.py` 自动测量）：
  1. **阅读正文规格**：`.markdown-body p` 计算字号 `>= 15px`，行高比 `lineHeight / fontSize >= 1.65`。
  2. **最小可读字号底线**：核心页面可见交互控件与表格单元格（`button, a, input, select, th, td, label`）最小字号 `>= 12px`（不再出现 `10px–11px` 过小文字）。
  3. **字体家族与零闪烁**：使用 `next/font` 加载 `Inter` 与 `JetBrains Mono`（`display: "swap"`），搭配完整中文字体回退栈（`PingFang SC / Hiragino Sans GB / Microsoft YaHei / Noto Sans SC`）。

---

## 2. 界面一致性与零摩擦导航标准 (`ui-design-consistency`)

- **目标**：全站像同一套克制、温暖的工作台；同时保留完整的顶栏与网页问答自由度（**不提供强隐藏导航的 Zen Mode**），不施加任何打卡或配额数字压力。
- **可计算验收指标**：
  1. **语义化设计变量**：`globals.css` 定义统一表面与边框变量（`--surface-0`, `--surface-1`, `--surface-2`, `--border-subtle`, `--accent-warm`），消除跨页暗底色与圆角割裂。
  2. **核心学习入口直达**：顶部主导航数量 `<= 6`，直接包含核心学习空间（`题库`、`题目宇宙`、`题集`、`每日见闻`、`文档`），低频运维项不抢占学习主航道。
  3. **全局快速跳转 (`Ctrl+K` / `⌘K`)**：任意页面按快捷键即可打开全局搜索面板直达题目/文档/题集/新主题，打开到输入框聚焦耗时 `<= 150ms`。

---

## 3. 文档阅读工效标准 (`ui-document-ergonomics`)

- **目标**：读论文或长文档时视野宽敞、选段转练习顺手、首次打开无需白屏等待。
- **可计算验收指标**：
  1. **可折叠文档边栏**：桌面端（`1280px`）提供侧边栏折叠按钮（`aria-expanded`），折叠后阅读区宽度提升 `>= 20%`。
  2. **选区悬浮操作**：选中文档正文文字时，在选区附近提供快捷操作（复制 / 选段出题），无需往返顶部工具栏。
  3. **首屏与移动端**：`/documents` 支持服务端首屏预取；`390px` 移动端横向溢出 `= 0px`。

---

## 4. 极速响应体验标准 (`speed-flash-feel`)

- **目标**：点击即响应、切页如闪电，尽量消除好奇心与动手写代码之间的等待。
- **可计算验收指标**（由 `scripts/measure_quality.py` 与 `scripts/audit_ui_and_ux.py` 实测）：
  1. **桌面冷加载 P75**：`library-desktop <= 200 ms`，`problem-desktop <= 220 ms`。
  2. **模拟手机冷加载 P75**：`library-mobile <= 1250 ms`，`problem-mobile <= 1350 ms`。
  3. **传输压缩**：`/api/library?view=search` 启用 `gzip` 压缩，`压缩后字节 / 原始字节 <= 0.35`。
  4. **同页快捷键响应**：做题页支持 `Ctrl+Enter` 运行测试、点击或快捷键触发响应无多余网络阻塞。

---

## 5. 运行环境合理化标准 (`env-rationality`)

- **目标**：运行环境开箱即用、不误伤内置 PyTorch 题、不向云端 Linux 用户暴露本机 Windows 路径噪音、不拖慢每次切题。
- **可计算验收指标**：
  1. **能力可见性**：`/api/environments` 与 `/api/environments/current` 返回明确能力标识（`has_torch`, `has_numpy`），界面直接标注该环境是否可跑内置 PyTorch 题。
  2. **零重复开销**：`/api/environments/current` 内存缓存且客户端不再在每次窗口失焦/聚焦时无条件重拉，接口 P95 `<= 15 ms`。
  3. **平台合理化**：Linux 云端环境下隐藏 Windows 路径示例（`E:\...`），低频环境管理与高频学习导航分离（保留一键直达入口）。
