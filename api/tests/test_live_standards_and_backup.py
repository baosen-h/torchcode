"""Verify live standards API, canvas animation gates, and rolling SQLite backup."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from api.library import LibraryStore
from api.main import create_app
from api.model_usage import validation_category
from scripts.audit_live_standards import evaluate_canvas_viz_quality
from scripts.backup_database import backup_database


class LiveStandardsAndBackupTests(unittest.TestCase):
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
