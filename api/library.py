"""Persistent personal library, kept separate from the built-in judge definitions."""

from __future__ import annotations

import json
import sqlite3
from hashlib import sha256
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, uuid4, uuid5

from api.images import compact_images, export_images, import_images, save_image


DEFAULT_CATEGORIES = {
    "基础算子": ["relu", "softmax", "gelu", "embedding", "linear", "mlp", "weight_init"],
    "损失函数": ["cross_entropy", "dpo_loss", "grpo_loss", "ppo_loss", "opd_loss"],
    "归一化与正则化": ["layernorm", "batchnorm", "rmsnorm", "dropout"],
    "Attention": ["attention", "mha", "causal_attention", "cross_attention", "linear_attention", "sliding_window", "gqa", "flash_attention", "rope", "kv_cache"],
    "模型结构": ["gpt2_block", "moe", "lora", "vit_patch", "conv2d", "linear_regression"],
    "优化与训练": ["adam", "gradient_accumulation", "gradient_clipping", "cosine_lr"],
    "推理与分词": ["beam_search", "topk_sampling", "speculative_decoding", "int8_quantization", "bpe"],
    "训练调试": [],
}
DEFAULT_CATEGORY_TRANSLATIONS = {
    "基础算子": ("基础算子", "Fundamentals"), "损失函数": ("损失函数", "Loss functions"),
    "归一化与正则化": ("归一化与正则化", "Normalization & regularization"), "模型结构": ("模型结构", "Architectures"),
    "优化与训练": ("优化与训练", "Optimization & training"), "推理与分词": ("推理与分词", "Inference & tokenization"),
    "训练调试": ("训练调试", "Training & debugging"), "Attention": ("注意力机制", "Attention"),
}

CATEGORY_LABEL_FIELDS = ("name_zh", "name_en")


def category_labels(name):
    return DEFAULT_CATEGORY_TRANSLATIONS.get(name, ("", ""))


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def empty_progress():
    return {"status": "todo", "completion_source": None, "solved_at": None,
            "code": None, "notes": "", "draft_updated_at": "", "updated_at": "",
            "last_opened_at": None}


class TestCasesConflictError(Exception):
    pass


def decode_task(row):
    task = dict(row)
    task["test_cases"] = json.loads(task.pop("test_cases_json"))
    return task


class LibraryStore:
    def __init__(self, path):
        self.path = Path(path)

    @contextmanager
    def connection(self):
        connection = sqlite3.connect(self.path, timeout=20)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self, builtin_ids):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript("""
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS custom_tasks (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
                    difficulty TEXT NOT NULL, initial_code TEXT NOT NULL, source_url TEXT NOT NULL,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS categories (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
                    position INTEGER NOT NULL, created_at TEXT,
                    name_zh TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS task_categories (
                    task_id TEXT NOT NULL, category_id TEXT NOT NULL
                    REFERENCES categories(id) ON DELETE CASCADE,
                    PRIMARY KEY (task_id, category_id)
                );
                CREATE TABLE IF NOT EXISTS progress (
                    task_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'todo',
                    completion_source TEXT, solved_at TEXT, code TEXT, notes TEXT NOT NULL DEFAULT '',
                    draft_updated_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS images (
                    id TEXT PRIMARY KEY, content_type TEXT NOT NULL, content BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS task_titles (
                    task_id TEXT PRIMARY KEY, title_zh TEXT NOT NULL, title_en TEXT NOT NULL
                );
            """)
            connection.execute("BEGIN IMMEDIATE")
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(custom_tasks)")}
            if "test_cases_json" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN test_cases_json TEXT NOT NULL DEFAULT '[]'")
            if "tests_revision" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN tests_revision INTEGER NOT NULL DEFAULT 0")
            if "problem_number" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN problem_number INTEGER")
            if "solution" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN solution TEXT NOT NULL DEFAULT ''")
            progress_columns = {row["name"] for row in connection.execute("PRAGMA table_info(progress)")}
            if "last_opened_at" not in progress_columns:
                connection.execute("ALTER TABLE progress ADD COLUMN last_opened_at TEXT")
            category_columns = {row["name"] for row in connection.execute("PRAGMA table_info(categories)")}
            if "created_at" not in category_columns:
                connection.execute("ALTER TABLE categories ADD COLUMN created_at TEXT")
            if "name_zh" not in category_columns:
                connection.execute("ALTER TABLE categories ADD COLUMN name_zh TEXT NOT NULL DEFAULT ''")
            if "name_en" not in category_columns:
                connection.execute("ALTER TABLE categories ADD COLUMN name_en TEXT NOT NULL DEFAULT ''")
            connection.executemany("""UPDATE categories SET name_zh = ?, name_en = ?
                WHERE name = ? AND name_zh = '' AND name_en = ''""",
                [(*labels, name) for name, labels in DEFAULT_CATEGORY_TRANSLATIONS.items()])
            highest_number = connection.execute("SELECT COALESCE(MAX(problem_number), ?) FROM custom_tasks", (len(builtin_ids),)).fetchone()[0]
            next_number = max(highest_number, len(builtin_ids)) + 1
            for row in connection.execute("SELECT id FROM custom_tasks WHERE problem_number IS NULL ORDER BY created_at, id").fetchall():
                connection.execute("UPDATE custom_tasks SET problem_number = ? WHERE id = ?", (next_number, row["id"]))
                next_number += 1
            highest_number = connection.execute("SELECT COALESCE(MAX(problem_number), ?) FROM custom_tasks", (len(builtin_ids),)).fetchone()[0]
            connection.execute("INSERT OR IGNORE INTO metadata VALUES ('next_problem_number', ?)", (str(highest_number + 1),))
            for table, column in [('custom_tasks', 'description'), ('progress', 'notes')]:
                for row in connection.execute(f"SELECT rowid, {column} FROM {table} WHERE {column} LIKE '%data:image/%'").fetchall():
                    compacted = compact_images(connection, row[column])
                    connection.execute(f'UPDATE {table} SET {column} = ? WHERE rowid = ?', (compacted, row['rowid']))
            if connection.execute("SELECT 1 FROM metadata WHERE key = 'database_id'").fetchone():
                return
            connection.execute("INSERT INTO metadata VALUES ('database_id', ?)", (uuid4().hex,))
            created_at = timestamp()
            for position, (name, task_ids) in enumerate(DEFAULT_CATEGORIES.items()):
                category_id = "category_" + uuid4().hex
                connection.execute("INSERT INTO categories (id, name, position, created_at, name_zh, name_en) VALUES (?, ?, ?, ?, ?, ?)",
                                   (category_id, name, position, created_at, *category_labels(name)))
                connection.executemany("INSERT INTO task_categories VALUES (?, ?)",
                                       [(task_id, category_id) for task_id in task_ids if task_id in builtin_ids])

    def database_id(self):
        with self.connection() as connection:
            return connection.execute("SELECT value FROM metadata WHERE key = 'database_id'").fetchone()[0]

    def snapshot(self):
        with self.connection() as connection:
            return {
                "custom_tasks": [decode_task(row) for row in connection.execute("SELECT * FROM custom_tasks ORDER BY created_at DESC")],
                "categories": [dict(row) for row in connection.execute("SELECT * FROM categories ORDER BY position, name")],
                "task_categories": [dict(row) for row in connection.execute("SELECT * FROM task_categories ORDER BY task_id, category_id")],
                "task_titles": {row["task_id"]: dict(row) for row in connection.execute("SELECT * FROM task_titles")},
                "progress": {row["task_id"]: {key: row[key] for key in row.keys() if key != "task_id"}
                             for row in connection.execute("SELECT * FROM progress")},
            }

    def task_snapshot(self, task_id, *, builtin, record_open=False):
        with self.connection() as connection:
            if record_open:
                connection.execute("BEGIN IMMEDIATE")
            task = connection.execute("SELECT * FROM custom_tasks WHERE id = ?", (task_id,)).fetchone()
            if task is None and not builtin:
                return None
            if record_open:
                self._record_opened(connection, task_id)
            progress = connection.execute("SELECT * FROM progress WHERE task_id = ?", (task_id,)).fetchone()
            titles = connection.execute("SELECT * FROM task_titles WHERE task_id = ?", (task_id,)).fetchone()
            return {
                "custom_tasks": [decode_task(task)] if task else [],
                "task_titles": {task_id: dict(titles)} if titles else {},
                "task_categories": [dict(row) for row in connection.execute(
                    "SELECT * FROM task_categories WHERE task_id = ? ORDER BY category_id", (task_id,))],
                "progress": {task_id: {key: progress[key] for key in progress.keys() if key != "task_id"}}
                if progress else {},
            }

    def create_task(self, values):
        task_id = "custom_" + uuid4().hex
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self._validate_categories(connection, values["category_ids"])
            self._insert_task(connection, task_id, values)
        return task_id

    def _insert_task(self, connection, task_id, values):
        now = timestamp()
        description = compact_images(connection, values["description"])
        solution = compact_images(connection, values.get("solution", ""))
        sequence = connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()
        problem_number = int(sequence[0])
        connection.execute("UPDATE metadata SET value = ? WHERE key = 'next_problem_number'", (str(problem_number + 1),))
        connection.execute("""INSERT INTO custom_tasks
            (id, title, description, solution, difficulty, initial_code, source_url, created_at, updated_at, problem_number, test_cases_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (task_id, values["title"], description, solution, values["difficulty"], values["initial_code"], values["source_url"],
             now, now, problem_number, json.dumps(values.get("test_cases", []), ensure_ascii=False)))
        self._assign_categories(connection, task_id, values["category_ids"])
        return problem_number

    def import_problems(self, problems, apply):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
            categories = {}
            stored = connection.execute("SELECT id, name, name_zh, name_en FROM categories ORDER BY position, id").fetchall()
            for row in stored:
                categories[row["name"].casefold()] = row["id"]
            for row in stored:
                for name in (row["name_zh"], row["name_en"]):
                    if name.strip():
                        categories.setdefault(name.casefold(), row["id"])
            new_categories = {}
            results = []
            for problem in problems:
                task_id = "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + problem["key"]).hex
                existing = connection.execute("SELECT title, problem_number, solution FROM custom_tasks WHERE id = ?", (task_id,)).fetchone()
                item = {"key": problem["key"], "id": task_id, "title": existing["title"] if existing else problem["title"],
                        "status": "skipped" if existing else "ready", "problem_number": existing["problem_number"] if existing else None,
                        "categories": problem["categories"], "test_count": len(problem["test_cases"]),
                        "has_solution": bool((existing["solution"] if existing else problem.get("solution", "")).strip())}
                if not existing:
                    item.update(self._prepare_import_problem(connection, problem, task_id, categories, new_categories, apply))
                results.append(item)
            skipped = sum(item["status"] == "skipped" for item in results)
            return {"applied": apply, "added": len(results) - skipped if apply else 0,
                    "ready": 0 if apply else len(results) - skipped, "skipped": skipped,
                    "new_categories": list(new_categories.values()), "problems": results}

    def _prepare_import_problem(self, connection, problem, task_id, categories, new_categories, apply):
        category_ids = []
        for name in problem["categories"]:
            key = name.casefold()
            if key not in categories:
                new_categories.setdefault(key, name)
                if apply:
                    categories[key] = self._insert_category(connection, name)
            if apply:
                category_ids.append(categories[key])
        if not apply:
            return {}
        number = self._insert_task(connection, task_id, {**problem, "category_ids": list(dict.fromkeys(category_ids))})
        return {"status": "added", "problem_number": number}

    def save_test_cases(self, task_id, test_cases, expected_revision):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute("SELECT test_cases_json, tests_revision FROM custom_tasks WHERE id = ?", (task_id,)).fetchone()
            if row is None:
                raise KeyError("未找到自建问题")
            if expected_revision != row["tests_revision"]:
                raise TestCasesConflictError("测试用例已在其他页面更新，请刷新后重试；本页草稿仍保留。")
            serialized = json.dumps(test_cases, ensure_ascii=False)
            if serialized == row["test_cases_json"]:
                return row["tests_revision"]
            connection.execute("UPDATE custom_tasks SET test_cases_json = ?, tests_revision = tests_revision + 1, updated_at = ? WHERE id = ?",
                               (serialized, timestamp(), task_id))
            connection.execute("""UPDATE progress SET status = 'attempted', completion_source = NULL,
                solved_at = NULL, updated_at = ? WHERE task_id = ? AND completion_source = 'tests'""", (timestamp(), task_id))
            return row["tests_revision"] + 1

    def update_task(self, task_id, values):
        with self.connection() as connection:
            connection.execute("DELETE FROM task_titles WHERE task_id = ? AND EXISTS (SELECT 1 FROM custom_tasks WHERE id = ? AND title != ?)",
                               (task_id, task_id, values["title"]))
            values = {**values, 'description': compact_images(connection, values['description'])}
            solution = compact_images(connection, values["solution"]) if "solution" in values else None
            self._validate_categories(connection, values["category_ids"])
            cursor = connection.execute("""UPDATE custom_tasks SET title = ?, description = ?, difficulty = ?,
                initial_code = ?, source_url = ?, updated_at = ?, solution = COALESCE(?, solution) WHERE id = ?""",
                (values["title"], values["description"], values["difficulty"], values["initial_code"],
                 values["source_url"], timestamp(), solution, task_id))
            if not cursor.rowcount:
                raise KeyError("未找到自建问题")
            self._assign_categories(connection, task_id, values["category_ids"])

    def delete_task(self, task_id):
        with self.connection() as connection:
            if not connection.execute("DELETE FROM custom_tasks WHERE id = ?", (task_id,)).rowcount:
                raise KeyError("未找到自建问题")
            connection.execute("DELETE FROM task_categories WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM progress WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM task_titles WHERE task_id = ?", (task_id,))

    def _validate_categories(self, connection, category_ids):
        existing = {row[0] for row in connection.execute("SELECT id FROM categories")}
        if not set(category_ids).issubset(existing):
            raise ValueError("分类已变化，请刷新后重新选择")

    def _assign_categories(self, connection, task_id, category_ids):
        connection.execute("DELETE FROM task_categories WHERE task_id = ?", (task_id,))
        connection.executemany("INSERT INTO task_categories VALUES (?, ?)",
                               [(task_id, category_id) for category_id in set(category_ids)])

    def assign_categories(self, task_id, category_ids):
        with self.connection() as connection:
            self._validate_categories(connection, category_ids)
            self._assign_categories(connection, task_id, category_ids)

    def create_category(self, name):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            return self._insert_category(connection, name)

    def _insert_category(self, connection, name):
        category_id = "category_" + uuid4().hex
        position = connection.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM categories").fetchone()[0]
        connection.execute("INSERT INTO categories (id, name, position, created_at, name_zh, name_en) VALUES (?, ?, ?, ?, ?, ?)",
                           (category_id, name, position, timestamp(), *category_labels(name)))
        return category_id

    def rename_category(self, category_id, name, name_zh=None, name_en=None):
        with self.connection() as connection:
            names = category_labels(name) if name_zh is None and name_en is None else (name_zh or "", name_en or "")
            if not connection.execute("UPDATE categories SET name = ?, name_zh = ?, name_en = ? WHERE id = ?",
                                      (name, *names, category_id)).rowcount:
                raise KeyError("未找到分类")

    def reorder_categories(self, category_ids):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self._set_category_order(connection, category_ids)

    def _set_category_order(self, connection, category_ids):
        existing = {row[0] for row in connection.execute("SELECT id FROM categories")}
        if set(category_ids) != existing or len(category_ids) != len(existing):
            raise ValueError("分类列表已变化，请刷新后重新排序")
        connection.executemany("UPDATE categories SET position = ? WHERE id = ?", enumerate(category_ids))

    def delete_category(self, category_id, target_id=None):
        with self.connection() as connection:
            self._validate_categories(connection, [category_id])
            if target_id:
                if category_id == target_id:
                    raise ValueError("不能合并到同一个分类")
                self._validate_categories(connection, [target_id])
                self._move_category_tasks(connection, category_id, target_id)
            connection.execute("DELETE FROM categories WHERE id = ?", (category_id,))

    def _move_category_tasks(self, connection, source_id, target_id):
        connection.execute("""INSERT OR IGNORE INTO task_categories
            SELECT task_id, ? FROM task_categories WHERE category_id = ?""", (target_id, source_id))

    def category_cleanup_snapshot(self, connection):
        categories = [dict(row) for row in connection.execute("""SELECT c.id, c.name, c.name_zh, c.name_en, c.position, COUNT(tc.task_id) AS task_count
            FROM categories c LEFT JOIN task_categories tc ON tc.category_id = c.id
            GROUP BY c.id ORDER BY c.position, c.name, c.id""")]
        revision = sha256(json.dumps(categories, ensure_ascii=False).encode()).hexdigest()
        return revision, {item["id"]: item for item in categories}

    def task_title_snapshot(self, connection, builtin_titles):
        titles = dict(builtin_titles)
        titles.update(connection.execute("SELECT id, title FROM custom_tasks"))
        localized = {row["task_id"]: (row["title_zh"], row["title_en"])
                     for row in connection.execute("SELECT * FROM task_titles")}
        records = {task_id: {"title": title, "title_zh": localized.get(task_id, ("", ""))[0],
                             "title_en": localized.get(task_id, ("", ""))[1]}
                   for task_id, title in sorted(titles.items())}
        revision = sha256(json.dumps(records, ensure_ascii=False).encode()).hexdigest()
        return revision, records

    def apply_task_titles(self, revision, changes, builtin_titles):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current_revision, tasks = self.task_title_snapshot(connection, builtin_titles)
            if current_revision != revision:
                raise ValueError("题目标题已变化，请重新分析。")
            identifiers = {change.task_id for change in changes}
            if len(identifiers) != len(changes) or not identifiers.issubset(tasks):
                raise ValueError("整理建议包含重复或无效的题目。")
            connection.executemany("INSERT OR REPLACE INTO task_titles VALUES (?, ?, ?)",
                                   [(change.task_id, change.title_zh, change.title_en) for change in changes])

    def apply_category_cleanup(self, revision, changes, validate, category_ids=None):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current_revision, categories = self.category_cleanup_snapshot(connection)
            if current_revision != revision:
                raise ValueError("分类或关联题目已变化，请重新分析。")
            validate(changes, categories)
            for change in changes:
                for source_id in change.source_ids:
                    self._move_category_tasks(connection, source_id, change.target_id)
                    connection.execute("DELETE FROM categories WHERE id = ?", (source_id,))
                connection.execute("UPDATE categories SET name_zh = ?, name_en = ? WHERE id = ?",
                                   (change.name_zh, change.name_en, change.target_id))
            if category_ids is not None:
                self._set_category_order(connection, category_ids)

    def _write_progress(self, connection, task_id, values):
        values = {**values, 'notes': compact_images(connection, values.get('notes', ''))}
        connection.execute("""INSERT INTO progress
            (task_id, status, completion_source, solved_at, code, notes, draft_updated_at, updated_at, last_opened_at)
            VALUES (:task_id, :status, :completion_source, :solved_at, :code, :notes, :draft_updated_at, :updated_at, :last_opened_at)
            ON CONFLICT(task_id) DO UPDATE SET status = excluded.status,
            completion_source = excluded.completion_source, solved_at = excluded.solved_at,
            code = excluded.code, notes = excluded.notes, draft_updated_at = excluded.draft_updated_at,
            updated_at = excluded.updated_at, last_opened_at = COALESCE(excluded.last_opened_at, progress.last_opened_at)""",
            {"last_opened_at": None, "task_id": task_id, **values})

    def record_opened(self, task_id):
        with self.connection() as connection:
            self._record_opened(connection, task_id)

    def _record_opened(self, connection, task_id):
        opened_at = timestamp()
        connection.execute("INSERT INTO progress (task_id, updated_at, last_opened_at) "
                           "VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE "
                           "SET last_opened_at = excluded.last_opened_at",
                           (task_id, opened_at, opened_at))

    def update_progress(self, task_id, changes, completion_source="manual", expected_tests_revision=None):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if expected_tests_revision is not None:
                task_row = connection.execute("SELECT tests_revision FROM custom_tasks WHERE id = ?", (task_id,)).fetchone()
                if task_row is None or task_row["tests_revision"] != expected_tests_revision:
                    raise TestCasesConflictError("测试用例已修改")
            row = connection.execute("SELECT * FROM progress WHERE task_id = ?", (task_id,)).fetchone()
            values = {**empty_progress(), **(dict(row) if row else {})}
            values.pop("task_id", None)
            if "code" in changes or "notes" in changes:
                draft_time = changes.get("draft_updated_at") or timestamp()
                if draft_time >= values["draft_updated_at"]:
                    values.update({key: changes[key] for key in ("code", "notes") if key in changes})
                    values["draft_updated_at"] = draft_time
            if "status" in changes:
                should_keep_solved = completion_source == "tests" and changes["status"] == "attempted" and values["status"] == "solved"
                if not should_keep_solved:
                    values["status"] = changes["status"]
                    values["completion_source"] = completion_source if changes["status"] == "solved" else None
                    values["solved_at"] = (values["solved_at"] or timestamp()) if changes["status"] == "solved" else None
            values["updated_at"] = timestamp()
            self._write_progress(connection, task_id, values)
            return values

    def migrate_legacy(self, solved_ids, drafts, known_ids):
        migrated = 0
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            for task_id in (set(solved_ids) | set(drafts)) & known_ids:
                row = connection.execute("SELECT * FROM progress WHERE task_id = ?", (task_id,)).fetchone()
                values = {**empty_progress(), **(dict(row) if row else {})}
                values.pop("task_id", None)
                has_only_visit = values["status"] == "todo" and values["code"] is None and not values["notes"] and not values["draft_updated_at"]
                if (not row or has_only_visit) and task_id in solved_ids:
                    values.update(status="solved", completion_source="legacy", solved_at=timestamp())
                if values["code"] is None and task_id in drafts:
                    values.update(code=drafts[task_id], draft_updated_at=timestamp())
                values["updated_at"] = timestamp()
                self._write_progress(connection, task_id, values)
                migrated += 1
        return migrated

    def export_backup(self):
        with self.connection() as connection:
            next_number = int(connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()[0])
            images = export_images(connection)
        return {"version": 1, "exported_at": timestamp(), "next_problem_number": next_number, 'images': images, **self.snapshot()}

    def save_image(self, content):
        with self.connection() as connection:
            return save_image(connection, content)

    def get_image(self, image_id):
        with self.connection() as connection:
            return connection.execute('SELECT content_type, content FROM images WHERE id = ?', (image_id,)).fetchone()

    def compact_markdown(self, markdown):
        with self.connection() as connection:
            return compact_images(connection, markdown)

    def _import_problem_number(self, connection, task, builtin_count):
        existing = connection.execute("SELECT problem_number FROM custom_tasks WHERE id = ?", (task["id"],)).fetchone()
        if existing and existing["problem_number"] is not None:
            return existing["problem_number"]
        next_number = int(connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()[0])
        requested_number = task.get("problem_number")
        is_available = requested_number and requested_number > builtin_count and not connection.execute(
            "SELECT 1 FROM custom_tasks WHERE problem_number = ?", (requested_number,)).fetchone()
        problem_number = requested_number if is_available else next_number
        connection.execute("UPDATE metadata SET value = ? WHERE key = 'next_problem_number'",
                           (str(max(next_number, problem_number + 1)),))
        return problem_number

    def import_backup(self, backup, builtin_ids):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            import_images(connection, backup.get('images', []))
            existing_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
            imported_ids = {task["id"] for task in backup["custom_tasks"]}
            known_ids = builtin_ids | existing_ids | imported_ids
            for task_id, titles in backup.get("task_titles", {}).items():
                if task_id not in known_ids:
                    raise ValueError("备份中存在未知题目的记录")
                connection.execute("INSERT OR REPLACE INTO task_titles VALUES (?, ?, ?)",
                                   (task_id, titles["title_zh"], titles["title_en"]))
            category_map = {}
            for category in backup["categories"]:
                matching = connection.execute("SELECT id FROM categories WHERE name = ? COLLATE NOCASE", (category["name"],)).fetchone()
                category_id = matching[0] if matching else category["id"]
                category_map[category["id"]] = category_id
                created_at = category.get("created_at")
                name_zh, name_en = (category.get(field) for field in CATEGORY_LABEL_FIELDS)
                if matching:
                    connection.execute("""UPDATE categories SET created_at = COALESCE(created_at, ?),
                        name_zh = COALESCE(NULLIF(?, ''), name_zh), name_en = COALESCE(NULLIF(?, ''), name_en) WHERE id = ?""",
                        (created_at, name_zh, name_en, category_id))
                    continue
                connection.execute("""INSERT INTO categories (id, name, position, created_at, name_zh, name_en)
                    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                    position = excluded.position, created_at = COALESCE(categories.created_at, excluded.created_at),
                    name_zh = excluded.name_zh, name_en = excluded.name_en""",
                    (category_id, category["name"], category["position"], created_at, name_zh or "", name_en or ""))
            for task in backup["custom_tasks"]:
                task = {**task, 'description': compact_images(connection, task['description'])}
                solution = task.get("solution")
                if solution is not None:
                    solution = compact_images(connection, solution)
                if task["id"] in builtin_ids:
                    raise ValueError("备份中的自建问题 ID 与内置题目冲突")
                problem_number = self._import_problem_number(connection, task, len(builtin_ids))
                connection.execute("""INSERT INTO custom_tasks
                    (id, title, description, solution, difficulty, initial_code, source_url, created_at, updated_at, test_cases_json, tests_revision, problem_number)
                    VALUES (:id, :title, :description, COALESCE(:solution, ''), :difficulty, :initial_code, :source_url, :created_at, :updated_at, :test_cases_json, :tests_revision, :problem_number)
                    ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
                    solution = COALESCE(:solution, custom_tasks.solution),
                    difficulty = excluded.difficulty, initial_code = excluded.initial_code,
                    source_url = excluded.source_url, updated_at = excluded.updated_at,
                    test_cases_json = excluded.test_cases_json,
                    tests_revision = MAX(custom_tasks.tests_revision, excluded.tests_revision) + 1""",
                    {**task, "solution": solution, "test_cases_json": json.dumps(task.get("test_cases", []), ensure_ascii=False),
                     "tests_revision": task.get("tests_revision", 0), "problem_number": problem_number})
            assignments = {}
            for assignment in backup["task_categories"]:
                task_id, category_id = assignment["task_id"], assignment["category_id"]
                if task_id not in known_ids or category_id not in category_map:
                    raise ValueError("备份中存在无效的题目或分类关联")
                assignments.setdefault(task_id, []).append(category_map[category_id])
            for task_id in set(backup["task_ids"]) | imported_ids | set(backup["progress"]) | set(assignments):
                if task_id not in known_ids:
                    raise ValueError("备份中存在未知题目的记录")
                self._assign_categories(connection, task_id, assignments.get(task_id, []))
            for task_id, progress in backup["progress"].items():
                self._write_progress(connection, task_id, progress)
            next_number = int(connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()[0])
            connection.execute("UPDATE metadata SET value = ? WHERE key = 'next_problem_number'",
                               (str(max(next_number, backup.get("next_problem_number") or next_number)),))
        return {"tasks": len(imported_ids), "categories": len(category_map), "progress": len(backup["progress"])}
