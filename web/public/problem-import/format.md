# TorchCode 题包格式与 Web AI 出题指南（内置题原生风格）

> 直接整篇复制发给任意 Web AI，末尾附上你想出题的主题、论文或代码即可。

## 出题指令（支持 Python / PyTorch / C / C++ 多语言）

**⚠️ 严格输出格式（最重要）**：
- **新建 / 整题导入**：返回 `{"format":"torchcode-problems","version":1,"problems":[...]}`（可选 `study_plan`）。
- **局部微调已有题目（极速省时，强烈推荐！）**：当用户只是想修改已有大题的**一小部分代码、公式、题解步骤、测试用例或直觉卡片**时，**严禁整题重写**！请改用超轻量 **`torchcode-problem-patch`** 补丁 JSON——只写要改的片段，其余未提及字段 100% 原样保留：

```json
{
  "format": "torchcode-problem-patch",
  "version": 1,
  "patches": [
    {
      "target_id": "原题 target_id（或填 problem_number 题号 / title 标题）",
      "edits": [
        {
          "field": "solution",
          "find": "原代码或原文中需要替换的唯一片段",
          "replace": "修改后的新片段"
        }
      ],
      "set": {
        "initial_code": "可选：仅需整段替换某个字段时才写，不改的字段全部省略"
      },
      "add_test_cases": [
        { "id": "edge-1", "name": "补充边界测试", "code": "assert ...", "enabled": true }
      ]
    }
  ]
}
```
> `edits[].field` 支持 `title` / `title_en` / `description` / `description_en` / `initial_code` / `solution` / `solution_en`；`set` 还支持 `intuition`、`examples`、`difficulty`、`categories`、`test_cases`；另支持 `remove_test_case_ids: ["old-id"]`。无论新建还是局部微调，都**严禁只输出裸 `.c`/`.cpp`/`.py` 源代码或多余寒暄**。

### 多语言（C / C++）题目约定
- 若题目是 **C / C++**（非 Python）：
  - `initial_code` 写紧凑的 C/C++ 代码骨架（包含必要 `#include` 与待实现函数 / `main`），用户可在编辑器右上角切换 `C` 或 `C++` 直接编译运行；
  - `solution` / `solution_en` 的 `### 完整代码` 块使用 ` ```c ` 或 ` ```cpp ` 给出完整可编译运行代码；
  - `test_cases`：若需一键「运行测试」自动断言，可写简短 Python 校验脚本（如通过 `subprocess` 调用 `gcc`/`g++` 编译运行用户代码或校验核心逻辑），或设为 `[]` 并在 `initial_code` 的 `main()` 中内置 `assert` 样例直接点「运行」验证。

每道题的 `description`（简体中文）与 `description_en`（英文）对齐 TorchCode 内置题（`#06 MHA`、`#13 GPT-2 Block`、`#14 KV Cache`、`#29 Adam`）——短、准、同类归组、句式统一、逻辑闭合：

1. **开头 + 统一小节名**：1 句目标 + 可选 1 条公式（仅用 `$...$` / `$$...$$`）；中文 `description` 统一使用 `### 架构`（多步/结构题可选）、`### 函数签名`、`### 行为要求`、`### API 实现步骤`（可选 `### 核心思路`）；英文 `description_en` 统一使用 `### Architecture`、`### Signature`、`### Requirements`、`### API Implementation Steps`（按需选块，条数不限，禁止中英混拼，且**不要单开重复的 `### 子模块与辅助组件` / `### Components` 小节**）。
2. **`### 函数签名` / `### Signature`**：紧凑 Python 签名，函数体内用 `#` 注释写清输入形状与返回结构。
3. **`### 行为要求` / `### Requirements`（纯行为契约与边界约束，绝不写具体 API 实现步骤）**：每条单事实，写清输入前提（如非负/已归一化/`None` 处理）、条件分支（`` `if cond`: `action` ``）、行为约束（**非原地**、**严格因果**、舍入/数值精度规则）与返回/异常契约。
4. **`### API 实现步骤` / `### API Implementation Steps`（纯实现配方 / API 脚手架，绝不复述行为要求，也不要另建 `### 子模块与辅助组件` / `### Components`）**：有自建子模块或辅助函数时直接在本节开头先写清 `__init__` 与 `forward`，再编号覆盖主类/入口函数；只写可执行的 API 组合步骤（前端会自动渲染为可折叠「API 实现步骤」脚手架卡片），顺序动作用 `→` 串联，且**所有变量名与 API 参数必须与 `solution` 完整代码严格一致**。
5. **折叠提示（可选）**：中文 `> **提示**` / 英文 `> **Hint**`，1–2 句高密度核心公式或速记。
6. **`initial_code`**：仅保留精简 `import`（不写 `from __future__ import annotations`、`typing` 竖排墙），紧接 `# ✏️ YOUR IMPLEMENTATION HERE`，为所有主类/辅助类给出紧凑骨架与 `pass  # <简短提示>`（不用 `raise NotImplementedError`）。
7. **两级分类（`categories`）**：TorchCode 采用「**一级领域 (`domain`) + 二级子类 (`topic`)**」两级体系（`每日见闻` / `技术回顾` 为独立来源专栏 `track`，出题不要填）。`categories` 推荐写为 **`"一级领域/二级子类"`**（如 `["注意力与模型结构/KV Cache"]`、`["算法与数据结构/DFS"]`、`["推理与量化部署/量化"]`），导入时会自动关联一级领域并在其下挂载/创建二级子类；优先复用下方附带的现有领域与子类名，仅在确有可复用细分技法时新增子类。
8. **示例、6 段式深透题解、测试、严格 JSON 转义与替换**：`examples` ≥2 组具体可手算微样例（系统自动渲染，正文不写 `<!-- torchcode:examples -->`）；`solution`（中文）与 `solution_en`（英文）**禁止只贴裸代码**，统一采用 6 段式深透结构：① `### 背景与直觉` / `### Context & Intuition`（为什么重要 + 朴素写法为何出错）、② `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace`（核心不变量 + 微型具体输入的手算/形状推演）、③ `### 完整代码` / `### Complete Code`（完整可运行的 ` ```python ... ``` ` 代码块）、④ `### 复杂度分析` / `### Complexity Analysis`（定义尺寸符号 + 时间/空间复杂度）、⑤ `### 常见误区` / `### Common Pitfalls`（2–3 条真实易错点与原因）、⑥ `**一句话记住**：...` / `**Key Takeaway**: ...`（1 句高密度口诀）；`test_cases` ≥3 条确定性 `assert`；`images: []`。**严格 RFC 8259 JSON 转义**：字符串内 LaTeX 反斜杠必须双写（如 `\\cdot`、`\\frac`、`\\sum`），换行写 `\n`，Python 字符串内优先单引号 `'...'`，禁止 `//` 注释与尾随逗号。若输入题包带有 `target_id`，务必原样保留以便导入时精准原地替换原题。
9. **轻松学 · 直觉模式（`intuition` 字段，推荐每道题同步提供）**：TorchCode 编辑器右侧支持「轻松学 · 直觉模式」，让学习者无需先手敲繁琐校验就能抓住核心思想。每道题可附带 `intuition` 对象，包含：
   - `analogy` / `analogy_en`：1–2 句生动的现实类比或直觉点拨（支持 `$...$` 数学公式，JSON 字符串内反斜杠双写）；
   - `takeaway` / `takeaway_en`：1 句核心收获口诀；
   - `checkpoints`：**题数完全由你根据题目真实逻辑深度自主决定，不设固定上下限（严禁硬凑固定数量或只抽一条孤立边界特判！）**；请按代码主干顺序把关键步骤串成一条**完整、连贯的思维链**（前置准备 → 核心推演 → 最终落点，跳过琐碎早退与参数校验样板），每条含 `title`、`title_en`、`before_lines`、`after_lines`、`indent`、`prefix`、`answer`、`suffix`、`explanation`、`explanation_en` 以及 2 个贴近真实踩坑的 `distractors`（`{code, reason, reason_en}`）。

---

## 完整示范 JSON（内置题风格）

```json
{
  "format": "torchcode-problems",
  "version": 1,
  "problems": [
    {
      "key": "attention.kv-cache",
      "title": "KV Cache 注意力",
      "title_en": "KV Cache Attention",
      "difficulty": "Hard",
      "categories": ["注意力与模型结构/KV Cache"],
      "description": "实现带 **KV 缓存**的多头自注意力，避免自回归解码时重复投影历史 token。\n\n### 函数签名\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — 新输入 token\n        # cache: None 或 (K_past, V_past)，各为 (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### 行为要求\n- 继承 `nn.Module`\n- `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None`（prefill）：**因果掩码**，返回完整 `(K, V)` 缓存\n- `if cache is not None`（decode）：沿 `dim=2` 拼接 `torch.cat([K_past, K_new], dim=2)`\n- 逐 token 增量解码与全序列前向输出**完全一致**\n\n### API 实现步骤\n1. `__init__`: 保存 `self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads` → 初始化 `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`\n2. `forward(x, cache=None)`: 投影 `q, k, v` 并重排为 `(B, num_heads, S, d_k)` → `if cache is not None`: 沿 `dim=2` 拼接历史 `k, v` → `scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)` → `if cache is None and S > 1`: 上三角 `masked_fill(mask, float('-inf'))` → `softmax(scores, dim=-1) @ v` 合并多头经 `self.W_o` 返回 `(output, (k, v))`\n\n### 核心思路\n```\nPrefill: [t0 t1 t2 t3] → 全量因果注意力 → cache = (K_{0:3}, V_{0:3})\nDecode:  [t4]          → Q=t4, K/V=cache+t4 → cache = (K_{0:4}, V_{0:4})\n```\n\n> **提示**\n> 投影 Q/K/V 重排为 `(B, num_heads, S, d_k)`；`if cache is not None` 沿 `dim=2` 拼接；prefill 加因果掩码；返回 `(output, (K_all, V_all))`。",
      "description_en": "Implement **multi-head attention with KV caching** to avoid recomputing past K/V projections during autoregressive decoding.\n\n### Signature\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — new tokens\n        # cache: None or (K_past, V_past), each (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### Requirements\n- Inherit from `nn.Module`\n- `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None` (prefill): apply **causal mask**, return full `(K, V)` cache\n- `if cache is not None` (decode): `torch.cat([K_past, K_new], dim=2)`\n- Incremental decode output must match full-sequence forward\n\n### API Implementation Steps\n1. `__init__`: store `self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads` -> create `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`\n2. `forward(x, cache=None)`: project `q, k, v` to `(B, num_heads, S, d_k)` -> `if cache is not None`: concat along `dim=2` -> `scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)` -> `if cache is None and S > 1`: upper-tri `masked_fill(mask, float('-inf'))` -> `softmax(scores, dim=-1) @ v` merge heads via `self.W_o` -> return `(output, (k, v))`\n\n### Key Idea\n```\nPrefill: [t0 t1 t2 t3] -> full causal attention -> cache = (K_{0:3}, V_{0:3})\nDecode:  [t4]          -> Q=t4, K/V=cache+t4   -> cache = (K_{0:4}, V_{0:4})\n```\n\n> **Hint**\n> Project Q/K/V -> `(B, num_heads, S, d_k)`. `if cache is not None`, concat along `dim=2`. Causal mask on prefill. Return `(output, (K_all, V_all))`.",
      "examples": [
        {"input": "prefill x:(1,4,8), cache=None", "output": "out:(1,4,8), cache K/V:(1,2,4,4)", "explanation": "首次前向缓存全部 4 个 token 的 K/V。", "explanation_en": "Prefill caches K/V for all 4 tokens."},
        {"input": "decode x:(1,1,8), cache:(1,2,4,4)", "output": "out:(1,1,8), cache K/V:(1,2,5,4)", "explanation": "单步解码追加 1 个 token，缓存长度变为 5。", "explanation_en": "Single-token decode appends 1 step, growing cache length to 5."}
      ],
      "images": [],
      "initial_code": "import torch\nimport torch.nn as nn\nimport math\n\n# ✏️ YOUR IMPLEMENTATION HERE\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model, num_heads):\n        super().__init__()\n        pass  # Initialize W_q, W_k, W_v, W_o\n\n    def forward(self, x, cache=None):\n        pass  # Prefill causal attn or decode with cached K/V -> (output, (K_all, V_all))",
      "solution": "### 背景与直觉\n自回归生成每吐出 1 个新 token，若把历史前缀全部重算一遍注意力，推理时间会随序列长度平方级膨胀。KV Cache 利用历史 token 的 `K`/`V` 投影结果只依赖自身的特点，缓存已算过的 `(K_past, V_past)`，每步仅投影新 token；最朴素的错误是把 `cache` 当普通变量覆盖或在 decode 阶段也误加因果掩码。\n\n### 核心思路与手算推演\n不变量：任意时刻缓存 `(K_all, V_all)` 的形状恒为 `(B, num_heads, S_total, d_k)`，其中第 `t` 位对应第 `t` 个 token 的投影。\n手算 trace（`B=1, H=2, d_k=4`）：\n- Prefill `x:(1,4,8), cache=None` → `q,k,v:(1,2,4,4)` → `scores:(1,2,4,4)` 加右上三角 `-inf` → 输出 `(1,4,8)`，缓存 `(1,2,4,4)`。\n- Decode `x:(1,1,8), cache:(1,2,4,4)` → 新 `q,k,v:(1,2,1,4)` → 沿 `dim=2` 拼接得 `K_all,V_all:(1,2,5,4)` → `scores:(1,2,1,5)` 无需掩码 → 输出 `(1,1,8)`，缓存 `(1,2,5,4)`。\n\n### 完整代码\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float(\"-inf\"))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```\n\n### 复杂度分析\n设 `B` 为批次、`H` 为头数、`S_total` 为累计长度、`d_k` 为单头维度。单步解码时间复杂度 $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$（避免 $O(S_{total}^2)$ 重算）；KV 缓存空间复杂度 $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$。\n\n### 常见误区\n- **沿错维度拼接**：误用 `dim=1`（头维）而非 `dim=2`（序列维）拼接缓存，导致形状直接报错。\n- **Decode 误加方阵掩码**：单步解码 `scores` 形状是 `(B, H, 1, S_total)`，套用 `S x S` 掩码会广播错位或遮掉历史 token。\n- **漏调用 `.contiguous()`**：`transpose(1, 2)` 后直接 `.view(...)` 会触发非连续张量报错。\n\n**一句话记住**：Prefill 建表加因果掩码，Decode 沿 `dim=2` 拼缓存直算当前步。",
      "solution_en": "### Context & Intuition\nRecomputing attention over the entire prefix on every autoregressive decode step scales quadratically with length. KV Cache exploits the fact that past tokens' `K`/`V` projections never change, projecting only the new token each step; naive bugs overwrite the cache or misapply a square causal mask during decode.\n\n### Core Idea & Hand-Worked Trace\nInvariant: `(K_all, V_all)` always has shape `(B, num_heads, S_total, d_k)`.\nTrace (`B=1, H=2, d_k=4`): Prefill `x:(1,4,8), cache=None` -> `scores:(1,2,4,4)` with upper-tri `-inf` -> out `(1,4,8)`, cache `(1,2,4,4)`. Decode `x:(1,1,8)` -> concat along `dim=2` -> `K_all,V_all:(1,2,5,4)` -> `scores:(1,2,1,5)` (no mask) -> out `(1,1,8)`, cache `(1,2,5,4)`.\n\n### Complete Code\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float(\"-inf\"))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```\n\n### Complexity Analysis\nWith batch `B`, heads `H`, total length `S_total`, head dim `d_k`: per-step decode time $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$ (avoiding $O(S_{total}^2)$); cache space $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$.\n\n### Common Pitfalls\n- **Concatenating on `dim=1`**: concatenating along heads instead of sequence `dim=2` breaks tensor shapes.\n- **Applying a square mask during decode**: single-step scores are `(B, H, 1, S_total)` and must attend to all past keys.\n- **Skipping `.contiguous()`**: calling `.view(...)` directly after `.transpose(1, 2)` raises a stride error.\n\n**Key Takeaway**: Mask on prefill, append along `dim=2` on decode, and never recompute past K/V.",
      "test_cases": [
        {"id": "prefill", "name": "Prefill 形状与缓存", "code": "import torch\nm = KVCacheAttention(8, 2)\nout, (k, v) = m(torch.randn(1, 4, 8))\nassert out.shape == (1, 4, 8) and k.shape == (1, 2, 4, 4)", "enabled": true},
        {"id": "decode", "name": "增量解码与全量一致", "code": "import torch\ntorch.manual_seed(0)\nm = KVCacheAttention(8, 2)\nx = torch.randn(1, 4, 8)\nfull, _ = m(x)\no1, c = m(x[:, :3])\no2, c = m(x[:, 3:], cache=c)\nassert torch.allclose(full[:, 3:], o2, atol=1e-5)", "enabled": true},
        {"id": "cache-grow", "name": "缓存长度递增", "code": "import torch\nm = KVCacheAttention(8, 2)\n_, c = m(torch.randn(1, 2, 8))\n_, (k, v) = m(torch.randn(1, 1, 8), cache=c)\nassert k.shape == (1, 2, 3, 4) and v.shape == (1, 2, 3, 4)", "enabled": true}
      ],
      "intuition": {
        "analogy": "把自回归生成想象成写连载笔记：每次新加一句话，不需要把前面写过的章节全部重抄一遍，只需翻开归档好的历史索引卡片 $(K_{past}, V_{past})$，把新句子的卡片拼到末尾即可。",
        "analogy_en": "Think of autoregressive decoding like writing a notebook: instead of rewriting every past page for each new word, archive past $(K_{past}, V_{past})$ cards and append only the new token.",
        "takeaway": "Prefill 建表加因果掩码，Decode 沿 `dim=2` 拼缓存直算当前步。",
        "takeaway_en": "Apply causal mask on prefill, concat along `dim=2` on decode, and never recompute past K/V.",
        "checkpoints": [
          {
            "title": "沿序列维拼接历史 KV 缓存",
            "title_en": "Concatenate Cached K/V Along Sequence Dim",
            "before_lines": ["        if cache is not None:"],
            "after_lines": ["            v = torch.cat([cache[1], v], dim=2)"],
            "indent": "            ",
            "prefix": "k = ",
            "answer": "torch.cat([cache[0], k], dim=2)",
            "suffix": "",
            "explanation": "张量形状为 `(B, num_heads, S, d_k)`，序列长度在第 2 维，因此沿 `dim=2` 追加新 token 的 Key。",
            "explanation_en": "With shape `(B, num_heads, S, d_k)`, sequence length lives on `dim=2`, so concatenate along `dim=2`.",
            "distractors": [
              {"code": "torch.cat([cache[0], k], dim=1)", "reason": "`dim=1` 是多头维度 `num_heads`，拼接后头数会翻倍导致矩阵乘报错。", "reason_en": "`dim=1` is the head axis; concatenating there doubles `num_heads` and breaks matmul."},
              {"code": "cache[0] + k", "reason": "逐元素相加既要求长度相同，又会覆盖而不是追加历史时间步。", "reason_en": "Elementwise addition fails on mismatched lengths and overwrites past tokens instead of appending."}
            ]
          },
          {
            "title": "仅在 Prefill 阶段施加因果掩码",
            "title_en": "Apply Causal Mask Only During Prefill",
            "before_lines": ["        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)"],
            "after_lines": ["            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)", "            scores = scores.masked_fill(mask, float('-inf'))"],
            "indent": "        ",
            "prefix": "",
            "answer": "if cache is None and S > 1:",
            "suffix": "",
            "explanation": "单步 Decode 时 `q` 只有当前最新 token，它可以看见所有历史 Key，不应再用 `S x S` 因果方阵遮挡。",
            "explanation_en": "During single-token decode, the newest query is allowed to attend to all cached keys, so masking applies only to multi-token prefill.",
            "distractors": [
              {"code": "if cache is not None:", "reason": "条件写反了：Decode 阶段 `scores` 是 `(B, H, 1, S_total)`，反而在 Prefill 漏掉了未来信息屏蔽。", "reason_en": "Inverted condition: leaks future tokens during prefill and misapplies masking during decode."},
              {"code": "if S >= 1:", "reason": "对单步 Decode 也套用方阵掩码会在形状或逻辑上产生错误。", "reason_en": "Running a square mask on single-step decode is unnecessary and breaks multi-step invariants."}
            ]
          }
        ]
      }
    }
  ]
}
```

## 导入命令

```powershell
python scripts/import_problems.py problems.json --apply
```
