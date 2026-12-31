"""Render portable problem examples and attributed images into Markdown."""

import ast
import json
import re
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


EXAMPLE_MARKER = "<!-- torchcode:examples -->"
IMAGE_MARKER = "<!-- torchcode:images -->"
EXAMPLE_END = "<!-- /torchcode:examples -->"
IMAGE_END = "<!-- /torchcode:images -->"
INTUITION_COMMENT_RE = re.compile(r"\n*<!--\s*torchcode:intuition\s*\n([\s\S]*?)\n-->\s*")
QUALITY_RULES = r"""Match TorchCode's built-in gold-standard problem style (`#06 MHA`, `#13 GPT-2 Block`, `#14 KV Cache`, `#29 Adam`, `#262 TransformerLM`) — concise, grouped by type, uniform code-first syntax, 100% logically complete.
Follow these 7 rules in both `description` (Simplified Chinese) and `description_en` (English):
1. 1-sentence goal + optional 1 formula (`$$...$$` / `$...$` only). Use native-language uniform headings (`### 架构`, `### 函数签名`, `### 行为要求`, `### API 实现步骤` in ZH; `### Architecture`, `### Signature`, `### Requirements`, `### API Implementation Steps` in EN — no Chinese/English mixing and NO duplicate `### 子模块与辅助组件` / `### Components` section); include `### 架构` / `### Architecture` (2-6 lines of pure-text dataflow pseudocode with shape comments) whenever the problem has multi-step/module dataflow.
2. `### 函数签名` / `### Signature`: compact ```python block with inline `#` comments inside the body for input shapes and return keys.
3. `### 行为要求` / `### Requirements` (pure behavioral contract & boundary rules; never write API implementation steps here): ONE atomic fact per bullet (no semicolon cramming, no count cap), grouped in fixed order with uniform syntax (no filler verbs like "用.../调用.../将.../当...时"):
   (a) Declarations: `` `name`: `expr` `` / `` `var` = `expr` `` (e.g. `` `self.ln1`, `self.ln2`: `nn.LayerNorm(d_model)` ``)
   (b) Conditionals: `` `if cond`: `action` `` / `` `else`: `action` ``
   (c) Behavioral invariants: bold keyword + short spec (e.g. **causal**, **untied**)
   (d) Return keys & validation: `` `dict`: `{...}` `` and `` `if invalid` -> `ValueError` ``
4. `### API 实现步骤` / `### API Implementation Steps` (pure executable API recipe; never repeat requirements and never create a separate `### 子模块与辅助组件` / `### Components` section): whenever there are helper `nn.Module` subclasses or helper functions, write each helper's `__init__` (weight init/buffers/validation) and `forward` recipe first inside this section, then cover the main class `__init__`/`forward` and every entry function (use `### API 实现步骤 — <Name>` / `### API Implementation Steps — <Name>` when multiple entry points exist), ordered Validate -> Init -> Core -> Return, chaining sequential actions with `->`, with variable names and API arguments matching `solution` verbatim.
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
   - `test_cases`: >= 3 deterministic `assert` checks (basic shape/value, gradient or invariant, edge/ValueError), `images: []`, and two-level `categories` using `"Domain/Topic"` (reuse existing top-level domains & sub-topics, e.g. `["推理、解码与量化/KV Cache"]`).
8. `intuition` (Easy Learning / 轻松学 · 直觉模式 — recommended on every problem):
   - Provide `analogy` / `analogy_en` (1-2 vivid sentences explaining core intuition; `$...$` KaTeX math supported), `takeaway` / `takeaway_en` (1 crisp takeaway sentence), and `checkpoints` whose count YOU decide completely freely based on what is genuinely needed to walk through the complete logic chain (NO fixed minimum or maximum cap — never chop reasoning down to 1 isolated edge case or pad with filler).
   - Order checkpoints as a connected chain from setup -> core deduction -> key resolution (skipping trivial early-return guards and parameter validation boilerplate), each with `title`, `title_en`, `before_lines`, `after_lines`, `indent`, `prefix`, `answer`, `suffix`, `explanation`, `explanation_en`, and 2 realistic `distractors` (`{code, reason, reason_en}`)."""


PROBLEM_AUTHORING_SPEC = r"""Write concise, precise TorchCode exercises in the style of #14 KV Cache and #262 Assemble a 17M TransformerLM.

- **Required fields.** Use a unique stable `key`, bilingual `title` and `title_en`, `difficulty` (`Easy`, `Medium`, or `Hard`), two-level `categories` (`"Domain/Topic"`), `description`, `description_en`, `examples`, `images: []`, `initial_code`, `solution`, `solution_en`, and `test_cases` with at least three deterministic assertions.
- **Statements.** Write the unsuffixed fields in Simplified Chinese and the `_en` fields in English. Open with one sentence stating the goal and optionally a formula in `$...$` or `$$...$$`.
  1. `### 架构` / `### Architecture` is required for multi-step or modular data flow. Use two to six lines of pseudocode and include tensor shape comments.
  2. `### 函数签名` / `### Signature` gives a compact Python signature with input shapes and return fields.
  3. `### 行为要求` / `### Requirements` covers constraints, parameter counts, edge cases, conditional behavior, invariants, and return or error contracts. Give each bullet one fact.
  4. `### API 实现步骤` / `### API Implementation Steps` describes helper initialization and computation, then the main entry points in validation → initialization → computation → return order. Match names and arguments to the solution. Keep helpers here and omit a separate `### Components` section.
  5. Use an optional collapsible `> **提示**` / `> **Hint**` for a short formula or insight.
- **Starter code.** Include essential imports and compact stubs with `# ✏️ YOUR IMPLEMENTATION HERE` and `pass`. Use the same signatures in the reference solution.
- **Examples.** Give at least two concrete calls with expected outputs. Use `explanation` and `explanation_en` for numerical or shape checks.
- **Reference solutions.** Include all six parts in both languages.
  1. `### 背景与直觉` / `### Context & Intuition` explains the goal and where a naive approach fails.
  2. `### 核心思路与手算推演` / `### Core Idea & Hand-Worked Trace` states the invariant and walks through a small input.
  3. `### 完整代码` / `### Complete Code` gives runnable Python that passes the enabled tests.
  4. `### 复杂度分析` / `### Complexity Analysis` defines input sizes and time and extra space bounds.
  5. `### 常见误区` / `### Common Pitfalls` gives two or three concrete mistakes and why they fail.
  6. `**一句话记住**` / `**Key Takeaway**` states the rule to remember.
- **Easy Learning (`intuition`).** Provide `analogy` / `analogy_en` and `takeaway` / `takeaway_en`. Choose the number of checkpoints freely, with no fixed minimum or maximum. Build one connected reasoning chain from setup to the core step and final result. Skip trivial guards. Include `title`, `title_en`, `before_lines`, `after_lines`, `indent`, `prefix`, `answer`, `suffix`, `explanation`, `explanation_en`, and two realistic `distractors` with `code`, `reason`, and `reason_en`."""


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
            "### 架构\n"
            "```\n"
            "h = norm(x)                    # (B, T, d_model) -> fp32 normalize -> back to x.dtype\n"
            "y = x + down(silu(gate(h)) * up(h))   # (B, T, d_model)\n"
            "```\n\n"
            "### 函数签名\n"
            "```python\n"
            "class RMSResidualBlock(nn.Module):\n"
            "    def __init__(self, d_model: int, d_ff: int, eps: float = 1e-5): ...\n"
            "    def forward(self, x: torch.Tensor) -> torch.Tensor:\n"
            "        # x: (B, T, d_model)\n"
            "        # Returns: (B, T, d_model) with same dtype as x\n"
            "```\n\n"
            "### 行为要求\n"
            "- 继承 `nn.Module`\n"
            "- `self.norm`: `_RMSNorm(d_model, eps=eps)`\n"
            "- `self.w_gate`, `self.w_up`: `nn.Linear(d_model, d_ff, bias=False)`；`self.w_down`: `nn.Linear(d_ff, d_model, bias=False)`\n"
            "- RMSNorm 计算必须在 **`float32`** 中完成再转回 `x.dtype`，避免低精度下平方溢出\n"
            "- `if d_model <= 0 or d_ff <= 0 or eps <= 0` → `ValueError`\n\n"
            "### API 实现步骤\n"
            "1. `_RMSNorm.__init__(d_model, eps=1e-5)`: `self.eps = eps` → `self.weight = nn.Parameter(torch.ones(d_model))`\n"
            "2. `_RMSNorm.forward(x)`: `xf = x.float()` → `y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)` → `return (y * self.weight).to(x.dtype)`\n"
            "3. `RMSResidualBlock.__init__`: 校验 `d_model, d_ff, eps > 0` → 初始化 `self.norm`、`self.w_gate`、`self.w_up`、`self.w_down`\n"
            "4. `RMSResidualBlock.forward(x)`: `h = self.norm(x)` → `ffn = self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))` → `return x + ffn`\n\n"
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
            "### API Implementation Steps\n"
            "1. `_RMSNorm.__init__(d_model, eps=1e-5)`: `self.eps = eps` -> `self.weight = nn.Parameter(torch.ones(d_model))`\n"
            "2. `_RMSNorm.forward(x)`: `xf = x.float()` -> `y = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)` -> `return (y * self.weight).to(x.dtype)`\n"
            "3. `RMSResidualBlock.__init__`: validate `d_model, d_ff, eps > 0` -> create `self.norm`, `self.w_gate`, `self.w_up`, `self.w_down`\n"
            "4. `RMSResidualBlock.forward(x)`: `h = self.norm(x)` -> `ffn = self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))` -> `return x + ffn`\n\n"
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
        "intuition": {
            "analogy": "把 RMSNorm 想象成给每条 token 向量先换上 `fp32` 宽量程电子秤量出均方根 $\\sqrt{\\frac{1}{d}\\sum x_i^2 + \\varepsilon}$，统一拉齐音量后再换回原精度，这样既不溢出也不打断残差高速公路。",
            "analogy_en": "Think of RMSNorm as weighing each token vector on a wide-range `fp32` scale ($\\sqrt{\\frac{1}{d}\\sum x_i^2 + \\varepsilon}$) so half-precision squares never overflow while keeping the residual highway unobstructed.",
            "takeaway": "RMSNorm 先升 `fp32` 求 `rsqrt` 再降回 `x.dtype`，Pre-Norm 永远让残差主干 `x` 直通。",
            "takeaway_en": "Upcast RMSNorm to `fp32` for `rsqrt`, cast back to `x.dtype`, and keep the Pre-Norm residual highway clean.",
            "checkpoints": [
                {
                    "title": "FP32 均方根倒数归一化",
                    "title_en": "FP32 Reciprocal RMS Normalization",
                    "before_lines": [
                        "    def forward(self, x: torch.Tensor) -> torch.Tensor:",
                        "        xf = x.float()",
                    ],
                    "after_lines": [
                        "        return (y * self.weight).to(x.dtype)",
                    ],
                    "indent": "        ",
                    "prefix": "y = ",
                    "answer": "xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)",
                    "suffix": "",
                    "explanation": "在 `float32` 上沿特征维 `dim=-1` 求均方根倒数并保留 `keepdim=True`，避免 `fp16` 平方溢出且保证广播对齐。",
                    "explanation_en": "Compute reciprocal RMS in `float32` along `dim=-1` with `keepdim=True` to avoid `fp16` overflow and preserve broadcasting.",
                    "distractors": [
                        {
                            "code": "x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps)",
                            "reason": "直接在半精度 `x` 上平方会在 `fp16` 下溢出成 `inf`/`NaN`。",
                            "reason_en": "Squaring directly in half-precision `x` overflows `fp16` into `inf`/`NaN`.",
                        },
                        {
                            "code": "xf * torch.sqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)",
                            "reason": "应乘以倒数 `rsqrt` 而非 `sqrt`，否则向量会被越放越大。",
                            "reason_en": "Multiply by reciprocal `rsqrt`, not `sqrt`, otherwise norms explode instead of normalizing.",
                        },
                    ],
                },
                {
                    "title": "Pre-Norm SwiGLU 残差连接",
                    "title_en": "Pre-Norm SwiGLU Residual Path",
                    "before_lines": [
                        "    def forward(self, x: torch.Tensor) -> torch.Tensor:",
                        "        h = self.norm(x)",
                    ],
                    "after_lines": [],
                    "indent": "        ",
                    "prefix": "return ",
                    "answer": "x + self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))",
                    "suffix": "",
                    "explanation": "用 `silu(w_gate(h))` 作为门控逐元素调制 `w_up(h)`，经 `w_down` 映回 `d_model` 后与原始残差 `x` 相加。",
                    "explanation_en": "Gate `w_up(h)` with `silu(w_gate(h))`, project back via `w_down`, and add directly to the untouched residual `x`.",
                    "distractors": [
                        {
                            "code": "self.norm(x + self.w_down(F.silu(self.w_gate(x)) * self.w_up(x)))",
                            "reason": "这是 Post-Norm 而非 Pre-Norm，会打断恒等残差梯度通道。",
                            "reason_en": "That is Post-Norm rather than Pre-Norm and disrupts the clean identity residual gradient highway.",
                        },
                        {
                            "code": "h + self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))",
                            "reason": "残差支路应加回未归一化的原输入 `x`，而不是归一化后的 `h`。",
                            "reason_en": "The residual skip must add the raw input `x`, not the normalized tensor `h`.",
                        },
                    ],
                },
            ],
        },
    }


def inspect_problem_quality(problem: dict) -> dict:
    """Deterministic gold-standard quality inspection for an incoming Web AI problem JSON."""
    desc_zh = str(problem.get("description") or "")
    desc_en = str(problem.get("description_en") or "")
    desc = f"{desc_zh}\n{desc_en}"
    sol_zh = str(problem.get("solution") or "")
    sol_en = str(problem.get("solution_en") or "")
    sol = f"{sol_zh}\n{sol_en}"
    examples = problem.get("examples") or []
    test_cases = [tc for tc in (problem.get("test_cases") or []) if not isinstance(tc, dict) or tc.get("enabled", True)]

    has_signature = bool(re.search(r"(?m)^#{2,4}\s*(?:Signature\b|函数签名|接口签名)", desc, re.I))
    has_requirements = bool(re.search(r"(?m)^#{2,4}\s*(?:Requirements?\b|行为要求|要求)", desc, re.I))
    has_steps = bool(
        re.search(
            r"(?m)^#{2,4}\s*(?:Steps\b|API Implementation Steps\b|Key Idea\b|Components\b|Helpers\b|API\s*实现步骤|实现步骤|实现配方|子模块|核心思路)",
            desc,
            re.I,
        )
    )
    has_examples = len(examples) >= 2 or desc_zh.count("### 示例") >= 2 or desc_en.count("### Examples") >= 2
    has_tests = len(test_cases) >= 3
    has_sol_trace = bool(
        re.search(r"(背景与直觉|Context\s*&\s*Intuition|Background\s*&\s*Intuition)", sol, re.I)
        and re.search(r"(核心思路与手算推演|手算推演|Core Idea\s*&\s*Hand-Worked Trace|Step-by-Step Trace)", sol, re.I)
    )
    has_sol_code_complex = bool(
        "```" in sol
        and re.search(r"(复杂度分析|Complexity Analysis|Complexity|时间复杂度)", sol, re.I)
    )
    has_sol_pitfalls = bool(
        re.search(r"(常见误区|Common Pitfalls|易错)", sol, re.I)
        and re.search(r"(一句话记住|Key Takeaway)", sol, re.I)
    )

    checks = [
        {"id": "signature", "label_zh": "Signature 签名", "label_en": "Signature", "ok": has_signature},
        {"id": "requirements", "label_zh": "Requirements 约束", "label_en": "Requirements", "ok": has_requirements},
        {"id": "steps", "label_zh": "API 实现步骤", "label_en": "API Implementation Steps", "ok": has_steps},
        {"id": "examples", "label_zh": "≥2 组手算微样例", "label_en": "≥2 concrete examples", "ok": has_examples},
        {"id": "tests", "label_zh": "≥3 条断言测试", "label_en": "≥3 test assertions", "ok": has_tests},
        {"id": "solution_trace", "label_zh": "背景直觉 + 手算推演", "label_en": "Context + Hand Trace", "ok": has_sol_trace},
        {"id": "solution_code", "label_zh": "完整代码 + 复杂度", "label_en": "Code + Complexity", "ok": has_sol_code_complex},
        {"id": "solution_pitfalls", "label_zh": "常见误区 + 一句话记住", "label_en": "Pitfalls + Key Takeaway", "ok": has_sol_pitfalls},
    ]
    passed = sum(1 for c in checks if c["ok"])
    total = len(checks)
    missing_zh = [c["label_zh"] for c in checks if not c["ok"]]
    missing_en = [c["label_en"] for c in checks if not c["ok"]]
    return {
        "passed": passed,
        "total": total,
        "ok": passed == total,
        "checks": checks,
        "missing_zh": missing_zh,
        "missing_en": missing_en,
    }


def summarize_pack_quality(items: list[dict], *, context: str = "problem_pack") -> dict:
    """Aggregate per-problem quality inspections and generate a targeted 1-click Web AI repair prompt."""
    total_problems = len(items)
    passed_problems = 0
    needs_fix: list[tuple[str, str, list[str]]] = []
    for item in items:
        q = item.get("quality")
        if not isinstance(q, dict):
            continue
        if q.get("ok"):
            passed_problems += 1
        else:
            needs_fix.append((
                str(item.get("key") or ""),
                str(item.get("title") or item.get("key") or ""),
                list(q.get("missing_en") or []),
            ))

    repair_prompt = ""
    if needs_fix:
        scope_hint = (
            "Preserve the `torchcode-project-plan/v1` structure, `modules`, `files`, `external_files`, and existing test contracts."
            if context == "project"
            else "Preserve the `torchcode-problems` structure, problem keys, function and class signatures, and existing test contracts."
        )
        lines = [
            "Fill in the missing problem statement and solution sections below. Return one complete, valid JSON code block.",
            "",
            f"- {scope_hint}",
            "- Give each requirement one fact. Put helpers and the main workflow together under `### API Implementation Steps` / `### API 实现步骤`.",
            "- Write all six solution sections in both languages. Include an invariant and hand-worked trace, runnable Python, time and space bounds, two or three pitfalls, and a one-sentence takeaway.",
            "",
            "### Problems to Repair",
        ]
        for key, title, missing in needs_fix:
            lines.append(f"- `{key}` ({title}) is missing **{', '.join(missing)}**")
        repair_prompt = "\n".join(lines)

    return {
        "total_problems": total_problems,
        "passed_problems": passed_problems,
        "all_ok": total_problems > 0 and passed_problems == total_problems,
        "issue_count": len(needs_fix),
        "repair_prompt": repair_prompt,
    }


class IntuitionDistractor(BaseModel):
    model_config = ConfigDict(extra="ignore")
    code: str = Field(min_length=1, max_length=400)
    reason: str = Field(min_length=1, max_length=600)
    reason_en: str = Field(default="", max_length=600)


class IntuitionCheckpoint(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str = Field(min_length=1, max_length=140)
    title_en: str = Field(default="", max_length=140)
    before_lines: list[str] = Field(default_factory=list, max_length=6)
    after_lines: list[str] = Field(default_factory=list, max_length=6)
    indent: str = Field(default="", max_length=40)
    prefix: str = Field(default="", max_length=140)
    answer: str = Field(min_length=1, max_length=400)
    suffix: str = Field(default="", max_length=80)
    explanation: str = Field(min_length=1, max_length=900)
    explanation_en: str = Field(default="", max_length=900)
    distractors: list[IntuitionDistractor] = Field(min_length=1, max_length=3)


class ProblemIntuition(BaseModel):
    model_config = ConfigDict(extra="ignore")
    analogy: str = Field(default="", max_length=1600)
    analogy_en: str = Field(default="", max_length=1600)
    takeaway: str = Field(default="", max_length=600)
    takeaway_en: str = Field(default="", max_length=600)
    checkpoints: list[IntuitionCheckpoint] = Field(default_factory=list, max_length=50)


PatchableTextField = Literal[
    "title",
    "title_en",
    "description",
    "description_en",
    "initial_code",
    "solution",
    "solution_en",
]


class TextFieldEdit(BaseModel):
    model_config = ConfigDict(extra="ignore")
    field: PatchableTextField
    find: str = Field(min_length=1, max_length=25_000)
    replace: str = Field(default="", max_length=60_000)
    replace_all: bool = False


class PatchTestCase(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    code: str = Field(min_length=1, max_length=100_000)
    enabled: bool = True


class ProblemPatchSet(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    title_en: str | None = Field(default=None, max_length=200)
    difficulty: Literal["", "Easy", "Medium", "Hard"] | None = None
    description: str | None = Field(default=None, max_length=200_000)
    description_en: str | None = Field(default=None, max_length=200_000)
    initial_code: str | None = Field(default=None, max_length=200_000)
    solution: str | None = Field(default=None, max_length=200_000)
    solution_en: str | None = Field(default=None, max_length=200_000)
    source_url: str | None = Field(default=None, max_length=2000)
    categories: list[str] | None = Field(default=None, max_length=100)
    examples: list["ProblemExample"] | None = Field(default=None, max_length=8)
    intuition: ProblemIntuition | None = None
    test_cases: list[PatchTestCase] | None = Field(default=None, max_length=50)


class ProblemPatchEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")
    key: str = Field(default="", max_length=100)
    target_id: str | None = Field(default=None, max_length=120)
    problem_number: int | None = Field(default=None, ge=1)
    title: str = Field(default="", max_length=200)
    edits: list[TextFieldEdit] = Field(default_factory=list, max_length=40)
    set: ProblemPatchSet | None = None
    add_test_cases: list[PatchTestCase] = Field(default_factory=list, max_length=20)
    remove_test_case_ids: list[str] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def validate_non_empty_patch(self):
        has_set = self.set is not None and bool(self.set.model_fields_set)
        if not (self.edits or has_set or self.add_test_cases or self.remove_test_case_ids):
            raise ValueError("每条局部补丁至少需要包含 edits、set、add_test_cases 或 remove_test_case_ids 之一")
        return self


class ProblemPatchPack(BaseModel):
    model_config = ConfigDict(extra="ignore")
    format: Literal["torchcode-problem-patch"]
    version: Literal[1] = 1
    patches: list[ProblemPatchEntry] = Field(min_length=1, max_length=100)

    @model_validator(mode="before")
    @classmethod
    def allow_single_patch_shorthand(cls, data: Any):
        if isinstance(data, dict) and "patches" not in data:
            if any(k in data for k in ("edits", "set", "add_test_cases", "remove_test_case_ids")):
                entry = {
                    k: data[k]
                    for k in ("key", "target_id", "problem_number", "title", "edits", "set", "add_test_cases", "remove_test_case_ids")
                    if k in data
                }
                return {
                    "format": data.get("format", "torchcode-problem-patch"),
                    "version": data.get("version", 1),
                    "patches": [entry],
                }
        return data


def apply_text_edit(source: str, find: str, replace: str, *, replace_all: bool = False) -> tuple[str, int]:
    """Apply a surgical search-and-replace hunk with CRLF-safe normalization."""
    text = source or ""
    if find in text:
        count = text.count(find)
        if count > 1 and not replace_all:
            raise ValueError(f"找到 {count} 处相同的匹配片段，请补充 1–2 行上下文或设置 replace_all: true：`{find[:60]}`")
        updated = text.replace(find, replace) if replace_all else text.replace(find, replace, 1)
        return updated, (count if replace_all else 1)

    norm_text = text.replace("\r\n", "\n")
    norm_find = find.replace("\r\n", "\n")
    norm_replace = replace.replace("\r\n", "\n")
    if norm_find in norm_text:
        count = norm_text.count(norm_find)
        if count > 1 and not replace_all:
            raise ValueError(f"找到 {count} 处相同的匹配片段，请补充 1–2 行上下文或设置 replace_all: true：`{norm_find[:60]}`")
        updated = norm_text.replace(norm_find, norm_replace) if replace_all else norm_text.replace(norm_find, norm_replace, 1)
        return updated, (count if replace_all else 1)

    snippet = find.strip().replace("\n", " \\n ")[:70]
    raise ValueError(f"未在目标字段中找到待替换原文，请确认 find 片段与当前内容一致：`{snippet}`")


def strip_intuition(solution: str) -> str:
    if not solution:
        return solution
    return INTUITION_COMMENT_RE.sub("\n\n", solution).strip()


def extract_intuition(solution: str) -> dict | None:
    if not solution:
        return None
    match = INTUITION_COMMENT_RE.search(solution)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(1))
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def append_intuition(solution: str, intuition: ProblemIntuition | None) -> str:
    if intuition is None:
        return solution
    has_content = bool(
        intuition.analogy.strip()
        or intuition.analogy_en.strip()
        or intuition.takeaway.strip()
        or intuition.takeaway_en.strip()
        or intuition.checkpoints
    )
    if not has_content:
        return solution
    cleaned = strip_intuition(solution or "")
    payload = intuition.model_dump()
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("--", "\\u002d\\u002d")
    block = f"<!-- torchcode:intuition\n{encoded}\n-->"
    return f"{cleaned}\n\n{block}".strip() if cleaned else block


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
