import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from api.content_migration import MIGRATION_KEY, reviewed_examples, upgrade_study_content
from api.daily import issue_pack
from api.daily_lessons import Exercise, verified_exercise
from api.library import LibraryStore, imported_task_id
from api.main import ProblemPack, create_app
from api.problem_content import (EXAMPLE_MARKER, EXAMPLE_END, IMAGE_MARKER, IMAGE_END, ProblemExample,
                                 append_examples, append_images, append_published_content, literal_examples)


ROOT = Path(__file__).resolve().parents[2]


def example_pack():
    return json.loads((ROOT / "web/public/problem-import/example.json").read_text(encoding="utf-8"))


class StudyContentTests(unittest.TestCase):
    def test_legacy_sections_are_replaced_without_losing_the_task_or_attribution(self):
        original = ("Original problem\n\n" + EXAMPLE_MARKER + "\n\n## 示例\n\n### 示例 1\n\nOld filler\n\n"
                    + IMAGE_MARKER + "\n\n## 配图\n\n![Diagram](https://example.com/a.png)\n\n[Author](https://example.com/source)")
        example = ProblemExample(input="solve([1, 2])", output="3", explanation="1+2=3，因此和为 3。", explanation_en="1+2=3, so the sum is 3.")
        updated = append_images(append_examples(original, [example]), [])
        self.assertTrue(updated.startswith(IMAGE_MARKER))
        self.assertLess(updated.index("a.png"), updated.index("Original problem"))
        self.assertNotIn("## 配图", updated)
        self.assertNotIn("Old filler", updated)
        self.assertIn("> **输入：**", updated)
        self.assertIn("> **解释：** 1+2=3", updated)
        self.assertIn("https://example.com/source", updated)
        self.assertEqual(append_images(append_examples(updated, [example]), []), updated)
        shared = append_published_content("Member's own task", updated)
        self.assertIn("Member's own task", shared)
        self.assertNotIn("Original problem", shared)
        self.assertEqual(shared.count(EXAMPLE_END), 1)
        self.assertEqual(shared.count(IMAGE_END), 1)

    def test_reviewed_explanations_only_match_the_exact_inputs_and_outputs(self):
        notes = json.loads((ROOT / "api/daily_example_notes.json").read_text(encoding="utf-8"))
        self.assertEqual(sum(len(examples) for examples in notes.values()), 60)
        for key, examples in notes.items():
            tests = [{"code": f"assert {example['input']} == {example['output']}"} for example in examples]
            matched = reviewed_examples(key, tests, notes)
            self.assertEqual([example.model_dump() for example in matched], examples)
            self.assertTrue(all(len(example.explanation) > 25 and len(example.explanation_en) > 40 for example in matched))
            tests[0]["code"] = "assert solve('changed input') == 'different result'"
            unmatched = reviewed_examples(key, tests, notes)
            self.assertNotEqual(unmatched[0].explanation, examples[0]["explanation"])

    def test_images_and_examples_render_once_and_survive_backup(self):
        pack = example_pack()
        pack["problems"][0]["images"] = [{"url": "https://example.com/diagram.png", "alt": "加法示意",
            "alt_en": "Addition diagram", "source_url": "https://example.com/reference", "credit": "Example"}]
        first = ProblemPack.model_validate(pack)
        second = ProblemPack.model_validate(first.model_dump())
        self.assertEqual(first.model_dump(), second.model_dump())
        for field in ("description", "description_en"):
            text = first.problems[0].model_dump()[field]
            self.assertEqual(text.count(EXAMPLE_MARKER), 1)
            self.assertEqual(text.count(IMAGE_MARKER), 1)
            self.assertIn("diagram.png", text)
        with TemporaryDirectory() as directory:
            with patch.dict("os.environ", {"TORCHCODE_AUTH_ORIGIN": "", "TORCHCODE_GUEST_ORIGIN": ""}):
                with TestClient(create_app(Path(directory) / "library.db")) as client:
                    result = client.post("/api/problem-import?apply=true", json=pack)
                    self.assertEqual(result.status_code, 200, result.text)
                    backup = client.get("/api/library/backup").json()
                    self.assertIn("diagram.png", backup["custom_tasks"][0]["description"])
                    self.assertEqual(client.post("/api/library/restore", json=backup).status_code, 200)
                    task = client.get("/api/tasks/" + result.json()["problems"][0]["id"]).json()
                    self.assertEqual(task["description"].count(EXAMPLE_MARKER), 1)
        for invalid in ("javascript:alert(1)", "http://example.com/a.png", "https://u:p@example.com/a.png", "https://example.com/a\n.png"):
            pack["problems"][0]["images"][0]["url"] = invalid
            with self.assertRaises(ValidationError):
                ProblemPack.model_validate(pack)

    def test_literal_extraction_does_not_run_test_code_or_guess_dynamic_values(self):
        cases = [{"code": "assert solve([1, 2], 3) == [4, 5]\nassert solve(load_data()) == 3\nassert solve(1) == compute()"},
                 {"code": "assert solve(9) == 9", "enabled": False}, {"code": "broken("}]
        examples = literal_examples(cases)
        self.assertEqual(len(examples), 1)
        self.assertEqual((examples[0].input, examples[0].output), ("solve([1, 2], 3)", "[4, 5]"))

    def test_daily_reference_examples_and_attribution_are_visible(self):
        curated = json.loads((ROOT / "api/daily_curated_exercises.json").read_text(encoding="utf-8"))
        exercise = verified_exercise(Exercise.model_validate(next(iter(curated.values()))))
        self.assertIn(EXAMPLE_MARKER, exercise["description"])
        self.assertIn("**Output:**", exercise["description_en"])
        self.assertIn("### 思路及算法", exercise["solution"])
        self.assertIn("### 复杂度分析", exercise["solution"])
        self.assertIn("### Complexity", exercise["solution_en"])
        article = {"source_id": "topic", "section": "classic", "title": "主题", "title_en": "Topic",
                   "url": "https://example.com/topic", "image_url": "https://example.com/figure.png", "exercise": exercise}
        pack = ProblemPack.model_validate(issue_pack("2026-11-25", [article]))
        self.assertIn("figure.png", pack.problems[0].description)
        self.assertIn("图片出处", pack.problems[0].description)

    def test_backfill_preserves_progress_tests_and_custom_statement(self):
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / "library.db")
            store.initialize(set())
            pack = example_pack()
            pack["problems"][0]["key"] = "torchcode-build.route-app"
            pack["study_plan"] = {"key": "legacy", "title": "Legacy", "description": "", "sections": []}
            result = store.import_problem_pack(ProblemPack.model_validate(pack).model_dump(), True)
            identifier = result["problems"][0]["id"]
            with store.connection() as database:
                database.execute("UPDATE custom_tasks SET description = 'Original edit', description_en = 'Custom English' WHERE id = ?", (identifier,))
                before = dict(database.execute("SELECT * FROM custom_tasks WHERE id = ?", (identifier,)).fetchone())
                database.execute("INSERT INTO progress (task_id, status, code, notes, updated_at) VALUES (?, 'solved', 'my code', 'my notes', 'before')", (identifier,))
                database.execute("DELETE FROM metadata WHERE key = ?", (MIGRATION_KEY,))
                upgrade_study_content(database, imported_task_id)
                after = dict(database.execute("SELECT * FROM custom_tasks WHERE id = ?", (identifier,)).fetchone())
                self.assertTrue(after["description"].startswith("Original edit"))
                self.assertIn(EXAMPLE_MARKER, after["description"])
                for field in before.keys() - {"description", "description_en"}:
                    self.assertEqual(before[field], after[field], field)
                self.assertEqual(database.execute("SELECT code, notes, status FROM progress WHERE task_id = ?", (identifier,)).fetchone()[:], ("my code", "my notes", "solved"))
                upgrade_study_content(database, imported_task_id)
                self.assertEqual(database.execute("SELECT description FROM custom_tasks WHERE id = ?", (identifier,)).fetchone()[0], after["description"])

    def test_cross_edition_search_paginates_and_matches_dates_and_both_languages(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "library.db"
            with patch.dict("os.environ", {"TORCHCODE_AUTH_ORIGIN": "", "TORCHCODE_GUEST_ORIGIN": ""}):
                with TestClient(create_app(path)) as client:
                    store = LibraryStore(path)
                    with store.connection() as database:
                        for day in range(1, 4):
                            articles = [{"source_id": str(index), "title": "注意力机制", "title_en": "Attention Python",
                                         "summary": "算法说明", "summary_en": "Algorithm", "section": "classic"} for index in range(15)]
                            database.execute("INSERT INTO daily_issues VALUES (?, ?, '{}')", (f"2026-11-{day:02}", json.dumps(articles)))
                    first = client.get("/api/daily/search?q=注意力").json()
                    self.assertEqual((first["total"], first["page_count"], len(first["results"])), (45, 3, 20))
                    last = client.get("/api/daily/search?q=ATTENTION&page=3").json()
                    self.assertEqual(len(last["results"]), 5)
                    self.assertEqual(client.get("/api/daily/search?q=2026/11/02%20Python").json()["total"], 15)
                    self.assertEqual(client.get("/api/daily/search?q=%25").json()["total"], 0)
                    self.assertEqual(client.get("/api/daily/search?q=%20").json()["total"], 0)
                    self.assertEqual(client.get("/api/daily/search?q=Python&page=999").json()["page"], 3)
                    self.assertEqual(client.get("/api/daily/search?q=Python&page=0").status_code, 422)

    def test_member_backfill_uses_only_published_daily_content(self):
        with TemporaryDirectory() as directory:
            shared = LibraryStore(Path(directory) / "shared.db")
            member = LibraryStore(Path(directory) / "member.db")
            for store in (shared, member):
                store.initialize(set())
            public = example_pack()
            public["problems"][0]["images"] = [{"url": "https://example.com/public.png", "alt": "公开图"}]
            shared.import_problem_pack(ProblemPack.model_validate(public).model_dump(), True)
            identifier = imported_task_id(public["problems"][0]["key"])
            with shared.connection() as database:
                database.execute("INSERT INTO daily_issues VALUES ('2026-11-25', ?, ?)",
                    (json.dumps([{"task_id": identifier}]), json.dumps(public)))
            private = example_pack()
            private["problems"][0]["key"] = "private.problem"
            shared.import_problem_pack(ProblemPack.model_validate(private).model_dump(), True)
            for pack in (public, private):
                pack["problems"][0].pop("examples")
                pack["problems"][0]["images"] = []
                member.import_problem_pack(ProblemPack.model_validate(pack).model_dump(), True)
            with member.connection() as database:
                database.execute("UPDATE custom_tasks SET description = 'My custom statement', description_en = '' WHERE id = ?", (identifier,))
                before = dict(database.execute("SELECT * FROM custom_tasks WHERE id = ?", (identifier,)).fetchone())
            member.sync_daily_content(shared)
            with member.connection() as database:
                after = dict(database.execute("SELECT * FROM custom_tasks WHERE id = ?", (identifier,)).fetchone())
                self.assertIn("My custom statement", after["description"])
                self.assertLess(after["description"].index("public.png"), after["description"].index("My custom statement"))
                self.assertIn("public.png", after["description"])
                self.assertIn("Implement", after["description_en"])
                for field in before.keys() - {"description", "description_en"}:
                    self.assertEqual(before[field], after[field], field)
                private_description = database.execute("SELECT description FROM custom_tasks WHERE id = ?", (imported_task_id("private.problem"),)).fetchone()[0]
                self.assertNotIn(EXAMPLE_MARKER, private_description)
