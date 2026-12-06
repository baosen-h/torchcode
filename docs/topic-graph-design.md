# TorchCode 题目宇宙选型

## 当前决策

使用嵌入式 LadybugDB 存储主题节点、主题边和所有者的候选探索顺序。主题标签、匹配规则和外部练习由 `universe-map.json` 提供，题库及解题证据来自 SQLite 工作区。初次打开图谱会创建本地图文件并导入预设边，后续可用能力边界 Agent 手动刷新推荐顺序。候选有对应题目后，该连线转为实线。迁移时备份 `library.topic-graph.lbug`，并在复制前停止写入。

视觉上采用 Neo4j Bloom 的搜索、图面和选中项详情，以 Obsidian Graph 的局部图控制密度。总览只显示主题节点和细线。选中主题后显示该区域的题目节点和相邻边。未覆盖区域用虚线节点表示。键盘和触屏可以用右侧列表浏览全部主题与题目。 [Neo4j Bloom](https://neo4j.com/docs/bloom-user-guide/current/) · [Obsidian Graph](https://obsidian.md/help/plugins/graph)

## 存储与渲染方案

| 方案 | 可解决的问题 | 引入成本 | 当前判断 |
| --- | --- | --- | --- |
| SQLite | 账户、题库、文档和练习记录。 | 沿用工作区数据和既有 API。 | 工作区。 |
| Neo4j | 用 Cypher 表达多跳属性关系，配合 Bloom 做交互探索。 | 独立实例、权限、同步及备份。 | 如果跨题目、课程、文档的多跳查询变成常用功能，作为候选。 |
| Kuzu 与 LadybugDB | 本地嵌入式 Cypher，用图关系表达相邻主题。 | 第二份持久化文件。Kuzu 原仓库已归档。 | 采用 LadybugDB 承载知识图谱。 |
| Dgraph、JanusGraph、NebulaGraph | 解决分布式图查询和扩容。JanusGraph 可组合外部存储和索引后端。 | 部署和运行维护较重。 | 当前工作区规模与访问模式缺少采用依据。 |
| Cayley | 通用图存储及多种后端。 | 需要接入、同步和维护另一套查询。 | 当前题目与主题关系可由已有工作区表达。 |
| Cytoscape.js、Sigma.js | Cytoscape.js 提供布局、图算法和选择交互。Sigma.js 面向大量节点的 WebGL 绘制。 | 更换前端渲染，需要实测交互与包体。 | 当前节点可用浏览器原生控件。需要更丰富的布局时先试 Cytoscape.js，节点密度增长后比较 Sigma.js。 |

资料见 [SQLite 递归查询](https://sqlite.org/lang_with.html) · [Neo4j](https://github.com/neo4j/neo4j) · [Kuzu](https://github.com/kuzudb/kuzu) · [LadybugDB](https://github.com/LadybugDB/ladybug) · [Dgraph](https://github.com/dgraph-io/dgraph) · [JanusGraph](https://github.com/JanusGraph/janusgraph) · [NebulaGraph](https://github.com/vesoft-inc/nebula) · [Cayley](https://github.com/cayleygraph/cayley) · [Cytoscape.js](https://js.cytoscape.org/) · [Sigma.js](https://www.sigmajs.org/)。

## 其余项目适用的位置

- **Jena、Protégé、OWL API、Owlready2**适用于 RDF、OWL 本体的编辑、查询或推理。如果需与语义网标准交换知识，再设计本体和映射。 [Jena](https://jena.apache.org/) · [Protégé](https://protege.stanford.edu/) · [OWL API](https://github.com/owlcs/owlapi) · [Owlready2](https://owlready2.readthedocs.io/)
- **OwnThink、Awesome Knowledge Graph**分别提供通用语料与资源索引。题目主题和先修关系需要依据课程目标和解法，适合继续使用小型人工目录。 [OwnThink](https://github.com/ownthink/KnowledgeGraph) · [Awesome Knowledge Graph](https://github.com/totogo/awesome-knowledge-graph)
- **Graphify、GitNexus、VeritasGraph、KGGen**分别提供内容图、代码关系或知识图谱生成与检索方面的参考。如果将来从题解自动提取先修关系，可用人工标注抽样评价边的准确率和漏检率，再决定是否引入。 [Graphify](https://github.com/Graphify-Labs/graphify) · [GitNexus](https://github.com/abhigyanpatwari/GitNexus) · [VeritasGraph](https://github.com/bibinprathap/VeritasGraph) · [KGGen](https://github.com/stair-lab/kg-gen)

