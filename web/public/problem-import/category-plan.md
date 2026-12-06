# TorchCode 两级分类体系 Web AI 整理与子类生成指南

> 将本指南与导出的分类/题目 JSON 一起发给任意 Web AI（ChatGPT / Gemini / Claude），再将 AI 返回的 JSON 粘贴或上传至「分类管理 → Web AI 整理」预览并应用。

## 整理指令

请分析下面给出的 TorchCode `categories`（含 `id`、中英文名、`parent_id`、`kind` 与题数）与 `tasks`（含每道题的 `id`、`title`、`title_en`、`summary` 与当前 `category_ids`），输出一份**可直接应用的合法 JSON**（不要外层 Markdown 代码围栏与多余说明）：

```json
{
  "format": "torchcode-category-plan",
  "version": 1,
  "create_domains": [
    {"ref": "dom_algo", "name_zh": "算法与数据结构", "name_en": "Algorithms & Data Structures", "kind": "domain"}
  ],
  "create_topics": [
    {"ref": "topic_dfs", "name_zh": "DFS", "name_en": "DFS", "parent_id": "dom_algo"},
    {"ref": "topic_kv_cache", "name_zh": "KV Cache", "name_en": "KV Cache", "parent_id": "已有推理大类ID"}
  ],
  "merges": [{"from_id": "重复同义词分类ID", "into_id": "保留分类ID或ref"}],
  "renames": [{"id": "保留分类ID", "name_zh": "规范中文名", "name_en": "English Name"}],
  "set_hierarchy": [
    {"id": "现有大类ID", "parent_id": null, "kind": "domain"},
    {"id": "现有细分标签ID", "parent_id": "dom_algo", "kind": "topic"},
    {"id": "每日见闻ID", "parent_id": null, "kind": "track"}
  ],
  "add_tags": [
    {"task_id": "题目ID_1", "category_ids": ["topic_dfs"]},
    {"task_id": "题目ID_2", "category_ids": ["topic_kv_cache"]}
  ],
  "delete_empty": ["0题空废分类ID"],
  "order": ["一级领域ID_1", "topic_dfs", "一级领域ID_2", "topic_kv_cache", "每日见闻ID"]
}
```

## 核心整理原则（含根据题目重建二级子类）

1. **三层语义清晰分离**：
   - **`domain`（一级领域，约 8–12 个）**：顶层知识大块（`parent_id: null`），例如 `算法与数据结构`、`Python 与基础算子`、`注意力与模型结构`、`优化与训练`、`推理与量化部署`、`强化学习与对齐`、`Agent 与系统工程`、`安全与护栏`、`前端与可视化`。缺少合适大类时用 `create_domains` 新建。
   - **`topic`（二级子类 / 细分技法，挂在对应 `domain` 下）**：具体算法或核心机制标签（如 `DFS`、`BFS`、`双指针`、`滑动窗口`、`单调栈`、`动态规划`、`二分查找`、`链表`、`二叉树`、`图论`、`KV Cache`、`量化`、`RoPE`、`LoRA`、`BPE 分词`、`归一化`、`损失函数`、`采样解码`、`MoE`、`检查点与训练循环`、`RLHF 与对齐`、`护栏与验证`）。
   - **`track`（来源专栏，`parent_id: null`）**：`每日见闻`、`技术回顾` 等设为 `kind: "track"`，与知识点视觉分离。

2. **根据 `tasks` 的 `title` / `title_en` / `summary` 自动重建缺失的二级子类**：
   - 如果之前的细分类已被合并消失，请**逐题阅读 `tasks` 的标题与摘要**，提炼出该题所属的具体技法/机制：
     - 用 `create_topics` 创建缺失的二级子类（每个子类指定清晰的 `ref`、`name_zh`、`name_en` 与所属一级领域 `parent_id`）；
     - 用 **`add_tags`** 将对应 `topic` 的 `ref`（或已有子类 ID）**增量补充**到匹配题目上。`add_tags` 只会追加标签，**绝不会覆盖或丢失题目原有的大类与 `每日见闻` / `技术回顾` 标签**。
   - 子类粒度要求：每个新建 `topic` 应当是可复用、适合专项刷题的标准技法名（优先覆盖 **≥ 2 道题**，或对 `DFS`、`KV Cache`、`LoRA`、`RoPE` 等核心经典技法即使仅 1 题也可建）；不要为某一道题的独特故事背景造一次性标签。
   - 已有细分标签不要粗暴合并进大类，直接通过 `set_hierarchy` 挂载到对应 `domain` 下即可。

3. **仅合并真正的重复项**：`merges` 仅用于合并同义词/重复写法（如 `优化器` 与 `优化器与调度器`）。

4. **严格遵守校验约束**：
   - 最多两级：只有 `kind: "domain"` 且 `parent_id: null` 的分类可作为 `parent_id`；`topic` 与 `track` 下不能再挂子类；
   - 所有 ID 必须来自输入 JSON 或本次 `create_domains` / `create_topics` 定义的 `ref`，**不得编造未定义 ID**；
   - 已合并移除的 `from_id` 不得再出现在 `into_id`、`renames`、`set_hierarchy`、`add_tags`、`order` 或 `reassign` 中；
   - `delete_empty` 仅放合并与重分配后**题数为 0** 的分类 ID；
   - 优先使用 `add_tags` 为题目补充二级子类；仅在某题原分类明显错误需要完全覆盖时才使用 `reassign`。
   - 通过 `renames` 补齐保留分类的双语名称；`order` 按学习路径排列（每个 `domain` 后紧跟其下 `topic`，最后排 `track`）。
