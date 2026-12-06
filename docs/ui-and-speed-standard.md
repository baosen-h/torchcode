# TorchCode 整站体验、分类与极速标准

> 先立可计算标准、先测冻结基线、再按优先级优化，并用同一脚本同口径复测前后差异。

## 1. 整站 7 大支柱

| 支柱 | 核心标准 ID | 负责范围 |
| --- | --- | --- |
| 1. 分类与信息架构 | `taxonomy-health`、`library-category-coverage` | 两级分类粒度、双语完整、零空类 |
| 2. 字体与界面工效 | `ui-typography-readability`、`ui-design-consistency`、`ui-document-ergonomics` | 字号行高、暗色暖橙变量、Ctrl+K、文档折叠 |
| 3. 极速响应体验 | `speed-flash-feel`、`library-*`、`problem-*` | 桌面/手机冷加载 P75、gzip 压缩、快捷键 |
| 4. 无压探索与能力边界 | `learning-discovery-flow`、`ability-*` | 新主题发现、零配额压迫、证据门控 |
| 5. AI 与内容生产 | `content-learnability-and-prompt`、`daily-*`、`cost-*` | 原生出题标准、每日续航、审稿效率、硬成本顶 |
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
