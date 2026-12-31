# TorchCode Web AI Problem Import and Editing Guide

Send this guide to your AI assistant with a topic, source material, or a description of the exact edit you want. Return a single valid JSON object without a Markdown fence, commentary, or standalone source code.

## 1. Choose an import mode

- **Create or import complete problems.** Return a `torchcode-problems` object with `version: 1` and a `problems` array. Section 5 shows a complete example. Optionally include a `study_plan` with bilingual `title` and `description` fields and their `_en` counterparts. Preserve any supplied `target_id` when replacing an exact record.
- **Edit part of an existing problem.** Return a `torchcode-problem-patch` object. Use this mode for a local change to code, formulas, solutions, tests, or intuition checkpoints. Omit untouched fields.

```json
{
  "format": "torchcode-problem-patch",
  "version": 1,
  "patches": [
    {
      "target_id": "existing-task-id",
      "edits": [
        { "field": "solution_en", "find": "A unique old excerpt", "replace": "The revised excerpt" }
      ],
      "set": { "initial_code": "Optional full replacement for this field" },
      "add_test_cases": [
        { "id": "edge-1", "name": "Empty input", "code": "assert solve([]) == 0", "enabled": true }
      ],
      "remove_test_case_ids": []
    }
  ]
}
```

Use `target_id`, `problem_number`, or an exact `title` to identify the target. Include one or two lines of context when needed for a unique `find` match. The editable text fields are `title`, `title_en`, `description`, `description_en`, `initial_code`, `solution`, and `solution_en`. The `set` object can also replace `intuition`, `examples`, `difficulty`, `categories`, and `test_cases`.

## 2. Encode valid JSON

Follow RFC 8259. Double every literal backslash, including LaTeX commands such as `\\frac`, `\\cdot`, `\\sum`, and `\\sqrt`. Encode newlines as `\n`, use forward slashes in paths, and prefer single quotes inside Python code strings. Omit comments and trailing commas.

## 3. Author a complete problem

Use a stable, unique `key`, `difficulty` (`Easy`, `Medium`, or `Hard`), and `categories`. Write English learner-facing prose in `title_en`, `description_en`, `solution_en`, and `explanation_en`. Supply equivalent Simplified Chinese in the corresponding fields without the suffix.

### 3.1 Problem statements

1. Open with one sentence stating the goal. Use `$...$` or `$$...$$` for any formula.
2. For multi-step or modular data flow, include `### Architecture` / `### 架构` with two to six lines of pseudocode and shape comments.
3. Use `### Signature` / `### 函数签名` for a compact Python signature with input shapes and return fields in comments.
4. Use `### Requirements` / `### 行为要求` for input constraints, conditions, invariants, and the return or error contract. Give each bullet one fact.
5. Use `### API Implementation Steps` / `### API 实现步骤` for helper and entry-point recipes, in validation → initialization → core computation → return order. Match names and arguments to the reference code. Put helpers here and omit a separate `### Components` / `### 子模块与辅助组件` section.
6. Optionally add a short collapsible hint with `> **Hint**` / `> **提示**`.

Keep headings in the same language as the field.

### 3.2 Starter code, examples, and tests

- `initial_code` includes essential imports, `# ✏️ YOUR IMPLEMENTATION HERE`, and compact stubs with `pass`. Use the same signatures in the solution.
- Include at least two concrete `examples` with `input`, `output`, `explanation_en`, and `explanation`. The importer supplies the example marker.
- Include at least three deterministic assertions in enabled `test_cases` with `id`, `name`, and `code`. Set `images: []` unless a relevant, attributed image is available.
- Reuse exact category labels from the attached taxonomy in `Domain/Topic` form, such as `推理、解码与量化/KV Cache`. Create a topic only if it represents a reusable technique.

### 3.3 Reference solutions

1. `### Context & Intuition` / `### 背景与直觉` explains the goal and where a naive approach fails.
2. `### Core Idea & Hand-Worked Trace` / `### 核心思路与手算推演` states the invariant and walks through a small input.
3. `### Complete Code` / `### 完整代码` gives runnable Python that passes the enabled tests.
4. `### Complexity Analysis` / `### 复杂度分析` defines the input sizes and gives time and extra space bounds.
5. `### Common Pitfalls` / `### 常见误区` gives two or three concrete mistakes and why they fail.
6. `**Key Takeaway**` / `**一句话记住**` states the rule to remember.

## 4. Easy Learning (`intuition`)

Provide `analogy_en` / `analogy` and `takeaway_en` / `takeaway`. Choose the number of checkpoints freely based on the problem, with no fixed minimum or maximum. Build one connected reasoning chain from setup to the core step and final result. Skip trivial guards and avoid filler.

Each checkpoint includes `title`, `title_en`, `before_lines`, `after_lines`, `indent`, `prefix`, `answer`, `suffix`, `explanation`, `explanation_en`, and two realistic `distractors` with `code`, `reason`, and `reason_en`.

## 5. Complete bilingual import example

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
