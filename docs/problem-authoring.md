# Authoring TorchCode Problem Packs

Give each exercise one learning goal. Present the task, interface, constraints, worked examples, starter code, tests, and an independent solution. Order exercises by prerequisite and avoid repeating an algorithm with only the names changed.

| Field | Authoring rule |
| --- | --- |
| Statement | Write equivalent English and Chinese versions. Define symbols, shapes, units, and bounds before using them. |
| Examples | Include at least two concrete calls with expected outputs and explanations. Cover an ordinary input and a boundary that changes the result. |
| Images | Default to an empty array. Images need a valid URL, alt text, and preferably attribution. State all information needed to solve the exercise in text. |
| Tests | Use the same interface as the examples. Include tests that distinguish plausible wrong implementations. |
| Solution | Show a small trace, the general rule, runnable code, and why the rule and its bounds hold. |

The [import guide](../web/public/problem-import/format.md) applies to the bulk importer, CLI, and project creation from a document or other material. It shares core rules with `api/problem_content.py`.

The importer renders examples and images into Markdown so normal editing, backup, and restore still work. Older pack formats remain importable. Newly generated exercises require bilingual content, examples, and a minimum test count. Format checks do not establish correctness. Run the reference implementation against every enabled test and verify the examples by hand.

Use short collapsible hints that move from the initial challenge to an invariant or likely mistake. Use `Hint 1` through `Hint 3` in English and their equivalents in Chinese. Put the complete implementation in the solution.

The legacy migration can extract safe literal examples from assertions and append them to problem text while retaining drafts, notes, tests, and progress. Author examples separately for stateful cases.

## Review before publishing

- Derive the first example from the statement alone and list any hidden assumptions.
- Hand-check a boundary and try a common incorrect solution, such as an off-by-one or missed reset.
- State what the learner should notice, then vary a condition to check transfer.

See [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) for output shape, the [ICPC problem package specification](https://icpc.io/problem-package-format/spec/2025-09.html) for separating examples and tests, and [Codeforces Testlib](https://codeforces.com/testlib) for validator patterns.
