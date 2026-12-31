# TorchCode Problem Authoring Standard

Follow the built-in exercises such as #06 Multi-Head Attention, #13 GPT-2 Block, #14 KV Cache, and #29 Adam. State the task in one sentence and group requirements by purpose.

## Statement structure

1. Open with a goal and, where useful, one formula using $...$ or $$...$$.
2. Use **Architecture** for two to six lines of data flow with tensor shapes in multi-step problems.
3. Use **Signature** for a compact Python signature. Put input shapes and return keys in its comments.
4. Use **Requirements** for atomic, testable behavior and boundary conditions.
5. Use **API Implementation Steps** for the recipe. Cover helpers first, then every entry point in validation → initialization → core computation → return order. Keep names and arguments consistent with the solution.
6. Add an optional **Hint** of one or two sentences. In Chinese fields use the corresponding Chinese headings and hint marker.

| Group | Pattern | Example |
| --- | --- | --- |
| Declarations | `name = expr` | `self.ln1 = nn.LayerNorm(d_model)` |
| Branches | `if condition` → action | `if temperature == 0.0` → `torch.argmax(logits)` |
| Invariants | Bold the constraint | Attention is **strictly causal** |
| Sequence | `a → b → c` | Zero gradients → backpropagate → step |
| Returns and errors | State the exact schema or error | `if steps <= 0` → `ValueError` |

## Code, examples, and tests

- Use minimal imports and compact `pass` stubs after `# ✏️ YOUR IMPLEMENTATION HERE`. Include helpers where their interfaces matter.
- Reuse existing two-level category names in `Domain/Topic` form. Avoid one-off tags.
- Include two worked bilingual examples and at least three deterministic assertions.
- Write the reference solution in six parts. Cover context, a worked trace, runnable code, complexity, pitfalls, and a takeaway.
- Use the [import guide](../web/public/problem-import/format.md) for field names and the full example. The prompt builders in `api/problem_content.py` follow the same structure.
