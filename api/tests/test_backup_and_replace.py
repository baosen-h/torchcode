"""Tests for selective backup export, backup conflict options, and problem-pack replacement."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import create_app


def make_pack(key: str, title: str, description: str, initial_code: str = "def solve(x):\n    pass\n") -> dict:
    return {
        "format": "torchcode-problems",
        "version": 1,
        "problems": [
            {
                "key": key,
                "title": title,
                "title_en": title,
                "difficulty": "Medium",
                "categories": ["基础算子"],
                "description": description,
                "description_en": description,
                "examples": [
                    {"input": "x=1", "output": "2", "explanation": "1+1=2", "explanation_en": "1+1=2"},
                ],
                "images": [],
                "initial_code": initial_code,
                "solution": "```python\ndef solve(x):\n    return x + 1\n```",
                "solution_en": "```python\ndef solve(x):\n    return x + 1\n```",
                "test_cases": [
                    {"id": "t1", "name": "basic", "code": "assert solve(1) == 2", "enabled": True},
                ],
            }
        ],
    }


class SelectiveBackupAndReplaceTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "library.db"
        self._client_cm = TestClient(create_app(database_path=self.db_path))
        self.client = self._client_cm.__enter__()

    def tearDown(self):
        self._client_cm.__exit__(None, None, None)
        self.temp_dir.cleanup()

    def _create_custom(self, title: str, description: str) -> str:
        response = self.client.post(
            "/api/tasks",
            json={
                "title": title,
                "description": description,
                "difficulty": "Easy",
                "initial_code": "def f():\n    pass\n",
                "source_url": "",
                "category_ids": [],
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def test_selective_backup_export_and_conflict_restore(self):
        first_id = self._create_custom("Task Alpha", "Original Alpha")
        second_id = self._create_custom("Task Beta", "Original Beta")

        # Mark first task solved with a personal code draft.
        progress_resp = self.client.patch(
            f"/api/tasks/{first_id}/progress",
            json={"status": "solved", "code": "# my personal draft"},
        )
        self.assertEqual(progress_resp.status_code, 200)

        # Empty selection is rejected.
        empty_resp = self.client.post("/api/library/backup", json={"task_ids": []})
        self.assertEqual(empty_resp.status_code, 422)

        # Export ONLY Task Alpha.
        export_resp = self.client.post("/api/library/backup", json={"task_ids": [first_id]})
        self.assertEqual(export_resp.status_code, 200, export_resp.text)
        partial_backup = export_resp.json()
        self.assertEqual([t["id"] for t in partial_backup["custom_tasks"]], [first_id])
        self.assertEqual(partial_backup["task_ids"], [first_id])
        self.assertIn(first_id, partial_backup["progress"])
        self.assertNotIn(second_id, partial_backup["progress"])

        # Modify exported backup copy offline (new description + cleared draft in backup).
        edited_backup = json.loads(json.dumps(partial_backup))
        edited_backup["custom_tasks"][0]["title"] = "Task Alpha v2"
        edited_backup["custom_tasks"][0]["description"] = "Rewritten Alpha v2"
        edited_backup["progress"][first_id]["code"] = "# overwritten draft"

        # 1) Restore with overwrite_existing=False -> skips existing Task Alpha.
        skip_resp = self.client.post(
            "/api/library/restore?overwrite_existing=false&include_progress=true",
            json=edited_backup,
        )
        self.assertEqual(skip_resp.status_code, 200, skip_resp.text)
        self.assertEqual(skip_resp.json()["skipped"], 1)
        self.assertEqual(skip_resp.json()["replaced"], 0)
        task_after_skip = self.client.get(f"/api/tasks/{first_id}?record_open=false").json()
        self.assertEqual(task_after_skip["title"], "Task Alpha")
        self.assertEqual(task_after_skip["progress"]["code"], "# my personal draft")

        # 2) Restore with overwrite_existing=True & include_progress=False -> replaces problem, preserves draft & solved status!
        sub_resp = self.client.post(
            "/api/library/restore?overwrite_existing=true&include_progress=false",
            json=edited_backup,
        )
        self.assertEqual(sub_resp.status_code, 200, sub_resp.text)
        self.assertEqual(sub_resp.json()["replaced"], 1)
        self.assertEqual(sub_resp.json()["progress"], 0)
        task_after_sub = self.client.get(f"/api/tasks/{first_id}?record_open=false").json()
        self.assertEqual(task_after_sub["title"], "Task Alpha v2")
        self.assertEqual(task_after_sub["description"], "Rewritten Alpha v2")
        self.assertEqual(task_after_sub["progress"]["code"], "# my personal draft")
        self.assertEqual(task_after_sub["progress"]["status"], "solved")

        # Unselected Task Beta remains completely intact.
        beta = self.client.get(f"/api/tasks/{second_id}?record_open=false").json()
        self.assertEqual(beta["title"], "Task Beta")

    def test_problem_pack_import_replace_preserves_number_and_progress(self):
        v1 = make_pack("demo.replace-me", "Demo v1", "Old body v1")
        r1 = self.client.post("/api/problem-import?apply=true", json=v1)
        self.assertEqual(r1.status_code, 200, r1.text)
        added_item = r1.json()["problems"][0]
        task_id = added_item["id"]
        original_number = added_item["problem_number"]

        # Record personal progress on the imported task.
        self.client.patch(
            f"/api/tasks/{task_id}/progress",
            json={"status": "solved", "code": "# keep me"},
        )

        v2 = make_pack("demo.replace-me", "Demo v2", "Clean rewritten v2", "def solve(x):\n    pass  # v2\n")

        # Default (replace=false) skips existing problem.
        preview_skip = self.client.post("/api/problem-import", json=v2).json()
        self.assertEqual(preview_skip["skipped"], 1)
        self.assertEqual(preview_skip["to_replace"], 0)

        # Preview with replace_keys marks it as "replace".
        preview_replace = self.client.post("/api/problem-import?replace_keys=demo.replace-me", json=v2).json()
        self.assertEqual(preview_replace["to_replace"], 1)
        self.assertEqual(preview_replace["problems"][0]["status"], "replace")

        # Apply replacement -> updates problem content while preserving number & progress.
        applied = self.client.post("/api/problem-import?apply=true&replace_keys=demo.replace-me", json=v2).json()
        self.assertEqual(applied["replaced"], 1)
        self.assertEqual(applied["problems"][0]["status"], "replaced")

        refreshed = self.client.get(f"/api/tasks/{task_id}?record_open=false").json()
        self.assertEqual(refreshed["title"], "Demo v2")
        self.assertIn("Clean rewritten v2", refreshed["description"])
        self.assertEqual(refreshed["initial_code"], "def solve(x):\n    pass  # v2\n")
        self.assertEqual(refreshed["problem_number"], original_number)
        self.assertEqual(refreshed["progress"]["status"], "solved")
        self.assertEqual(refreshed["progress"]["code"], "# keep me")

        # Title-matched replacement even when the incoming JSON has a brand-new key!
        v3_new_key = make_pack("completely.different.key", "Demo v2", "Rewritten via title match v3")
        preview_title = self.client.post("/api/problem-import", json=v3_new_key).json()
        self.assertEqual(preview_title["ready"], 1)
        suggested = preview_title["problems"][0]["suggested_replace"]
        self.assertEqual(suggested["id"], task_id)
        self.assertEqual(suggested["problem_number"], original_number)
        applied_title = self.client.post(
            f"/api/problem-import?apply=true&replace_targets=completely.different.key:{task_id}",
            json=v3_new_key,
        ).json()
        self.assertEqual(applied_title["replaced"], 1)
        after_title = self.client.get(f"/api/tasks/{task_id}?record_open=false").json()
        self.assertIn("Rewritten via title match v3", after_title["description"])
        self.assertEqual(after_title["problem_number"], original_number)

        # Fuzzy title match & non-generic code symbol match.
        canvas_id = self._create_custom(
            "怎样校验交互式 Canvas 图解配置并清理重复的提示前缀？",
            "Original canvas hint cleanup",
        )
        fuzzy_pack = make_pack(
            "rewritten.canvas.hint",
            "校验交互式 Canvas 图解配置并清理重复提示前缀",
            "Clean rewritten canvas spec",
        )
        fuzzy_preview = self.client.post("/api/problem-import", json=fuzzy_pack).json()
        self.assertEqual(fuzzy_preview["problems"][0]["suggested_replace"]["id"], canvas_id)
        self.assertEqual(fuzzy_preview["problems"][0]["suggested_replace"]["reason"], "similar")

    def test_daily_article_categories_assign_technical_category(self):
        from api.daily import article_categories

        swiglu_cats = article_categories({
            "section": "classic",
            "title": "SwiGLU FFN",
            "exercise": {"title": "SwiGLU 参数匹配隐藏宽度", "description": "计算 SwiGLU 宽度", "categories": []},
        })
        self.assertIn("每日见闻", swiglu_cats)
        self.assertIn("技术回顾", swiglu_cats)
        self.assertIn("模型结构", swiglu_cats)

        awq_cats = article_categories({
            "section": "news",
            "title": "AWQ quantization",
            "exercise": {"title": "AWQ 通道保护：统计缩放改善数", "description": "激活感知量化", "categories": []},
        })
        self.assertIn("每日见闻", awq_cats)
        self.assertIn("推理与分词", awq_cats)

    def test_category_export_and_web_ai_plan_preview_and_apply(self):
        cat_a = self.client.post("/api/categories", json={"name": "碎片分类A"}).json()["id"]
        cat_b = self.client.post("/api/categories", json={"name": "模型结构整合"}).json()["id"]
        cat_empty = self.client.post("/api/categories", json={"name": "空废分类"}).json()["id"]
        task_id = self._create_custom("Transformer Block 练习", "Pre-norm attention")
        self.client.put(f"/api/tasks/{task_id}/categories", json={"category_ids": [cat_a]})

        exported = self.client.get("/api/categories/export")
        self.assertEqual(exported.status_code, 200, exported.text)
        snap = exported.json()
        self.assertEqual(snap["format"], "torchcode-category-export")
        self.assertEqual(snap["version"], 1)
        by_id = {c["id"]: c for c in snap["categories"]}
        self.assertEqual(by_id[cat_a]["count"], 1)
        self.assertEqual(by_id[cat_empty]["count"], 0)
        self.assertTrue(any(t["id"] == task_id and cat_a in t["category_ids"] for t in snap["tasks"]))

        # Deleting a non-empty category must be rejected.
        bad_plan = {
            "format": "torchcode-category-plan",
            "version": 1,
            "delete_empty": [cat_a],
        }
        bad_resp = self.client.post("/api/categories/plan?apply=false", json=bad_plan)
        self.assertEqual(bad_resp.status_code, 400)

        # Valid plan: merge cat_a -> cat_b, rename cat_b, delete cat_empty, reorder.
        plan = {
            "format": "torchcode-category-plan",
            "version": 1,
            "merges": [{"from_id": cat_a, "into_id": cat_b}],
            "renames": [{"id": cat_b, "name_zh": "模型架构", "name_en": "Model Architecture"}],
            "delete_empty": [cat_empty],
            "order": [cat_b],
            "reassign": [{"task_id": task_id, "category_ids": [cat_b]}],
        }
        preview = self.client.post("/api/categories/plan?apply=false", json=plan)
        self.assertEqual(preview.status_code, 200, preview.text)
        p_body = preview.json()
        self.assertFalse(p_body["applied"])
        self.assertEqual(len(p_body["merges"]), 1)
        self.assertEqual(p_body["merges"][0]["moved_tasks"], 1)
        self.assertEqual(len(p_body["renames"]), 1)
        self.assertEqual(len(p_body["deleted_empty"]), 1)

        # Preview must NOT have mutated DB yet.
        still_snap = self.client.get("/api/categories/export").json()
        self.assertIn(cat_a, {c["id"] for c in still_snap["categories"]})
        self.assertIn(cat_empty, {c["id"] for c in still_snap["categories"]})

        # Now apply!
        applied = self.client.post("/api/categories/plan?apply=true", json=plan)
        self.assertEqual(applied.status_code, 200, applied.text)
        self.assertTrue(applied.json()["applied"])

        after_snap = self.client.get("/api/categories/export").json()
        after_ids = {c["id"] for c in after_snap["categories"]}
        self.assertNotIn(cat_a, after_ids)
        self.assertNotIn(cat_empty, after_ids)
        cat_b_after = next(c for c in after_snap["categories"] if c["id"] == cat_b)
        self.assertEqual(cat_b_after["name_zh"], "模型架构")
        self.assertEqual(cat_b_after["name_en"], "Model Architecture")
        self.assertEqual(cat_b_after["count"], 1)
        self.assertEqual(after_snap["categories"][0]["id"], cat_b)

    def test_export_problem_pack_round_trip_with_target_id_and_clean_examples(self):
        # Import a problem with structured examples first.
        pack_in = make_pack("pack.roundtrip", "原题标题", "原始题面正文")
        r1 = self.client.post("/api/problem-import?apply=true", json=pack_in)
        self.assertEqual(r1.status_code, 200, r1.text)
        task_id = r1.json()["problems"][0]["id"]
        orig_number = r1.json()["problems"][0]["problem_number"]

        self.client.patch(
            f"/api/tasks/{task_id}/progress",
            json={"status": "solved", "code": "# user solved code"},
        )

        # Export as editable ProblemPack JSON.
        exp = self.client.post("/api/library/export-pack", json={"task_ids": [task_id]})
        self.assertEqual(exp.status_code, 200, exp.text)
        exported_pack = exp.json()
        self.assertEqual(exported_pack["format"], "torchcode-problems")
        self.assertEqual(exported_pack["version"], 1)
        self.assertEqual(len(exported_pack["problems"]), 1)
        prob = exported_pack["problems"][0]
        self.assertEqual(prob["target_id"], task_id)
        self.assertNotIn("torchcode:examples", prob["description"])
        self.assertEqual(len(prob["examples"]), 1)
        self.assertEqual(prob["examples"][0]["input"], "x=1")
        self.assertEqual(prob["examples"][0]["output"], "2")

        # Simulate Web AI rewriting title, key, and description while keeping target_id.
        prob["key"] = "ai-rewritten-key"
        prob["title"] = "Web AI 重写后的清晰标题"
        prob["description"] = "干净重写后的规范题面"

        # Preview recognizes target_id automatically as "replace".
        prev = self.client.post("/api/problem-import", json=exported_pack)
        self.assertEqual(prev.status_code, 200, prev.text)
        self.assertEqual(prev.json()["to_replace"], 1)
        self.assertEqual(prev.json()["problems"][0]["match_reason"], "target")
        self.assertEqual(prev.json()["problems"][0]["status"], "replace")

        # Explicit __skip__ respects user unchecking the target_id row.
        skip_apply = self.client.post(
            "/api/problem-import?apply=true&replace_targets=ai-rewritten-key:__skip__",
            json=exported_pack,
        )
        self.assertEqual(skip_apply.status_code, 200, skip_apply.text)
        self.assertEqual(skip_apply.json()["skipped"], 1)
        self.assertEqual(skip_apply.json()["replaced"], 0)

        # Apply without skip replaces in place via target_id without duplicating examples!
        applied = self.client.post("/api/problem-import?apply=true", json=exported_pack)
        self.assertEqual(applied.status_code, 200, applied.text)
        self.assertEqual(applied.json()["replaced"], 1)
        self.assertEqual(applied.json()["added"], 0)

        refreshed = self.client.get(f"/api/tasks/{task_id}?record_open=false").json()
        self.assertEqual(refreshed["title"], "Web AI 重写后的清晰标题")
        self.assertEqual(refreshed["problem_number"], orig_number)
        self.assertEqual(refreshed["progress"]["status"], "solved")
        self.assertEqual(refreshed["progress"]["code"], "# user solved code")
        self.assertEqual(refreshed["description"].count("<!-- torchcode:examples -->"), 1)
        self.assertEqual(refreshed["description"].count("x=1"), 1)

    def test_two_level_category_hierarchy_and_web_ai_plan(self):
        # Create a fine-grained topic (DFS) and a track (每日见闻) first.
        dfs_id = self.client.post("/api/categories", json={"name": "DFS", "kind": "topic"}).json()["id"]
        daily_id = self.client.post("/api/categories", json={"name": "每日见闻", "kind": "track"}).json()["id"]
        task_id = self._create_custom("网格岛屿数量 DFS", "用深度优先搜索统计连通块")
        self.client.put(f"/api/tasks/{task_id}/categories", json={"category_ids": [dfs_id, daily_id]})

        # Cannot nest a topic under a track!
        bad_nest = self.client.put(
            f"/api/categories/{dfs_id}",
            json={"name": "DFS", "kind": "topic", "parent_id": daily_id},
        )
        self.assertEqual(bad_nest.status_code, 400)

        # Web AI plan creates a new top-level domain and nests DFS under it without losing DFS.
        plan = {
            "format": "torchcode-category-plan",
            "version": 1,
            "create_domains": [
                {"ref": "new_algo", "name_zh": "算法与数据结构", "name_en": "Algorithms & Data Structures", "kind": "domain"},
            ],
            "set_hierarchy": [
                {"id": dfs_id, "parent_id": "new_algo", "kind": "topic"},
                {"id": daily_id, "parent_id": None, "kind": "track"},
            ],
            "order": ["new_algo", dfs_id, daily_id],
        }
        prev = self.client.post("/api/categories/plan?apply=false", json=plan)
        self.assertEqual(prev.status_code, 200, prev.text)
        p_body = prev.json()
        self.assertEqual(len(p_body["created_domains"]), 1)
        self.assertEqual(len(p_body["hierarchy_changes"]), 1)
        self.assertEqual(p_body["hierarchy_changes"][0]["parent_name"], "算法与数据结构")

        applied = self.client.post("/api/categories/plan?apply=true", json=plan)
        self.assertEqual(applied.status_code, 200, applied.text)
        new_algo_id = applied.json()["created_domains"][0]["id"]

        snap = self.client.get("/api/categories/export").json()
        by_id = {c["id"]: c for c in snap["categories"]}
        self.assertEqual(by_id[new_algo_id]["kind"], "domain")
        self.assertIsNone(by_id[new_algo_id]["parent_id"])
        self.assertEqual(by_id[dfs_id]["kind"], "topic")
        self.assertEqual(by_id[dfs_id]["parent_id"], new_algo_id)
        self.assertEqual(by_id[dfs_id]["count"], 1)
        self.assertEqual(by_id[daily_id]["kind"], "track")

        # Cannot nest a 3rd level under DFS (which already has a parent).
        third_level = self.client.post(
            "/api/categories",
            json={"name": "回溯剪枝", "kind": "topic", "parent_id": dfs_id},
        )
        self.assertEqual(third_level.status_code, 400)

        # Selective backup of the DFS task automatically includes its parent domain & restores hierarchy!
        backup = self.client.post("/api/library/backup", json={"task_ids": [task_id]}).json()
        backup_cat_ids = {c["id"] for c in backup["categories"]}
        self.assertIn(dfs_id, backup_cat_ids)
        self.assertIn(new_algo_id, backup_cat_ids)

        # Restore into a fresh DB verifies parent_id & kind survive round-trip.
        with tempfile.TemporaryDirectory() as other_dir:
            with TestClient(create_app(database_path=Path(other_dir) / "restored.db")) as other_client:
                res = other_client.post("/api/library/restore", json=backup)
                self.assertEqual(res.status_code, 200, res.text)
                restored_snap = other_client.get("/api/categories/export").json()
                restored_by_name = {c["name"]: c for c in restored_snap["categories"]}
                self.assertEqual(restored_by_name["DFS"]["kind"], "topic")
                self.assertEqual(restored_by_name["DFS"]["parent_id"], restored_by_name["算法与数据结构"]["id"])
                self.assertEqual(restored_by_name["每日见闻"]["kind"], "track")

    def test_web_ai_plan_create_topics_and_additive_tags(self):
        algo_id = self.client.post("/api/categories", json={"name": "算法与数据结构", "kind": "domain"}).json()["id"]
        daily_id = self.client.post("/api/categories", json={"name": "每日见闻", "kind": "track"}).json()["id"]
        task_id = self._create_custom(
            "最长无重复子串",
            "### Goal\n使用滑动窗口维护当前无重复字符区间。",
        )
        self.client.put(f"/api/tasks/{task_id}/categories", json={"category_ids": [algo_id, daily_id]})

        # Export includes concise summary to help Web AI infer subclasses.
        exported = self.client.get("/api/categories/export").json()
        exported_task = next(t for t in exported["tasks"] if t["id"] == task_id)
        self.assertIn("滑动窗口", exported_task["summary"])

        # Web AI generates missing subclass via create_topics and tags task via additive add_tags.
        plan = {
            "format": "torchcode-category-plan",
            "version": 1,
            "create_topics": [
                {"ref": "topic_window", "name_zh": "滑动窗口", "name_en": "Sliding Window", "parent_id": algo_id},
            ],
            "add_tags": [
                {"task_id": task_id, "category_ids": ["topic_window"]},
            ],
            "order": [algo_id, "topic_window", daily_id],
        }
        preview = self.client.post("/api/categories/plan?apply=false", json=plan)
        self.assertEqual(preview.status_code, 200, preview.text)
        p_body = preview.json()
        self.assertEqual(len(p_body["created_topics"]), 1)
        self.assertEqual(p_body["created_topics"][0]["parent_name"], "算法与数据结构")
        self.assertEqual(p_body["tagged_tasks"], 1)

        applied = self.client.post("/api/categories/plan?apply=true", json=plan)
        self.assertEqual(applied.status_code, 200, applied.text)
        new_topic_id = applied.json()["created_topics"][0]["id"]

        after = self.client.get("/api/categories/export").json()
        after_task = next(t for t in after["tasks"] if t["id"] == task_id)
        # Additive add_tags preserved both original algo_id and daily_id while adding new_topic_id!
        self.assertEqual(set(after_task["category_ids"]), {algo_id, daily_id, new_topic_id})
        topic_cat = next(c for c in after["categories"] if c["id"] == new_topic_id)
        self.assertEqual(topic_cat["kind"], "topic")
        self.assertEqual(topic_cat["parent_id"], algo_id)

    def test_problem_pack_domain_slash_topic_import_and_export_round_trip(self):
        pack = make_pack("algo.dfs-islands", "岛屿数量", "用 DFS 统计二维网格连通块数量。")
        pack["problems"][0]["categories"] = ["算法与数据结构 / DFS"]

        preview = self.client.post("/api/problem-import?apply=false", json=pack)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertIn("算法与数据结构", preview.json()["new_categories"])
        self.assertIn("算法与数据结构/DFS", preview.json()["new_categories"])

        applied = self.client.post("/api/problem-import?apply=true", json=pack)
        self.assertEqual(applied.status_code, 200, applied.text)
        task_id = applied.json()["problems"][0]["id"]

        snap = self.client.get("/api/categories/export").json()
        by_name = {c["name"]: c for c in snap["categories"]}
        self.assertIn("算法与数据结构", by_name)
        self.assertIn("DFS", by_name)
        self.assertEqual(by_name["算法与数据结构"]["kind"], "domain")
        self.assertIsNone(by_name["算法与数据结构"]["parent_id"])
        self.assertEqual(by_name["DFS"]["kind"], "topic")
        self.assertEqual(by_name["DFS"]["parent_id"], by_name["算法与数据结构"]["id"])

        task_entry = next(t for t in snap["tasks"] if t["id"] == task_id)
        self.assertEqual(set(task_entry["category_ids"]), {by_name["算法与数据结构"]["id"], by_name["DFS"]["id"]})

        # Export back as editable ProblemPack emits clean "Domain/Topic" notation.
        exported_pack = self.client.post("/api/library/export-pack", json={"task_ids": [task_id]}).json()
        self.assertEqual(exported_pack["problems"][0]["categories"], ["算法与数据结构/DFS"])

    def test_surgical_problem_patch_preserves_untouched_fields_and_progress(self):
        pack = make_pack("big.flash-attn", "FlashAttention 分块实现", "原始完整题干，不能被局部补丁误删。")
        pack["problems"][0]["initial_code"] = "def flash_attn(q, k, v):\n    pass  # original stub\n"
        pack["problems"][0]["solution"] = (
            "### 背景与直觉\n分块在线 Softmax。\n\n"
            "### 完整代码\n```python\ndef flash_attn(q, k, v):\n    scale = 1.0\n    return q @ k.T * scale\n```"
        )
        imp = self.client.post("/api/problem-import?apply=true", json=pack)
        self.assertEqual(imp.status_code, 200, imp.text)
        task_id = imp.json()["problems"][0]["id"]
        before = self.client.get(f"/api/tasks/{task_id}").json()
        original_number = before["problem_number"]

        # Record user progress & personal draft to confirm patch preserves them
        self.client.patch(f"/api/tasks/{task_id}/progress", json={"status": "solved", "code": "# my personal draft"})

        # 1. Preview surgical patch using single-object shorthand + problem_number matching
        patch_payload = {
            "format": "torchcode-problem-patch",
            "version": 1,
            "problem_number": original_number,
            "edits": [
                {
                    "field": "solution",
                    "find": "    scale = 1.0\n    return q @ k.T * scale",
                    "replace": "    scale = q.shape[-1] ** -0.5\n    return (q @ k.T) * scale",
                }
            ],
            "add_test_cases": [
                {"id": "edge-scale", "name": "缩放因子检查", "code": "assert True", "enabled": True}
            ],
        }
        prev = self.client.post("/api/problem-import?apply=false", json=patch_payload)
        self.assertEqual(prev.status_code, 200, prev.text)
        prev_body = prev.json()
        self.assertEqual(prev_body["mode"], "patch")
        self.assertEqual(prev_body["to_replace"], 1)
        self.assertIn("题干", prev_body["problems"][0]["unchanged_fields"])
        self.assertEqual(len(prev_body["problems"][0]["edit_previews"]), 1)

        # 2. Apply surgical patch and confirm ONLY solution + test_cases changed
        applied = self.client.post("/api/problem-import?apply=true", json=patch_payload)
        self.assertEqual(applied.status_code, 200, applied.text)
        after = self.client.get(f"/api/tasks/{task_id}").json()
        self.assertEqual(after["problem_number"], original_number)
        self.assertEqual(after["description"], before["description"])
        self.assertEqual(after["initial_code"], before["initial_code"])
        self.assertEqual(after["category_ids"], before["category_ids"])
        self.assertEqual(after["progress"]["status"], "solved")
        self.assertEqual(after["progress"]["code"], "# my personal draft")
        self.assertIn("q.shape[-1] ** -0.5", after["solution"])
        self.assertIn("分块在线 Softmax", after["solution"])
        self.assertTrue(any(tc["id"] == "edge-scale" for tc in after["test_cases"]))

        # 3. Missing find snippet fails cleanly with 422 instead of corrupting
        bad_patch = {
            "format": "torchcode-problem-patch",
            "version": 1,
            "target_id": task_id,
            "edits": [{"field": "solution", "find": "non_existent_code_xyz", "replace": "oops"}],
        }
        bad = self.client.post("/api/problem-import?apply=true", json=bad_patch)
        self.assertEqual(bad.status_code, 422)


if __name__ == "__main__":
    unittest.main()
