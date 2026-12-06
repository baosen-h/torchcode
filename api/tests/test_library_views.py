import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.library import LibraryStore
from api.main import create_app
from api.library_view import searchable_text
from scripts.repair_exercise_contracts import LOOP_KEY, DOCKER_KEY, repair_fields


class LibraryViewTests(unittest.TestCase):
    def test_reviewed_contract_repairs_are_idempotent_and_keep_reference_code(self):
        loop = {"description": "输入为整数 L、R、T、C（均 ≥1）。", "description_en": "Inputs are integers L, R, T, C (all ≥1)."}
        fixed = {**loop, **repair_fields(LOOP_KEY, loop)}
        self.assertIn("T ≥0", fixed["description"])
        self.assertIn("T ≥0", fixed["description_en"])
        self.assertEqual(repair_fields(LOOP_KEY, fixed), {})
        docker = {"solution": "Wrong claim\n\n```python\ndef solve(steps, base_image):\n    layer_id = base_image + ':' + cmd\n```",
                  "solution_en": "", "description": "", "description_en": ""}
        repaired = repair_fields(DOCKER_KEY, docker)
        self.assertIn("不能用来判断真实 Docker", repaired["solution"])
        self.assertEqual(repaired["solution"].split("```python", 1)[1].split("```", 1)[0], docker["solution"].split("```python", 1)[1].split("```", 1)[0])
        self.assertEqual(repair_fields(DOCKER_KEY, {**docker, **repaired}), {})
        self.assertEqual(searchable_text("before ![diagram](https://example.com/a.png) after [reference](https://example.com/b) end"),
                         "before diagram after reference end")

    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "library.db"
        settings = patch.dict("os.environ", {"TORCHCODE_AUTH_ORIGIN": "", "TORCHCODE_GUEST_ORIGIN": ""})
        settings.start()
        self.addCleanup(settings.stop)
        client = TestClient(create_app(self.path))
        self.client = client.__enter__()
        self.addCleanup(client.__exit__, None, None, None)

    def test_compact_and_search_views_keep_progress_but_never_load_answers_tests_or_drafts(self):
        body = {"title": "Needle title", "description": "中文题面 description needle ![image](https://example.com/large.png) "
                "[source](https://example.com/credit)", "description_en": "English explanation needle", "solution": "SECRET_SOLUTION" * 2000,
                "solution_en": "SECRET_ENGLISH" * 2000, "initial_code": "STARTER_CODE" * 2000}
        task = self.client.post("/api/tasks", json=body).json()
        self.client.patch(f"/api/tasks/{task['id']}/progress", json={"status": "solved", "code": "PRIVATE_CODE" * 2000,
                                                                 "notes": "个人笔记 notes needle"})
        with LibraryStore(self.path).connection() as database:
            # A list must not parse tests; corrupt fixtures make accidental full reads fail loudly.
            database.execute("UPDATE custom_tasks SET test_cases_json = 'deliberately invalid' WHERE id = ?", (task["id"],))
        with patch("api.library.decode_task", side_effect=AssertionError("List loaded a complete task")), \
                patch.object(LibraryStore, "snapshot", side_effect=AssertionError("List loaded the full library")):
            full = self.client.get("/api/library").json()
            compact = self.client.get("/api/library?view=compact").json()
            tasks = self.client.get("/api/tasks").json()
        listed = next(item for item in full["tasks"] if item["id"] == task["id"])
        small = next(item for item in compact["tasks"] if item["id"] == task["id"])
        for phrase in ("中文题面", "English explanation", "个人笔记"):
            self.assertIn(phrase, listed["search_text"])
        self.assertNotIn("https://example.com", listed["search_text"])
        self.assertEqual(small["search_text"], "")
        self.assertEqual(listed["progress"], small["progress"])
        self.assertEqual(listed["progress"]["status"], "solved")
        self.assertNotIn("code", small["progress"])
        self.assertNotIn("notes", small["progress"])
        self.assertNotIn("SECRET", json.dumps(full))
        self.assertNotIn("PRIVATE_CODE", json.dumps(full))
        self.assertEqual(listed, next(item for item in tasks if item["id"] == task["id"]))
        self.assertEqual(full["study_plans"], compact["study_plans"])
        self.assertEqual(self.client.get("/api/library?view=unknown").status_code, 422)

    def test_draft_save_only_checks_identity_and_preserves_existing_validation(self):
        task = self.client.post("/api/tasks", json={"title": "Draft test", "description": "Task body", "solution": "Answer"}).json()
        with patch.object(LibraryStore, "task_snapshot", side_effect=AssertionError("Draft loaded the whole task")):
            result = self.client.patch(f"/api/tasks/{task['id']}/progress", json={"code": "print('saved')", "notes": "Reasoning"})
            self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(result.json()["code"], "print('saved')")
            self.assertEqual(self.client.patch("/api/tasks/missing/progress", json={"code": "wrong"}).status_code, 404)
            self.assertEqual(self.client.patch("/api/tasks/relu/progress", json={"status": "solved"}).status_code, 400)
        fetched = self.client.get("/api/tasks/" + task["id"]).json()
        self.assertEqual(fetched["solution"], "Answer")
        self.assertEqual(fetched["progress"]["notes"], "Reasoning")
