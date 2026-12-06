# TorchCode 数据库设计

数据库优化与验收采用 [数据库评测标准 v1](database-evaluation.md)。标准列出 SQLite、YCSB、TPC 与 LDBC 的公开依据，分别评价正确性、隔离、恢复与实际业务性能，未测试项目不计作通过。

## 现有数据库

TorchCode 使用 SQLite 和嵌入式 LadybugDB。账户数据库保存账户、登录会话、验证码、邀请和头像。应用按账户选择学习工作区。站点所有者、成员和访客各有相应的工作区文件，题目与阅读数据按工作区访问。每日见闻使用共享出版内容，个人做题和阅读位置由工作区保存。

| 业务 | 数据位置 | 关系 |
| --- | --- | --- |
| 账户与会话 | `accounts`、`sessions`、`invitations`、`account_invitations`、`account_avatars`、`auth_attempts`、`email_codes` | 数据保存在独立的账户 SQLite 文件 |
| 题目与作答 | 内置题目录、`custom_tasks`、`progress`、`task_titles`、`learning_reviews` | 用题目 ID 关联。内置题定义来自代码，因此这些关系由应用校验 |
| 题目分类 | `categories`、`task_categories` | 一题可进多个分类。题集按有序 JSON 存放题目和章节，作答状态按题目 ID 共享 |
| 每日出版 | `daily_issues`、`daily_lesson_drafts` | 按日期保存发布档案和可重试草稿 |
| 文件与阅读 | `documents`、`document_categories`、`images` | 文档可引用一个主题，主题可以被多个文档引用。原始文件、预览与阅读位置存于文档记录，题图由独立表管理 |
| 模型与 MCP | `model_connections`、`mcp_access_tokens` | 部署的主学习库保存加密的模型连接和 MCP 令牌摘要 |
| 主题图谱 | LadybugDB 的 `Topic`、`Adjacent` | 存储主题边、候选关系和站点所有者的推荐排序 |

## 在线表关系图

在架构页选择 SQLite + LadybugDB，可进入数据库视图。模块按账户、练习、文档、出版、工具和知识图谱导航。关系标明 SQLite 外键、应用校验、JSON 引用或图关系。

## 文档改造

```mermaid
erDiagram
    DOCUMENT_CATEGORIES o|--o{ DOCUMENTS : "主题"
    DOCUMENT_CATEGORIES {
        text id PK
        text name_zh
        text name_en
        text key_zh UK
        text key_en UK
    }
    DOCUMENTS {
        text id PK
        text category_id FK
        text name "原件文件名"
        text title_zh
        text title_en
        blob content
        blob preview
        integer page
        integer zoom
    }
```

- 分类保存在各自的工作区内。中英文名称经 Unicode 规范化后去重，用独立 ID 关联文档。按分类、创建时间查询有对应索引。
- 界面按当前语言显示相应标题。旧文件和没有显示标题的文档用原文件名展示。搜索同时匹配两种标题、原文件名和主题。上传文件中的字节、阅读位置、下载文件名各有自己的用途。
- Agent 读取短摘录，按批次生成建议，每个批次沿用已有主题和前批次建议。确认应用时检查文档的文件名、双语标题和分类是否仍与预览时一致，然后在同一个 SQLite 事务写入。阅读位置不参与版本校对。
- 首次打开旧工作区时，增量迁移加入两列显示标题、一个可空外键及对应分类表。旧文档初始显示为未分类。迁移与 \`schema.documents.bilingual-organization.v1\` 记录在同一事务提交，已升级的工作区可跳过该迁移。

## 接下来的设计

| 优先级 | 设计 | 采用条件 |
| --- | --- | --- |
| 首先 | 按版本管理 SQLite 结构迁移，给每次迁移配旧库升级检查 | 下次新增或调整表时逐步收拢现有启动逻辑 |
| 其次 | 将文档查询移到服务端，按分类和时间分页。若需要正文检索，再用 FTS5 建索引 | 文档列表响应或搜索的采样耗时达到需要优化的水平 |
| 其后 | 将题集的有序题目拆成 `study_plan_items`，以题集、位置和题目 ID 表达关系 | 出现按题反查、跨题集维护或并发编辑需求时 |
| 按需 | 将文档文件与阅读记录进一步拆表，评估附件迁移到对象存储 | 实际观察到数据库备份时长、文件容量或 I/O 成为瓶颈时 |

SQLite 继续作为现阶段的主数据库。按查询和备份负担推进调整，先统一文档分类的关系和写入方式。

在 DBX 中选择 SQLite 并打开通过 SQLite Backup API 生成的工作区副本，可以查看表、外键和索引。账户、成员、访客库须分别检查，因为它们是独立文件。[DBX](https://dbxio.com/cn)


## SQLite、DBX 与 Agent

SQLite 是网站实际读写数据的引擎。DBX 可以打开 SQLite，提供浏览结构、运行查询、结构对比界面，也可通过 MCP 向 Agent 提供查询工具。网站继续直接访问 SQLite。人工核对表结构可以用 DBX。Agent 若只需在一个库执行固定的迁移或查询，直接使用 SQLite 就够了。需要用一套权限管理和查询工具访问多种数据库时，可以接 DBX MCP。

课程题包的发布使用稳定题目 ID。启用课程同步后，应用在事务中添加新题与题集条目并记录版本。库里已有题目的内容和进度按原 ID 读取。架构变更通过相同的题目 ID 跳转。


## 现有查询的优化

PDF 的 HTTP 分段读取使用 SQLite 增量 BLOB 接口，直接按字节偏移读所需片段。完整下载、HEAD 和旧版 Python 都有对应的读取路径。分段元数据和字节来自同一个读事务。

题目与分类的关联表已有按题目索引。本轮加入以分类 ID 开头的覆盖索引，供按分类读取题目、统计及合并分类时使用。初始化时自动建立索引。

在部署服务器上，用 24 MiB 的合成文件交替测量 120 组 64 KiB 区间。查询中位耗时从 11.6 ms 降至 3.0 ms，两种路径返回的字节逐段一致。该数据只覆盖数据库读取，不含浏览器、网络与 PDF 渲染。EXPLAIN QUERY PLAN 也确认分类查询由扫描变为覆盖索引查找。
