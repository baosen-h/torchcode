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
8. **示例、题解（必含思路讲解）、测试与替换**：`examples` ≥2 组手算微样例（系统自动渲染，正文不写 `<!-- torchcode:examples -->`）；`solution`（中文）与 `solution_en`（英文）**禁止只贴裸代码**，必须包含三段：① `### 核心思路` / `### Approach`（2–4 条讲清算法直觉、关键不变量/递推/张量变换与边界处理）、② `### 复杂度分析` / `### Complexity`（时间与空间复杂度或关键张量形状）、③ `### 参考实现` / `### Reference Implementation`（完整可运行的 ` ```python ... ``` ` 代码块）；`test_cases` ≥3 条确定性 `assert`；`images: []`。若输入题包带有 `target_id`，务必原样保留以便导入时精准原地替换原题。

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
      "solution": "### 核心思路\n- **避免重复投影**：自回归解码每步仅输入新 token（`S_new = 1`），把历史步已经投影好的 `(K_past, V_past)` 缓存在 `(B, num_heads, S_past, d_k)` 中，当前步只需投影新 token 的 Q/K/V，再沿序列维 `dim=2` 拼接。\n- **区分 Prefill 与 Decode 掩码**：`cache is None` 时输入整段上下文（`S > 1`），必须加右上三角因果掩码防止看到未来 token；`cache is not None` 时新 token 位于序列末尾，可见全部历史 K/V，无需因果掩码。\n- **输出一致**：由于线性投影与拼接满足逐位置独立性，逐步增量解码与一次性全序列前向的数值完全一致。\n\n### 复杂度分析\n- **单步解码时间复杂度**：$O(B \\cdot H \\cdot S_{total} \\cdot d_k)$，避免了对历史 token 的 $O(S_{total}^2)$ 重算。\n- **缓存空间复杂度**：$O(B \\cdot H \\cdot S_{total} \\cdot d_k)$。\n\n### 参考实现\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float(\"-inf\"))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```",
      "solution_en": "### Approach\n- **Avoid redundant projections**: Autoregressive decoding feeds only new tokens (`S_new = 1`). Cache past `(K_past, V_past)` of shape `(B, num_heads, S_past, d_k)`, project only the new step, and concatenate along sequence dimension `dim=2`.\n- **Prefill vs. decode masking**: When `cache is None` and `S > 1` (prefill), apply an upper-triangular causal mask so tokens cannot attend to the future; during single-token decode, the new query sits at the end and can attend to all cached keys.\n- **Exact equivalence**: Because projections act independently per position, incremental decoding matches full-sequence causal attention exactly.\n\n### Complexity\n- **Per-step decode time**: $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$ instead of recomputing $O(S_{total}^2)$.\n- **KV cache memory**: $O(B \\cdot H \\cdot S_{total} \\cdot d_k)$.\n\n### Reference Implementation\n```python\nimport math\nimport torch\nimport torch.nn as nn\n\nclass KVCacheAttention(nn.Module):\n    def __init__(self, d_model: int, num_heads: int):\n        super().__init__()\n        self.d_model, self.num_heads, self.d_k = d_model, num_heads, d_model // num_heads\n        self.W_q = nn.Linear(d_model, d_model)\n        self.W_k = nn.Linear(d_model, d_model)\n        self.W_v = nn.Linear(d_model, d_model)\n        self.W_o = nn.Linear(d_model, d_model)\n\n    def forward(self, x: torch.Tensor, cache=None):\n        B, S, _ = x.shape\n        q = self.W_q(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        k = self.W_k(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        v = self.W_v(x).view(B, S, self.num_heads, self.d_k).transpose(1, 2)\n        if cache is not None:\n            k = torch.cat([cache[0], k], dim=2)\n            v = torch.cat([cache[1], v], dim=2)\n        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.d_k)\n        if cache is None and S > 1:\n            mask = torch.triu(torch.ones(S, S, dtype=torch.bool, device=x.device), diagonal=1)\n            scores = scores.masked_fill(mask, float(\"-inf\"))\n        out = torch.matmul(torch.softmax(scores, dim=-1), v)\n        out = out.transpose(1, 2).contiguous().view(B, S, self.d_model)\n        return self.W_o(out), (k, v)\n```",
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
