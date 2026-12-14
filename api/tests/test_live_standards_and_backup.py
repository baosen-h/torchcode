"""Verify pre-review exercise linting, live standards API, and rolling SQLite backup."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from api.daily_lessons import Example, Exercise, lint_exercise_for_review
from api.library import LibraryStore
from api.main import create_app
from api.model_usage import validation_category
from scripts.audit_live_standards import evaluate_canvas_viz_quality
from scripts.backup_database import backup_database


def sample_exercise(**overrides):
    base = {
        "title": "测试题目：计算缩放点积",
        "title_en": "Test exercise: scaled dot product",
        "description": "给定两个整数列表，返回点积结果并处理空输入情况，这里提供完整的背景与约束条件说明。",
        "description_en": "Given two equal-length integer lists, return their dot product and handle empty inputs with explicit constraints.",
        "approach": "逐项相乘并累加即可，注意区分错误实现漏掉边界项或未正确初始化累加器的情况。",
        "approach_en": "Multiply corresponding elements and sum them up, contrasting against the wrong reference that drops the last term.",
        "complexity": "时间 O(n)，空间 O(1)。",
        "complexity_en": "Time O(n), extra space O(1).",
        "reference": "def solve(a, b):\n    total = 0\n    for x, y in zip(a, b):\n        total += x * y\n    return total\n",
        "wrong_reference": "def solve(a, b):\n    return sum(x + y for x, y in zip(a, b))\n",
        "misconception": "Adding paired values instead of multiplying them.",
        "examples": [
            Example(name="normal", args=[[1, 2], [3, 4]], expected=11, explanation="1*3+2*4=11", explanation_en="1*3+2*4=11"),
            Example(name="empty", args=[[], []], expected=0, explanation="空列表返回 0", explanation_en="Empty returns 0"),
            Example(name="neg", args=[[-1, 2], [2, 3]], expected=4, explanation="-2+6=4", explanation_en="-2+6=4"),
            Example(name="counter", args=[[2], [3]], expected=6, explanation="2*3=6而非5", explanation_en="2*3=6 not 5"),
        ],
    }
    base.update(overrides)
    return Exercise(**base)


class LiveStandardsAndBackupTests(unittest.TestCase):
    def test_pre_review_linter_catches_mechanical_defects(self):
        good = sample_exercise()
        lint_exercise_for_review(good)

        same_wrong = sample_exercise(wrong_reference=good.reference + "\n# comment only\n")
        with self.assertRaisesRegex(ValueError, "differ meaningfully"):
            lint_exercise_for_review(same_wrong)

        flat_outputs = sample_exercise(
            examples=[Example(name=f"c{i}", args=[[0], [i]], expected=0, explanation="0", explanation_en="0") for i in range(4)]
        )
        with self.assertRaisesRegex(ValueError, "two distinct expected outputs"):
            lint_exercise_for_review(flat_outputs)

        short_en = sample_exercise(description="非常详尽的中文题目描述，包含完整的输入输出格式、数据范围、边界条件和数学推导约束。" * 4, description_en="Short english description text.")
        with self.assertRaisesRegex(ValueError, "description_en appears incomplete"):
            lint_exercise_for_review(short_en)

    def test_validation_category_subdivides_review_rejections(self):
        self.assertEqual(validation_category(ValueError("content review: omitted formula for scaling")), "validation_review:prerequisite")
        self.assertEqual(validation_category(ValueError("content review: threshold boundary mismatch")), "validation_review:contract")
        self.assertEqual(validation_category(ValueError("content review: missing English translation")), "validation_review:bilingual")
        self.assertEqual(validation_category(ValueError("content review: repeats previous overview")), "validation_review:repeat")

    def test_rolling_backup_and_live_standards_endpoint(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            db_path = root / "library.db"
            store = LibraryStore(db_path)
            store.initialize(set())
            backup_dir = root / "rolling"
            first = backup_database(db_path, backup_dir, keep=2)
            self.assertEqual(first["integrity_check"], "ok")
            self.assertEqual(first["kept_snapshots"], 1)

            with TestClient(create_app(db_path)) as client:
                response = client.get("/api/standards/live")
                self.assertEqual(response.status_code, 200, response.text)
                payload = response.json()
                ids = {item["standard_id"] for item in payload["checks"]}
                self.assertNotIn("daily-source-runway", ids)
                self.assertNotIn("daily-review-efficiency", ids)
                self.assertIn("library-category-coverage", ids)
                self.assertIn("learning-discovery-flow", ids)
                self.assertIn("ops-disk-headroom", ids)

    def test_canvas_animation_quality_gates(self):
        strong = """```viz
{
  "type": "bars",
  "title": "Residual carry quantization",
  "frames": [
    {"values": [4, 5, 5], "labels": ["w0", "w1", "w2"], "highlights": {"0": "active"}, "pointers": {"i": 0}, "state": {"carry": "+1", "chosen": 4}, "caption": "Step 1: 5 rounds to 4, carry +1."},
    {"values": [4, 8, 5], "labels": ["w0", "w1", "w2"], "highlights": {"0": "done", "1": "active"}, "pointers": {"i": 1}, "state": {"carry": "-2", "current": 6, "chosen": 8}, "caption": "Step 2: 5+1=6 rounds to 8, carry -2."},
    {"values": [4, 8, 4], "labels": ["w0", "w1", "w2"], "highlights": {"0": "done", "1": "done", "2": "found"}, "pointers": {"i": 2}, "state": {"output": "[4, 8, 4]"}, "caption": "Step 3: 5-2=3 rounds to 4, output [4, 8, 4]."}
  ]
}
```"""
        strong_result = evaluate_canvas_viz_quality(strong)
        self.assertTrue(strong_result["passed"], strong_result)

        static_grey = """```viz
{
  "type": "bars",
  "frames": [
    {"values": [5, 5, 5], "caption": "5 rounds to 4, carry +1."},
    {"values": [5, 5, 5], "caption": "5+1=6 rounds to 8, carry -2."},
    {"values": [5, 5, 5], "caption": "5-2=3 rounds to 4, output [4, 8, 4]."}
  ]
}
```"""
        weak_result = evaluate_canvas_viz_quality(static_grey)
        self.assertFalse(weak_result["frame_progression"])
        self.assertFalse(weak_result["visual_focus"])
        self.assertFalse(weak_result["passed"])


if __name__ == "__main__":
    unittest.main()
