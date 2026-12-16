# TorchCode 出题标准（内置题原生风格）

> 对齐 `#06 Multi-Head Attention`、`#13 GPT-2 Block`、`#14 KV Cache`、`#29 Adam`：短、准、同类归组、句式统一、逻辑闭合。

## 1. 统一结构（按需选块，禁止中英混拼）

1. **开头**：1 句目标 + 可选 1 条公式（仅用 `$...$` / `$$...$$`）。
2. `### 架构` / `### Architecture`（多步/模型结构题可选）：2–6 行纯文本数据流伪代码 + 张量形状注释。
3. `### 函数签名` / `### Signature`：紧凑 Python 签名，函数体内用 `#` 注释写清输入形状与返回键。
4. `### 行为要求` / `### Requirements`（纯行为契约与边界约束，绝不写具体 API 实现步骤）：每条只写一个原子事实（不用分号拼接，条数不限）。
5. `### API 实现步骤` / `### API Implementation Steps`（纯实现配方，不再单开重复的 `### 子模块与辅助组件` / `### Components` 小节）：有自建子模块或辅助函数时直接在本节开头逐个写清 `__init__`（权重初始化/buffer）与 `forward`/逻辑，再覆盖主类 `__init__`、`forward` 及每个入口函数，按 **校验 → 初始化 → 主流程 → 返回** 顺序排列。
6. **提示（可选）**：中文 `> **提示**` / 英文 `> **Hint**`，1–2 句高密度核心公式或速记。

## 2. 统一句式与同类归组

同类条款必须集中放在一起，使用同一种代码式句式（去掉“用……创建 / 调用…… / 将…… / 当……时”等冗余词）：

| 类别（按此顺序排列） | 统一句式 / 符号 | 示例 |
| --- | --- | --- |
| ① 继承与声明 | `` `name`: `expr` `` / `` `var` = `expr` `` | `` `self.ln1`, `self.ln2`: `nn.LayerNorm(d_model)` `` |
| ② 条件分支 | `` `if cond`: `action` `` / `` `else`: `action` `` | `` `if temperature == 0.0`: `torch.argmax(logits)` `` |
| ③ 行为约束 | **加粗关键词** + 简短说明 | 注意力必须**严格因果**（上三角 `masked_fill(-inf)`） |
| ④ 顺序流水 | `a` → `b` → `c` | `optimizer.zero_grad()` → `loss.backward()` → `optimizer.step()` |
| ⑤ 返回与异常 | `` `dict`: `{...}` `` / `` `if invalid` → `ValueError` `` | `` `if steps <= 0` → `ValueError` `` |

## 3. 代码、示例与测试

- **`initial_code`**：仅保留精简 `import`（不写 `from __future__ import annotations`、`typing` 竖排墙），紧接 `# ✏️ YOUR IMPLEMENTATION HERE`，为所有主类/辅助类给出紧凑骨架与 `pass  # <简短提示>`（不用 `raise NotImplementedError`）。
- **`categories`**：采用两级写法 `"一级领域/二级子类"`（如 `["算法与数据结构/DFS"]`、`["注意力与模型结构/KV Cache"]`），优先复用现有领域与子类，不填来源专栏（如 `每日见闻`）。
- **`examples`**：≥2 组具体可手算微样例（系统自动渲染）；**`solution` / `solution_en`**：统一采用 6 段式深透题解（禁止只贴裸代码），包含 `### 背景与直觉` / `### Context & Intuition` + `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace` + `### 完整代码` / `### Complete Code`（` ```python ``` `）+ `### 复杂度分析` / `### Complexity Analysis` + `### 常见误区` / `### Common Pitfalls` + `**一句话记住**` / `**Key Takeaway**`；**`test_cases`**：≥3 条确定性 `assert`。
- **单一事实源（SSOT）**：`api/problem_content.py`（`QUALITY_RULES`、`PROBLEM_AUTHORING_SPEC_ZH`、`build_canonical_example_problem`）与 `web/public/problem-import/format.md` 同源，供题库出题助手、题库 Web AI 格式指南与「从文档/内容创建项目」共用。
