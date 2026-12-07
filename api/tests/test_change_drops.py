"""Tests for lightweight docs/changes/*.json drop-in changelog folding."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from apply_change_drops import fold_change_drops, stable_problem_id


class ChangeDropsTests(unittest.TestCase):
    def test_retired_feature_paths_stay_removed_when_old_drops_are_folded_again(self):
        arch = {"requestPath": [{"id": "web", "paths": ["old-game.ts", "current.ts"]}], "services": [], "changes": []}
        course = {"problems": [], "study_plan": {"sections": []}}
        old = {"change": {"id": "old", "date": "2026-12-06"}, "paths": {"web": ["old-game.ts"]}}
        new = {"change": {"id": "new", "date": "2026-12-07"}, "retired_paths": ["old-game.ts"]}
        drops = [(Path("old.json"), old), (Path("new.json"), new)]
        self.assertTrue(fold_change_drops(arch, course, drops))
        self.assertEqual(arch["requestPath"][0]["paths"], ["current.ts"])
        self.assertFalse(fold_change_drops(arch, course, drops))

    def test_apply_change_drops_folds_small_json_cleanly(self):
        arch = {"coursePlanId": "p1", "requestPath": [{"id": "web", "paths": []}], "services": [], "changes": []}
        course = {"problems": [], "study_plan": {"sections": [{"title": "六、实现练习", "keys": []}]}}
        drop = {
            "change": {
                "id": "demo-drop",
                "date": "2026-12-06",
                "title": {"zh-CN": "标题", "en": "Title"},
                "summary": {"zh-CN": "摘要", "en": "Summary"},
            },
            "problem": {
                "key": "torchcode-build.demo-drop",
                "title": "示例",
                "title_en": "Demo",
                "description": "d",
                "description_en": "d",
                "solution": "s",
                "solution_en": "s",
                "test_cases": [{"id": "t1", "name": "t", "code": "assert True", "enabled": True}],
            },
            "paths": {"web": ["scripts/apply_change_drops.py"]},
        }
        changed = fold_change_drops(arch, course, [(Path("demo-drop.json"), drop)])
        self.assertTrue(changed)
        self.assertEqual(arch["changes"][0]["id"], "demo-drop")
        self.assertEqual(arch["changes"][0]["problemId"], stable_problem_id("torchcode-build.demo-drop"))
        self.assertEqual(course["study_plan"]["sections"][0]["keys"], ["torchcode-build.demo-drop"])
        self.assertIn("scripts/apply_change_drops.py", arch["requestPath"][0]["paths"])
        self.assertFalse(fold_change_drops(arch, course, [(Path("demo-drop.json"), drop)]))


if __name__ == "__main__":
    unittest.main()
