# TorchCode 整站体验、分类与极速标准

> 先立可计算标准、先测冻结基线、再按优先级优化，并用同一脚本同口径复测前后差异。

## 1. 整站 7 大支柱

| 支柱 | 核心标准 ID | 负责范围 |
| --- | --- | --- |
| 1. 分类与信息架构 | `taxonomy-health`、`library-category-coverage` | 两级分类粒度、双语完整、零空类 |
| 2. 字体与界面工效 | `ui-typography-readability`、`ui-design-consistency`、`ui-document-ergonomics` | 字号行高、暗色暖橙变量、Ctrl+K、文档折叠 |
| 3. 极速响应体验 | `speed-flash-feel`、`library-*`、`problem-*` | 桌面/手机冷加载 P75、gzip 压缩、快捷键 |
| 4. 学习发现与自主交付 | `learning-discovery-flow`、`wishpool-autonomous-loop` | 无压主题发现、零配额压迫、许愿池全链路交付 |
| 5. 出题、视觉与本机伴侣 | `content-learnability-and-prompt`、`visual-assets-cohesion`、`local-companion-utf8` | 多语言出题规范、视觉资产沉浸度、WSL2 UTF-8 零乱码 |
| 6. 数据与运行环境 | `db-*`、`ops-disk-headroom`、`env-rationality` | 15m RPO / 5m RTO、磁盘余量、环境能力标识 |
| 7. 治理与协作发布 | `process-priority-score`、`release-*` | 优先级打分、饱和封存、6 项上线门禁 |

## 2. 分项可计算门禁

| 标准 | 硬性阈值 / 约束 | 验收脚本 |
| --- | --- | --- |
| **`taxonomy-health`** | 两级结构：`8–14` 个一级领域 (`domain`) + 可复用二级子类 (`#topic`) + 独立来源专栏 (`track`)；`empty_categories == 0`；`bilingual_complete == 100%`；出题用 `"Domain/Topic"` 不填 `track` | `audit_live_standards.py` |
| **`ui-typography-readability`** | `.markdown-body p` 字号 `>= 15px`、行高比 `>= 1.65`；核心可见控件字号 `>= 12px`；`Inter` + `JetBrains Mono` (`display: swap`) + 中文回退栈 | `audit_ui_and_ux.py` |
| **`ui-design-consistency`** | 统一暗色暖橙语义变量（`--surface-*`/`--border-subtle`/`--accent-warm`）；顶栏主导航 `<= 6`（保留顶栏不做 Zen Mode）；`Ctrl+K` 聚焦 `<= 150ms` | `audit_ui_and_ux.py` |
| **`ui-document-ergonomics`** | `1280px` 可折叠边栏（展开阅读宽度 `+20%+`）；正文选区悬浮快捷操作；`/documents` 支持 SSR；`390px` 横向溢出 `== 0px` | `audit_ui_and_ux.py` |
| **`speed-flash-feel`** | `library-desktop <= 200ms`、`problem-desktop <= 220ms`、`library-mobile <= 1250ms`、`problem-mobile <= 1350ms`；`/api/library?view=search` gzip 比 `<= 0.35`；支持 `Ctrl+Enter` 运行 | `measure_quality.py` |
| **`env-rationality`** | `/api/environments*` 暴露 `has_torch`/`has_numpy`；`/api/environments/current` 内存缓存且 P95 `<= 15ms`；云端 Linux 隐藏 Windows 路径占位 | `audit_live_standards.py` |

## 3. 简短清晰 UI 硬规范（Short & Clear UI Gate）

| 规则 | 硬性约束 | 反例（禁止） |
| --- | --- | --- |
| **零重复入口** | 同一页面/功能在同屏只出现 1 次；顶栏已有入口不在页头重复放按钮 | 顶栏已有「项目库」，页头又重复放一个「项目库」入口按钮 |
| **列表优先于窄卡片** | 数据集合默认用宽幅清爽列表/表格（`<= 6` 列，时间列仅显示紧凑日期/空白 `—`）；窄卡片只用于 2–4 列视觉总览 | 1 个 340px 窄卡片孤零零飘在黑屏左边，塞满蛇形文件名胶囊，或满屏「尚未打开」 |
| **删空列与低频噪点** | >70% 空白列与每行重复的破坏性操作列移入详情页；计数为 0 的辅助项默认隐藏；运维诊断条沉底 | 表格放整列空白「来源」、15 个重复「删除」按钮、页顶挂多行运维预算框 |
| **单屏 1 个主动作** | 每屏最多 1 个暖橙主按钮（`button-primary`）；辅助 AI 面板/侧栏默认折叠或按需弹窗，不常驻挤占画布 | 同一屏同时出现 3 个以上亮橙实心主按钮，或常驻大横幅挤占主画布 |
| **贴右微弱滚动条（PageShell）** | 外层滚动容器必须 `width: 100%` 贴浏览器最右边缘（内层限宽），统一 `6px` 透明槽低对比滑块 | 把 `max-width` 写在 `overflow-y: auto` 容器上导致 10px 亮灰滚动条悬在页面中间 |
| **零残句截断** | 宁删 2 个低价值列，也保证标题与主分类完整可读；下拉列表项 `<= 15`（超量改两级筛选） | 60 项原生 `<select>` 冲出屏幕，或表格标题/分类全变成 `…` |
