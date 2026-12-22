# TorchCode Web AI 出题与局部微调统一规范

> 整篇发给 Web AI，末尾附上你的出题主题、论文/代码，或直接说明要修改哪道已有题目的哪一处即可。

## 1. 模式选择（仅返回合法 JSON，禁止寒暄与裸源码）

根据用户需求自动二选一：

- **模式 A · 新建 / 整题导入** → 返回 `torchcode-problems`：
  ```json
  { "format": "torchcode-problems", "version": 1, "problems": [ /* 单题对象，见第 5 节 */ ] }
  ```
  - 可选附加 `"study_plan": { "title": "...", "title_en": "...", "description": "...", "description_en": "..." }` 将本批题目自动编入题集。
  - 若用户输入带 `target_id`，原样保留以便精准原地替换原题。

- **模式 B · 局部微调已有题目（修改已有大题的局部代码、公式、题解、测试或直觉卡时强制使用，严禁整题重写）** → 返回超轻量 `torchcode-problem-patch`，未提及字段 100% 原样保留：
  ```json
  {
    "format": "torchcode-problem-patch",
    "version": 1,
    "patches": [
      {
        "target_id": "原题 target_id（也可改用 problem_number 题号或 title 标题定位）",
        "edits": [
          { "field": "solution", "find": "原内容中唯一匹配的旧片段（可带 1–2 行上下文）", "replace": "替换后的新片段" }
        ],
        "set": {
          "initial_code": "可选：仅当需整段替换某个字段时才写，不改的字段全部省略"
        },
        "add_test_cases": [
          { "id": "edge-1", "name": "补充边界测试", "code": "assert ...", "enabled": true }
        ],
        "remove_test_case_ids": []
      }
    ]
  }
  ```
  - `edits[].field` 支持：`title` / `title_en` / `description` / `description_en` / `initial_code` / `solution` / `solution_en`。
  - `set` 还支持整字段更新：`intuition` / `examples` / `difficulty` / `categories` / `test_cases`。

---

## 2. 严格 JSON 转义与多语言约定

- **RFC 8259 严格转义**：字符串内所有 LaTeX 反斜杠必须双写（如 `\\frac`、`\\cdot`、`\\sum`、`\\sqrt`），换行写 `\n`，Python 代码内字符串优先用单引号 `'...'`，严禁 `//` 注释或尾随逗号。
- **C / C++ 多语言题目**：
  - `initial_code` 写紧凑骨架（含必要 `#include` 与待实现函数/`main`），用户在编辑器右上角切 `C` / `C++` 即可编译运行。
  - `solution` / `solution_en` 的完整代码块使用 ` ```c ` 或 ` ```cpp `。
  - `test_cases` 可写简短 Python `subprocess` 编译校验脚本，或置为 `[]` 并在 `initial_code` 的 `main()` 内置 `assert`。

---

## 3. 单题字段标准（对齐内置题原生风格）

每道题字段：`key`（唯一稳定）、`title`（简体中文）、`title_en`、`difficulty`（`Easy`/`Medium`/`Hard`）、`categories`、`description`、`description_en`、`examples`、`images: []`、`initial_code`、`solution`、`solution_en`、`test_cases`、`intuition`。

### 3.1 `description` 与 `description_en`
短、准、同类归组、逻辑闭合，严禁中英小节名混拼，也不要单开重复的 `### 子模块与辅助组件` / `### Components`：
1. **开头**：1 句核心目标 + 可选 1 条公式（仅用 `$...$` / `$$...$$`）。
2. **`### 架构` / `### Architecture`**（多步或模型结构题可选）：2–6 行数据流伪代码 + `# (B, T) -> ...` 形状注释。
3. **`### 函数签名` / `### Signature`**：紧凑代码块，体内用 `#` 注释写清输入形状与返回结构。
4. **`### 行为要求` / `### Requirements`**（纯契约与边界，不写实现步骤）：每条单事实，写清输入前提（非负/归一化/`None` 处理）、条件分支（`` `if cond`: `action` ``）、不变量（**非原地**、**严格因果**、精度规则）与返回/异常契约。
5. **`### API 实现步骤` / `### API Implementation Steps`**（纯实现配方，不复述行为要求）：有自建子模块/辅助函数直接写在本节开头（`__init__` 与 `forward`），再编号覆盖主类/入口函数，顺序动作用 `→` 串联；**所有变量名与 API 参数必须与 `solution` 完整代码完全一致**（前端自动渲染为可折叠脚手架）。
6. **折叠提示（可选）**：`> **提示**` / `> **Hint**`，1–2 句核心公式或速记。

### 3.2 `initial_code`、`examples`、`test_cases`、`categories`
- **`initial_code`**：仅保留必要 `import`（不写 `from __future__ import annotations` 或冗长 `typing` 墙），紧接 `# ✏️ YOUR IMPLEMENTATION HERE` 与紧凑骨架（`pass  # 简短提示`，不用 `raise NotImplementedError`）。
- **`examples`**：≥2 组具体可手算微样例（含 `input`、`output`、`explanation`、`explanation_en`；正文不写 `<!-- torchcode:examples -->`）。
- **`test_cases`**：≥3 条确定性 `assert`（`{id, name, code, enabled: true}`）。
- **`categories`**：`"一级领域/二级子类"` 格式（如 `["推理、解码与量化/KV Cache"]`、`["算法与数据结构/DFS / BFS 与回溯"]`），**优先严格复用文末「当前题库两级分类」中的现有名称**，仅在确有可复用细分技法时新增子类（`每日见闻` / `技术回顾` 为来源专栏，勿填）。

### 3.3 `solution` 与 `solution_en`（6 段式深透题解，禁止裸代码）
1. `### 背景与直觉` / `### Context & Intuition`：为什么重要 + 最朴素写法为何会错。
2. `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace`：1 句核心不变量 + 1 组微型具体输入的手算/形状推演。
3. `### 完整代码` / `### Complete Code`：完整可运行代码（严格匹配 `initial_code` 并通过全部 `test_cases`）。
4. `### 复杂度分析` / `### Complexity Analysis`：定义尺寸符号，给出时间与额外空间复杂度。
5. `### 常见误区` / `### Common Pitfalls`：2–3 条真实易错点与失败原因。
6. `**一句话记住**：...` / `**Key Takeaway**: ...`：1 句高密度口诀。

---

## 4. 轻松学 · 直觉模式（`intuition`，推荐每道题同步提供）

用于编辑器右侧「轻松学 · 直觉模式」，让学习者先打通核心逻辑再写完整代码：
- `analogy` / `analogy_en`：1–2 句生动的现实类比或直觉点拨（支持 `$...$` 公式）。
- `takeaway` / `takeaway_en`：1 句核心收获口诀。
- `checkpoints`：**题数完全由你根据题目真实逻辑深度自主决定，不设固定上下限（严禁硬凑固定数量或只抽一条孤立边界特判！）**；请按代码主干顺序把关键步骤串成一条**完整、连贯的思维链**（前置准备 → 核心推演 → 最终落点，跳过琐碎早退与参数校验样板）。每条包含：`title`、`title_en`、`before_lines`、`after_lines`、`indent`、`prefix`、`answer`、`suffix`、`explanation`、`explanation_en`，以及 2 个贴近真实踩坑的 `distractors`（`{code, reason, reason_en}`）。

---

## 5. 完整示范 JSON（新建模式）

```json
{
  "format": "torchcode-problems",
  "version": 1,
  "problems": [
    {
      "key": "inference.kv-cache",
      "title": "KV Cache 注意力",
      "title_en": "KV Cache Attention",
      "difficulty": "Hard",
      "categories": ["推理、解码与量化/KV Cache"],
      "description": "实现带 **KV 缓存**的多头自注意力，避免自回归解码时重复投影历史 token。\n\n### 函数签名\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — 新输入 token\n        # cache: None 或 (K_past, V_past)，各为 (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### 行为要求\n- 继承 `nn.Module`，定义 `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None`（prefill）：施加**因果掩码**，返回完整 `(K, V)` 缓存\n- `if cache is not None`（decode）：沿 `dim=2` 拼接历史 `(K_past, V_past)`，不遮挡历史 key\n- 逐 token 增量解码与全序列前向输出**完全一致**\n\n### API 实现步骤\n1. `__init__`: 保存 `self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads` → 初始化 `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`\n2. `forward(x, cache=None)`: 投影 `q, k, v` 并重排为 `(B, num_heads, S, d_k)` → `if cache is not None`: 沿 `dim=2` 拼接历史 `k, v` → `scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)` → `if cache is None and S > 1`: 上三角 `masked_fill(mask, float('-inf'))` → `torch.matmul(torch.softmax(scores, dim=-1), v)` 合并多头经 `self.W_o` 返回 `(output, (k, v))`\n\n> **提示**\n> 重排为 `(B, num_heads, S, d_k)`；`if cache is not None` 沿 `dim=2` 拼接；仅 prefill 加因果掩码。",
      "description_en": "Implement **multi-head attention with KV caching** to avoid recomputing past K/V projections during autoregressive decoding.\n\n### Signature\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — new tokens\n        # cache: None or (K_past, V_past), each (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### Requirements\n- Inherit from `nn.Module` with `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None` (prefill): apply **causal mask**, return full `(K, V)` cache\n- `if cache is not None` (decode): concatenate past `(K_past, V_past)` along `dim=2` without masking past keys\n- Incremental decode output must match full-sequence forward\n\n### API Implementation Steps\n1. `__init__`: store `self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads` -> create `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`\n2. `forward(x, cache=None)`: project `q, k, v` to `(B, num_heads, S, d_k)` -> `if cache is not None`: concat along `dim=2` -> `scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)` -> `if cache is None and S > 1`: upper-tri `masked_fill(mask, float('-inf'))` -> `torch.matmul(torch.softmax(scores, dim=-1), v)` merge heads via `self.W_o` -> return `(output, (k, v))`\n\n> **Hint**\n> Reshape to `(B, num_heads, S, d_k)`, concat cache on `dim=2`, mask only on prefill.",
      "examples": [
        {"input": "prefill x:(1,4,8), cache=None", "output": "out:(1,4,8), cache K/V:(1,2,4,4)", "explanation": "首次前向缓存全部 4 个 token 的 K/V。", "explanation_en": "Prefill caches K/V for all 4 tokens."},
        {"input": "decode x:(1,1,8), cache:(1,2,4,4)", "output": "out:(1,1,8), cache K/V:(1,2,5,4)", "explanation": "单步解码追加 1 个 token，缓存长度变为 5。", "explanation_en": "Single-token decode appends 1 step, growing cache length to 5."}
      ],
      "images": [],
      "initial_code": "import math\nimport torch\nimport torch.nn as nn\n\n# ✏️ YOUR IMPLEMENTATION HERE\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model, num_heads):\n        super().__init__()\n        pass  # Initialize W_q, W_k, W_v, W_o\n\n    def forward(self, x, cache=None):\n        pass  # Prefill causal attn or decode with cached K/V -> (output, (K_all, V_all))",
      "solution": "### 背景与直觉\n自回归生成每吐出 1 个新 token，若把历史前缀全部重算一遍注意力，计算量会随序列长度平方膨胀。KV Cache 缓存已算过的 `(K_past, V_past)`，每步仅投影新 token；最常见失误是沿错维度拼接或在 decode 阶段误加方阵掩码。\n\n### 核心思路与手算推演\n不变量：任意时刻缓存 `(K_all, V_all)` 形状恒为 `(B, num_heads, S_total, d_k)`。\n推演（`B=1, H=2, d_k=4`）：Prefill `x:(1,4,8)` 得 `scores:(1,2,4,4)` 加右上三角 `-inf` → 缓存 `(1,2,4,4)`；Decode `x:(1,1,8)` 沿 `dim=2` 拼接得 `K_all,V_all:(1,2,5,4)` → `scores:(1,2,1,5)` 无掩码 → 输出 `(1,1,8)`。\n\n### 完整代码\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float('-inf'))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```\n\n### 复杂度分析\n设 `B` 为批次、`H` 为头数、`S_total` 为累计长度、`d_k` 为单头维度：单步解码时间复杂度 $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$，KV 缓存空间复杂度 $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$。\n\n### 常见误区\n- **沿 `dim=1` 拼接**：`dim=1` 是头维而非序列维，会导致头数翻倍报错。\n- **Decode 误加方阵掩码**：单步 `scores` 形状 `(B, H, 1, S_total)`，必须可见全部历史 key。\n- **漏 `.contiguous()`**：`transpose(1, 2)` 后直接 `.view(...)` 会触发步幅错误。\n\n**一句话记住**：Prefill 建表加因果掩码，Decode 沿 `dim=2` 拼缓存直算当前步。",
      "solution_en": "### Context & Intuition\nRecomputing attention over the entire prefix on every autoregressive step scales quadratically with length. KV Cache stores past `(K_past, V_past)` so each step projects only new tokens; common mistakes include concatenating along the wrong axis or applying a square mask during decode.\n\n### Core Idea & Hand-Worked Trace\nInvariant: `(K_all, V_all)` always has shape `(B, num_heads, S_total, d_k)`.\nTrace (`B=1, H=2, d_k=4`): Prefill `x:(1,4,8)` -> `scores:(1,2,4,4)` with upper-tri `-inf` -> cache `(1,2,4,4)`; Decode `x:(1,1,8)` -> concat along `dim=2` -> `K_all,V_all:(1,2,5,4)` -> `scores:(1,2,1,5)` (no mask) -> out `(1,1,8)`.\n\n### Complete Code\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float('-inf'))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```\n\n### Complexity Analysis\nWith batch `B`, heads `H`, total length `S_total`, head dim `d_k`: per-step decode time $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$; cache space $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$.\n\n### Common Pitfalls\n- **Concatenating on `dim=1`**: concatenates heads instead of sequence length.\n- **Square mask during decode**: single-step scores `(B, H, 1, S_total)` must attend to all past keys.\n- **Missing `.contiguous()`**: calling `.view(...)` right after `.transpose(1, 2)` raises a stride error.\n\n**Key Takeaway**: Mask on prefill, append along `dim=2` on decode, and never recompute past K/V.",
      "test_cases": [
        {"id": "prefill", "name": "Prefill 形状与缓存", "code": "import torch\nm = KVCacheAttention(8, 2)\nout, (k, v) = m(torch.randn(1, 4, 8))\nassert out.shape == (1, 4, 8) and k.shape == (1, 2, 4, 4)", "enabled": true},
        {"id": "decode", "name": "增量解码与全量一致", "code": "import torch\ntorch.manual_seed(0)\nm = KVCacheAttention(8, 2)\nx = torch.randn(1, 4, 8)\nfull, _ = m(x)\no1, c = m(x[:, :3])\no2, c = m(x[:, 3:], cache=c)\nassert torch.allclose(full[:, 3:], o2, atol=1e-5)", "enabled": true},
        {"id": "cache-grow", "name": "缓存长度递增", "code": "import torch\nm = KVCacheAttention(8, 2)\n_, c = m(torch.randn(1, 2, 8))\n_, (k, v) = m(torch.randn(1, 1, 8), cache=c)\nassert k.shape == (1, 2, 3, 4) and v.shape == (1, 2, 3, 4)", "enabled": true}
      ],
      "intuition": {
        "analogy": "把自回归生成想象成写连载笔记：每次新加一句话，不必把前文全部重抄，只需翻开归档好的历史索引卡片 $(K_{past}, V_{past})$，把新句子卡片拼到末尾即可。",
        "analogy_en": "Picture autoregressive decoding as a notebook: archive past $(K_{past}, V_{past})$ cards and append only the new token.",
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
              {"code": "torch.cat([cache[0], k], dim=1)", "reason": "`dim=1` 是多头维度 `num_heads`，拼接后头数会翻倍导致矩阵乘报错。", "reason_en": "`dim=1` is the head axis; concatenating there doubles `num_heads`."},
              {"code": "cache[0] + k", "reason": "逐元素相加既要求长度相同，又会覆盖而不是追加历史时间步。", "reason_en": "Elementwise addition fails on mismatched lengths and overwrites past tokens."}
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
            "explanation_en": "During single-token decode, the newest query may attend to all cached keys, so masking applies only to multi-token prefill.",
            "distractors": [
              {"code": "if cache is not None:", "reason": "条件写反了：Prefill 漏掉未来信息屏蔽，Decode 反而套用错误方阵掩码。", "reason_en": "Inverted condition leaks future tokens on prefill and misapplies mask on decode."},
              {"code": "if S >= 1:", "reason": "单步 Decode 也会被套用方阵掩码，破坏多步注意力逻辑。", "reason_en": "Applies a square mask even during single-step decode."}
            ]
          }
        ]
      }
    }
  ]
}
```
