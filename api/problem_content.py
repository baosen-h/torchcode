"""Render portable problem examples and attributed images into Markdown."""

import ast
import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator


EXAMPLE_MARKER = "<!-- torchcode:examples -->"
IMAGE_MARKER = "<!-- torchcode:images -->"
EXAMPLE_END = "<!-- /torchcode:examples -->"
IMAGE_END = "<!-- /torchcode:images -->"
QUALITY_RULES = r"""Match TorchCode's built-in gold-standard problem style (`#06 MHA`, `#13 GPT-2 Block`, `#14 KV Cache`, `#29 Adam`, `#262 TransformerLM`) — concise, grouped by type, uniform code-first syntax, 100% logically complete.
Follow these 7 rules in both `description` (Simplified Chinese) and `description_en` (English):
1. 1-sentence goal + optional 1 formula (`$$...$$` / `$...$` only). Use uniform headings (`### Architecture`, `### Signature`, `### Requirements`, `### Components` / `### Helpers`, `### Steps` / `### Key Idea`) in both languages; include `### Architecture` (2-6 lines of pure-text dataflow pseudocode with shape comments) whenever the problem has multi-step/module dataflow.
2. `### Signature`: compact ```python block with inline `#` comments inside the body for input shapes and return keys.
3. `### Requirements`: ONE atomic fact per bullet (no semicolon cramming, no count cap), grouped in fixed order with uniform syntax (no filler verbs like "用.../调用.../将.../当...时"):
   (a) Declarations: `` `name`: `expr` `` / `` `var` = `expr` `` (e.g. `` `self.ln1`, `self.ln2`: `nn.LayerNorm(d_model)` ``)
   (b) Conditionals: `` `if cond`: `action` `` / `` `else`: `action` ``
   (c) Behavioral invariants: bold keyword + short spec (e.g. **causal**, **untied**)
   (d) Return keys & validation: `` `dict`: `{...}` `` and `` `if invalid` -> `ValueError` ``
4. `### Components` / `### Helpers` + `### Steps`: NEVER skip helper `nn.Module` subclasses, weight init, buffers, or edge branches. List every helper's `__init__` and `forward` first, then cover the main class `__init__`/`forward` and every entry function in `### Steps` (or `### Steps — <Name>` when multiple entry points exist), ordered Validate -> Init -> Core -> Return and chaining sequential actions with `->`.
5. Optional collapsible hint(s) (`> **提示**` in ZH / `> **Hint**` in EN): 1-2 sentence dense recipe/formula.
6. `initial_code`: minimal clean imports only (no `from __future__ import annotations` or `typing` walls), `# ✏️ YOUR IMPLEMENTATION HERE`, compact stubs for main + helper classes/functions with `pass  # <short note>` (no `raise NotImplementedError`).
7. `examples`, 6-part deep `solution` & `solution_en`, `test_cases`, `categories`:
   - `examples`: >= 2 concrete runnable input/output examples with exact numerical/shape verification in `explanation` & `explanation_en`.
   - `solution` (ZH) & `solution_en` (EN): NEVER paste bare code; MUST contain ALL 6 concise sections:
     ① `### 背景与直觉` / `### Context & Intuition` (why this matters + why a naive solution fails)
     ② `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace` (invariant + tiny concrete hand-worked trace with real numbers/shapes)
     ③ `### 完整代码` / `### Complete Code` (complete runnable ```python ... ``` matching `initial_code` and passing all `test_cases`)
     ④ `### 复杂度分析` / `### Complexity Analysis` (define size symbols + time & extra space complexity)
     ⑤ `### 常见误区` / `### Common Pitfalls` (2-3 concrete mistakes and why they fail)
     ⑥ `**一句话记住**：...` / `**Key Takeaway**: ...` (one crisp memorable sentence)
   - `test_cases`: >= 3 deterministic `assert` checks (basic shape/value, gradient or invariant, edge/ValueError), `images: []`, and two-level `categories` using `"Domain/Topic"` (reuse existing top-level domains & sub-topics, e.g. `["注意力与模型结构/KV Cache"]`; never assign track tags like `"每日见闻"`)."""


PROBLEM_AUTHORING_SPEC_ZH = """每道题严格对齐 TorchCode 金标准原生风格（`#14 KV Cache`、`#262 组装 17M TransformerLM`）——简短、精准、同类归组、句式统一、逻辑 100% 闭合，**与题库「复制 AI 格式指南」完全同源**：
   - **必备字段**：唯一稳定 `key`、`title`（简体中文）、`title_en`（英文）、`difficulty`（`Easy`/`Medium`/`Hard`）、`categories`（两级 `"一级领域/二级子类"`）、`description`、`description_en`、`examples`（≥2 组具体可手算微样例）、`images: []`、`initial_code`、`solution`、`solution_en`、`test_cases`（≥3 条确定性 `assert`）。
   - **`description` / `description_en` 统一结构（中英文小节名一致，绝不跳步）**：
     1. **开头**：1 句目标 + 可选 1 条核心公式（仅用 `$...$` / `$$...$$`）。
     2. **`### Architecture`**（多步/模型结构题必写）：2–6 行纯文本数据流伪代码 + `# (B, T) -> ...` 张量形状注释。
     3. **`### Signature`**：紧凑 ` ```python ` 签名，函数体内用 `#` 注释写清输入形状与返回结构/键名。
     4. **`### Requirements`**：每条单事实（不用分号拼接，去“用/调用/将/当…时”冗余词），按固定顺序归组：① 继承与声明（`` `name`: `expr` `` / 权重初始化与基准参数量）→ ② 条件分支（`` `if cond`: `action` ``）→ ③ 行为约束（**加粗关键词**）→ ④ 返回与异常（`` `dict`: `{...}` `` / `` `if invalid` → `ValueError` ``）。
     5. **`### Components` / `### Helpers`**（有自建子模块或辅助函数时**必写**）：逐个写清 `__init__`（权重初始化/buffer/校验）与 `forward` 计算流水，绝不省略细节。
     6. **`### Steps`**（多入口时写 `### Steps — <名称>`）：覆盖主类 `__init__`、`forward` 及每个入口函数，按 **校验 → 初始化 → 主流程 → 返回** 编号，顺序动作用 `→` 串联。
     7. **折叠提示**：`> **提示**` / `> **Hint**`，1–2 句高密度核心公式或速记。
   - **`initial_code`**：仅保留精简 `import`（不写 `from __future__ import annotations` 或大段 `typing`），紧接 `# ✏️ YOUR IMPLEMENTATION HERE`，为主类与辅助类给出紧凑骨架与 `pass  # <简短提示>`（不用 `raise NotImplementedError`）。
   - **`examples`**：≥2 组真实可调用的输入/输出样例，并在 `explanation` / `explanation_en` 中给出具体数值或形状核对过程（禁止敷衍占位符）。
   - **`solution` / `solution_en`（强制 6 模块深透题解，禁止只贴裸代码）**：
     1. `### 背景与直觉` / `### Context & Intuition`：为什么该模块/算法重要，以及最朴素写法为何会出错。
     2. `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace`：1 句核心**不变量** + 1 组微型具体输入的**手算/形状推演**。
     3. `### 完整代码` / `### Complete Code`：完整可运行的 ` ```python ... ``` ` 实现（严格匹配 `initial_code` 并通过全部 `test_cases`）。
     4. `### 复杂度分析` / `### Complexity Analysis`：定义尺寸符号，给出时间与额外空间复杂度。
     5. `### 常见误区` / `### Common Pitfalls`：2–3 条具体易错点与失败原因。
     6. `**一句话记住**：...` / `**Key Takeaway**: ...`：1 句高密度记忆口诀。"""


def build_canonical_example_problem(key_prefix: str = "attention") -> dict:
    """Single canonical few-shot problem example shared across prompts to anchor Web AI quality."""
    prefix = (key_prefix or "attention").strip().strip(".") or "attention"
    return {
        "key": f"{prefix}.step-1-rmsnorm-block",
        "title": "Pre-Norm RMSNorm 残差块",
        "title_en": "Pre-Norm RMSNorm Residual Block",
        "difficulty": "Medium",
        "categories": ["注意力与模型结构/归一化与残差"],
        "description": (
            "实现带 **fp32 精度提升** 的 `_RMSNorm` 与 Pre-Norm 门控残差块 `RMSResidualBlock`。\n\n"
            "### Architecture\n"
            "```\n"
            "h = norm(x)                    # (B, T, d_model) -> fp32 normalize -> back to x.dtype\n"
            "y = x + down(silu(gate(h)) * up(h))   # (B, T, d_model)\n"
            "```\n\n"
            "### Signature\n"
            "```python\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model: int, d_ff: int, eps: float = 1e-5): ...\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        # x: (B, T, d_model)\n"
            "        # Returns: (B, T, d_model) with same dtype as x\n"
            "```\n\n"
            "### Requirements\n"
            "- 继承 `nn.Module`\n"
            "- `self.norm`: `_RMSNorm(d_model, eps=eps)`\n"
            "- `self.w_gate`, `self.w_up`: `nn.Linear(d_model, d_ff, bias=False)`；`self.w_down`: `nn.Linear(d_ff, d_model, bias=False)`\n"
            "- RMSNorm 计算必须在 **`float32`** 中完成再转回 `x.dtype`，避免低精度下平方溢出\n"
            "- `if d_model <= 0 or d_ff <= 0 or eps <= 0` → `ValueError`\n\n"
            "### Components\n"
            "- **`_RMSNorm(nn.Module)`**\n"
            "  - `__init__(d_model, eps=1e-5)`: `self.eps = eps`；`self.weight = nn.Parameter(torch.ones(d_model))`\n"
            "  - `forward(x)`: `xf = x.float()` → `y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)` → `(y * self.weight).to(x.dtype)`\n\n"
            "### Steps — `RMSResidualBlock`\n"
            "1. `__init__`: 校验 `d_model, d_ff, eps > 0` → 初始化 `self.norm`、`self.w_gate`、`self.w_up`、`self.w_down`\n"
            "2. `forward(x)`: `h = self.norm(x)` → `ffn = self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))` → `return x + ffn`\n\n"
            "> **提示**\n"
            "> 先转 `x.float()` 求均方根倒数 `torch.rsqrt(...)`，乘可学习 `self.weight` 后转回 `x.dtype`，再接入 SwiGLU 与残差跳连。"
        ),
        "description_en": (
            "Implement fp32-upcast `_RMSNorm` and a Pre-Norm SwiGLU residual block `RMSResidualBlock`.\n\n"
            "### Architecture\n"
            "```\n"
            "h = norm(x)                           # (B, T, d_model) -> fp32 normalize -> x.dtype\n"
            "y = x + down(silu(gate(h)) * up(h))   # (B, T, d_model)\n"
            "```\n\n"
            "### Signature\n"
            "```python\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model: int, d_ff: int, eps: float = 1e-5): ...\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        # x: (B, T, d_model)\n"
            "        # Returns: (B, T, d_model) with same dtype as x\n"
            "```\n\n"
            "### Requirements\n"
            "- Inherit from `nn.Module`\n"
            "- `self.norm`: `_RMSNorm(d_model, eps=eps)`\n"
            "- `self.w_gate`, `self.w_up`: `nn.Linear(d_model, d_ff, bias=False)`; `self.w_down`: `nn.Linear(d_ff, d_model, bias=False)`\n"
            "- RMSNorm reduction must run in **`float32`** before casting back to `x.dtype`\n"
            "- `if d_model <= 0 or d_ff <= 0 or eps <= 0` -> `ValueError`\n\n"
            "### Components\n"
            "- **`_RMSNorm(nn.Module)`**\n"
            "  - `__init__(d_model, eps=1e-5)`: `self.eps = eps`; `self.weight = nn.Parameter(torch.ones(d_model))`\n"
            "  - `forward(x)`: `xf = x.float()` -> `y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)` -> `(y * self.weight).to(x.dtype)`\n\n"
            "### Steps — `RMSResidualBlock`\n"
            "1. `__init__`: validate `d_model, d_ff, eps > 0` -> create `self.norm`, `self.w_gate`, `self.w_up`, `self.w_down`\n"
            "2. `forward(x)`: `h = self.norm(x)` -> `ffn = self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))` -> `return x + ffn`\n\n"
            "> **Hint**\n"
            "> Upcast with `x.float()`, apply `torch.rsqrt(mean_sq + eps) * weight`, cast back to `x.dtype`, then compute SwiGLU + residual skip."
        ),
        "examples": [
            {
                "input": "norm = _RMSNorm(2, eps=0.0); norm(torch.tensor([[3.0, 4.0]]))",
                "output": "tensor([[0.8485, 1.1314]])",
                "explanation": "均方值 `(3^2 + 4^2)/2 = 12.5`，`rms = sqrt(12.5) ≈ 3.5355`，缩放后得 `[3/3.5355, 4/3.5355] ≈ [0.8485, 1.1314]`。",
                "explanation_en": "Mean square is `(3^2 + 4^2)/2 = 12.5`, `rms = sqrt(12.5) ≈ 3.5355`, yielding `[0.8485, 1.1314]`.",
            },
            {
                "input": "blk = RMSResidualBlock(d_model=8, d_ff=16); blk(torch.randn(2, 4, 8, dtype=torch.bfloat16)).shape",
                "output": "torch.Size([2, 4, 8]) (dtype=torch.bfloat16)",
                "explanation": "参数量为 `8 + 3 * 8 * 16 = 392`，bfloat16 输入经 fp32 归一化后保持原 dtype 与形状输出。",
                "explanation_en": "Total parameters = `8 + 3 * 8 * 16 = 392`; bfloat16 input upcasts internally and returns bfloat16 with shape `(2, 4, 8)`.",
            },
        ],
        "images": [],
        "initial_code": (
            "import torch\n"
            "import torch.nn as nn\n"
            "import torch.nn.functional as F\n\n"
            "# ✏️ YOUR IMPLEMENTATION HERE\n\n"
            "class _RMSNorm(nn.Module):\n"
            "    def __init__(self, d_model, eps=1e-5):\n"
            "        super().__init__()\n"
            "        pass  # Store eps and learnable ones weight\n\n"
            "    def forward(self, x):\n"
            "        pass  # Upcast fp32 -> rsqrt(mean(x^2)+eps) * weight -> cast back\n\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model, d_ff, eps=1e-5):\n"
            "        super().__init__()\n"
            "        pass  # Validate args; init norm, w_gate, w_up, w_down (bias=False)\n\n"
            "    def forward(self, x):\n"
            "        pass  # Pre-Norm SwiGLU + residual skip"
        ),
        "solution": (
            "### 背景与直觉\n"
            "现代 LLM（LLaMA/Qwen/DeepSeek）普遍采用 **Pre-Norm + RMSNorm + SwiGLU** 替代 Post-Norm LayerNorm。省去减均值步骤可减少一次跨特征维度的归约开销；而最朴素的写法直接在 `fp16`/`bf16` 下求 `x.pow(2)`，数值稍大就会溢出成 `inf` 或梯度消失，因此必须先升精度到 `float32` 再算均方根。\n\n"
            "### 核心思路与手算推演\n"
            "不变量：归一化只在最后一维 `dim=-1` 上进行，且残差主干 `x` 保持直通无非线性变换。\n"
            "以 `x = [3.0, 4.0]`（`eps=0`、`weight=[1, 1]`）手算：`x^2 = [9, 16]` → `mean = 12.5` → `rsqrt(12.5) ≈ 0.28284` → `h ≈ [0.8485, 1.1314]`；随后 `gate = w_gate(h)`、`up = w_up(h)` 经 `silu(gate) * up` 门控投影回 `d_model` 并与原 `x` 相加。\n\n"
            "### 完整代码\n"
            "```python\n"
            "import torch\n"
            "import torch.nn as nn\n"
            "import torch.nn.functional as F\n\n"
            "class _RMSNorm(nn.Module):\n"
            "    def __init__(self, d_model: int, eps: float = 1e-5):\n"
            "        super().__init__()\n"
            "        self.eps = eps\n"
            "        self.weight = nn.Parameter(torch.ones(d_model))\n\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        xf = x.float()\n"
            "        y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)\n"
            "        return (y * self.weight).to(x.dtype)\n\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model: int, d_ff: int, eps: float = 1e-5):\n"
            "        super().__init__()\n"
            "        if d_model <= 0 or d_ff <= 0 or eps <= 0:\n"
            "            raise ValueError('d_model, d_ff, and eps must be positive')\n"
            "        self.norm = _RMSNorm(d_model, eps=eps)\n"
            "        self.w_gate = nn.Linear(d_model, d_ff, bias=False)\n"
            "        self.w_up = nn.Linear(d_model, d_ff, bias=False)\n"
            "        self.w_down = nn.Linear(d_ff, d_model, bias=False)\n\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        h = self.norm(x)\n"
            "        return x + self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))\n"
            "```\n\n"
            "### 复杂度分析\n"
            "设 `B` 为批次、`T` 为序列长、`d` 为 `d_model`、`d_ff` 为隐藏宽。时间复杂度 $O(B \\cdot T \\cdot d \\cdot d_{ff})$（三组无偏置线性投影占主导）；额外激活空间 $O(B \\cdot T \\cdot (d + d_{ff}))$。\n\n"
            "### 常见误区\n"
            "- **忘记 `x.float()` 升精度**：在 `float16` 下 `x^2` 极易超过 `65504` 溢出为 `inf`，进而产生 `NaN` 梯度。\n"
            "- **忘记 `.to(x.dtype)` 转回原类型**：导致输出变成 `float32`，下游半精度线性层触发 dtype 不匹配错误。\n"
            "- **写成 Post-Norm `self.norm(x + ffn)`**：破坏残差恒等梯度通道，深层训练易不稳定。\n\n"
            "**一句话记住**：RMSNorm 先升 fp32 算均方根再降回原 dtype，Pre-Norm 永远让残差主干保持直通。"
        ),
        "solution_en": (
            "### Context & Intuition\n"
            "Modern LLMs pair **Pre-Norm + RMSNorm + SwiGLU** because dropping mean-centering saves a reduction pass while keeping residual gradients clean. A naive half-precision `x.pow(2)` overflows `float16` (max 65504) into `inf`/`NaN`, so upcasting to `float32` during normalization is essential.\n\n"
            "### Core Idea & Hand-Worked Trace\n"
            "Invariant: normalize only along `dim=-1` and leave the residual highway `x` untouched.\n"
            "For `x = [3.0, 4.0]` (`eps=0`, `weight=[1, 1]`): `x^2 = [9, 16]` -> `mean = 12.5` -> `rsqrt(12.5) ≈ 0.28284` -> `h ≈ [0.8485, 1.1314]`, then `x + w_down(silu(w_gate(h)) * w_up(h))`.\n\n"
            "### Complete Code\n"
            "```python\n"
            "import torch\n"
            "import torch.nn as nn\n"
            "import torch.nn.functional as F\n\n"
            "class _RMSNorm(nn.Module):\n"
            "    def __init__(self, d_model: int, eps: float = 1e-5):\n"
            "        super().__init__()\n"
            "        self.eps = eps\n"
            "        self.weight = nn.Parameter(torch.ones(d_model))\n\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        xf = x.float()\n"
            "        y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)\n"
            "        return (y * self.weight).to(x.dtype)\n\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model: int, d_ff: int, eps: float = 1e-5):\n"
            "        super().__init__()\n"
            "        if d_model <= 0 or d_ff <= 0 or eps <= 0:\n"
            "            raise ValueError('d_model, d_ff, and eps must be positive')\n"
            "        self.norm = _RMSNorm(d_model, eps=eps)\n"
            "        self.w_gate = nn.Linear(d_model, d_ff, bias=False)\n"
            "        self.w_up = nn.Linear(d_model, d_ff, bias=False)\n"
            "        self.w_down = nn.Linear(d_ff, d_model, bias=False)\n\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        h = self.norm(x)\n"
            "        return x + self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))\n"
            "```\n\n"
            "### Complexity Analysis\n"
            "With batch `B`, length `T`, width `d`, and hidden size `d_ff`: time $O(B \\cdot T \\cdot d \\cdot d_{ff})$; extra activation space $O(B \\cdot T \\cdot (d + d_{ff}))$.\n\n"
            "### Common Pitfalls\n"
            "- **Skipping fp32 upcast**: `x.pow(2)` overflows `float16`, producing `inf`/`NaN`.\n"
            "- **Forgetting `.to(x.dtype)`**: downstream half-precision layers raise dtype mismatch errors.\n"
            "- **Using Post-Norm**: normalizing after adding `x` degrades gradient flow in deep stacks.\n\n"
            "**Key Takeaway**: Upcast RMSNorm to fp32, cast back to `x.dtype`, and keep the Pre-Norm residual path unobstructed."
        ),
        "test_cases": [
            {
                "id": "rmsnorm-exact",
                "name": "RMSNorm 精确数值",
                "code": "import math, torch\nnorm = _RMSNorm(2, eps=0.0)\nout = norm(torch.tensor([[3.0, 4.0]]))\nexp = torch.tensor([[3.0, 4.0]]) / math.sqrt(12.5)\nassert torch.allclose(out, exp, atol=1e-5)",
                "enabled": True,
            },
            {
                "id": "block-grad-dtype",
                "name": "形状、dtype 与梯度反传",
                "code": "import torch\nblk = RMSResidualBlock(8, 16)\nx = torch.randn(2, 4, 8, requires_grad=True)\ny = blk(x)\nassert y.shape == (2, 4, 8) and y.dtype == x.dtype\ny.sum().backward()\nassert x.grad is not None and torch.isfinite(x.grad).all()",
                "enabled": True,
            },
            {
                "id": "invalid-args",
                "name": "非法参数校验",
                "code": "for args in [(0, 8, 1e-5), (8, 0, 1e-5), (8, 16, 0.0)]:\n    try:\n        RMSResidualBlock(*args)\n        assert False, 'Expected ValueError'\n    except ValueError:\n        pass",
                "enabled": True,
            },
        ],
    }


class ProblemExample(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input: str = Field(min_length=1, max_length=6000)
    output: str = Field(min_length=1, max_length=6000)
    explanation: str = Field(min_length=1, max_length=2000)
    explanation_en: str = Field(default="", max_length=2000)


class ProblemImage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=1, max_length=2000)
    alt: str = Field(min_length=1, max_length=300)
    alt_en: str = Field(default="", max_length=300)
    source_url: str = Field(default="", max_length=2000)
    credit: str = Field(default="", max_length=300)

    @field_validator("url", "source_url")
    @classmethod
    def validate_url(cls, value):
        if not value:
            return value
        parts = urlsplit(value)
        if (parts.scheme != "https" or not parts.hostname or parts.username is not None
                or any(character.isspace() or character in "<>\\" for character in value)):
            raise ValueError("图片及出处须使用有效的 HTTPS 链接")
        return value


def inline_code(text):
    longest = max((len(match[0]) for match in re.finditer(r"`+", text)), default=0)
    fence = "`" * max(1, longest + 1)
    return f"{fence} {text.replace(chr(10), ' ').replace(chr(13), '')} {fence}"


def remove_content_section(description, marker):
    section = content_section(description, marker)
    return description.replace(section, "", 1).strip() if section else description


def _find_standalone_marker(description, marker, start=0):
    match = re.search(rf"(?m)^[ \t]*{re.escape(marker)}[ \t]*$", description[start:])
    if not match:
        return -1, -1
    return start + match.start(), start + match.end()


def content_section(description, marker):
    start, marker_end = _find_standalone_marker(description, marker)
    if start < 0:
        return ""
    closing = marker.replace("<!-- ", "<!-- /")
    close_start, close_end = _find_standalone_marker(description, closing, marker_end)
    if close_start >= 0:
        return description[start:close_end]
    following = [
        position
        for token in (EXAMPLE_MARKER, IMAGE_MARKER)
        if (position := _find_standalone_marker(description, token, marker_end)[0]) >= 0
    ]
    end = min(following, default=len(description))
    return description[start:end]


def move_images_to_top(description):
    section = content_section(description, IMAGE_MARKER)
    if not section:
        return description
    body = section.removeprefix(IMAGE_MARKER).removesuffix(IMAGE_END).strip()
    body = re.sub(r"^## (?:配图|Illustrations)\s*\n", "", body).strip()
    remaining = remove_content_section(description, IMAGE_MARKER)
    return "\n\n".join((IMAGE_MARKER, body, IMAGE_END, remaining)).strip()


def extract_examples(description_zh, description_en=""):
    """Recover structured examples from rendered <!-- torchcode:examples --> blocks."""
    def parse_block(text):
        section = content_section(text or "", EXAMPLE_MARKER)
        if not section:
            return []
        body = section.removeprefix(EXAMPLE_MARKER).removesuffix(EXAMPLE_END).strip()
        chunks = re.split(r"(?m)^###\s+(?:示例|Examples?)\s+\d+\s*$", body)
        parsed = []
        for chunk in chunks:
            chunk = chunk.strip()
            if not chunk:
                continue
            inp = re.search(r"\*\*(?:输入|Input)[：:]\*\*\s*`+ ?(.+?) ?`+", chunk)
            out = re.search(r"\*\*(?:输出|Output)[：:]\*\*\s*`+ ?(.+?) ?`+", chunk)
            exp = re.search(r"\*\*(?:解释|Explanation)[：:]\*\*\s*([\s\S]+)$", chunk)
            if inp and out and exp:
                explanation = re.sub(r"(?m)^>\s?", "", exp.group(1)).strip()
                parsed.append((inp.group(1).strip(), out.group(1).strip(), explanation))
        return parsed

    zh_items = parse_block(description_zh)
    en_items = parse_block(description_en)
    results = []
    for idx, (inp, out, exp_zh) in enumerate(zh_items):
        exp_en = en_items[idx][2] if idx < len(en_items) else ""
        results.append({
            "input": inp,
            "output": out,
            "explanation": exp_zh,
            "explanation_en": exp_en,
        })
    return results


def append_examples(description, examples, *, language="zh"):
    if not examples:
        return description
    description = remove_content_section(description, EXAMPLE_MARKER)
    headings = ("示例", "输入", "输出", "解释") if language == "zh" else ("Examples", "Input", "Output", "Explanation")
    separator = "：" if language == "zh" else ":"
    sections = [description.rstrip(), EXAMPLE_MARKER]
    for number, example in enumerate(examples, 1):
        explanation = example.explanation_en if language == "en" else example.explanation
        explanation = (explanation or example.explanation).replace("\n", "\n> ")
        sections.extend([f"### {headings[0]} {number}",
            f"> **{headings[1]}{separator}** {inline_code(example.input)}  \n"
            f"> **{headings[2]}{separator}** {inline_code(example.output)}  \n"
            f"> **{headings[3]}{separator}** {explanation}"])
    sections.append(EXAMPLE_END)
    return "\n\n".join(sections).lstrip()


def markdown_label(text):
    return re.sub(r"([\\`*_[\]<>])", r"\\\1", " ".join(text.split()))


def append_images(description, images, *, language="zh"):
    if not images:
        return move_images_to_top(description)
    description = remove_content_section(description, IMAGE_MARKER)
    sections = [IMAGE_MARKER]
    for image in images:
        alt = image.alt_en if language == "en" and image.alt_en else image.alt
        sections.append(f"![{markdown_label(alt)}](<{image.url}>)")
        if image.source_url:
            label = image.credit or ("图片出处" if language == "zh" else "Image source")
            sections.append(f"[{markdown_label(label)}](<{image.source_url}>)")
        elif image.credit:
            sections.append(markdown_label(image.credit))
    sections.extend([IMAGE_END, description])
    return "\n\n".join(sections).strip()


def literal_examples(test_cases, limit=3):
    """Recover only literal call/expected pairs; never evaluate test code."""
    examples = []
    for case in test_cases:
        if not case.get("enabled", True):
            continue
        try:
            nodes = ast.parse(case["code"]).body
        except (SyntaxError, KeyError):
            continue
        for node in nodes:
            if not isinstance(node, ast.Assert):
                continue
            test = node.test
            if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq)
                    and isinstance(test.left, ast.Call) and isinstance(test.left.func, ast.Name)):
                continue
            try:
                arguments = [repr(ast.literal_eval(argument)) for argument in test.left.args]
                arguments += [f"{keyword.arg}={ast.literal_eval(keyword.value)!r}" for keyword in test.left.keywords if keyword.arg]
                if any(keyword.arg is None for keyword in test.left.keywords):
                    continue
                output = repr(ast.literal_eval(test.comparators[0]))
            except (ValueError, TypeError, SyntaxError):
                continue
            call = f"{test.left.func.id}({', '.join(arguments)})"
            if max(len(call), len(output)) > 6000:
                continue
            if any(example.input == call for example in examples):
                continue
            examples.append(ProblemExample(input=call, output=output,
                explanation="按照题面约定，该输入应返回上面的结果。", explanation_en="Under the stated contract, this input returns the result above."))
            if len(examples) >= limit:
                return examples
    return examples


def append_published_content(description, published):
    if not description.strip():
        has_marker = _find_standalone_marker(published, EXAMPLE_MARKER)[0] >= 0 or _find_standalone_marker(published, IMAGE_MARKER)[0] >= 0
        return published if has_marker else description
    for marker, closing in ((EXAMPLE_MARKER, EXAMPLE_END), (IMAGE_MARKER, IMAGE_END)):
        if _find_standalone_marker(description, marker)[0] < 0:
            section = content_section(published, marker).strip()
            if not section:
                continue
            description = section + "\n\n" + description if marker == IMAGE_MARKER else description.rstrip() + "\n\n" + section
    return description.lstrip()


def article_images(article):
    if not article.get("image_url", "").startswith("https://"):
        return []
    return [ProblemImage(url=article["image_url"], alt=article["title"], alt_en=article.get("title_en", ""),
                         source_url=article.get("image_source") or article["url"], credit=article.get("image_credit", ""))]
