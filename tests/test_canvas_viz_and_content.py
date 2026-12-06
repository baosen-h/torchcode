"""Tests for standalone marker parsing, Canvas viz validation, and deep solution standards."""

import json
import re
from pathlib import Path

from api.problem_content import EXAMPLE_MARKER, ProblemExample, append_examples, content_section
from scripts.audit_live_standards import (
    has_complete_three_hints,
    has_deep_solution,
    has_valid_canvas_viz,
)


def test_append_examples_preserves_inline_marker_mention_in_hint_1():
    desc = (
        "### 可用工具箱\n- `split`\n\n"
        "> **提示 1**\n"
        "> 先用 `split(\"<!-- torchcode:examples -->\")[0]` 切出正文。\n\n"
        "> **提示 2**\n"
        "> 检查长度。\n\n"
        "> **提示 3**\n"
        "> 汇总 `score`。"
    )
    examples = [
        ProblemExample(
            input="f('a')",
            output="1",
            explanation="普通样例。",
            explanation_en="Normal case.",
        )
    ]
    rendered = append_examples(desc, examples, language="zh")
    assert "提示 1" in rendered
    assert "提示 2" in rendered
    assert "提示 3" in rendered
    assert rendered.count(EXAMPLE_MARKER) == 2  # inline mention + standalone section marker
    section = content_section(rendered, EXAMPLE_MARKER)
    assert section.startswith(EXAMPLE_MARKER)
    assert "提示 1" not in section


def test_canvas_viz_and_deep_solution_validators():
    valid_tree = (
        "Intro\n\n```viz\n"
        + json.dumps({
            "type": "tree",
            "title": "BFS Tree",
            "nodes": [{"id": "1", "label": "3"}],
            "frames": [
                {"active": ["1"], "caption": "Step 1"},
                {"visited": ["1"], "caption": "Step 2"},
                {"found": ["1"], "caption": "Step 3"},
            ],
        })
        + "\n```\n\n> **提示 1**\n> a\n\n> **提示 2**\n> b\n\n> **提示 3**\n> c"
    )
    assert has_valid_canvas_viz(valid_tree) is True
    assert has_complete_three_hints(valid_tree) is True

    # Custom/non-preset viz types and object-array frames must also be accepted
    custom_viz = (
        "```viz\n"
        + json.dumps({
            "type": "chinchilla_scaling",
            "title": "Ratio Check",
            "frames": [
                {"caption": "Step 1", "values": [{"params": 1, "tokens": 20, "ok": True}]},
                {"caption": "Step 2", "values": [{"params": 2, "tokens": 30, "ok": False}]},
                {"caption": "Step 3", "values": [{"params": 4, "tokens": 80, "ok": True}]},
            ],
        })
        + "\n```"
    )
    assert has_valid_canvas_viz(custom_viz) is True

    short_viz = "```viz\n{\"type\":\"tree\",\"frames\":[{\"caption\":\"only one\"}]}\n```"
    assert has_valid_canvas_viz(short_viz) is False
    assert has_complete_three_hints("> **提示 2**\n> x\n\n> **提示 3**\n> y") is False

    shallow_sol = "一行解释。\n```python\ndef f(x): return x\n```"
    assert has_deep_solution(shallow_sol) is False

    deep_sol = (
        "## 背景与直觉\n\n为什么要这样做，因为朴素写法在空输入和负数边界时极易出错，而且重复切片与嵌套遍历会造成不必要的额外开销，所以我们用单次线性扫描维护核心不变量。\n\n"
        "## 核心思路与手算推演\n\n以 `[1, 2, 3]` 为例：初始化累加器 `total = 0`；依次读取 `1`（`total = 1`）、`2`（`total = 3`）、`3`（`total = 6`），最终返回 `6`，每一步状态都清晰可验证。\n\n"
        "## 完整代码\n\n```python\ndef solve(xs):\n    return sum(xs)\n```\n\n"
        "## 复杂度分析\n\n设数组长度为 $n$，单次遍历时间复杂度 $O(n)$，仅维护常量状态，额外空间复杂度 $O(1)$。\n\n"
        "## 常见误区\n\n不要忘记处理空数组输入，空列表应直接返回 `0` 而不是抛出索引异常。\n\n"
        "**一句话记住**：先理清不变量再写循环，边界自然清晰。"
    )
    assert has_deep_solution(deep_sol) is True


def test_upgraded_course_problems_meet_v2_standard_and_pass_tests():
    pack = json.loads(
        Path("F:/Desktop/torchcode/TorchCode/problem-packs/torchcode-from-zero.json").read_text(encoding="utf-8")
    )
    target_keys = {
        "torchcode-build.learnability-prompt-audit",
        "torchcode-build.canvas-viz-and-hint-cleanup",
    }
    found = [p for p in pack["problems"] if p["key"] in target_keys]
    assert len(found) == 2
    for problem in found:
        assert has_valid_canvas_viz(problem["description"]), problem["key"]
        assert has_valid_canvas_viz(problem["description_en"]), problem["key"]
        assert has_complete_three_hints(problem["description"]), problem["key"]
        assert has_complete_three_hints(problem["description_en"]), problem["key"]
        assert has_deep_solution(problem["solution"]), problem["key"]
        assert has_deep_solution(problem["solution_en"]), problem["key"]

        code_match = re.search(r"```python\s*\n([\s\S]*?)```", problem["solution"])
        assert code_match is not None
        namespace: dict = {}
        exec(code_match.group(1), namespace)
        for tc in problem["test_cases"]:
            exec(tc["code"], namespace)
