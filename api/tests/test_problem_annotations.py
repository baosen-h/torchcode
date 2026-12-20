"""Regression coverage for contextual problem and solution notes."""

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import create_app


def annotation(identifier="note-1", **changes):
    return {"id": identifier, "section": "problem", "locale": "zh-CN", "quote": "原文",
            "note": "我的理解", "color": "yellow", "start": 0, "end": 2,
            "prefix": "", "suffix": "", "created_at": "2026-12-20T00:00:00Z", **changes}


class ProblemAnnotationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.database = Path(temporary.name) / "library.db"
        self.client = TestClient(create_app(self.database)).__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.url = "/api/tasks/relu/annotations"

    def test_save_update_delete_and_reload(self):
        first = annotation()
        self.assertEqual(self.client.put(self.url + "/note-1", json=first).status_code, 200)
        second = annotation("note-2", section="solution", locale="en", color="green")
        self.client.put(self.url + "/note-2", json=second)
        first["note"] = "修改后的理解"
        self.client.put(self.url + "/note-1", json=first)
        with TestClient(create_app(self.database)) as reopened:
            self.assertEqual(reopened.get(self.url).json()["annotations"], [first, second])
            self.assertEqual(reopened.get("/api/tasks/softmax/annotations").json()["annotations"], [])
        self.assertEqual(self.client.delete(self.url + "/note-1").status_code, 200)
        self.assertEqual(self.client.delete(self.url + "/note-1").status_code, 200)
        self.assertEqual(self.client.get(self.url).json()["annotations"], [second])

    def test_invalid_range_unknown_task_and_mismatched_id(self):
        for changes in ({"start": 3, "end": 2}, {"quote": "  "}, {"color": "invalid"}, {"section": "invalid"}):
            self.assertEqual(self.client.put(self.url + "/note-1", json=annotation(**changes)).status_code, 422)
        self.assertEqual(self.client.put(self.url + "/other", json=annotation()).status_code, 400)
        self.assertEqual(self.client.put("/api/tasks/missing/annotations/note-1", json=annotation()).status_code, 404)

    def test_backup_round_trip_selected_export_and_legacy_backup(self):
        note = annotation()
        self.client.put(self.url + "/note-1", json=note)
        self.client.put("/api/tasks/softmax/annotations/note-1", json=note)
        selected = self.client.post("/api/library/backup", json={"task_ids": ["relu"]}).json()
        self.assertEqual(selected["problem_annotations"], {"relu": [note]})
        self.client.delete(self.url + "/note-1")
        restored = self.client.post("/api/library/restore", json=selected)
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(self.client.get(self.url).json()["annotations"], [note])
        selected.pop("problem_annotations")
        self.assertEqual(self.client.post("/api/library/restore", json=selected).status_code, 200)
        self.assertEqual(self.client.get(self.url).json()["annotations"], [note])

    def test_backup_duplicate_ids_rejected_without_losing_annotations(self):
        note = annotation()
        self.client.put(self.url + "/note-1", json=note)
        backup = self.client.get("/api/library/backup").json()
        backup["problem_annotations"]["relu"] = [note, note]
        self.assertEqual(self.client.post("/api/library/restore", json=backup).status_code, 422)
        self.assertEqual(self.client.get(self.url).json()["annotations"], [note])

    def test_custom_task_deletion_removes_annotations(self):
        task = self.client.post("/api/tasks", json={"title": "批注练习", "description": "原文", "category_ids": []}).json()
        url = f"/api/tasks/{task['id']}/annotations/note-1"
        self.assertEqual(self.client.put(url, json=annotation()).status_code, 200)
        self.client.delete(f"/api/tasks/{task['id']}")
        backup = self.client.get("/api/library/backup").json()
        self.assertNotIn(task["id"], backup["problem_annotations"])

    def test_clear_all_annotations_only_removes_target_task(self):
        self.client.put(self.url + "/note-1", json=annotation("note-1"))
        self.client.put(self.url + "/note-2", json=annotation("note-2", section="solution"))
        self.client.put("/api/tasks/softmax/annotations/note-s", json=annotation("note-s"))
        cleared = self.client.delete(self.url)
        self.assertEqual(cleared.status_code, 200, cleared.text)
        self.assertEqual(cleared.json()["deleted_count"], 2)
        self.assertEqual(self.client.get(self.url).json()["annotations"], [])
        self.assertEqual(len(self.client.get("/api/tasks/softmax/annotations").json()["annotations"]), 1)
