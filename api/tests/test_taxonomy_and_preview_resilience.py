"""Tests for 2-level taxonomy live audit, native learnability audit, and categories/preview resilience."""

from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.auth import AccountStore
from api.library import LibraryStore
from api.main import create_app
import scripts.audit_live_standards as audit_live


class TaxonomyAndPreviewResilienceTests(unittest.TestCase):
    def test_measure_taxonomy_health_supports_two_level_hierarchy(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "tax.db"
            conn = sqlite3.connect(str(db_path))
            conn.executescript(
                """
                CREATE TABLE categories (
                    id TEXT PRIMARY KEY, name TEXT, name_zh TEXT, name_en TEXT,
                    kind TEXT DEFAULT 'domain', parent_id TEXT
                );
                CREATE TABLE task_categories (task_id TEXT, category_id TEXT);
                """
            )
            # 10 domains (d0 has 0 direct tasks but 2 non-empty child topics!), 2 tracks -> must PASS.
            for idx in range(10):
                conn.execute(
                    "INSERT INTO categories VALUES (?, ?, ?, ?, 'domain', NULL)",
                    (f"d{idx}", f"领域{idx}", f"领域{idx}", f"Domain {idx}"),
                )
                if idx > 0:
                    conn.execute("INSERT INTO task_categories VALUES (?, ?)", (f"t{idx}_a", f"d{idx}"))
                    conn.execute("INSERT INTO task_categories VALUES (?, ?)", (f"t{idx}_b", f"d{idx}"))
            for t_idx in range(2):
                conn.execute(
                    "INSERT INTO categories VALUES (?, ?, ?, ?, 'topic', 'd0')",
                    (f"tp{t_idx}", f"子类{t_idx}", f"子类{t_idx}", f"Topic {t_idx}"),
                )
                conn.execute("INSERT INTO task_categories VALUES (?, ?)", (f"sub{t_idx}_a", f"tp{t_idx}"))
                conn.execute("INSERT INTO task_categories VALUES (?, ?)", (f"sub{t_idx}_b", f"tp{t_idx}"))
            conn.execute("INSERT INTO categories VALUES ('tr0', '每日见闻', '每日见闻', 'Daily Brief', 'track', NULL)")
            conn.execute("INSERT INTO task_categories VALUES ('t1_a', 'tr0')")
            conn.commit()
            res = audit_live.measure_taxonomy_health(conn)
            conn.close()
            self.assertEqual(res["status"], "PASS", res)
            self.assertEqual(res["measured"]["domain_count"], 10)
            self.assertEqual(res["measured"]["empty_categories"], 0)
            self.assertEqual(res["measured"]["bilingual_complete_ratio"], 1.0)

    def test_measure_prompt_learnability_passes_native_concise_style(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "learn.db"
            conn = sqlite3.connect(str(db_path))
            conn.executescript(
                """
                CREATE TABLE custom_tasks (id TEXT PRIMARY KEY, description TEXT, initial_code TEXT, solution TEXT);
                CREATE TABLE study_plans (category TEXT, items_json TEXT);
                """
            )
            conn.execute(
                "INSERT INTO custom_tasks VALUES (?, ?, ?, ?)",
                (
                    "p1",
                    "Implement `add(a, b)`.\n\n### Signature\n```python\ndef add(a, b):\n    pass\n```\n\n### Requirements\n- Return `a + b`\n",
                    "# ✏️ YOUR IMPLEMENTATION HERE\ndef add(a, b):\n    pass  # return sum\n",
                    "```python\ndef add(a, b):\n    return a + b\n```",
                ),
            )
            conn.commit()
            res = audit_live.measure_prompt_learnability(conn)
            conn.close()
            self.assertEqual(res["status"], "PASS", res)

    def test_categories_preview_reconciles_partial_order_and_ignores_self_merge(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "owner.db"
            app = create_app(db_path)
            with TestClient(app) as client:
                with patch("api.problem_agent.list_available_models", return_value=["mock"]):
                    client.post("/api/problem-agent/test", json={"provider": "deepseek", "api_key": "test-key"})
                c1 = client.post("/api/categories", json={"name": "DupA"}).json()["id"]
                c2 = client.post("/api/categories", json={"name": "DupB"}).json()["id"]
                all_ids = [item["id"] for item in client.get("/api/library").json()["categories"]]
                # Model omits most IDs, duplicates c1, includes an unknown ID, and puts target inside source_ids.
                messy_llm_output = {
                    "changes": [
                        {"target_id": c1, "source_ids": [c1, c2, "ghost_id"], "name_zh": "重复组", "name_en": "Dup Group"},
                    ],
                    "category_ids": [c2, c1, c1, "unknown_id"],
                }
                with patch("api.problem_agent.complete", return_value=json.dumps(messy_llm_output)):
                    resp = client.post("/api/problem-agent/categories/preview", json={"provider": "deepseek", "model": "mock"})
                self.assertEqual(resp.status_code, 200, resp.text)
                data = resp.json()
                self.assertEqual(data["changes"][0]["source_ids"], [c2])
                self.assertEqual(len(data["category_ids"]), len(all_ids))
                self.assertEqual(set(data["category_ids"]), set(all_ids))
                self.assertEqual(data["category_ids"][:2], [c2, c1])


if __name__ == "__main__":
    unittest.main()
