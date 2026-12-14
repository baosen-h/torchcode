"""Retired features must stay unavailable without damaging learning workspaces."""

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.feature_retirement import RETIRED_EXERCISE_KEYS
from api.library import LibraryStore, imported_task_id
from api.main import ProblemPack, create_app


class FeatureRetirementTests(unittest.TestCase):
    def test_upgrade_removes_imported_feature_exercises_and_plan_items(self):
        with tempfile.TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / "library.db")
            store.initialize(set())
            keys = [*RETIRED_EXERCISE_KEYS, "personal.keep"]
            pack = ProblemPack.model_validate({"format": "torchcode-problems", "version": 1, "problems": [
                {"key": key, "title": "Card exercise", "description": "Imported content", "difficulty": "Easy"}
                for key in keys
            ]})
            store.import_problem_pack(pack.model_dump(), True)
            keep_id = imported_task_id("personal.keep")
            retired_ids = {imported_task_id(key) for key in RETIRED_EXERCISE_KEYS}
            with store.connection() as connection:
                category_id = connection.execute("SELECT id FROM categories LIMIT 1").fetchone()[0]
                for task_id in [*retired_ids, keep_id]:
                    connection.execute("INSERT INTO progress (task_id, notes, updated_at) VALUES (?, 'notes', 'today')", (task_id,))
                    connection.execute("INSERT INTO task_categories VALUES (?, ?)", (task_id, category_id))
                    connection.execute("INSERT OR REPLACE INTO task_titles VALUES (?, 'title', 'title')", (task_id,))
                    connection.execute("INSERT INTO learning_reviews VALUES (?, 'good', 1, 'today', 'tomorrow', 'reflection')", (task_id,))
                items = [{"task_id": task_id, "section": "Keep section"} for task_id in [*sorted(retired_ids), keep_id]]
                connection.execute("INSERT INTO study_plans (id, title, description, items_json) VALUES ('plan', 'My plan', '', ?)", (json.dumps(items),))
            store.initialize(set())
            store.initialize(set())
            with store.connection() as connection:
                self.assertEqual({row[0] for row in connection.execute("SELECT id FROM custom_tasks")}, {keep_id})
                for table in ("progress", "task_categories", "task_titles", "learning_reviews"):
                    self.assertEqual({row[0] for row in connection.execute(f"SELECT task_id FROM {table}")}, {keep_id})
                retained = json.loads(connection.execute("SELECT items_json FROM study_plans WHERE id='plan'").fetchone()[0])
                self.assertEqual(retained, [{"task_id": keep_id, "section": "Keep section"}])
                self.assertEqual(connection.execute("SELECT notes FROM progress WHERE task_id=?", (keep_id,)).fetchone()[0], "notes")
                self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_upgrade_removes_old_tables_and_preserves_learning_data(self):
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "library.db"
            store = LibraryStore(database)
            store.initialize(set())
            with store.connection() as connection:
                connection.execute("INSERT INTO progress (task_id, notes, updated_at) VALUES ('keep', 'my notes', 'today')")
                connection.executescript("""
                    CREATE TABLE card_entities (id TEXT PRIMARY KEY);
                    CREATE TABLE card_collection (entity_id TEXT REFERENCES card_entities(id));
                    CREATE TABLE card_profile (profile_id TEXT PRIMARY KEY);
                    CREATE TABLE card_draw_log (id INTEGER PRIMARY KEY);
                    CREATE TABLE unrelated_data (value TEXT);
                    INSERT INTO card_entities VALUES ('old');
                    INSERT INTO card_collection VALUES ('old');
                    INSERT INTO card_profile VALUES ('old');
                    INSERT INTO card_draw_log VALUES (1);
                    INSERT INTO unrelated_data VALUES ('keep');
                """)
            original_id = store.database_id()
            store.initialize(set())
            store.initialize(set())
            with store.connection() as connection:
                tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                self.assertFalse(tables & {"card_entities", "card_collection", "card_profile", "card_draw_log"})
                self.assertEqual(connection.execute("SELECT notes FROM progress WHERE task_id='keep'").fetchone()[0], "my notes")
                self.assertEqual(connection.execute("SELECT value FROM unrelated_data").fetchone()[0], "keep")
                self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(store.database_id(), original_id)

    def test_removed_endpoints_and_learning_operations_do_not_recreate_feature_data(self):
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "library.db"
            with TestClient(create_app(database)) as client:
                for endpoint in ("state", "badge", "archive/export"):
                    self.assertEqual(client.get(f"/api/cards/{endpoint}").status_code, 404)
                for endpoint in ("open-pack", "pull", "archive/import", "tower/result"):
                    self.assertEqual(client.post(f"/api/cards/{endpoint}", json={}).status_code, 404)
                for retired_path in ("/api/universe/graph", "/api/universe/paths", "/api/daily", "/api/daily/search?q=test"):
                    self.assertEqual(client.get(retired_path).status_code, 404)
                openapi_paths = client.get("/openapi.json").json()["paths"]
                self.assertFalse(any(path.startswith(("/api/cards", "/api/universe", "/api/daily")) for path in openapi_paths))
                created = client.post("/api/tasks", json={
                    "title": "Keep coding", "description": "A normal exercise", "category_ids": [],
                    "test_cases": [{"id": "one", "name": "one", "code": "assert True", "enabled": True}],
                })
                self.assertEqual(created.status_code, 201, created.text)
                task = created.json()
                with patch("api.main.run_custom_code", return_value={"mode": "tests", "success": True, "tests": []}):
                    submitted = client.post(f"/api/submit/{task['id']}", json={"code": "pass"})
                self.assertEqual(submitted.status_code, 200, submitted.text)
                self.assertTrue(submitted.json()["success"])
                self.assertNotIn("card_speedup", submitted.json())
                imported = client.post("/api/problem-import?apply=true", json={"format": "torchcode-problems", "version": 1, "problems": [{
                    "key": "retirement.normal", "title": "Normal import", "description": "Still available",
                    "difficulty": "Easy", "categories": [],
                }]})
                self.assertEqual(imported.status_code, 200, imported.text)
            with closing(sqlite3.connect(database)) as connection:
                tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertFalse(any(table.startswith("card_") for table in tables))

    def test_daily_news_problems_study_plans_and_tracks_are_deleted_while_keeping_personal_problems(self):
        from api.feature_retirement import purge_daily_news_problems_from_backups
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = LibraryStore(root / "library.db")
            store.initialize(set())
            with store.connection() as connection:
                connection.execute(
                    "INSERT INTO custom_tasks (id, title, description, difficulty, initial_code, source_url, created_at, updated_at) "
                    "VALUES ('custom_daily1', 'Daily news task', 'desc', 'Easy', '', '', '2026-12-01', '2026-12-01')"
                )
                connection.execute(
                    "INSERT INTO custom_tasks (id, title, description, difficulty, initial_code, source_url, created_at, updated_at) "
                    "VALUES ('custom_keep1', 'Personal task', 'desc', 'Easy', '', '', '2026-12-01', '2026-12-01')"
                )
                connection.execute("INSERT INTO progress (task_id, status, notes, updated_at) VALUES ('custom_daily1', 'solved', 'daily', '2026-12-01')")
                connection.execute("INSERT INTO progress (task_id, status, notes, updated_at) VALUES ('custom_keep1', 'solved', 'great', '2026-12-01')")
                connection.execute("INSERT INTO categories (id, name, position, name_zh, name_en, kind) VALUES ('cat_daily', '每日见闻', 1, '每日见闻', 'Daily Brief', 'track')")
                connection.execute("INSERT INTO categories (id, name, position, name_zh, name_en, kind) VALUES ('cat_classic', '技术回顾', 2, '技术回顾', 'Technology Revisited', 'track')")
                connection.execute("INSERT INTO categories (id, name, position, name_zh, name_en, kind) VALUES ('cat_domain', '机器学习', 3, '机器学习', 'Machine Learning', 'domain')")
                connection.execute("INSERT INTO task_categories VALUES ('custom_daily1', 'cat_daily')")
                connection.execute("INSERT INTO task_categories VALUES ('custom_daily1', 'cat_domain')")
                connection.execute("INSERT INTO task_categories VALUES ('custom_keep1', 'cat_domain')")
                connection.execute("INSERT INTO study_plans (id, title, description, category, items_json) VALUES ('plan_daily', '每日见闻 · 2026-12-12', '', 'daily', '[{\"task_id\": \"custom_daily1\", \"section\": \"\"}]')")
                connection.execute("INSERT INTO study_plans (id, title, description, category, items_json) VALUES ('plan_personal', '个人题集', '', 'personal', '[{\"task_id\": \"custom_keep1\", \"section\": \"\"}]')")
            # Snapshot a pre-purge backup before initialize() removes them
            backup_dir = root / "backups"
            backup_dir.mkdir()
            (backup_dir / "library-old.db").write_bytes((root / "library.db").read_bytes())

            store.initialize(set())
            with store.connection() as connection:
                task_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
                self.assertEqual(task_ids, {"custom_keep1"})
                plan_ids = {row[0] for row in connection.execute("SELECT id FROM study_plans")}
                self.assertEqual(plan_ids, {"plan_personal"})
                cat_ids = {row[0] for row in connection.execute("SELECT id FROM categories")}
                self.assertNotIn("cat_daily", cat_ids)
                self.assertNotIn("cat_classic", cat_ids)
                self.assertIn("cat_domain", cat_ids)
                self.assertEqual(connection.execute("SELECT status FROM progress WHERE task_id='custom_keep1'").fetchone()[0], "solved")

            # Also verify backup-assisted purge removes historical daily tasks from a DB whose daily tables were already stripped
            live_db = root / "already_migrated.db"
            live_store = LibraryStore(live_db)
            live_store.initialize(set())
            with live_store.connection() as connection:
                connection.execute(
                    "INSERT INTO custom_tasks (id, title, description, difficulty, initial_code, source_url, created_at, updated_at) "
                    "VALUES ('custom_daily1', 'Orphaned daily task', 'desc', 'Easy', '', '', '2026-12-01', '2026-12-01')"
                )
                connection.execute(
                    "INSERT INTO custom_tasks (id, title, description, difficulty, initial_code, source_url, created_at, updated_at) "
                    "VALUES ('custom_keep1', 'Personal task', 'desc', 'Easy', '', '', '2026-12-01', '2026-12-01')"
                )
            report = purge_daily_news_problems_from_backups(live_db, [backup_dir], imported_task_id)
            self.assertEqual(report["removed_problems"], 1)
            with live_store.connection() as connection:
                self.assertEqual({row[0] for row in connection.execute("SELECT id FROM custom_tasks")}, {"custom_keep1"})
