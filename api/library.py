"""Persistent personal library, kept separate from the built-in judge definitions."""

from __future__ import annotations

import json
import re
import sqlite3
from difflib import SequenceMatcher
from hashlib import sha256
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, uuid4, uuid5

from api.images import compact_images, export_images, import_images, save_image
from api.document_organization import migrate_document_organization
from api.content_migration import upgrade_study_content
from api.problem_content import (
    EXAMPLE_MARKER,
    IMAGE_MARKER,
    ProblemExample,
    ProblemImage,
    ProblemIntuition,
    append_examples,
    append_images,
    append_intuition,
    append_published_content,
    apply_text_edit,
    extract_examples,
    extract_intuition,
    inspect_problem_quality,
    remove_content_section,
    strip_intuition,
    summarize_pack_quality,
)
from api.learning_review import write_review
from api.problem_annotations import (
    MAX_PROBLEM_DRAWINGS_BYTES,
    initialize_problem_annotations,
    sanitize_problem_drawings_pages,
)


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


def decode_study_plan(row):
    return {"id": row["id"], "title": row["title"], "description": row["description"],
            "title_en": row["title_en"], "description_en": row["description_en"],
            "category": row["category"], "items": json.loads(row["items_json"])}


def decode_project(row):
    keys = set(row.keys())
    return {
        "id": row["id"],
        "slug": row["slug"],
        "title": row["title"],
        "title_en": (row["title_en"] if "title_en" in keys else None) or "",
        "description": row["description"],
        "description_en": (row["description_en"] if "description_en" in keys else None) or "",
        "study_plan_id": row["study_plan_id"],
        "env_mode": row["env_mode"] or "reuse",
        "code_source": row["code_source"] or "draft_or_solution",
        "data_mode": (row["data_mode"] if "data_mode" in keys else None) or "synthetic",
        "data_dir": (row["data_dir"] if "data_dir" in keys else None) or "",
        "data_clips": json.loads((row["data_clips_json"] if "data_clips_json" in keys else None) or "[]"),
        "local_python": (row["local_python"] if "local_python" in keys else None) or "",
        "external_source_dir": (row["external_source_dir"] if "external_source_dir" in keys else None) or "",
        "external_files": json.loads((row["external_files_json"] if "external_files_json" in keys else None) or "[]"),
        "category_id": (row["category_id"] if "category_id" in keys else None) or None,
        "modules": json.loads(row["modules_json"] or "[]"),
        "files": json.loads(row["files_json"] or "[]"),
        "commands": json.loads(row["commands_json"] or "{}"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def imported_task_id(key):
    return "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + key).hex


def imported_plan_id(key):
    return "plan_" + uuid5(NAMESPACE_URL, "urn:torchcode:study-plan:" + key).hex


class LibraryStore:
    def __init__(self, path):
        self.path = Path(path)
        self.write_generation = 0

    def cache_token(self):
        try:
            db_stat = self.path.stat()
        except FileNotFoundError:
            db_stat = None
        try:
            wal_stat = Path(str(self.path) + "-wal").stat()
        except FileNotFoundError:
            wal_stat = None
        return (
            str(self.path),
            self.write_generation,
            db_stat.st_mtime_ns if db_stat else 0,
            db_stat.st_size if db_stat else 0,
            wal_stat.st_mtime_ns if wal_stat else 0,
            wal_stat.st_size if wal_stat else 0,
        )

    @contextmanager
    def connection(self):
        connection = sqlite3.connect(self.path, timeout=20)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 10000")
        connection.execute("PRAGMA synchronous = NORMAL")
        try:
            with connection:
                yield connection
            if connection.total_changes > 0:
                self.write_generation += 1
        finally:
            connection.close()

    def initialize(self, builtin_ids):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            initialize_problem_annotations(connection)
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
                    name_zh TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '',
                    parent_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
                    kind TEXT NOT NULL DEFAULT 'domain'
                );
                CREATE TABLE IF NOT EXISTS task_categories (
                    task_id TEXT NOT NULL, category_id TEXT NOT NULL
                    REFERENCES categories(id) ON DELETE CASCADE,
                    PRIMARY KEY (task_id, category_id)
                );
                CREATE INDEX IF NOT EXISTS task_categories_by_category ON task_categories(category_id, task_id);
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
                CREATE TABLE IF NOT EXISTS study_plans (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, items_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    study_plan_id TEXT,
                    env_mode TEXT NOT NULL DEFAULT 'reuse',
                    code_source TEXT NOT NULL DEFAULT 'draft_or_solution',
                    data_mode TEXT NOT NULL DEFAULT 'synthetic',
                    data_dir TEXT NOT NULL DEFAULT '',
                    data_clips_json TEXT NOT NULL DEFAULT '[]',
                    local_python TEXT NOT NULL DEFAULT '',
                    modules_json TEXT NOT NULL DEFAULT '[]',
                    files_json TEXT NOT NULL DEFAULT '[]',
                    commands_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS model_usage (
                    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, workflow TEXT NOT NULL, issue_date TEXT NOT NULL,
                    source_id TEXT NOT NULL, stage TEXT NOT NULL, model TEXT NOT NULL,
                    input_bytes INTEGER NOT NULL, max_output_tokens INTEGER, reserved_tokens INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending', error_type TEXT NOT NULL DEFAULT '', validation TEXT NOT NULL DEFAULT 'unmeasured',
                    latency_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_hit_tokens INTEGER,
                    cache_miss_tokens INTEGER, reasoning_tokens INTEGER, total_tokens INTEGER
                );
                CREATE INDEX IF NOT EXISTS model_usage_by_issue ON model_usage(workflow,issue_date,source_id,stage);
                CREATE TABLE IF NOT EXISTS learning_reviews (
                    task_id TEXT PRIMARY KEY, rating TEXT NOT NULL, stage INTEGER NOT NULL,
                    reviewed_at TEXT NOT NULL, due_at TEXT NOT NULL, reflection TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS learning_events (
                    id TEXT PRIMARY KEY,
                    event_type TEXT NOT NULL,
                    task_id TEXT NOT NULL,
                    error_kind TEXT NOT NULL DEFAULT '',
                    duration_ms INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS learning_events_by_time ON learning_events(created_at DESC);
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, format TEXT NOT NULL, size INTEGER NOT NULL,
                    content BLOB NOT NULL, preview BLOB, preview_error TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL, last_opened_at TEXT, page INTEGER NOT NULL DEFAULT 1,
                    zoom INTEGER NOT NULL DEFAULT 100, scroll_top INTEGER NOT NULL DEFAULT 0
                );
            """)
            connection.execute("BEGIN IMMEDIATE")
            usage_columns = {row["name"] for row in connection.execute("PRAGMA table_info(model_usage)")}
            for field in ("thinking_mode", "reasoning_effort"):
                if field not in usage_columns:
                    connection.execute(f"ALTER TABLE model_usage ADD COLUMN {field} TEXT")
            document_columns = {row["name"] for row in connection.execute("PRAGMA table_info(documents)")}
            if "scroll_top" not in document_columns:
                connection.execute("ALTER TABLE documents ADD COLUMN scroll_top INTEGER NOT NULL DEFAULT 0")
            if "annotations_json" not in document_columns:
                connection.execute("ALTER TABLE documents ADD COLUMN annotations_json TEXT NOT NULL DEFAULT '{}'")
            migrate_document_organization(connection)
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(custom_tasks)")}
            for field in ("title_en", "description_en", "solution_en"):
                if field not in columns:
                    connection.execute(f"ALTER TABLE custom_tasks ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
            plan_columns = {row["name"] for row in connection.execute("PRAGMA table_info(study_plans)")}
            for field in ("title_en", "description_en"):
                if field not in plan_columns:
                    connection.execute(f"ALTER TABLE study_plans ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
            if "category" not in plan_columns:
                connection.execute("ALTER TABLE study_plans ADD COLUMN category TEXT NOT NULL DEFAULT 'personal'")
                connection.execute("UPDATE study_plans SET category = 'course' WHERE id = ?", (imported_plan_id("torchcode-from-zero"),))
            if "test_cases_json" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN test_cases_json TEXT NOT NULL DEFAULT '[]'")
            if "tests_revision" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN tests_revision INTEGER NOT NULL DEFAULT 0")
            if "problem_number" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN problem_number INTEGER")
            if "solution" not in columns:
                connection.execute("ALTER TABLE custom_tasks ADD COLUMN solution TEXT NOT NULL DEFAULT ''")
            connection.execute("""
                CREATE TABLE IF NOT EXISTS project_categories (
                    id TEXT PRIMARY KEY,
                    name_zh TEXT NOT NULL COLLATE NOCASE,
                    name_en TEXT NOT NULL COLLATE NOCASE,
                    parent_id TEXT REFERENCES project_categories(id) ON DELETE SET NULL,
                    created_at TEXT NOT NULL
                )
            """)
            project_columns = {row["name"] for row in connection.execute("PRAGMA table_info(projects)")}
            if "data_mode" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN data_mode TEXT NOT NULL DEFAULT 'synthetic'")
            if "data_dir" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN data_dir TEXT NOT NULL DEFAULT ''")
            if "data_clips_json" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN data_clips_json TEXT NOT NULL DEFAULT '[]'")
            if "local_python" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN local_python TEXT NOT NULL DEFAULT ''")
            if "external_source_dir" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN external_source_dir TEXT NOT NULL DEFAULT ''")
            if "external_files_json" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN external_files_json TEXT NOT NULL DEFAULT '[]'")
            if "category_id" not in project_columns:
                connection.execute("ALTER TABLE projects ADD COLUMN category_id TEXT REFERENCES project_categories(id) ON DELETE SET NULL")
            for field in ("title_en", "description_en"):
                if field not in project_columns:
                    connection.execute(f"ALTER TABLE projects ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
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
            if "parent_id" not in category_columns:
                connection.execute("ALTER TABLE categories ADD COLUMN parent_id TEXT")
            if "kind" not in category_columns:
                connection.execute("ALTER TABLE categories ADD COLUMN kind TEXT NOT NULL DEFAULT 'domain'")
                connection.execute(
                    "UPDATE categories SET kind = 'track' WHERE name IN ('每日见闻', '技术回顾') OR name_zh IN ('每日见闻', '技术回顾')"
                )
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
            upgrade_study_content(connection, imported_task_id)
            for retired_tbl in (
                "daily_issues",
                "daily_lesson_drafts",
                "daily_editorial_jobs",
                "daily_generation_queue",
                "daily_stage_drafts",
                "daily_publication_jobs",
                "daily_publication_attempts",
            ):
                connection.execute(f"DROP TABLE IF EXISTS {retired_tbl}")
            connection.execute("DELETE FROM study_plans WHERE category = 'daily'")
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
                "learning_reviews": [dict(row) for row in connection.execute("SELECT * FROM learning_reviews ORDER BY task_id")],
                "custom_tasks": [decode_task(row) for row in connection.execute("SELECT * FROM custom_tasks ORDER BY created_at DESC")],
                "categories": [dict(row) for row in connection.execute("SELECT * FROM categories ORDER BY position, name")],
                "task_categories": [dict(row) for row in connection.execute("SELECT * FROM task_categories ORDER BY task_id, category_id")],
                "task_titles": {row["task_id"]: dict(row) for row in connection.execute("SELECT * FROM task_titles")},
                "study_plans": [decode_study_plan(row) for row in connection.execute("SELECT * FROM study_plans ORDER BY rowid DESC")],
                "progress": {row["task_id"]: {key: row[key] for key in row.keys() if key != "task_id"}
                             for row in connection.execute("SELECT * FROM progress")},
            }

    def list_snapshot(self, view="search"):
        task_fields = "id, problem_number, title, title_en, difficulty, source_url, created_at, updated_at"
        progress_fields = "task_id, status, completion_source, solved_at, draft_updated_at, updated_at, last_opened_at"
        if view == "search":
            task_fields += ", description, description_en"
            progress_fields += ", notes"
        with self.connection() as connection:
            connection.execute("BEGIN")
            return {
                "learning_reviews": [dict(row) for row in connection.execute("SELECT task_id, rating, stage, reviewed_at, due_at FROM learning_reviews ORDER BY task_id")],
                "database_id": connection.execute("SELECT value FROM metadata WHERE key = 'database_id'").fetchone()[0],
                "custom_tasks": [dict(row) for row in connection.execute("SELECT " + task_fields + " FROM custom_tasks ORDER BY created_at DESC")],
                "categories": [dict(row) for row in connection.execute("SELECT * FROM categories ORDER BY position, name")],
                "task_categories": [dict(row) for row in connection.execute("SELECT * FROM task_categories ORDER BY task_id, category_id")],
                "task_titles": {row["task_id"]: dict(row) for row in connection.execute("SELECT * FROM task_titles")},
                "study_plans": [decode_study_plan(row) for row in connection.execute("SELECT * FROM study_plans ORDER BY rowid DESC")],
                "progress": {row["task_id"]: {key: row[key] for key in row.keys() if key != "task_id"}
                             for row in connection.execute("SELECT " + progress_fields + " FROM progress")},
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
                "learning_reviews": [dict(row) for row in connection.execute("SELECT * FROM learning_reviews WHERE task_id=?", (task_id,))],
                "task_titles": {task_id: dict(titles)} if titles else {},
                "task_categories": [dict(row) for row in connection.execute(
                    "SELECT * FROM task_categories WHERE task_id = ? ORDER BY category_id", (task_id,))],
                "progress": {task_id: {key: progress[key] for key in progress.keys() if key != "task_id"}}
                if progress else {},
            }

    def has_task(self, task_id):
        with self.connection() as connection:
            return connection.execute("SELECT 1 FROM custom_tasks WHERE id = ?", (task_id,)).fetchone() is not None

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
            (id, title, description, solution, difficulty, initial_code, source_url, created_at, updated_at, problem_number, test_cases_json,
             title_en, description_en, solution_en)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (task_id, values["title"], description, solution, values["difficulty"], values["initial_code"], values["source_url"],
             now, now, problem_number, json.dumps(values.get("test_cases", []), ensure_ascii=False),
             values.get("title_en", ""), compact_images(connection, values.get("description_en", "")),
             compact_images(connection, values.get("solution_en", ""))))
        self._assign_categories(connection, task_id, values["category_ids"])
        return problem_number

    def import_problem_pack(self, pack, apply, *, replace=False, replace_keys=None, replace_targets=None, transaction=None):
        return self.import_problems(
            pack["problems"],
            apply,
            pack.get("study_plan"),
            replace=replace,
            replace_keys=replace_keys,
            replace_targets=replace_targets,
            transaction=transaction,
        )

    def apply_problem_patches(self, patch_pack, apply, *, replace_targets=None):
        """Apply targeted partial updates to existing custom tasks without rewriting untouched fields."""
        target_map = dict(replace_targets or {})
        field_labels = {
            "title": "标题",
            "title_en": "英文标题",
            "difficulty": "难度",
            "description": "题干",
            "description_en": "英文题干",
            "initial_code": "初始代码",
            "solution": "题解",
            "solution_en": "英文题解",
            "source_url": "来源链接",
            "categories": "分类",
            "examples": "微样例",
            "intuition": "轻松学直觉卡片",
            "test_cases": "测试用例",
        }
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
            categories = {}
            stored_cats = connection.execute("SELECT id, name, name_zh, name_en FROM categories ORDER BY position, id").fetchall()
            for row in stored_cats:
                categories[row["name"].casefold()] = row["id"]
            for row in stored_cats:
                for name in (row["name_zh"], row["name_en"]):
                    if name.strip():
                        categories.setdefault(name.casefold(), row["id"])

            existing_by_id = {}
            existing_by_num = {}
            existing_by_title = {}
            existing_rows = []
            for raw_row in connection.execute("SELECT * FROM custom_tasks"):
                row = dict(raw_row)
                row["_norm_title"] = self._normalize_match_title(row["title"])
                row["_symbols"] = self._extract_code_symbols(row.get("initial_code", ""))
                existing_rows.append(row)
                existing_by_id[row["id"]] = row
                if row.get("problem_number") is not None:
                    existing_by_num[int(row["problem_number"])] = row
                for label in (row["title"], row.get("title_en") or ""):
                    normalized = (label or "").strip().casefold()
                    if normalized:
                        existing_by_title.setdefault(normalized, row)

            new_categories = {}
            results = []
            for idx, entry in enumerate(patch_pack.get("patches") or [], start=1):
                patch_key = (entry.get("key") or f"patch-{idx}").strip()
                raw_target = target_map.get(patch_key)
                if raw_target == "__skip__":
                    results.append({
                        "key": patch_key,
                        "id": entry.get("target_id") or patch_key,
                        "title": entry.get("title") or patch_key,
                        "problem_number": entry.get("problem_number"),
                        "status": "skipped",
                        "match_reason": None,
                        "categories": [],
                        "test_count": 0,
                        "has_solution": False,
                        "changed_fields": [],
                        "unchanged_fields": [],
                        "edit_previews": [],
                    })
                    continue

                existing = None
                match_reason = None
                if raw_target and raw_target in existing_by_id:
                    existing = existing_by_id[raw_target]
                    match_reason = "target"
                elif entry.get("target_id") and entry["target_id"] in existing_by_id:
                    existing = existing_by_id[entry["target_id"]]
                    match_reason = "target"
                elif entry.get("problem_number") is not None and int(entry["problem_number"]) in existing_by_num:
                    existing = existing_by_num[int(entry["problem_number"])]
                    match_reason = "number"
                elif entry.get("key") and imported_task_id(entry["key"]) in existing_by_id:
                    existing = existing_by_id[imported_task_id(entry["key"])]
                    match_reason = "key"
                elif entry.get("title"):
                    matched_row, reason = self._find_suggested_match({"title": entry["title"], "title_en": entry["title"], "initial_code": ""}, existing_rows, existing_by_title)
                    if matched_row is not None:
                        existing = matched_row
                        match_reason = reason

                if existing is None:
                    if apply:
                        raise ValueError(f"未找到局部修改对应的已有自建题目（{entry.get('title') or entry.get('target_id') or patch_key}），请在预览下拉中选择目标题目。")
                    results.append({
                        "key": patch_key,
                        "id": entry.get("target_id") or patch_key,
                        "title": entry.get("title") or patch_key,
                        "problem_number": entry.get("problem_number"),
                        "status": "skipped",
                        "match_reason": None,
                        "categories": [],
                        "test_count": 0,
                        "has_solution": False,
                        "changed_fields": [],
                        "unchanged_fields": [],
                        "edit_previews": [],
                    })
                    continue

                task_id = existing["id"]
                next_fields = {
                    "title": existing["title"],
                    "title_en": existing.get("title_en") or "",
                    "difficulty": existing.get("difficulty") or "",
                    "description": existing.get("description") or "",
                    "description_en": existing.get("description_en") or "",
                    "initial_code": existing.get("initial_code") or "",
                    "solution": existing.get("solution") or "",
                    "solution_en": existing.get("solution_en") or "",
                    "source_url": existing.get("source_url") or "",
                }
                existing_tests = json.loads(existing.get("test_cases_json") or "[]")
                next_tests = [dict(tc) for tc in existing_tests]
                changed_labels = []
                touched_keys = set()
                edit_previews = []

                set_payload = entry.get("set") or {}
                for field_name in ("title", "title_en", "difficulty", "description", "description_en", "initial_code", "solution", "solution_en", "source_url"):
                    if field_name in set_payload and set_payload[field_name] is not None:
                        val = set_payload[field_name]
                        if field_name in ("solution", "solution_en"):
                            existing_intuition = extract_intuition(next_fields[field_name])
                            if existing_intuition and "<!-- torchcode:intuition" not in val:
                                val = append_intuition(val, ProblemIntuition.model_validate(existing_intuition))
                        next_fields[field_name] = val
                        touched_keys.add(field_name)
                        changed_labels.append(f"{field_labels[field_name]} (整段更新)")

                if "examples" in set_payload and set_payload["examples"] is not None:
                    ex_models = [ProblemExample.model_validate(ex) for ex in set_payload["examples"]]
                    next_fields["description"] = append_examples(next_fields["description"], ex_models, language="zh")
                    if next_fields["description_en"]:
                        next_fields["description_en"] = append_examples(next_fields["description_en"], ex_models, language="en")
                    touched_keys.add("examples")
                    changed_labels.append(f"微样例 ({len(ex_models)} 组)")

                if "intuition" in set_payload and set_payload["intuition"] is not None:
                    int_model = ProblemIntuition.model_validate(set_payload["intuition"])
                    next_fields["solution"] = append_intuition(next_fields["solution"], int_model)
                    if next_fields["solution_en"]:
                        next_fields["solution_en"] = append_intuition(next_fields["solution_en"], int_model)
                    touched_keys.add("intuition")
                    changed_labels.append(f"轻松学直觉卡片 ({len(int_model.checkpoints)} 项)")

                edit_counts: dict[str, int] = {}
                for edit in entry.get("edits") or []:
                    fname = edit["field"]
                    updated_text, count = apply_text_edit(
                        next_fields[fname],
                        edit["find"],
                        edit.get("replace", ""),
                        replace_all=bool(edit.get("replace_all", False)),
                    )
                    next_fields[fname] = updated_text
                    touched_keys.add(fname)
                    edit_counts[fname] = edit_counts.get(fname, 0) + count
                    edit_previews.append({
                        "field": fname,
                        "field_label": field_labels.get(fname, fname),
                        "find": edit["find"][:280],
                        "replace": (edit.get("replace") or "")[:280],
                        "count": count,
                    })
                for fname, count in edit_counts.items():
                    changed_labels.append(f"{field_labels.get(fname, fname)} ({count} 处局部替换)")

                tests_changed = False
                if "test_cases" in set_payload and set_payload["test_cases"] is not None:
                    next_tests = [dict(tc) for tc in set_payload["test_cases"]]
                    tests_changed = True
                    touched_keys.add("test_cases")
                    changed_labels.append(f"测试用例 (替换为 {len(next_tests)} 条)")

                remove_ids = set(entry.get("remove_test_case_ids") or [])
                if remove_ids:
                    before_len = len(next_tests)
                    next_tests = [tc for tc in next_tests if tc.get("id") not in remove_ids]
                    removed_n = before_len - len(next_tests)
                    if removed_n:
                        tests_changed = True
                        touched_keys.add("test_cases")
                        changed_labels.append(f"测试用例 (-{removed_n})")

                add_cases = entry.get("add_test_cases") or []
                if add_cases:
                    by_id = {tc.get("id"): i for i, tc in enumerate(next_tests) if tc.get("id")}
                    added_n = 0
                    updated_n = 0
                    for tc in add_cases:
                        tc_dict = {
                            "id": tc["id"],
                            "name": tc["name"],
                            "code": tc["code"],
                            "enabled": bool(tc.get("enabled", True)),
                        }
                        if tc_dict["id"] in by_id:
                            next_tests[by_id[tc_dict["id"]]] = tc_dict
                            updated_n += 1
                        else:
                            by_id[tc_dict["id"]] = len(next_tests)
                            next_tests.append(tc_dict)
                            added_n += 1
                    tests_changed = True
                    touched_keys.add("test_cases")
                    parts = []
                    if added_n:
                        parts.append(f"+{added_n}")
                    if updated_n:
                        parts.append(f"更新 {updated_n}")
                    changed_labels.append(f"测试用例 ({' / '.join(parts)})")

                next_category_names = None
                if "categories" in set_payload and set_payload["categories"] is not None:
                    next_category_names = list(set_payload["categories"])
                    touched_keys.add("categories")
                    changed_labels.append("分类")

                core_field_checks = [
                    ("description", "题干"),
                    ("initial_code", "初始代码"),
                    ("solution", "题解"),
                    ("test_cases", "测试用例"),
                    ("categories", "分类"),
                ]
                unchanged_labels = [label for key_name, label in core_field_checks if key_name not in touched_keys]

                if apply:
                    now = timestamp()
                    desc_zh = compact_images(connection, next_fields["description"])
                    desc_en = compact_images(connection, next_fields["description_en"])
                    sol_zh = compact_images(connection, next_fields["solution"])
                    sol_en = compact_images(connection, next_fields["solution_en"])
                    if next_fields["title"] != existing["title"]:
                        connection.execute("DELETE FROM task_titles WHERE task_id = ?", (task_id,))
                    tests_json = json.dumps(next_tests, ensure_ascii=False)
                    connection.execute(
                        """UPDATE custom_tasks SET
                            title = ?, title_en = ?, difficulty = ?,
                            description = ?, description_en = ?,
                            initial_code = ?, solution = ?, solution_en = ?,
                            source_url = ?, test_cases_json = ?,
                            tests_revision = tests_revision + ?, updated_at = ?
                           WHERE id = ?""",
                        (
                            next_fields["title"], next_fields["title_en"], next_fields["difficulty"],
                            desc_zh, desc_en, next_fields["initial_code"], sol_zh, sol_en,
                            next_fields["source_url"], tests_json, 1 if tests_changed else 0, now, task_id,
                        ),
                    )
                    if next_category_names is not None:
                        category_ids = self._resolve_import_categories(connection, next_category_names, categories, new_categories, True)
                        self._assign_categories(connection, task_id, category_ids)
                elif next_category_names is not None:
                    self._resolve_import_categories(connection, next_category_names, categories, new_categories, False)

                results.append({
                    "key": patch_key,
                    "id": task_id,
                    "title": next_fields["title"],
                    "problem_number": existing.get("problem_number"),
                    "status": "replaced" if apply else "replace",
                    "match_reason": match_reason,
                    "categories": next_category_names or [],
                    "test_count": len(next_tests),
                    "has_solution": bool(next_fields["solution"].strip()),
                    "changed_fields": changed_labels,
                    "unchanged_fields": unchanged_labels,
                    "edit_previews": edit_previews,
                })

            replaced = sum(item["status"] == "replaced" for item in results)
            to_replace = sum(item["status"] == "replace" for item in results)
            skipped = sum(item["status"] == "skipped" for item in results)
            return {
                "mode": "patch",
                "applied": apply,
                "added": 0,
                "ready": 0,
                "replaced": replaced,
                "to_replace": to_replace,
                "skipped": skipped,
                "new_categories": list(new_categories.values()),
                "problems": results,
                "quality_summary": None,
            }

    def upgrade_daily_exercises(self, connection, problems):
        for problem in problems:
            if not problem.get("initial_code") or not problem.get("test_cases"):
                continue
            task_id = imported_task_id(problem["key"])
            existing = connection.execute("SELECT description, description_en FROM custom_tasks WHERE id = ?", (task_id,)).fetchone()
            if existing:
                images = [ProblemImage.model_validate(image) for image in problem.get("images", [])]
                descriptions = [append_images(append_published_content(existing[field], problem.get(field, "")), images, language=language)
                                for field, language in (("description", "zh"), ("description_en", "en"))]
                if tuple(existing) != tuple(descriptions):
                    connection.execute("UPDATE custom_tasks SET description = ?, description_en = ? WHERE id = ?", (*descriptions, task_id))
            connection.execute("""UPDATE custom_tasks SET description = ?, description_en = ?, solution = ?,
                solution_en = ?, initial_code = ?, test_cases_json = ?, tests_revision = tests_revision + 1,
                updated_at = ? WHERE id = ? AND initial_code = '' AND test_cases_json = '[]'""",
                (problem["description"], problem["description_en"], problem["solution"], problem["solution_en"],
                 problem["initial_code"], json.dumps(problem["test_cases"], ensure_ascii=False), timestamp(), task_id))

    def sync_daily_content(self, shared_store):
        with self.connection() as connection:
            identifiers = [row[0] for row in connection.execute("SELECT id FROM custom_tasks")]
            with shared_store.connection() as shared:
                for offset in range(0, len(identifiers), 400):
                    batch = identifiers[offset:offset + 400]
                    placeholders = ",".join("?" for _ in batch)
                    rows = shared.execute("SELECT id, description, description_en FROM custom_tasks WHERE id IN (" + placeholders + ") "
                        "AND id IN (SELECT json_extract(article.value, '$.task_id') FROM daily_issues, json_each(articles_json) AS article)", batch)
                    for published in rows:
                        existing = connection.execute("SELECT description, description_en FROM custom_tasks WHERE id = ?", (published["id"],)).fetchone()
                        descriptions = [append_published_content(existing[field], published[field]) for field in ("description", "description_en")]
                        if tuple(existing) != tuple(descriptions):
                            connection.execute("UPDATE custom_tasks SET description = ?, description_en = ? WHERE id = ?", (*descriptions, published["id"]))

    @staticmethod
    def _normalize_match_title(value: str) -> str:
        cleaned = re.sub(r"[怎样如何？?：:、，,。·「」『』（）()\s]+", "", (value or "").strip().casefold())
        return cleaned.replace("的", "")

    @staticmethod
    def _extract_code_symbols(code: str) -> set[str]:
        generic = {"solve", "forward", "__init__", "main", "helper"}
        names = set(re.findall(r"(?m)^(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)", code or ""))
        return {name for name in names if name not in generic and not name.startswith("_")}

    @classmethod
    def _find_suggested_match(cls, problem, existing_rows, existing_by_title):
        for candidate_title in (problem["title"], problem.get("title_en", "")):
            normalized = (candidate_title or "").strip().casefold()
            if normalized and normalized in existing_by_title:
                return existing_by_title[normalized], "title"
        incoming_symbols = cls._extract_code_symbols(problem.get("initial_code", ""))
        if incoming_symbols:
            for row in existing_rows:
                if incoming_symbols & row["_symbols"]:
                    return row, "signature"
        incoming_norm = cls._normalize_match_title(problem["title"])
        if len(incoming_norm) < 4:
            return None, None
        incoming_bigrams = {incoming_norm[i:i + 2] for i in range(len(incoming_norm) - 1)}
        best_row = None
        best_score = 0.0
        for row in existing_rows:
            candidate_norm = row["_norm_title"]
            if len(candidate_norm) < 4:
                continue
            seq_ratio = SequenceMatcher(None, incoming_norm, candidate_norm).ratio()
            cand_bigrams = {candidate_norm[i:i + 2] for i in range(len(candidate_norm) - 1)}
            overlap = len(incoming_bigrams & cand_bigrams) / max(1, min(len(incoming_bigrams), len(cand_bigrams)))
            score = max(seq_ratio, overlap)
            if score > best_score:
                best_score = score
                best_row = row
        if best_row is not None and best_score >= 0.55:
            return best_row, "similar"
        return None, None

    def import_problems(self, problems, apply, study_plan=None, *, replace=False, replace_keys=None, replace_targets=None, transaction=None):
        replace_key_set = set(replace_keys or ())
        target_map = dict(replace_targets or {})
        with (self.connection() if transaction is None else nullcontext(transaction)) as connection:
            if transaction is None:
                connection.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
            categories = {}
            stored = connection.execute("SELECT id, name, name_zh, name_en FROM categories ORDER BY position, id").fetchall()
            for row in stored:
                categories[row["name"].casefold()] = row["id"]
            for row in stored:
                for name in (row["name_zh"], row["name_en"]):
                    if name.strip():
                        categories.setdefault(name.casefold(), row["id"])
            existing_by_id = {}
            existing_by_title = {}
            existing_rows = []
            for raw_row in connection.execute("SELECT id, title, title_en, problem_number, solution, initial_code FROM custom_tasks"):
                row = dict(raw_row)
                row["_norm_title"] = self._normalize_match_title(row["title"])
                row["_symbols"] = self._extract_code_symbols(row.get("initial_code", ""))
                existing_rows.append(row)
                existing_by_id[row["id"]] = row
                for label in (row["title"], row["title_en"]):
                    normalized = (label or "").strip().casefold()
                    if normalized:
                        existing_by_title.setdefault(normalized, row)
            new_categories = {}
            results = []
            for problem in problems:
                default_task_id = imported_task_id(problem["key"])
                raw_target = target_map.get(problem["key"])
                skip_target_replace = raw_target == "__skip__"
                explicit_target_id = problem.get("target_id") if skip_target_replace else (raw_target or problem.get("target_id"))
                match_reason = None
                existing = None
                suggested_replace = None
                if explicit_target_id and explicit_target_id in existing_by_id:
                    existing = existing_by_id[explicit_target_id]
                    match_reason = "target"
                elif default_task_id in existing_by_id:
                    existing = existing_by_id[default_task_id]
                    match_reason = "key"
                else:
                    matched_row, reason = self._find_suggested_match(problem, existing_rows, existing_by_title)
                    if matched_row is not None:
                        suggested_replace = {
                            "id": matched_row["id"],
                            "title": matched_row["title"],
                            "problem_number": matched_row["problem_number"],
                            "reason": reason,
                        }
                task_id = existing["id"] if existing else default_task_id
                should_replace = bool(existing) and not skip_target_replace and (
                    replace or problem["key"] in replace_key_set or match_reason == "target"
                )
                item = {
                    "key": problem["key"],
                    "id": task_id,
                    "title": problem["title"] if (not existing or should_replace) else existing["title"],
                    "status": "skipped" if existing else "ready",
                    "match_reason": match_reason,
                    **({"suggested_replace": suggested_replace} if suggested_replace else {}),
                    "problem_number": existing["problem_number"] if existing else None,
                    "categories": problem["categories"],
                    "test_count": len(problem["test_cases"]),
                    "has_solution": bool((problem.get("solution", "") if (not existing or should_replace) else existing["solution"]).strip()),
                    "quality": inspect_problem_quality(problem),
                }
                if not existing:
                    item.update(self._prepare_import_problem(connection, problem, task_id, categories, new_categories, apply))
                elif should_replace:
                    item.update(self._replace_import_problem(connection, problem, task_id, categories, new_categories, apply))
                results.append(item)
            added = sum(item["status"] == "added" for item in results)
            ready = sum(item["status"] == "ready" for item in results)
            replaced = sum(item["status"] == "replaced" for item in results)
            to_replace = sum(item["status"] == "replace" for item in results)
            skipped = sum(item["status"] == "skipped" for item in results)
            plan = self._import_study_plan(connection, study_plan, results, apply) if study_plan else None
            return {
                "applied": apply,
                "added": added,
                "ready": ready,
                "replaced": replaced,
                "to_replace": to_replace,
                "skipped": skipped,
                "new_categories": list(new_categories.values()),
                "problems": results,
                "quality_summary": summarize_pack_quality(results, context="problem_pack"),
                **({"study_plan": plan} if plan else {}),
            }

    def _import_study_plan(self, connection, plan, problems, apply):
        identifier = imported_plan_id(plan["key"])
        row = connection.execute("SELECT * FROM study_plans WHERE id = ?", (identifier,)).fetchone()
        exported = decode_study_plan(row) if row else {**plan, "items": []}
        task_ids = {problem["key"]: problem["id"] for problem in problems}
        items = [{"task_id": task_ids[key], "section": section["title"], "section_en": section.get("title_en", "")}
                 for section in plan["sections"] for key in section["keys"]]
        if not items:
            items = [{"task_id": task_id, "section": ""} for task_id in task_ids.values()]
        current_ids = {item["task_id"] for item in exported["items"]}
        additions = [item for item in items if item["task_id"] not in current_ids]
        if len(current_ids) + len(additions) > 500:
            raise ValueError("每个题集最多收录 500 道题")
        if apply and (additions or not row):
            self._write_study_plan(connection, identifier, {**exported, "items": [*exported["items"], *additions]})
        elif apply and row:
            refreshed = {**exported,
                         "title_en": exported.get("title_en") or plan.get("title_en", ""),
                         "description_en": exported.get("description_en") or plan.get("description_en", "")}
            if refreshed != exported:
                self._write_study_plan(connection, identifier, refreshed)
        return {"id": identifier, "title": exported["title"], "added": len(additions), "created": not bool(row)}

    def _write_study_plan(self, connection, identifier, values):
        connection.execute("""INSERT INTO study_plans (id, title, description, items_json, title_en, description_en, category) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
            items_json = excluded.items_json, title_en = excluded.title_en, description_en = excluded.description_en,
            category = excluded.category""",
                           (identifier, values["title"], values["description"], json.dumps(values["items"], ensure_ascii=False),
                            values.get("title_en", ""), values.get("description_en", ""), values.get("category", "personal")))

    def save_study_plan(self, values, builtin_ids, identifier=None):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if identifier and not connection.execute("SELECT 1 FROM study_plans WHERE id = ?", (identifier,)).fetchone():
                raise KeyError("题集不存在，可能已被删除")
            identifier = identifier or "plan_" + uuid4().hex
            known_ids = builtin_ids | {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
            self._validate_study_plan_tasks(values, known_ids)
            if identifier and "category" not in values:
                row = connection.execute("SELECT category FROM study_plans WHERE id = ?", (identifier,)).fetchone()
                values = {**values, "category": row["category"]} if row else values
            self._write_study_plan(connection, identifier, values)
        return {"id": identifier, **values}

    def get_study_plan(self, identifier):
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM study_plans WHERE id = ?", (identifier,)).fetchone()
            return decode_study_plan(row) if row else None

    def list_project_categories(self):
        with self.connection() as connection:
            rows = connection.execute(
                """
                SELECT id, name_zh, name_en, parent_id
                FROM project_categories
                ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, name_zh COLLATE NOCASE, id
                """
            ).fetchall()
            return [dict(row) for row in rows]

    def create_project_category(self, name_zh, name_en="", parent_id=None):
        zh = str(name_zh or "").strip()
        if not zh:
            raise ValueError("分类名称不能为空")
        en = str(name_en or "").strip() or zh
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if parent_id:
                parent_row = connection.execute(
                    "SELECT id, parent_id FROM project_categories WHERE id = ?",
                    (parent_id,),
                ).fetchone()
                if parent_row is None:
                    raise KeyError("上级项目分类不存在")
                if parent_row["parent_id"]:
                    raise ValueError("项目分类最多支持两级（一级领域 / 二级子类）")
                existing = connection.execute(
                    "SELECT id, name_zh, name_en, parent_id FROM project_categories WHERE parent_id = ? AND (lower(name_zh) = lower(?) OR lower(name_en) = lower(?))",
                    (parent_id, zh, en),
                ).fetchone()
            else:
                existing = connection.execute(
                    "SELECT id, name_zh, name_en, parent_id FROM project_categories WHERE parent_id IS NULL AND (lower(name_zh) = lower(?) OR lower(name_en) = lower(?))",
                    (zh, en),
                ).fetchone()
            if existing:
                return dict(existing)
            identifier = f"project_category_{uuid4().hex}"
            connection.execute(
                "INSERT INTO project_categories (id, name_zh, name_en, parent_id, created_at) VALUES (?, ?, ?, ?, ?)",
                (identifier, zh, en, parent_id, timestamp()),
            )
            row = connection.execute(
                "SELECT id, name_zh, name_en, parent_id FROM project_categories WHERE id = ?",
                (identifier,),
            ).fetchone()
            return dict(row)

    def delete_project_category(self, category_id):
        with self.connection() as connection:
            deleted = connection.execute("DELETE FROM project_categories WHERE id = ?", (category_id,)).rowcount
            return bool(deleted)

    def list_projects(self):
        with self.connection() as connection:
            rows = connection.execute("SELECT * FROM projects ORDER BY updated_at DESC, title COLLATE NOCASE").fetchall()
            return [decode_project(row) for row in rows]

    def get_project(self, identifier):
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone()
            return decode_project(row) if row else None

    def save_project(self, values, identifier=None):
        now = timestamp()
        with self.connection() as connection:
            existing = (
                connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone()
                if identifier else None
            )
            project_id = identifier if existing else (identifier or f"project_{uuid4().hex}")
            created_at = existing["created_at"] if existing else now
            existing_decoded = decode_project(existing) if existing else {}
            data_mode = values.get("data_mode") or existing_decoded.get("data_mode") or "synthetic"
            data_dir = values["data_dir"] if "data_dir" in values and values["data_dir"] is not None else existing_decoded.get("data_dir", "")
            data_clips = values["data_clips"] if "data_clips" in values and values["data_clips"] is not None else existing_decoded.get("data_clips", [])
            local_python = values["local_python"] if "local_python" in values and values["local_python"] is not None else existing_decoded.get("local_python", "")
            external_source_dir = values["external_source_dir"] if "external_source_dir" in values and values["external_source_dir"] is not None else existing_decoded.get("external_source_dir", "")
            external_files = values["external_files"] if "external_files" in values and values["external_files"] is not None else existing_decoded.get("external_files", [])
            category_id = values["category_id"] if "category_id" in values else existing_decoded.get("category_id")
            if category_id and not connection.execute("SELECT 1 FROM project_categories WHERE id = ?", (category_id,)).fetchone():
                raise KeyError("项目分类不存在")
            connection.execute(
                """
                INSERT INTO projects (
                    id, slug, title, title_en, description, description_en, study_plan_id, env_mode, code_source,
                    data_mode, data_dir, data_clips_json, local_python, external_source_dir, external_files_json, category_id,
                    modules_json, files_json, commands_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    slug = excluded.slug,
                    title = excluded.title,
                    title_en = excluded.title_en,
                    description = excluded.description,
                    description_en = excluded.description_en,
                    study_plan_id = excluded.study_plan_id,
                    env_mode = excluded.env_mode,
                    code_source = excluded.code_source,
                    data_mode = excluded.data_mode,
                    data_dir = excluded.data_dir,
                    data_clips_json = excluded.data_clips_json,
                    local_python = excluded.local_python,
                    external_source_dir = excluded.external_source_dir,
                    external_files_json = excluded.external_files_json,
                    category_id = excluded.category_id,
                    modules_json = excluded.modules_json,
                    files_json = excluded.files_json,
                    commands_json = excluded.commands_json,
                    updated_at = excluded.updated_at
                """,
                (
                    project_id,
                    values["slug"],
                    values["title"],
                    values.get("title_en") or existing_decoded.get("title_en", ""),
                    values.get("description", ""),
                    values.get("description_en") or existing_decoded.get("description_en", ""),
                    values.get("study_plan_id"),
                    values.get("env_mode", "reuse"),
                    values.get("code_source", "draft_or_solution"),
                    data_mode,
                    data_dir,
                    json.dumps(data_clips, ensure_ascii=False),
                    local_python,
                    external_source_dir,
                    json.dumps(external_files, ensure_ascii=False),
                    category_id or None,
                    json.dumps(values.get("modules", []), ensure_ascii=False),
                    json.dumps(values.get("files", []), ensure_ascii=False),
                    json.dumps(values.get("commands", {}), ensure_ascii=False),
                    created_at,
                    now,
                ),
            )
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            return decode_project(row)

    def update_project_settings(
        self,
        identifier,
        *,
        local_python=None,
        external_source_dir=None,
        data_mode=None,
        data_dir=None,
        data_clips=None,
        category_id=None,
        set_category=False,
    ):
        now = timestamp()
        with self.connection() as connection:
            existing = connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone()
            if not existing:
                return None
            current = decode_project(existing)
            next_python = current["local_python"] if local_python is None else local_python
            next_external_dir = current.get("external_source_dir", "") if external_source_dir is None else external_source_dir
            next_mode = current["data_mode"] if data_mode is None else data_mode
            next_dir = current["data_dir"] if data_dir is None else data_dir
            next_clips = current["data_clips"] if data_clips is None else data_clips
            next_category = (category_id or None) if set_category else current.get("category_id")
            if next_category and not connection.execute("SELECT 1 FROM project_categories WHERE id = ?", (next_category,)).fetchone():
                raise KeyError("项目分类不存在")
            connection.execute(
                """
                UPDATE projects
                SET local_python = ?, external_source_dir = ?, data_mode = ?, data_dir = ?, data_clips_json = ?, category_id = ?, updated_at = ?
                WHERE id = ?
                """,
                (next_python, next_external_dir, next_mode, next_dir, json.dumps(next_clips, ensure_ascii=False), next_category, now, identifier),
            )
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone()
            return decode_project(row)

    def delete_project(self, identifier):
        with self.connection() as connection:
            deleted = connection.execute("DELETE FROM projects WHERE id = ?", (identifier,)).rowcount
            return bool(deleted)

    def remove_project_module(self, identifier, task_id):
        """Remove one module from a saved project. Returns (project, removed_module) or None if project is missing."""
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone()
            if not row:
                return None
            project = decode_project(row)
            removed = next((m for m in project["modules"] if m.get("task_id") == task_id), None)
            if removed is None:
                raise KeyError("项目中没有这个模块")
            kept = [m for m in project["modules"] if m.get("task_id") != task_id]
            connection.execute(
                "UPDATE projects SET modules_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(kept, ensure_ascii=False), timestamp(), identifier),
            )
            updated = decode_project(connection.execute("SELECT * FROM projects WHERE id = ?", (identifier,)).fetchone())
            return updated, removed

    def delete_study_plan(self, identifier):
        with self.connection() as connection:
            if not connection.execute("DELETE FROM study_plans WHERE id = ?", (identifier,)).rowcount:
                raise KeyError("题集不存在，可能已被删除")

    def _validate_study_plan_tasks(self, plan, known_ids):
        if any(item["task_id"] not in known_ids for item in plan["items"]):
            raise ValueError("题集中存在未知题目")

    def _resolve_import_categories(self, connection, category_names, categories, new_categories, apply):
        category_ids = []
        for raw_name in category_names:
            name = raw_name.strip()
            if not name:
                continue
            key = name.casefold()
            if key in categories:
                if apply:
                    category_ids.append(categories[key])
                continue
            if "/" in name:
                parent_name, child_name = (part.strip() for part in name.split("/", 1))
                if parent_name and child_name:
                    parent_key = parent_name.casefold()
                    if parent_key not in categories:
                        new_categories.setdefault(parent_key, parent_name)
                        if apply:
                            categories[parent_key] = self._insert_category(connection, parent_name, parent_id=None, kind="domain")
                    parent_id = categories.get(parent_key)
                    child_key = child_name.casefold()
                    if child_key not in categories:
                        new_categories.setdefault(child_key, f"{parent_name}/{child_name}")
                        if apply:
                            can_nest = False
                            if parent_id:
                                parent_row = connection.execute(
                                    "SELECT parent_id, kind FROM categories WHERE id = ?", (parent_id,)
                                ).fetchone()
                                can_nest = bool(parent_row and not parent_row["parent_id"] and parent_row["kind"] != "track")
                            categories[child_key] = self._insert_category(
                                connection,
                                child_name,
                                parent_id=parent_id if can_nest else None,
                                kind="topic",
                            )
                    elif apply and parent_id:
                        child_id = categories[child_key]
                        if child_id != parent_id:
                            child_row = connection.execute(
                                "SELECT parent_id, kind FROM categories WHERE id = ?", (child_id,)
                            ).fetchone()
                            parent_row = connection.execute(
                                "SELECT parent_id, kind FROM categories WHERE id = ?", (parent_id,)
                            ).fetchone()
                            has_children = connection.execute(
                                "SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1", (child_id,)
                            ).fetchone()
                            if (
                                child_row and not child_row["parent_id"] and child_row["kind"] != "track"
                                and not has_children and parent_row and not parent_row["parent_id"]
                                and parent_row["kind"] != "track"
                            ):
                                connection.execute(
                                    "UPDATE categories SET parent_id = ?, kind = 'topic' WHERE id = ?",
                                    (parent_id, child_id),
                                )
                    if apply:
                        if parent_id:
                            category_ids.append(parent_id)
                        category_ids.append(categories[child_key])
                    continue
            new_categories.setdefault(key, name)
            if apply:
                categories[key] = self._insert_category(connection, name)
                category_ids.append(categories[key])
        return list(dict.fromkeys(category_ids))

    def _prepare_import_problem(self, connection, problem, task_id, categories, new_categories, apply):
        category_ids = self._resolve_import_categories(connection, problem["categories"], categories, new_categories, apply)
        if not apply:
            return {}
        number = self._insert_task(connection, task_id, {**problem, "category_ids": category_ids})
        return {"status": "added", "problem_number": number}

    def _replace_import_problem(self, connection, problem, task_id, categories, new_categories, apply):
        category_ids = self._resolve_import_categories(connection, problem["categories"], categories, new_categories, apply)
        if not apply:
            return {"status": "replace"}
        now = timestamp()
        connection.execute(
            "DELETE FROM task_titles WHERE task_id = ? AND EXISTS (SELECT 1 FROM custom_tasks WHERE id = ? AND title != ?)",
            (task_id, task_id, problem["title"]),
        )
        connection.execute(
            """UPDATE custom_tasks SET title = ?, description = ?, solution = ?, difficulty = ?,
                initial_code = ?, source_url = ?, updated_at = ?, test_cases_json = ?,
                tests_revision = tests_revision + 1, title_en = ?, description_en = ?, solution_en = ?
                WHERE id = ?""",
            (
                problem["title"],
                compact_images(connection, problem["description"]),
                compact_images(connection, problem.get("solution", "")),
                problem["difficulty"],
                problem["initial_code"],
                problem["source_url"],
                now,
                json.dumps(problem.get("test_cases", []), ensure_ascii=False),
                problem.get("title_en", ""),
                compact_images(connection, problem.get("description_en", "")),
                compact_images(connection, problem.get("solution_en", "")),
                task_id,
            ),
        )
        self._assign_categories(connection, task_id, category_ids)
        return {"status": "replaced"}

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
                initial_code = ?, source_url = ?, updated_at = ?, solution = COALESCE(?, solution),
                title_en = COALESCE(?, title_en), description_en = COALESCE(?, description_en),
                solution_en = COALESCE(?, solution_en) WHERE id = ?""",
                (values["title"], values["description"], values["difficulty"], values["initial_code"],
                 values["source_url"], timestamp(), solution, values.get("title_en"),
                 compact_images(connection, values["description_en"]) if "description_en" in values else None,
                 compact_images(connection, values["solution_en"]) if "solution_en" in values else None, task_id))
            if not cursor.rowcount:
                raise KeyError("未找到自建问题")
            self._assign_categories(connection, task_id, values["category_ids"])

    def delete_task(self, task_id):
        with self.connection() as connection:
            if not connection.execute("DELETE FROM custom_tasks WHERE id = ?", (task_id,)).rowcount:
                raise KeyError("未找到自建问题")
            connection.execute("DELETE FROM task_categories WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM progress WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM problem_annotations WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM problem_drawings WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM learning_reviews WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM task_titles WHERE task_id = ?", (task_id,))
            affected = connection.execute("""SELECT * FROM study_plans WHERE EXISTS (
                SELECT 1 FROM json_each(items_json) WHERE json_extract(value, '$.task_id') = ?
            )""", (task_id,)).fetchall()
            for row in affected:
                plan = decode_study_plan(row)
                plan["items"] = [item for item in plan["items"] if item["task_id"] != task_id]
                self._write_study_plan(connection, plan["id"], plan)
            self._detach_task_from_projects(connection, task_id)

    @staticmethod
    def _detach_task_from_projects(connection, task_id):
        """Drop a deleted problem from every project's module list so projects never point at ghosts."""
        for row in connection.execute("SELECT id, modules_json FROM projects").fetchall():
            modules = json.loads(row["modules_json"] or "[]")
            kept = [m for m in modules if m.get("task_id") != task_id]
            if len(kept) != len(modules):
                connection.execute(
                    "UPDATE projects SET modules_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(kept, ensure_ascii=False), timestamp(), row["id"]),
                )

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

    def _normalize_category_hierarchy(self, connection, kind, parent_id, *, category_id=None):
        resolved_kind = (kind or "domain").strip()
        if resolved_kind not in {"domain", "topic", "track"}:
            raise ValueError(f"无效的分类层级类型：{resolved_kind}")
        resolved_parent = (parent_id or "").strip() or None
        if resolved_parent is not None:
            if category_id and resolved_parent == category_id:
                raise ValueError("分类不能设为自身的父分类")
            parent_row = connection.execute(
                "SELECT id, parent_id, kind FROM categories WHERE id = ?",
                (resolved_parent,),
            ).fetchone()
            if parent_row is None:
                raise ValueError(f"父分类不存在：{resolved_parent}")
            if parent_row["parent_id"]:
                raise ValueError("最多支持两级分类，不能将二级子类再设为父分类")
            if parent_row["kind"] == "track":
                raise ValueError("来源专栏下不能挂载二级子类，请选择一级领域")
            if category_id and connection.execute(
                "SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1", (category_id,)
            ).fetchone():
                raise ValueError("该分类下已有二级子类，不能将其降级为子类")
            resolved_kind = "topic"
        elif resolved_kind == "track" and category_id and connection.execute(
            "SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1", (category_id,)
        ).fetchone():
            raise ValueError("该分类下已有二级子类，请先移出子类再改为来源专栏")
        return resolved_kind, resolved_parent

    def create_category(self, name, *, parent_id=None, kind="domain", name_zh=None, name_en=None):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            resolved_kind, resolved_parent = self._normalize_category_hierarchy(connection, kind, parent_id)
            return self._insert_category(
                connection,
                name,
                parent_id=resolved_parent,
                kind=resolved_kind,
                name_zh=name_zh,
                name_en=name_en,
            )

    def _insert_category(self, connection, name, *, parent_id=None, kind="domain", name_zh=None, name_en=None):
        category_id = "category_" + uuid4().hex
        position = connection.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM categories").fetchone()[0]
        labels = category_labels(name) if name_zh is None and name_en is None else (name_zh or "", name_en or "")
        connection.execute(
            "INSERT INTO categories (id, name, position, created_at, name_zh, name_en, parent_id, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (category_id, name, position, timestamp(), *labels, parent_id, kind),
        )
        return category_id

    def rename_category(self, category_id, name, name_zh=None, name_en=None, *, parent_id="UNSET", kind="UNSET"):
        with self.connection() as connection:
            existing = connection.execute(
                "SELECT id, parent_id, kind FROM categories WHERE id = ?", (category_id,)
            ).fetchone()
            if existing is None:
                raise KeyError("未找到分类")
            names = category_labels(name) if name_zh is None and name_en is None else (name_zh or "", name_en or "")
            next_kind = existing["kind"] if kind == "UNSET" else kind
            next_parent = existing["parent_id"] if parent_id == "UNSET" else parent_id
            resolved_kind, resolved_parent = self._normalize_category_hierarchy(
                connection, next_kind, next_parent, category_id=category_id
            )
            connection.execute(
                "UPDATE categories SET name = ?, name_zh = ?, name_en = ?, parent_id = ?, kind = ? WHERE id = ?",
                (name, *names, resolved_parent, resolved_kind, category_id),
            )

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
                target_row = connection.execute(
                    "SELECT parent_id, kind FROM categories WHERE id = ?", (target_id,)
                ).fetchone()
                if target_row and not target_row["parent_id"] and target_row["kind"] == "domain":
                    connection.execute(
                        "UPDATE categories SET parent_id = ? WHERE parent_id = ? AND id != ?",
                        (target_id, category_id, target_id),
                    )
                else:
                    connection.execute("UPDATE categories SET parent_id = NULL WHERE parent_id = ?", (category_id,))
            else:
                connection.execute("UPDATE categories SET parent_id = NULL WHERE parent_id = ?", (category_id,))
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

    def uncategorized_task_snapshot(self, connection, builtin_titles):
        categories = [dict(row) for row in connection.execute("""SELECT id, name, name_zh, name_en, position, parent_id, kind
            FROM categories ORDER BY position, name, id""")]
        assigned = {row[0] for row in connection.execute("SELECT DISTINCT task_id FROM task_categories")}
        localized = {row["task_id"]: (row["title_zh"], row["title_en"])
                     for row in connection.execute("SELECT * FROM task_titles")}
        tasks = {}
        for task_id, title in sorted(builtin_titles.items()):
            if task_id in assigned:
                continue
            title_zh, title_en = localized.get(task_id, ("", ""))
            tasks[task_id] = {"id": task_id, "title": title, "title_zh": title_zh, "title_en": title_en, "excerpt": ""}
        for row in connection.execute("SELECT id, title, description FROM custom_tasks ORDER BY created_at DESC, id"):
            if row["id"] in assigned:
                continue
            title_zh, title_en = localized.get(row["id"], ("", ""))
            excerpt = " ".join((row["description"] or "").split())[:220]
            tasks[row["id"]] = {"id": row["id"], "title": row["title"], "title_zh": title_zh, "title_en": title_en, "excerpt": excerpt}
        digest = sha256(json.dumps({"categories": categories, "tasks": list(tasks.keys())}, ensure_ascii=False).encode()).hexdigest()
        return digest, {item["id"]: item for item in categories}, tasks

    def apply_task_category_assignments(self, revision, assignments, builtin_titles):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current_revision, categories, uncategorized = self.uncategorized_task_snapshot(connection, builtin_titles)
            if current_revision != revision:
                raise ValueError("题目或分类已变化，请重新分析。")
            id_by_name = {}
            for cat_id, info in categories.items():
                for field in ("name", "name_zh", "name_en"):
                    label = (info.get(field) or "").strip().casefold()
                    if label:
                        id_by_name[label] = cat_id
            created = 0
            updated = 0
            for item in assignments:
                if item.task_id not in uncategorized:
                    continue
                target_ids = []
                for cat_id in item.category_ids:
                    if cat_id in categories and cat_id not in target_ids:
                        target_ids.append(cat_id)
                for new_cat in item.new_categories:
                    zh_key = new_cat.name_zh.strip().casefold()
                    en_key = new_cat.name_en.strip().casefold()
                    matched = id_by_name.get(zh_key) or id_by_name.get(en_key)
                    if not matched:
                        raw_parent = getattr(new_cat, "parent_id", None)
                        parent_info = categories.get(raw_parent) if raw_parent else None
                        valid_parent = (
                            raw_parent
                            if parent_info and not parent_info.get("parent_id") and parent_info.get("kind") != "track"
                            else None
                        )
                        kind = "topic" if valid_parent else "domain"
                        matched = self._insert_category(
                            connection,
                            new_cat.name_zh.strip(),
                            parent_id=valid_parent,
                            kind=kind,
                            name_zh=new_cat.name_zh.strip(),
                            name_en=new_cat.name_en.strip(),
                        )
                        categories[matched] = {
                            "id": matched, "name": new_cat.name_zh.strip(),
                            "name_zh": new_cat.name_zh.strip(), "name_en": new_cat.name_en.strip(),
                            "parent_id": valid_parent, "kind": kind,
                        }
                        id_by_name[zh_key] = matched
                        id_by_name[en_key] = matched
                        created += 1
                    if matched not in target_ids:
                        target_ids.append(matched)
                if not target_ids:
                    continue
                connection.executemany(
                    "INSERT OR IGNORE INTO task_categories (task_id, category_id) VALUES (?, ?)",
                    [(item.task_id, cat_id) for cat_id in target_ids],
                )
                updated += 1
            return {"updated": updated, "created_categories": created}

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

    @staticmethod
    def _referenced_image_ids(snapshot):
        pattern = re.compile(r"/api/images/([a-f0-9]{64})")
        found = set()
        for task in snapshot["custom_tasks"]:
            for field in ("description", "description_en", "solution", "solution_en"):
                found.update(pattern.findall(task.get(field) or ""))
        for progress in snapshot["progress"].values():
            for value in progress.values():
                if isinstance(value, str):
                    found.update(pattern.findall(value))
        return found

    def _filter_backup_snapshot(self, snapshot, selected_task_ids, images):
        selected = set(selected_task_ids)
        custom_tasks = [task for task in snapshot["custom_tasks"] if task["id"] in selected]
        task_categories = [row for row in snapshot["task_categories"] if row["task_id"] in selected]
        used_category_ids = {row["category_id"] for row in task_categories}
        parent_ids = {
            category["parent_id"]
            for category in snapshot["categories"]
            if category["id"] in used_category_ids and category.get("parent_id")
        }
        included_category_ids = used_category_ids | parent_ids
        categories = [category for category in snapshot["categories"] if category["id"] in included_category_ids]
        progress = {task_id: value for task_id, value in snapshot["progress"].items() if task_id in selected}
        task_titles = {task_id: value for task_id, value in snapshot["task_titles"].items() if task_id in selected}
        learning_reviews = [review for review in snapshot["learning_reviews"] if review["task_id"] in selected]
        study_plans = [
            plan for plan in snapshot["study_plans"]
            if plan["items"] and all(item["task_id"] in selected for item in plan["items"])
        ]
        filtered = {
            **snapshot,
            "categories": categories,
            "custom_tasks": custom_tasks,
            "study_plans": study_plans,
            "task_categories": task_categories,
            "task_titles": task_titles,
            "progress": progress,
            "learning_reviews": learning_reviews,
        }
        referenced = self._referenced_image_ids(filtered)
        filtered_images = [image for image in images if image["id"] in referenced]
        return filtered, filtered_images

    def export_categories_snapshot(self, builtin_tasks):
        with self.connection() as connection:
            cat_rows = [dict(row) for row in connection.execute(
                "SELECT id, name, name_zh, name_en, position, parent_id, kind FROM categories ORDER BY position, id"
            )]
            assignments = {}
            counts = {}
            for row in connection.execute("SELECT task_id, category_id FROM task_categories"):
                assignments.setdefault(row["task_id"], []).append(row["category_id"])
                counts[row["category_id"]] = counts.get(row["category_id"], 0) + 1
            localized = {
                row["task_id"]: (row["title_zh"], row["title_en"])
                for row in connection.execute("SELECT task_id, title_zh, title_en FROM task_titles")
            }
            tasks = []
            for idx, (task_id, task_info) in enumerate(builtin_tasks.items(), start=1):
                title = getattr(task_info, "title", None) or (task_info.get("title") if isinstance(task_info, dict) else task_id)
                zh, en = localized.get(task_id, ("", ""))
                tasks.append({
                    "id": task_id,
                    "problem_number": idx,
                    "title": zh or title,
                    "title_en": en or title,
                    "source": "builtin",
                    "category_ids": assignments.get(task_id, []),
                })
            for row in connection.execute(
                "SELECT id, problem_number, title, title_en, description FROM custom_tasks ORDER BY problem_number DESC, id"
            ):
                zh, en = localized.get(row["id"], ("", ""))
                raw_desc = re.sub(r"<!--[\s\S]*?-->", " ", row["description"] or "")
                raw_desc = re.sub(r"```[\s\S]*?```", " ", raw_desc)
                raw_desc = re.sub(r"[#>*`$_\[\]()]+", " ", raw_desc)
                summary = " ".join(raw_desc.split())[:72]
                entry = {
                    "id": row["id"],
                    "problem_number": row["problem_number"],
                    "title": zh or row["title"],
                    "title_en": en or row["title_en"] or row["title"],
                    "source": "custom",
                    "category_ids": assignments.get(row["id"], []),
                }
                if summary:
                    entry["summary"] = summary
                tasks.append(entry)
        categories = [
            {
                "id": row["id"],
                "name": row["name"],
                "name_zh": row["name_zh"] or row["name"],
                "name_en": row["name_en"] or "",
                "position": row["position"],
                "parent_id": row["parent_id"],
                "kind": row["kind"] or "domain",
                "count": counts.get(row["id"], 0),
            }
            for row in cat_rows
        ]
        return {
            "format": "torchcode-category-export",
            "version": 1,
            "exported_at": timestamp(),
            "categories": categories,
            "tasks": tasks,
        }

    def apply_category_plan(self, plan, builtin_ids, apply):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
            categories = {
                row["id"]: dict(row)
                for row in connection.execute(
                    "SELECT id, name, name_zh, name_en, position, parent_id, kind FROM categories ORDER BY position, id"
                )
            }
            before_count = len(categories)
            known_tasks = set(builtin_ids) | {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
            task_cats = {}
            for row in connection.execute("SELECT task_id, category_id FROM task_categories"):
                task_cats.setdefault(row["task_id"], set()).add(row["category_id"])

            name_to_id = {}
            for cid, info in categories.items():
                for label in (info["name"], info["name_zh"]):
                    if label and label.strip():
                        name_to_id.setdefault(label.strip().casefold(), cid)

            ref_map = {}
            created_domains = []
            created_ids = set()
            for item in plan.get("create_domains", []):
                ref = item["ref"].strip()
                name_zh = item["name_zh"].strip()
                name_en = item.get("name_en", "").strip()
                kind = item.get("kind", "domain")
                if kind not in {"domain", "track"}:
                    raise ValueError(f"create_domains 仅支持 domain 或 track：{ref}")
                if ref in ref_map or ref in categories:
                    raise ValueError(f"新建领域 ref 重复：{ref}")
                existing_id = name_to_id.get(name_zh.casefold())
                if existing_id:
                    ref_map[ref] = existing_id
                    continue
                new_id = self._insert_category(
                    connection, name_zh, parent_id=None, kind=kind, name_zh=name_zh, name_en=name_en
                ) if apply else f"__new__:{ref}"
                ref_map[ref] = new_id
                created_ids.add(new_id)
                categories[new_id] = {
                    "id": new_id,
                    "name": name_zh,
                    "name_zh": name_zh,
                    "name_en": name_en,
                    "position": len(categories),
                    "parent_id": None,
                    "kind": kind,
                }
                name_to_id[name_zh.casefold()] = new_id
                created_domains.append({"id": new_id, "ref": ref, "name_zh": name_zh, "name_en": name_en, "kind": kind})

            def resolve_id(cid):
                return ref_map.get(cid, cid) if cid is not None else None

            created_topics = []
            reused_topic_hierarchy = {}
            for item in plan.get("create_topics", []):
                ref = item["ref"].strip()
                name_zh = item["name_zh"].strip()
                name_en = item.get("name_en", "").strip()
                raw_parent = item.get("parent_id")
                resolved_parent = resolve_id(raw_parent) if raw_parent else None
                if ref in ref_map or ref in categories:
                    raise ValueError(f"新建子类 ref 重复：{ref}")
                if resolved_parent is not None and resolved_parent not in categories:
                    raise ValueError(f"新建子类「{name_zh}」引用了不存在的父分类：{raw_parent}")
                existing_id = name_to_id.get(name_zh.casefold())
                if existing_id:
                    ref_map[ref] = existing_id
                    if resolved_parent is not None:
                        reused_topic_hierarchy[existing_id] = resolved_parent
                    continue
                new_id = self._insert_category(
                    connection, name_zh, parent_id=resolved_parent, kind="topic", name_zh=name_zh, name_en=name_en
                ) if apply else f"__new__:{ref}"
                ref_map[ref] = new_id
                created_ids.add(new_id)
                categories[new_id] = {
                    "id": new_id,
                    "name": name_zh,
                    "name_zh": name_zh,
                    "name_en": name_en,
                    "position": len(categories),
                    "parent_id": resolved_parent,
                    "kind": "topic",
                }
                name_to_id[name_zh.casefold()] = new_id
                parent_name = (categories[resolved_parent]["name_zh"] or categories[resolved_parent]["name"]) if resolved_parent else None
                created_topics.append({
                    "id": new_id,
                    "ref": ref,
                    "name_zh": name_zh,
                    "name_en": name_en,
                    "parent_id": resolved_parent,
                    "parent_name": parent_name,
                })

            merged_away = set()
            merge_previews = []
            for merge in plan.get("merges", []):
                from_id = resolve_id(merge["from_id"])
                into_id = resolve_id(merge["into_id"])
                if from_id == into_id:
                    raise ValueError(f"不能将分类合并到自身：{from_id}")
                if from_id not in categories or into_id not in categories:
                    raise ValueError(f"合并引用了不存在的分类 ID：{merge['from_id']} -> {merge['into_id']}")
                if from_id in created_ids:
                    raise ValueError(f"不能将刚创建的分类作为合并来源：{merge['from_id']}")
                if from_id in merged_away:
                    raise ValueError(f"分类 {from_id} 被重复合并")
                if into_id in merged_away:
                    raise ValueError(f"合并目标 {into_id} 已被合并移除，不能作为目标")
                moved = sum(1 for cset in task_cats.values() if from_id in cset)
                for cset in task_cats.values():
                    if from_id in cset:
                        cset.discard(from_id)
                        cset.add(into_id)
                merged_away.add(from_id)
                merge_previews.append({
                    "from_id": from_id,
                    "from_name": categories[from_id]["name_zh"] or categories[from_id]["name"],
                    "into_id": into_id,
                    "into_name": categories[into_id]["name_zh"] or categories[into_id]["name"],
                    "moved_tasks": moved,
                })

            surviving = {cid for cid in categories if cid not in merged_away}

            reassign_items = []
            for entry in plan.get("reassign", []):
                tid = entry["task_id"]
                if tid not in known_tasks:
                    raise ValueError(f"重分配引用了未知题目：{tid}")
                resolved_cids = [resolve_id(cid) for cid in entry["category_ids"]]
                invalid_cids = [cid for cid in resolved_cids if cid not in surviving]
                if invalid_cids:
                    raise ValueError(f"题目 {tid} 引用了无效或已被合并的分类：{invalid_cids[0]}")
                task_cats[tid] = set(resolved_cids)
                reassign_items.append({"task_id": tid, "category_ids": resolved_cids})

            add_tag_pairs = []
            tagged_task_ids = set()
            for entry in plan.get("add_tags", []):
                tid = entry["task_id"]
                if tid not in known_tasks:
                    raise ValueError(f"补充标签引用了未知题目：{tid}")
                resolved_cids = [resolve_id(cid) for cid in entry["category_ids"]]
                invalid_cids = [cid for cid in resolved_cids if cid not in surviving]
                if invalid_cids:
                    raise ValueError(f"题目 {tid} 引用了无效或已被合并的分类：{invalid_cids[0]}")
                current = task_cats.setdefault(tid, set())
                for cid in resolved_cids:
                    if cid not in current:
                        current.add(cid)
                        add_tag_pairs.append((tid, cid))
                        tagged_task_ids.add(tid)

            delete_previews = []
            deleted_ids = set()
            for raw_cid in plan.get("delete_empty", []):
                cid = resolve_id(raw_cid)
                if cid in merged_away or cid in deleted_ids:
                    continue
                if cid not in categories:
                    raise ValueError(f"删除引用了不存在的分类 ID：{raw_cid}")
                remaining_tasks = sum(1 for cset in task_cats.values() if cid in cset)
                if remaining_tasks > 0:
                    name = categories[cid]["name_zh"] or categories[cid]["name"]
                    raise ValueError(f"分类「{name}」仍有 {remaining_tasks} 道题，请改用 merges 合并而非直接删除")
                deleted_ids.add(cid)
                surviving.discard(cid)
                delete_previews.append({"id": cid, "name": categories[cid]["name_zh"] or categories[cid]["name"]})

            rename_previews = []
            for rename in plan.get("renames", []):
                cid = resolve_id(rename["id"])
                if cid not in surviving:
                    raise ValueError(f"改名引用了不存在或已移除的分类 ID：{rename['id']}")
                old_zh = categories[cid]["name_zh"] or categories[cid]["name"]
                old_en = categories[cid]["name_en"] or ""
                new_zh = rename["name_zh"].strip()
                new_en = rename.get("name_en", "").strip()
                if new_zh != old_zh or (new_en and new_en != old_en):
                    categories[cid]["name"] = new_zh
                    categories[cid]["name_zh"] = new_zh
                    categories[cid]["name_en"] = new_en or old_en
                    rename_previews.append({
                        "id": cid,
                        "old_name": old_zh,
                        "name_zh": new_zh,
                        "name_en": new_en or old_en,
                    })

            # Build target hierarchy state for all surviving categories.
            next_parent = {}
            next_kind = {}
            for cid in surviving:
                orig_parent = categories[cid].get("parent_id")
                next_parent[cid] = orig_parent if orig_parent in surviving else None
                next_kind[cid] = categories[cid].get("kind") or "domain"
            for cid, target_parent in reused_topic_hierarchy.items():
                if cid in surviving and target_parent in surviving and cid != target_parent:
                    next_parent[cid] = target_parent
                    next_kind[cid] = "topic"

            explicit_hierarchy_ids = set()
            for entry in plan.get("set_hierarchy", []):
                cid = resolve_id(entry["id"])
                if cid not in surviving:
                    raise ValueError(f"层级设置引用了不存在或已移除的分类 ID：{entry['id']}")
                raw_parent = entry.get("parent_id")
                target_parent = resolve_id(raw_parent) if raw_parent else None
                target_kind = entry.get("kind") or ("topic" if target_parent else "domain")
                if target_kind not in {"domain", "topic", "track"}:
                    raise ValueError(f"无效的分类层级类型：{target_kind}")
                if target_parent is not None:
                    if target_parent == cid:
                        raise ValueError(f"分类不能将自身设为父分类：{cid}")
                    if target_parent not in surviving:
                        raise ValueError(f"父分类不存在或已被移除：{raw_parent}")
                    target_kind = "topic"
                next_parent[cid] = target_parent
                next_kind[cid] = target_kind
                explicit_hierarchy_ids.add(cid)

            # Validate 2-level invariants across final state.
            for cid in surviving:
                pid = next_parent[cid]
                if pid is not None:
                    if next_parent.get(pid) is not None:
                        child_name = categories[cid]["name_zh"] or categories[cid]["name"]
                        parent_name = categories[pid]["name_zh"] or categories[pid]["name"]
                        raise ValueError(f"最多支持两级分类：「{child_name}」的父分类「{parent_name}」本身也是子类")
                    if next_kind.get(pid) == "track":
                        child_name = categories[cid]["name_zh"] or categories[cid]["name"]
                        parent_name = categories[pid]["name_zh"] or categories[pid]["name"]
                        raise ValueError(f"来源专栏「{parent_name}」下不能挂载二级子类「{child_name}」")

            hierarchy_previews = []
            for cid in surviving:
                orig_parent = categories[cid].get("parent_id")
                orig_kind = categories[cid].get("kind") or "domain"
                if cid in created_ids:
                    continue
                if next_parent[cid] != orig_parent or next_kind[cid] != orig_kind:
                    pid = next_parent[cid]
                    hierarchy_previews.append({
                        "id": cid,
                        "name": categories[cid]["name_zh"] or categories[cid]["name"],
                        "kind": next_kind[cid],
                        "parent_id": pid,
                        "parent_name": (categories[pid]["name_zh"] or categories[pid]["name"]) if pid else None,
                    })

            requested_order = [resolve_id(cid) for cid in plan.get("order", []) if resolve_id(cid) in surviving]
            final_order = list(dict.fromkeys([*requested_order, *(cid for cid in categories if cid in surviving)]))

            if apply:
                for merge in merge_previews:
                    self._move_category_tasks(connection, merge["from_id"], merge["into_id"])
                    connection.execute("UPDATE categories SET parent_id = NULL WHERE parent_id = ?", (merge["from_id"],))
                    connection.execute("DELETE FROM categories WHERE id = ?", (merge["from_id"],))
                for entry in reassign_items:
                    self._assign_categories(connection, entry["task_id"], list(dict.fromkeys(entry["category_ids"])))
                if add_tag_pairs:
                    connection.executemany(
                        "INSERT OR IGNORE INTO task_categories (task_id, category_id) VALUES (?, ?)",
                        add_tag_pairs,
                    )
                for item in delete_previews:
                    connection.execute("UPDATE categories SET parent_id = NULL WHERE parent_id = ?", (item["id"],))
                    connection.execute("DELETE FROM categories WHERE id = ?", (item["id"],))
                for rename in rename_previews:
                    connection.execute(
                        "UPDATE categories SET name = ?, name_zh = ?, name_en = ? WHERE id = ?",
                        (rename["name_zh"], rename["name_zh"], rename["name_en"], rename["id"]),
                    )
                for cid in surviving:
                    connection.execute(
                        "UPDATE categories SET parent_id = ?, kind = ? WHERE id = ?",
                        (next_parent[cid], next_kind[cid], cid),
                    )
                if final_order:
                    self._set_category_order(connection, final_order)

            return {
                "applied": apply,
                "before_count": before_count,
                "after_count": len(surviving),
                "created_domains": created_domains,
                "created_topics": created_topics,
                "merges": merge_previews,
                "renames": rename_previews,
                "hierarchy_changes": hierarchy_previews,
                "deleted_empty": delete_previews,
                "reordered": bool(requested_order),
                "reassigned": len(reassign_items),
                "tagged_tasks": len(tagged_task_ids),
            }

    def export_problem_pack(self, task_ids):
        selected = set(task_ids)
        snapshot = self.snapshot()
        cat_by_id = {cat["id"]: cat for cat in snapshot["categories"]}
        cat_name_by_id = {cat["id"]: (cat["name_zh"] or cat["name"]) for cat in snapshot["categories"]}
        cat_ids_by_task = {}
        for row in snapshot["task_categories"]:
            if row["task_id"] in selected and row["category_id"] in cat_by_id:
                cat_ids_by_task.setdefault(row["task_id"], []).append(row["category_id"])
        cats_by_task = {}
        for tid, cids in cat_ids_by_task.items():
            covered_parents = {
                cat_by_id[cid]["parent_id"]
                for cid in cids
                if cat_by_id[cid].get("parent_id") in cat_by_id
            }
            labels = []
            for cid in cids:
                cat = cat_by_id[cid]
                pid = cat.get("parent_id")
                if pid and pid in cat_by_id:
                    labels.append(f"{cat_name_by_id[pid]}/{cat_name_by_id[cid]}")
                elif cid not in covered_parents:
                    labels.append(cat_name_by_id[cid])
            cats_by_task[tid] = labels
        custom_tasks = [task for task in snapshot["custom_tasks"] if task["id"] in selected]
        if not custom_tasks:
            raise ValueError("所选题目中没有可导出为题包的自建题")
        problems = []
        key_by_task_id = {}
        for index, task in enumerate(custom_tasks, start=1):
            num = task.get("problem_number") or index
            key = f"custom-p{num}-{task['id'][-6:]}"
            key_by_task_id[task["id"]] = key
            raw_zh = task.get("description") or ""
            raw_en = task.get("description_en") or ""
            examples = extract_examples(raw_zh, raw_en)
            clean_zh = remove_content_section(remove_content_section(raw_zh, EXAMPLE_MARKER), IMAGE_MARKER).strip()
            clean_en = remove_content_section(remove_content_section(raw_en, EXAMPLE_MARKER), IMAGE_MARKER).strip()
            raw_sol_zh = task.get("solution") or ""
            raw_sol_en = task.get("solution_en") or ""
            intuition = extract_intuition(raw_sol_zh) or extract_intuition(raw_sol_en)
            problem_entry = {
                "key": key,
                "target_id": task["id"],
                "title": task["title"],
                "title_en": task.get("title_en") or task["title"],
                "difficulty": task.get("difficulty") or "Medium",
                "categories": list(dict.fromkeys(cats_by_task.get(task["id"], []))),
                "description": clean_zh or task["title"],
                "description_en": clean_en or clean_zh or task["title"],
                "examples": examples,
                "images": [],
                "initial_code": task.get("initial_code") or "",
                "solution": strip_intuition(raw_sol_zh),
                "solution_en": strip_intuition(raw_sol_en),
                "source_url": task.get("source_url") or "",
                "test_cases": [
                    {
                        "id": tc.get("id") or f"t{tc_idx}",
                        "name": tc.get("name") or f"Test {tc_idx}",
                        "code": tc.get("code") or "",
                        "enabled": bool(tc.get("enabled", True)),
                    }
                    for tc_idx, tc in enumerate(task.get("test_cases") or [], start=1)
                ],
            }
            if intuition:
                problem_entry["intuition"] = intuition
            problems.append(problem_entry)
        pack = {"format": "torchcode-problems", "version": 1, "problems": problems}
        matched_plans = [
            plan for plan in snapshot["study_plans"]
            if plan["items"] and len(plan["items"]) == len(custom_tasks)
            and all(item["task_id"] in key_by_task_id for item in plan["items"])
        ]
        if len(matched_plans) == 1:
            plan = matched_plans[0]
            sections = []
            for item in plan["items"]:
                sec_title = item.get("section") or plan["title"]
                if not sections or sections[-1]["title"] != sec_title:
                    sections.append({"title": sec_title, "title_en": item.get("section_en") or sec_title, "keys": []})
                sections[-1]["keys"].append(key_by_task_id[item["task_id"]])
            pack["study_plan"] = {
                "key": f"plan-{plan['id'][-8:]}",
                "title": plan["title"],
                "title_en": plan.get("title_en") or plan["title"],
                "description": plan.get("description") or "",
                "description_en": plan.get("description_en") or "",
                "category": plan.get("category") or "personal",
                "sections": sections,
            }
        return pack

    def export_backup(self, task_ids=None):
        with self.connection() as connection:
            next_number = int(connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()[0])
            images = export_images(connection)
            annotations = {}
            for row in connection.execute("SELECT task_id, payload FROM problem_annotations"):
                if task_ids is None or row["task_id"] in task_ids:
                    annotations.setdefault(row["task_id"], []).append(json.loads(row["payload"]))
            drawings = {}
            for row in connection.execute("SELECT task_id, payload FROM problem_drawings"):
                if task_ids is None or row["task_id"] in task_ids:
                    parsed = json.loads(row["payload"])
                    if isinstance(parsed, dict) and parsed.get("pages"):
                        drawings[row["task_id"]] = {"pages": parsed["pages"]}
        snapshot = self.snapshot()
        if task_ids is not None:
            snapshot, images = self._filter_backup_snapshot(snapshot, task_ids, images)
        return {"version": 1, "exported_at": timestamp(), "next_problem_number": next_number,
                "problem_annotations": annotations, "problem_drawings": drawings, 'images': images, **snapshot}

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

    def import_backup(self, backup, builtin_ids, *, overwrite_existing=True, include_progress=True):
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            import_images(connection, backup.get('images', []))
            existing_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
            backup_task_ids = {task["id"] for task in backup["custom_tasks"]}
            skipped_ids = set() if overwrite_existing else (backup_task_ids & existing_ids)
            written_ids = backup_task_ids - skipped_ids
            added_ids = written_ids - existing_ids
            replaced_ids = written_ids & existing_ids
            known_ids = builtin_ids | existing_ids | written_ids
            for task_id, titles in backup.get("task_titles", {}).items():
                if task_id in skipped_ids:
                    continue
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
                cat_kind = category.get("kind") or "domain"
                if matching:
                    connection.execute("""UPDATE categories SET created_at = COALESCE(created_at, ?),
                        name_zh = COALESCE(NULLIF(?, ''), name_zh), name_en = COALESCE(NULLIF(?, ''), name_en),
                        kind = COALESCE(NULLIF(?, ''), kind) WHERE id = ?""",
                        (created_at, name_zh, name_en, cat_kind, category_id))
                    continue
                connection.execute("""INSERT INTO categories (id, name, position, created_at, name_zh, name_en, kind)
                    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                    position = excluded.position, created_at = COALESCE(categories.created_at, excluded.created_at),
                    name_zh = excluded.name_zh, name_en = excluded.name_en, kind = excluded.kind""",
                    (category_id, category["name"], category["position"], created_at, name_zh or "", name_en or "", cat_kind))
            for category in backup["categories"]:
                raw_parent = category.get("parent_id")
                if not raw_parent:
                    continue
                mapped_id = category_map.get(category["id"])
                mapped_parent = category_map.get(raw_parent)
                if mapped_id and mapped_parent and mapped_id != mapped_parent:
                    connection.execute(
                        "UPDATE categories SET parent_id = ?, kind = 'topic' WHERE id = ?",
                        (mapped_parent, mapped_id),
                    )
            for task in backup["custom_tasks"]:
                if task["id"] in skipped_ids:
                    continue
                task = {**task, 'description': compact_images(connection, task['description'])}
                solution = task.get("solution")
                if solution is not None:
                    solution = compact_images(connection, solution)
                if task["id"] in builtin_ids:
                    raise ValueError("备份中的自建问题 ID 与内置题目冲突")
                problem_number = self._import_problem_number(connection, task, len(builtin_ids))
                connection.execute("""INSERT INTO custom_tasks
                    (id, title, description, solution, difficulty, initial_code, source_url, created_at, updated_at, test_cases_json,
                     tests_revision, problem_number, title_en, description_en, solution_en)
                    VALUES (:id, :title, :description, COALESCE(:solution, ''), :difficulty, :initial_code, :source_url, :created_at,
                            :updated_at, :test_cases_json, :tests_revision, :problem_number, :title_en, :description_en, :solution_en)
                    ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
                    solution = COALESCE(:solution, custom_tasks.solution),
                    difficulty = excluded.difficulty, initial_code = excluded.initial_code,
                    source_url = excluded.source_url, updated_at = excluded.updated_at,
                    title_en = COALESCE(NULLIF(excluded.title_en, ''), custom_tasks.title_en),
                    description_en = COALESCE(NULLIF(excluded.description_en, ''), custom_tasks.description_en),
                    solution_en = COALESCE(NULLIF(excluded.solution_en, ''), custom_tasks.solution_en),
                    test_cases_json = excluded.test_cases_json,
                    tests_revision = MAX(custom_tasks.tests_revision, excluded.tests_revision) + 1""",
                    {**task, "solution": solution, "test_cases_json": json.dumps(task.get("test_cases", []), ensure_ascii=False),
                     "tests_revision": task.get("tests_revision", 0), "problem_number": problem_number,
                     "title_en": task.get("title_en", ""),
                     "description_en": compact_images(connection, task.get("description_en", "")),
                     "solution_en": compact_images(connection, task.get("solution_en", ""))})
            assignments = {}
            for assignment in backup["task_categories"]:
                task_id, category_id = assignment["task_id"], assignment["category_id"]
                if task_id not in known_ids or category_id not in category_map:
                    raise ValueError("备份中存在无效的题目或分类关联")
                assignments.setdefault(task_id, []).append(category_map[category_id])
            for task_id in set(backup["task_ids"]) | written_ids | set(backup["progress"]) | set(assignments):
                if task_id in skipped_ids:
                    continue
                if task_id not in known_ids:
                    raise ValueError("备份中存在未知题目的记录")
                self._assign_categories(connection, task_id, assignments.get(task_id, []))
            written_progress = 0
            if include_progress:
                for task_id, annotations in backup.get("problem_annotations", {}).items():
                    if task_id in skipped_ids:
                        continue
                    if task_id not in known_ids:
                        raise ValueError("备份中存在未知题目的批注")
                    if len(annotations) > 300 or len({item["id"] for item in annotations}) != len(annotations):
                        raise ValueError("备份批注超过上限或包含重复 ID")
                    connection.execute("DELETE FROM problem_annotations WHERE task_id = ?", (task_id,))
                    connection.executemany(
                        "INSERT INTO problem_annotations (task_id, id, payload) VALUES (?, ?, ?)",
                        [(task_id, item["id"], json.dumps(item, ensure_ascii=False)) for item in annotations],
                    )
                for task_id, drawing_doc in backup.get("problem_drawings", {}).items():
                    if task_id in skipped_ids:
                        continue
                    if task_id not in known_ids:
                        raise ValueError("备份中存在未知题目的涂鸦记录")
                    raw_pages = drawing_doc.get("pages", {}) if isinstance(drawing_doc, dict) else {}
                    cleaned_pages, _ = sanitize_problem_drawings_pages(raw_pages)
                    encoded = json.dumps({"pages": cleaned_pages}, ensure_ascii=False, separators=(",", ":"))
                    if len(encoded.encode("utf-8")) > MAX_PROBLEM_DRAWINGS_BYTES:
                        raise ValueError("备份中的题目涂鸦超过大小上限")
                    connection.execute(
                        """INSERT INTO problem_drawings (task_id, payload) VALUES (?, ?)
                           ON CONFLICT(task_id) DO UPDATE SET payload = excluded.payload""",
                        (task_id, encoded),
                    )
                for task_id, progress in backup["progress"].items():
                    if task_id in skipped_ids:
                        continue
                    self._write_progress(connection, task_id, progress)
                    written_progress += 1
                for review in backup.get("learning_reviews", []):
                    if review["task_id"] in skipped_ids:
                        continue
                    if review["task_id"] not in known_ids:
                        raise ValueError("备份中存在未知题目的回顾记录")
                    write_review(connection, review)
            for plan in backup.get("study_plans", []):
                self._validate_study_plan_tasks(plan, known_ids)
                self._write_study_plan(connection, plan["id"], plan)
            next_number = int(connection.execute("SELECT value FROM metadata WHERE key = 'next_problem_number'").fetchone()[0])
            connection.execute("UPDATE metadata SET value = ? WHERE key = 'next_problem_number'",
                               (str(max(next_number, backup.get("next_problem_number") or next_number)),))
        return {
            "tasks": len(written_ids),
            "added": len(added_ids),
            "replaced": len(replaced_ids),
            "skipped": len(skipped_ids),
            "categories": len(category_map),
            "progress": written_progress,
        }

    def record_learning_event(self, event_type: str, task_id: str, error_kind: str = "", duration_ms: int = 0) -> None:
        with self.connection() as connection:
            connection.execute(
                """INSERT INTO learning_events (id, event_type, task_id, error_kind, duration_ms, created_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (uuid4().hex[:16], event_type[:40], task_id[:120], error_kind[:60], max(0, int(duration_ms)), timestamp()),
            )

    def learning_events_summary(self, limit: int = 200) -> dict:
        with self.connection() as connection:
            rows = connection.execute(
                "SELECT event_type, task_id, error_kind, duration_ms, created_at FROM learning_events ORDER BY created_at DESC LIMIT ?",
                (max(1, min(limit, 500)),),
            ).fetchall()
        passes = sum(1 for r in rows if r["event_type"] == "run_pass")
        fails = sum(1 for r in rows if r["event_type"] == "run_fail")
        error_counts: dict[str, int] = {}
        weak_tasks: dict[str, int] = {}
        for r in rows:
            if r["event_type"] == "run_fail":
                kind = r["error_kind"] or "AssertionError"
                error_counts[kind] = error_counts.get(kind, 0) + 1
                weak_tasks[r["task_id"]] = weak_tasks.get(r["task_id"], 0) + 1
        top_errors = [
            {"kind": k, "count": c}
            for k, c in sorted(error_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
        ]
        review_queue = [
            {"task_id": tid, "failures": cnt}
            for tid, cnt in sorted(weak_tasks.items(), key=lambda kv: (-kv[1], kv[0]))[:6]
        ]
        return {
            "total_events": len(rows),
            "passes": passes,
            "fails": fails,
            "pass_rate": round(passes / (passes + fails), 3) if (passes + fails) else None,
            "top_errors": top_errors,
            "review_queue": review_queue,
        }
