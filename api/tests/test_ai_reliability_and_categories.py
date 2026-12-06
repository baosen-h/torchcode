import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from api.daily import article_categories, backfill_daily_categories, issue_pack
from api.library import LibraryStore
from api.main import create_app
from api.problem_agent import credential_cipher, unwrapped_json


class AiReliabilityAndCategoriesTests(unittest.TestCase):
    def test_unwrapped_json_extracts_fenced_and_prose_wrapped_objects(self):
        prose_fenced = 'Here is the analysis:\n```json\n{"ok": true, "count": 2}\n```\nDone.'
        self.assertEqual(json.loads(unwrapped_json(prose_fenced)), {"ok": True, "count": 2})
        prose_plain = 'Sure, returning JSON now: {"items": [1, 2]} thanks!'
        self.assertEqual(json.loads(unwrapped_json(prose_plain)), {"items": [1, 2]})

    def test_daily_issue_pack_assigns_daily_and_classic_categories_and_backfills(self):
        news_article = {
            "section": "news",
            "source_id": "s1",
            "url": "https://example.com/1",
            "exercise": {"title": "News Ex", "title_en": "News Ex", "difficulty": "Easy",
                         "description": "d", "description_en": "d", "initial_code": "pass",
                         "solution": "s", "solution_en": "s", "test_cases": [{"id": "c1", "name": "n", "code": "assert True"}]},
        }
        classic_article = {**news_article, "section": "classic", "source_id": "s2"}
        self.assertEqual(article_categories(news_article), ["每日见闻", "算法"])
        self.assertEqual(article_categories(classic_article), ["每日见闻", "技术回顾", "算法"])
        pack = issue_pack("2026-12-03", [news_article, classic_article])
        self.assertEqual(pack["problems"][0]["categories"], ["每日见闻", "算法"])
        self.assertEqual(pack["problems"][1]["categories"], ["每日见闻", "技术回顾", "算法"])

        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / "daily.db")
            store.initialize(set())
            # Seed an old uncategorized daily issue & task to test backfill.
            with store.connection() as db:
                db.execute(
                    "INSERT INTO custom_tasks (id, problem_number, title, difficulty, source_url, description, initial_code, solution, test_cases_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    ("daily_old_1", 1, "Old Daily", "Easy", "", "desc", "pass", "sol", "[]", "2026-12-01", "2026-12-01"),
                )
                db.execute(
                    "INSERT INTO daily_issues (issue_date, articles_json, pack_json) VALUES (?, ?, ?)",
                    ("2026-12-01", json.dumps([{"section": "classic", "source_id": "old1", "task_id": "daily_old_1"}]), "{}"),
                )
            added = backfill_daily_categories(store)
            self.assertEqual(added, 3)
            # Idempotent on second run.
            self.assertEqual(backfill_daily_categories(store), 0)

    def test_ai_assign_categories_preview_and_apply_for_uncategorized_problems(self):
        with TemporaryDirectory() as directory:
            db_path = Path(directory) / "assign.db"
            db_path.with_suffix(".model-credentials.key").write_bytes(Fernet.generate_key())
            store = LibraryStore(db_path)

            with TestClient(create_app(db_path)) as client:
                with store.connection() as database:
                    database.execute(
                        "INSERT INTO model_connections(provider,base_url,encrypted_key,models_json,wire_api) VALUES (?,?,?,?,?)",
                        ("newapi", "https://gateway.example/v1", credential_cipher(store).encrypt(b"fixture"), '["gpt-6.2-sol"]', "chat_completions"),
                    )
                existing_cat = client.post("/api/categories", json={"name": "Custom Algorithms"}).json()["id"]
                created_task = client.post(
                    "/api/tasks",
                    json={"title": "Implement Dijkstra", "difficulty": "Medium", "description": "Shortest path in graph",
                          "initial_code": "def solve(): pass", "solution": "pass", "category_ids": []},
                ).json()["id"]

                mock_reply = (
                    "Sure, here are the assignments:\n```json\n"
                    + json.dumps({
                        "assignments": [{
                            "task_id": created_task,
                            "category_ids": [existing_cat],
                            "new_categories": [{"name_zh": "图论实战", "name_en": "Graph Practice"}],
                        }]
                    }, ensure_ascii=False)
                    + "\n```"
                )
                with patch("api.problem_agent.complete", return_value=mock_reply) as mock_call:
                    preview = client.post(
                        "/api/problem-agent/categories/assign-preview",
                        json={"provider": "newapi", "model": "gpt-6.2-sol"},
                    )
                self.assertEqual(preview.status_code, 200, preview.text)
                # Unlimited output tokens (None) and json_mode=True for non-daily interactive AI.
                self.assertIsNone(mock_call.call_args.args[4])
                self.assertTrue(mock_call.call_args.kwargs.get("json_mode"))
                data = preview.json()
                self.assertEqual(len(data["assignments"]), 1)

                # Stale revision returns 409.
                stale = client.post(
                    "/api/problem-agent/categories/assign-apply",
                    json={"revision": "0" * 64, "assignments": data["assignments"]},
                )
                self.assertEqual(stale.status_code, 409)

                # Valid apply creates the new bilingual category and assigns both categories.
                applied = client.post(
                    "/api/problem-agent/categories/assign-apply",
                    json={"revision": data["revision"], "assignments": data["assignments"]},
                )
                self.assertEqual(applied.status_code, 200, applied.text)
                self.assertEqual(applied.json(), {"updated": 1, "created_categories": 1})
                task_detail = client.get(f"/api/tasks/{created_task}").json()
                self.assertEqual(len(task_detail["category_ids"]), 2)
                self.assertIn(existing_cat, task_detail["category_ids"])


if __name__ == "__main__":
    unittest.main()
