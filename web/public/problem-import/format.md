# TorchCode 题包格式与 Web AI 出题指南（内置题原生风格）

> 直接整篇复制发给任意 Web AI，末尾附上你想出题的主题、论文或代码即可。

## 出题指令

直接返回一个合法的 TorchCode JSON 对象（不要外层代码围栏与前后寒暄）：
`{"format":"torchcode-problems","version":1,"problems":[...]}`（可选 `study_plan` 组织章节题集）。

每道题的 `description`（简体中文）与 `description_en`（英文）对齐 TorchCode 内置题（`#06 MHA`、`#13 GPT-2 Block`、`#14 KV Cache`、`#29 Adam`）——短、准、同类归组、句式统一、逻辑闭合：

1. **开头 + 统一小节名**：1 句目标 + 可选 1 条公式（仅用 `$...$` / `$$...$$`）；中英文统一使用 `### Architecture`、`### Signature`、`### Requirements`、`### Components` / `### Helpers`、`### Steps` / `### Key Idea`（按需选块，条数不限）。
2. **`### Signature`**：紧凑 Python 签名，函数体内用 `#` 注释写清输入形状与返回结构。
3. **`### Requirements`（同类归组 + 统一句式，去“用/调用/将/当…时”冗余词）**：每条单事实，严格按以下顺序归组：
   - ① 继承与声明：`` `name`: `expr` `` / `` `var` = `expr` ``（如 `` `self.ln1`, `self.ln2`: `nn.LayerNorm(d_model)` ``）
   - ② 条件分支：`` `if cond`: `action` `` / `` `else`: `action` ``（如 `` `if temperature == 0.0`: `torch.argmax(logits)` ``）
   - ③ 行为约束：**加粗关键词** + 简短说明（如 注意力必须**严格因果**）
   - ④ 返回与异常：`` `dict`: `{...}` `` / `` `if invalid` → `ValueError` ``
4. **`### Components` / `### Helpers` + `### Steps`（逻辑 100% 闭合、绝不跳步）**：有自建子模块或辅助函数时先在 `### Components` / `### Helpers` 逐个写清 `__init__`（初始化/buffer）与 `forward`；`### Steps` 按 **校验 → 初始化 → 主流程 → 返回** 覆盖所有类与入口函数，顺序动作用 `→` 串联。
5. **折叠提示（可选）**：中文 `> **提示**` / 英文 `> **Hint**`，1–2 句高密度核心公式或速记。
6. **`initial_code`**：仅保留精简 `import`（不写 `from __future__ import annotations`、`typing` 竖排墙），紧接 `# ✏️ YOUR IMPLEMENTATION HERE`，为所有主类/辅助类给出紧凑骨架与 `pass  # <简短提示>`（不用 `raise NotImplementedError`）。
7. **两级分类（`categories`）**：TorchCode 采用「**一级领域 (`domain`) + 二级子类 (`topic`)**」两级体系（`每日见闻` / `技术回顾` 为独立来源专栏 `track`，出题不要填）。`categories` 推荐写为 **`"一级领域/二级子类"`**（如 `["注意力与模型结构/KV Cache"]`、`["算法与数据结构/DFS"]`、`["推理与量化部署/量化"]`），导入时会自动关联一级领域并在其下挂载/创建二级子类；优先复用下方附带的现有领域与子类名，仅在确有可复用细分技法时新增子类。
8. **示例、6 段式深透题解、测试与替换**：`examples` ≥2 组具体可手算微样例（系统自动渲染，正文不写 `<!-- torchcode:examples -->`）；`solution`（中文）与 `solution_en`（英文）**禁止只贴裸代码**，统一采用 6 段式深透结构：① `### 背景与直觉` / `### Context & Intuition`（为什么重要 + 朴素写法为何出错）、② `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace`（核心不变量 + 微型具体输入的手算/形状推演）、③ `### 完整代码` / `### Complete Code`（完整可运行的 ` ```python ... ``` ` 代码块）、④ `### 复杂度分析` / `### Complexity Analysis`（定义尺寸符号 + 时间/空间复杂度）、⑤ `### 常见误区` / `### Common Pitfalls`（2–3 条真实易错点与原因）、⑥ `**一句话记住**：...` / `**Key Takeaway**: ...`（1 句高密度口诀）；`test_cases` ≥3 条确定性 `assert`；`images: []`。若输入题包带有 `target_id`，务必原样保留以便导入时精准原地替换原题。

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
      "description": "实现带 **KV 缓存**的多头自注意力，避免自回归解码时重复投影历史 token。\n\n### Signature\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — 新输入 token\n        # cache: None 或 (K_past, V_past)，各为 (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### Requirements\n- 继承 `nn.Module`\n- `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None`（prefill）：**因果掩码**，返回完整 `(K, V)` 缓存\n- `if cache is not None`（decode）：沿 `dim=2` 拼接 `torch.cat([K_past, K_new], dim=2)`\n- 逐 token 增量解码与全序列前向输出**完全一致**\n\n### Key Idea\n```\nPrefill: [t0 t1 t2 t3] → 全量因果注意力 → cache = (K_{0:3}, V_{0:3})\nDecode:  [t4]          → Q=t4, K/V=cache+t4 → cache = (K_{0:4}, V_{0:4})\n```\n\n> **提示**\n> 投影 Q/K/V 重排为 `(B, num_heads, S, d_k)`；`if cache is not None` 沿 `dim=2` 拼接；prefill 加因果掩码；返回 `(output, (K_all, V_all))`。",
      "description_en": "Implement **multi-head attention with KV caching** to avoid recomputing past K/V projections during autoregressive decoding.\n\n### Signature\n```python\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int): ...\n    def forward(self, x: torch.Tensor, cache=None) -> tuple[torch.Tensor, tuple]:\n        # x: (B, S_new, d_model) — new tokens\n        # cache: None or (K_past, V_past), each (B, num_heads, S_past, d_k)\n        # Returns: (output, (K_all, V_all))\n```\n\n### Requirements\n- Inherit from `nn.Module`\n- `self.W_q`, `self.W_k`, `self.W_v`, `self.W_o`: `nn.Linear(d_model, d_model)`\n- `if cache is None` (prefill): apply **causal mask**, return full `(K, V)` cache\n- `if cache is not None` (decode): `torch.cat([K_past, K_new], dim=2)`\n- Incremental decode output must match full-sequence forward\n\n### Key Idea\n```\nPrefill: [t0 t1 t2 t3] -> full causal attention -> cache = (K_{0:3}, V_{0:3})\nDecode:  [t4]          -> Q=t4, K/V=cache+t4   -> cache = (K_{0:4}, V_{0:4})\n```\n\n> **Hint**\n> Project Q/K/V -> `(B, num_heads, S, d_k)`. `if cache is not None`, concat along `dim=2`. Causal mask on prefill. Return `(output, (K_all, V_all))`.",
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
      ]
    }
  ]
}
```

## 导入命令

```powershell
python scripts/import_problems.py problems.json --apply
```
