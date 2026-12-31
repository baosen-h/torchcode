"""Shared wish pool: a light requirement queue that local agents consume through a valve.

Design notes (deviations from the original proposal, made after reading this codebase):

* The site has no ``.env`` static-token API and every account gets its own library
  database, so a shared pool lives in its own SQLite file next to ``library.db``
  (``library.wishes.db``) instead of inside the per-account ``LibraryStore``.
* Agents authenticate with ``Authorization: Bearer $TORCHCODE_WISH_TOKEN``; the
  browser keeps using the normal account session. Members may read, only the
  owner (or the agent token) may mutate.
* ``consume_top_n`` counts *remaining claims*, not list positions, and it is only
  decremented when a claim actually succeeds.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, model_validator

from api.auth import WISH_REVIEW_PATH, WISH_REVIEW_PREFIX, digest, wish_review_key
from api.library import timestamp

WishStatus = Literal["draft", "ready", "running", "in_review", "done", "blocked"]
WishScope = Literal["ui", "api", "docs", "course", "ops"]
WishScopeInput = Literal["auto", "ui", "api", "docs", "course", "ops"]

STATUSES = ("draft", "ready", "running", "in_review", "done", "blocked")
SCOPES = ("ui", "api", "docs", "course", "ops")


def infer_wish_scope(title: str, spec_md: str = "") -> WishScope:
    """Infer the most accurate domain scope from a wish's title and spec."""
    text = f"{title or ''}\n{spec_md or ''}".lower()
    # 1. Runtime / WSL / GPU / Companion / Cross-PC / Agent Ops
    ops_hits = sum(
        1 for kw in (
            "wsl", "gpu", "cuda", ".venv", "venv", "本机伴侣", "本机直跑", "another pc",
            ".bat", "powershell", "garbled", "乱码", "vps", "deploy", "部署",
            "agent", "concurrent", "并发", "batch", "serval job", "take the job",
            "自动消费", "torchcode_local", "运行环境", "local companion",
        ) if kw in text
    )
    # 2. Standards / Docs / Bookshelf / Notes / PDF
    docs_hits = sum(
        1 for kw in (
            "standard", "标准", ".md", "dailynew", "dailynews", "书架", "bookshelf",
            "document", "文档", "notes", "笔记", "批注", "pdf", "阅读",
        ) if kw in text
    )
    # 3. Problem Bank / Course / Import / Coding
    course_hits = sum(
        1 for kw in (
            "random problem", "随机推荐", "题库", "题目", "批量导入", "problem-import",
            "题解", "题集", "study plan", "webai code", "刷题", "测试用例",
        ) if kw in text
    )
    # 4. API / Persistence / Prompt / Data State
    api_hits = sum(
        1 for kw in (
            "prompt", "提示词", "remeber", "remember", "记住", "记忆",
            "handoff", "feedback", "回复", "401", "sqlite", "api", "database",
            "japan", "japanese", "日语", "中英文", "分类", "界面与体", "界面与体检",
        ) if kw in text
    )
    # Explicit UI / Visual Asset / Layout signals
    ui_hits = sum(
        1 for kw in (
            "ui", "icon", "图标", "font", "字体", "effect", "特效", "asset", "assert",
            "视觉资产", "wallpaper", "壁纸", "nano banana", "layout", "fold", "折叠",
            "border", "gemini", "one screen", "一屏", "overflow", "ugly", "messy",
            "line", "height", "hight", "anime", "visual", "label",
        ) if kw in text
    )
    # Strong title-level overrides for crystal-clear categories
    title_low = (title or "").lower()
    if any(kw in title_low for kw in ("wsl", "gpu", "another pc", "garbled", "本机伴侣", "本机直跑", "take the job", "serval job", "agent-friendly")):
        return "ops"
    if any(kw in title_low for kw in ("standard", "notes", "书架", "document")):
        return "docs"
    if any(kw in title_low for kw in ("random problem", "other type code", "webai code")):
        return "course"
    if any(kw in title_low for kw in ("prompt", "handoff", "remeber", "remember", "japan", "界面与体")):
        return "api"
    scores = [
        ("ops", ops_hits),
        ("docs", docs_hits),
        ("course", course_hits),
        ("api", api_hits),
        ("ui", ui_hits),
    ]
    best_scope, best_score = max(scores, key=lambda pair: pair[1])
    return best_scope if best_score > 0 else "ui"
OPEN_STATUSES = ("ready", "running", "in_review")
MAX_SPEC_CHARS = 20_000
MAX_TITLE_CHARS = 120
MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
MAX_ATTACHMENTS = 12
MAX_CONCURRENCY = 2
MAX_IN_REVIEW = 3
MAX_BATCH_SIZE = 10
DEFAULT_BATCH_SIZE = 3
UNSAFE_NAME = re.compile(r"[^A-Za-z0-9._\u4e00-\u9fff-]+")
IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}


class WishCreate(BaseModel):
    model_config = {"extra": "forbid"}
    title: str = Field(min_length=1, max_length=MAX_TITLE_CHARS)
    spec_md: str = Field(default="", max_length=MAX_SPEC_CHARS)
    scope: WishScopeInput = "auto"
    priority: int = Field(default=3, ge=1, le=5)
    status: Literal["draft", "ready"] = "ready"
    pin: bool = False
    target_execution: bool = False


class WishUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    target_execution: bool = False
    title: str | None = Field(default=None, min_length=1, max_length=MAX_TITLE_CHARS)
    spec_md: str | None = Field(default=None, max_length=MAX_SPEC_CHARS)
    scope: WishScope | None = None
    priority: int | None = Field(default=None, ge=1, le=5)
    status: WishStatus | None = None
    error_log: str | None = Field(default=None, max_length=4000)
    notes: str | None = Field(default=None, max_length=2000)


class WishClaim(BaseModel):
    model_config = {"extra": "forbid"}
    model: str = Field(min_length=1, max_length=60)
    limit: int | None = Field(default=None, ge=1, le=MAX_BATCH_SIZE)
    batch: bool = False


class WishDone(BaseModel):
    model_config = {"extra": "forbid"}
    pr_url: str = Field(default="", max_length=500)
    note: str = Field(default="", max_length=2000)
    merged: bool = False
    feedback_replies: dict[str, str] = Field(default_factory=dict)


class WishBlock(BaseModel):
    model_config = {"extra": "forbid"}
    reason: str = Field(min_length=1, max_length=4000)


class WishFeedback(BaseModel):
    model_config = {"extra": "forbid"}
    feel: str = Field(min_length=1, max_length=MAX_SPEC_CHARS)
    reopen: bool = True


class WishFeedbackEdit(BaseModel):
    model_config = {"extra": "forbid"}
    feel: str = Field(min_length=1, max_length=MAX_SPEC_CHARS)


class WishConfigUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    auto_consume: bool | None = None
    consume_top_n: int | None = Field(default=None, ge=0, le=50)
    target_wish_id: str | None = Field(default=None, max_length=64)
    clear_target: bool = False
    max_concurrency: int | None = Field(default=None, ge=1, le=MAX_CONCURRENCY)
    max_in_review: int | None = Field(default=None, ge=1, le=MAX_IN_REVIEW)
    max_batch_size: int | None = Field(default=None, ge=1, le=MAX_BATCH_SIZE)


class WishReorder(BaseModel):
    model_config = {"extra": "forbid"}
    ids: list[str] = Field(min_length=1, max_length=500)


class WishReviewSelection(BaseModel):
    wish_ids: list[str] = Field(default_factory=list)
    mode: Literal["selected", "latest", "all"] = "selected"

    @model_validator(mode="after")
    def validate_selection(self):
        if (self.mode == "selected") != bool(self.wish_ids):
            raise ValueError("Choose wish IDs only for selected-wish access.")
        return self


class WishReviewAccessCreate(WishReviewSelection):
    label: str = Field(min_length=1, max_length=80, pattern=r"\S")
    expires_in_days: int = Field(default=30, ge=1, le=90)


WISH_REVIEW_HEADERS = {"Cache-Control": "private, no-store"}


def safe_filename(name: str) -> str:
    cleaned = UNSAFE_NAME.sub("_", (name or "file").strip())[:80].strip("._") or "file"
    return cleaned


class WishStore:
    """SQLite-backed wish pool shared by the web UI and local agents."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self.attachments_dir = self.path.with_suffix(".attachments")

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
                self.path.parent.mkdir(parents=True, exist_ok=True)
        finally:
            connection.close()

    def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript("""
                CREATE TABLE IF NOT EXISTS wishes (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    spec_md TEXT NOT NULL DEFAULT '',
                    scope TEXT NOT NULL DEFAULT 'ui',
                    priority INTEGER NOT NULL DEFAULT 3,
                    rank INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'draft',
                    claimed_by_model TEXT NOT NULL DEFAULT '',
                    branch_name TEXT NOT NULL DEFAULT '',
                    pr_url TEXT NOT NULL DEFAULT '',
                    error_log TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    started_at TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS wishes_by_rank ON wishes(status, rank);
                CREATE TABLE IF NOT EXISTS wish_attachments (
                    id TEXT PRIMARY KEY,
                    wish_id TEXT NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
                    filename TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    mime_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS wish_attachments_by_wish ON wish_attachments(wish_id);
                CREATE TABLE IF NOT EXISTS wish_feedbacks (
                    id TEXT PRIMARY KEY,
                    wish_id TEXT NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
                    feel TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'active',
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS wish_feedbacks_by_wish ON wish_feedbacks(wish_id, created_at);
                CREATE TABLE IF NOT EXISTS wishlist_config (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    auto_consume INTEGER NOT NULL DEFAULT 0,
                    consume_top_n INTEGER NOT NULL DEFAULT 0,
                    target_wish_id TEXT,
                    max_concurrency INTEGER NOT NULL DEFAULT 1,
                    max_in_review INTEGER NOT NULL DEFAULT 3,
                    max_batch_size INTEGER NOT NULL DEFAULT 3
                );
                INSERT OR IGNORE INTO wishlist_config (id) VALUES (1);
                CREATE TABLE IF NOT EXISTS wish_review_grants (
                    id TEXT PRIMARY KEY,
                    token_digest TEXT NOT NULL UNIQUE,
                    label TEXT NOT NULL,
                    expires_at INTEGER NOT NULL,
                    mode TEXT NOT NULL DEFAULT 'selected'
                );
                CREATE TABLE IF NOT EXISTS wish_review_grant_items (
                    grant_id TEXT NOT NULL REFERENCES wish_review_grants(id) ON DELETE CASCADE,
                    wish_id TEXT NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
                    PRIMARY KEY (grant_id, wish_id)
                );
                CREATE INDEX IF NOT EXISTS wish_review_grant_items_by_wish ON wish_review_grant_items(wish_id);
            """)
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(wishlist_config)")}
            grant_columns = {row["name"] for row in connection.execute("PRAGMA table_info(wish_review_grants)")}
            if "mode" not in grant_columns:
                connection.execute("ALTER TABLE wish_review_grants ADD COLUMN mode TEXT NOT NULL DEFAULT 'selected'")
            if "max_batch_size" not in columns:
                connection.execute(
                    f"ALTER TABLE wishlist_config ADD COLUMN max_batch_size INTEGER NOT NULL DEFAULT {DEFAULT_BATCH_SIZE}"
                )
            att_columns = {row["name"] for row in connection.execute("PRAGMA table_info(wish_attachments)")}
            if "feedback_id" not in att_columns:
                connection.execute(
                    "ALTER TABLE wish_attachments ADD COLUMN feedback_id TEXT NOT NULL DEFAULT ''"
                )
            fb_columns = {row["name"] for row in connection.execute("PRAGMA table_info(wish_feedbacks)")}
            if "agent_reply" not in fb_columns:
                connection.execute(
                    "ALTER TABLE wish_feedbacks ADD COLUMN agent_reply TEXT NOT NULL DEFAULT ''"
                )
            if "resolved_at" not in fb_columns:
                connection.execute(
                    "ALTER TABLE wish_feedbacks ADD COLUMN resolved_at TEXT NOT NULL DEFAULT ''"
                )
            if "resolved_by_model" not in fb_columns:
                connection.execute(
                    "ALTER TABLE wish_feedbacks ADD COLUMN resolved_by_model TEXT NOT NULL DEFAULT ''"
                )

    # ---------- helpers ----------

    def wish_row(self, connection, wish_id: str):
        row = connection.execute("SELECT * FROM wishes WHERE id = ?", (wish_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "许愿不存在，可能已被删除。")
        return row

    def config_row(self, connection):
        row = connection.execute("SELECT * FROM wishlist_config WHERE id = 1").fetchone()
        if row is None:
            connection.execute("INSERT OR IGNORE INTO wishlist_config (id) VALUES (1)")
            row = connection.execute("SELECT * FROM wishlist_config WHERE id = 1").fetchone()
        return row

    def next_rank(self, connection) -> int:
        row = connection.execute("SELECT COALESCE(MAX(rank), 0) FROM wishes").fetchone()
        return int(row[0]) + 1

    def attachments(self, connection, wish_id: str, feedback_id: str | None = None):
        if feedback_id is None:
            rows = connection.execute(
                "SELECT * FROM wish_attachments WHERE wish_id = ? ORDER BY created_at ASC", (wish_id,)
            )
        else:
            rows = connection.execute(
                "SELECT * FROM wish_attachments WHERE wish_id = ? AND COALESCE(feedback_id, '') = ? ORDER BY created_at ASC",
                (wish_id, feedback_id),
            )
        return [
            {
                "id": row["id"],
                "filename": row["filename"],
                "mime_type": row["mime_type"],
                "size_bytes": row["size_bytes"],
                "created_at": row["created_at"],
                "feedback_id": row["feedback_id"] if "feedback_id" in row.keys() else "",
                "url": f"/api/wishes/{wish_id}/attachments/{row['id']}",
            }
            for row in rows
        ]

    def feedbacks(self, connection, wish_id: str):
        return [
            {
                "id": row["id"],
                "feel": row["feel"],
                "status": row["status"],
                "created_at": row["created_at"],
                "agent_reply": row["agent_reply"] if "agent_reply" in row.keys() else "",
                "resolved_at": row["resolved_at"] if "resolved_at" in row.keys() else "",
                "resolved_by_model": row["resolved_by_model"] if "resolved_by_model" in row.keys() else "",
                "attachments": self.attachments(connection, wish_id, feedback_id=row["id"]),
            }
            for row in connection.execute(
                "SELECT id, feel, status, created_at, agent_reply, resolved_at, resolved_by_model FROM wish_feedbacks WHERE wish_id = ? ORDER BY created_at ASC",
                (wish_id,),
            )
        ]

    def review_access(self) -> list[dict]:
        with self.connection() as connection:
            rows = connection.execute(
                """SELECT grants.id, grants.label, grants.expires_at, grants.mode, GROUP_CONCAT(items.wish_id) AS wish_ids
                   FROM wish_review_grants AS grants
                   LEFT JOIN wish_review_grant_items AS items ON items.grant_id = grants.id
                   WHERE grants.expires_at > ?
                   GROUP BY grants.id ORDER BY grants.expires_at DESC, grants.label""",
                (int(time.time()),),
            )
            return [dict(row) | {"wish_ids": sorted((row["wish_ids"] or "").split(",")) if row["wish_ids"] else []}
                    for row in rows]

    def replace_review_selection(self, connection, grant_id: str, wish_ids: list[str]) -> list[str]:
        ids = sorted(set(wish_ids))
        connection.execute("DELETE FROM wish_review_grant_items WHERE grant_id = ?", (grant_id,))
        inserted = connection.executemany(
            """INSERT INTO wish_review_grant_items (grant_id, wish_id)
               SELECT ?, id FROM wishes WHERE id = ? AND status <> 'draft'""",
            ((grant_id, wish_id) for wish_id in ids),
        )
        if inserted.rowcount != len(ids):
            raise HTTPException(422, "Select existing wishes that are out of draft.")
        return ids

    def issue_review_access(self, body: WishReviewAccessCreate) -> dict:
        token = WISH_REVIEW_PREFIX + secrets.token_urlsafe(32)
        grant_id = uuid4().hex
        now = int(time.time())
        expires_at = now + body.expires_in_days * 86400
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("DELETE FROM wish_review_grants WHERE expires_at <= ?", (now,))
            connection.execute(
                "INSERT INTO wish_review_grants (id, token_digest, label, expires_at, mode) VALUES (?, ?, ?, ?, ?)",
                (grant_id, digest(token), body.label.strip(), expires_at, body.mode),
            )
            wish_ids = self.replace_review_selection(connection, grant_id, body.wish_ids)
        return {
            "id": grant_id,
            "token": token,
            "label": body.label.strip(),
            "expires_at": expires_at,
            "mode": body.mode,
            "wish_ids": wish_ids,
        }

    def update_review_access(self, grant_id: str, body: WishReviewSelection) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT id, label, expires_at FROM wish_review_grants WHERE id = ? AND expires_at > ?",
                (grant_id, int(time.time())),
            ).fetchone()
            if row is None:
                raise HTTPException(404, "The reviewer key is no longer active.")
            wish_ids = self.replace_review_selection(connection, grant_id, body.wish_ids)
            connection.execute("UPDATE wish_review_grants SET mode = ? WHERE id = ?", (body.mode, grant_id))
            return dict(row) | {"wish_ids": wish_ids, "mode": body.mode}

    def revoke_review_access(self, grant_id: str) -> None:
        with self.connection() as connection:
            connection.execute("DELETE FROM wish_review_grants WHERE id = ?", (grant_id,))

    def shared_wishes(self, token_digest: str) -> list[dict] | None:
        with self.connection() as connection:
            connection.execute("BEGIN")
            grant = connection.execute(
                "SELECT id, mode FROM wish_review_grants WHERE token_digest = ? AND expires_at > ?",
                (token_digest, int(time.time())),
            ).fetchone()
            if grant is None:
                return None
            fields = "wishes.id, wishes.title, wishes.spec_md, wishes.scope, wishes.status, wishes.updated_at"
            if grant["mode"] == "latest":
                rows = connection.execute(f"SELECT {fields} FROM wishes WHERE status <> 'draft' "
                                          "ORDER BY created_at DESC, id DESC LIMIT 1")
            elif grant["mode"] == "all":
                rows = connection.execute(f"SELECT {fields} FROM wishes WHERE status <> 'draft' "
                                          "ORDER BY updated_at DESC, id")
            else:
                rows = connection.execute(
                    f"""SELECT {fields} FROM wish_review_grant_items AS items
                        JOIN wishes ON wishes.id = items.wish_id
                        WHERE items.grant_id = ? AND wishes.status <> 'draft'
                        ORDER BY wishes.updated_at DESC, wishes.id""",
                    (grant["id"],),
                )
            return [dict(row) for row in rows]

    def running_scopes(self, connection) -> set[str]:
        return {row["scope"] for row in connection.execute("SELECT DISTINCT scope FROM wishes WHERE status = 'running'")}

    def eligible_ready(self, connection, scopes: set[str]):
        return [
            row
            for row in connection.execute("SELECT * FROM wishes WHERE status = 'ready' ORDER BY rank ASC, created_at ASC")
            if row["scope"] not in scopes
        ]

    def window_rank(self, connection, config, scopes: set[str]):
        """Rank of the last wish the valve may still hand out (None when nothing is consumable)."""
        if not config["auto_consume"] or config["consume_top_n"] <= 0:
            return None
        ready = self.eligible_ready(connection, scopes)
        if not ready:
            return None
        window = min(int(config["consume_top_n"]), len(ready))
        return int(ready[window - 1]["rank"])

    def snapshot(self) -> dict:
        with self.connection() as connection:
            config = self.config_row(connection)
            scopes = self.running_scopes(connection)
            wishes = []
            for row in connection.execute("SELECT * FROM wishes ORDER BY rank ASC, created_at ASC"):
                wish = dict(row)
                wish["attachments"] = self.attachments(connection, wish["id"])
                wish["feedbacks"] = self.feedbacks(connection, wish["id"])
                wishes.append(wish)
            counts = {status: 0 for status in STATUSES}
            for wish in wishes:
                counts[wish["status"]] = counts.get(wish["status"], 0) + 1
            return {
                "wishes": wishes,
                "config": {
                    "auto_consume": bool(config["auto_consume"]),
                    "consume_top_n": int(config["consume_top_n"]),
                    "target_wish_id": config["target_wish_id"] or "",
                    "max_concurrency": int(config["max_concurrency"]),
                    "max_in_review": int(config["max_in_review"]),
                    "max_batch_size": int(config["max_batch_size"]) if "max_batch_size" in config.keys() else DEFAULT_BATCH_SIZE,
                },
                "telemetry": {
                    "running": counts["running"],
                    "in_review": counts["in_review"],
                    "ready": counts["ready"],
                    "blocked": counts["blocked"],
                    "done": counts["done"],
                    "draft": counts["draft"],
                    "total": len(wishes),
                },
                "window_rank": self.window_rank(connection, config, scopes),
                "scopes_in_flight": sorted(scopes),
            }

    # ---------- mutations ----------

    def create(self, body: WishCreate) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            now = timestamp()
            wish_id = uuid4().hex[:12]
            rank = 0 if body.pin or body.target_execution else self.next_rank(connection)
            if body.pin or body.target_execution:
                connection.execute("UPDATE wishes SET rank = rank + 1")
            resolved_scope = infer_wish_scope(body.title, body.spec_md) if body.scope == "auto" else body.scope
            connection.execute(
                """INSERT INTO wishes (id, title, spec_md, scope, priority, rank, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (wish_id, body.title.strip(), body.spec_md.strip(), resolved_scope, body.priority, rank, body.status, now, now),
            )
            if body.target_execution and body.status == "ready":
                connection.execute(
                    "UPDATE wishlist_config SET auto_consume = 1, target_wish_id = ?, consume_top_n = 0 WHERE id = 1",
                    (wish_id,),
                )
        return {**self.snapshot(), "created_wish_id": wish_id}

    def update(self, wish_id: str, body: WishUpdate) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            wish = self.wish_row(connection, wish_id)
            fields = {key: value for key, value in body.model_dump(exclude={"target_execution"}).items() if value is not None}
            if body.target_execution:
                if fields.get("status", wish["status"]) != "ready":
                    raise HTTPException(409, "只有待认领许愿可以指定执行。")
                connection.execute(
                    "UPDATE wishlist_config SET auto_consume = 1, target_wish_id = ?, consume_top_n = 0 WHERE id = 1",
                    (wish_id,),
                )
            if fields:
                if "title" in fields:
                    cleaned_title = fields["title"].strip()
                    if not cleaned_title:
                        raise HTTPException(400, "标题不能为空。")
                    fields["title"] = cleaned_title
                fields["updated_at"] = timestamp()
                assignments = ", ".join(f"{key} = ?" for key in fields)
                connection.execute(f"UPDATE wishes SET {assignments} WHERE id = ?", (*fields.values(), wish_id))
        return self.snapshot()

    def delete(self, wish_id: str) -> dict:
        failure = None
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            attachments = connection.execute(
                "SELECT id, file_path FROM wish_attachments WHERE wish_id = ?", (wish_id,)
            ).fetchall()
            for row in attachments:
                try:
                    Path(row["file_path"]).unlink(missing_ok=True)
                except OSError as error:
                    failure = error
                    break
                connection.execute("DELETE FROM wish_attachments WHERE id = ? AND wish_id = ?", (row["id"], wish_id))
            if failure is None:
                connection.execute("DELETE FROM wishes WHERE id = ?", (wish_id,))
                connection.execute(
                    "UPDATE wishlist_config SET target_wish_id = NULL, auto_consume = 0 WHERE target_wish_id = ?",
                    (wish_id,),
                )
        if failure is not None:
            raise HTTPException(503, "附件删除失败，请稍后重试。") from failure
        return self.snapshot()

    def delete_attachment(self, wish_id: str, attachment_id: str) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT file_path FROM wish_attachments WHERE wish_id = ? AND id = ?", (wish_id, attachment_id)
            ).fetchone()
            if row is not None:
                try:
                    Path(row["file_path"]).unlink(missing_ok=True)
                except OSError as error:
                    raise HTTPException(503, "附件删除失败，请稍后重试。") from error
                connection.execute(
                    "DELETE FROM wish_attachments WHERE wish_id = ? AND id = ?", (wish_id, attachment_id)
                )
        return self.snapshot()

    def reorder(self, ids: list[str]) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            known = {row["id"] for row in connection.execute("SELECT id FROM wishes")}
            unknown = [wish_id for wish_id in ids if wish_id not in known]
            if unknown:
                raise HTTPException(404, f"许愿不存在：{', '.join(unknown)}")
            now = timestamp()
            for index, wish_id in enumerate(ids):
                connection.execute("UPDATE wishes SET rank = ?, updated_at = ? WHERE id = ?", (index + 1, now, wish_id))
        return self.snapshot()

    def claim(self, model: str, *, limit: int | None = None, batch: bool = False) -> tuple[list[dict], str]:
        """Atomically take one or a batch of consumable wishes. Returns (wishes, reason_when_empty)."""
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            config = self.config_row(connection)
            if not config["auto_consume"]:
                return [], "消费阀门已关闭。"
            running = connection.execute("SELECT COUNT(*) FROM wishes WHERE status = 'running'").fetchone()[0]
            in_review = connection.execute("SELECT COUNT(*) FROM wishes WHERE status = 'in_review'").fetchone()[0]
            if running >= int(config["max_concurrency"]):
                return [], f"并发已满（{running}/{config['max_concurrency']}）。"
            if in_review >= int(config["max_in_review"]):
                return [], f"待审已满（{in_review}/{config['max_in_review']}）。"
            scopes = self.running_scopes(connection)
            target = config["target_wish_id"]
            configured_batch = int(config["max_batch_size"]) if "max_batch_size" in config.keys() else DEFAULT_BATCH_SIZE
            chosen_rows = []
            if target:
                row = connection.execute("SELECT * FROM wishes WHERE id = ?", (target,)).fetchone()
                if row is None:
                    connection.execute("UPDATE wishlist_config SET target_wish_id = NULL, auto_consume = 0 WHERE id = 1")
                    return [], "指定的许愿已被删除，阀门已关闭。"
                if row["status"] != "ready":
                    return [], f"指定的许愿当前状态是 {row['status']}，无法认领。"
                if row["scope"] in scopes:
                    return [], "同一 scope 正在执行，请稍后再试。"
                chosen_rows = [row]
            else:
                remaining = int(config["consume_top_n"])
                if remaining <= 0:
                    return [], "允许消费的条数已用完。"
                eligible = self.eligible_ready(connection, scopes)
                if not eligible:
                    return [], "没有可认领的条目（可能都在执行中或同 scope 冲突）。"
                if limit is not None:
                    take_max = min(limit, configured_batch, remaining)
                elif batch:
                    take_max = min(configured_batch, remaining)
                else:
                    take_max = 1
                chosen_rows = eligible[: max(1, take_max)]
            now = timestamp()
            claimed: list[dict] = []
            for chosen in chosen_rows:
                branch = f"wish/{chosen['id']}"
                connection.execute(
                    """UPDATE wishes SET status = 'running', claimed_by_model = ?, branch_name = ?, started_at = ?, updated_at = ?
                       WHERE id = ? AND status = 'ready'""",
                    (model.strip(), branch, now, now, chosen["id"]),
                )
                wish = dict(connection.execute("SELECT * FROM wishes WHERE id = ?", (chosen["id"],)).fetchone())
                wish["attachments"] = self.attachments(connection, wish["id"])
                wish["feedbacks"] = self.feedbacks(connection, wish["id"])
                claimed.append(wish)
            if target:
                connection.execute("UPDATE wishlist_config SET target_wish_id = NULL, auto_consume = 0 WHERE id = 1")
            else:
                left = max(0, int(config["consume_top_n"]) - len(claimed))
                connection.execute(
                    "UPDATE wishlist_config SET consume_top_n = ?, auto_consume = ? WHERE id = 1",
                    (left, 1 if left > 0 else 0),
                )
        return claimed, ""

    def finish(self, wish_id: str, body: WishDone) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = self.wish_row(connection, wish_id)
            now = timestamp()
            note_text = body.note.strip()
            model_name = (row["claimed_by_model"] or "").strip()
            next_status = "done" if (body.merged or not body.pr_url.strip()) else "in_review"
            active_rows = (
                connection.execute(
                    "SELECT id FROM wish_feedbacks WHERE wish_id = ? AND status = 'active' ORDER BY created_at ASC",
                    (wish_id,),
                ).fetchall()
                if next_status == "done"
                else []
            )
            existing_notes = (row["notes"] or "").strip()
            # Keep Round-1 delivery summary intact when resolving later feedback rounds
            # so `wishes.notes` never duplicates `wish_feedbacks.agent_reply`.
            next_notes = existing_notes if (active_rows and existing_notes) else note_text
            connection.execute(
                "UPDATE wishes SET status = ?, pr_url = ?, notes = ?, updated_at = ? WHERE id = ?",
                (next_status, body.pr_url.strip(), next_notes, now, wish_id),
            )
            for fb_row in active_rows:
                fb_id = fb_row["id"]
                specific_reply = (body.feedback_replies.get(fb_id) or note_text).strip()[:4000]
                connection.execute(
                    """UPDATE wish_feedbacks
                       SET status = 'resolved', agent_reply = ?, resolved_at = ?, resolved_by_model = ?
                       WHERE id = ?""",
                    (specific_reply, now, model_name, fb_id),
                )
        return self.snapshot()

    def block(self, wish_id: str, body: WishBlock) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self.wish_row(connection, wish_id)
            connection.execute(
                "UPDATE wishes SET status = 'blocked', error_log = ?, updated_at = ? WHERE id = ?",
                (body.reason.strip(), timestamp(), wish_id),
            )
        return self.snapshot()

    def release(self, wish_id: str) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = self.wish_row(connection, wish_id)
            if row["status"] != "running":
                raise HTTPException(409, "只有执行中的许愿可以释放。")
            connection.execute(
                """UPDATE wishes SET status = 'ready', claimed_by_model = '', branch_name = '', started_at = '', updated_at = ?
                   WHERE id = ?""",
                (timestamp(), wish_id),
            )
        return self.snapshot()

    def add_feedback(self, wish_id: str, body: WishFeedback) -> dict:
        feel = body.feel.strip()
        if not feel:
            raise HTTPException(400, "请先写下你的体验反馈。")
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self.wish_row(connection, wish_id)
            now = timestamp()
            feedback_id = uuid4().hex[:12]
            connection.execute(
                """INSERT INTO wish_feedbacks (id, wish_id, feel, status, created_at)
                   VALUES (?, ?, ?, 'active', ?)""",
                (feedback_id, wish_id, feel, now),
            )
            if body.reopen:
                connection.execute("UPDATE wishes SET rank = rank + 1 WHERE id != ?", (wish_id,))
                connection.execute(
                    """UPDATE wishes
                       SET status = 'ready', rank = 0,
                           claimed_by_model = '', branch_name = '', error_log = '', started_at = '', updated_at = ?
                       WHERE id = ?""",
                    (now, wish_id),
                )
                config = self.config_row(connection)
                if config["auto_consume"] and not config["target_wish_id"] and int(config["consume_top_n"]) <= 0:
                    connection.execute("UPDATE wishlist_config SET consume_top_n = 1 WHERE id = 1")
            else:
                connection.execute(
                    "UPDATE wishes SET updated_at = ? WHERE id = ?",
                    (now, wish_id),
                )
        return {**self.snapshot(), "created_feedback_id": feedback_id}

    def edit_feedback(self, wish_id: str, feedback_id: str, body: WishFeedbackEdit) -> dict:
        feel = body.feel.strip()
        if not feel:
            raise HTTPException(400, "反馈内容不能为空。")
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self.wish_row(connection, wish_id)
            row = connection.execute(
                "SELECT id, status FROM wish_feedbacks WHERE id = ? AND wish_id = ?",
                (feedback_id, wish_id),
            ).fetchone()
            if row is None:
                raise HTTPException(404, "体验反馈不存在。")
            if row["status"] != "active":
                raise HTTPException(409, "历史反馈不可修改，仅可修改当前待处理的反馈。")
            now = timestamp()
            connection.execute(
                "UPDATE wish_feedbacks SET feel = ? WHERE id = ? AND wish_id = ?",
                (feel, feedback_id, wish_id),
            )
            connection.execute("UPDATE wishes SET updated_at = ? WHERE id = ?", (now, wish_id))
        return self.snapshot()

    def cancel_feedback(self, wish_id: str) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = self.wish_row(connection, wish_id)
            now = timestamp()
            latest = connection.execute(
                "SELECT id FROM wish_feedbacks WHERE wish_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
                (wish_id,),
            ).fetchone()
            updated_spec = (row["spec_md"] or "").rstrip()
            if latest is not None:
                connection.execute(
                    "UPDATE wish_feedbacks SET status = 'canceled' WHERE id = ?",
                    (latest["id"],),
                )
            else:
                # Backward-compatible cleanup for legacy inline '## 体验反馈（' entries
                marker = "\n\n## 体验反馈（"
                idx = updated_spec.rfind(marker)
                if idx >= 0:
                    updated_spec = updated_spec[:idx].rstrip()
                elif updated_spec.startswith("## 体验反馈（"):
                    updated_spec = ""
            remaining_active = connection.execute(
                "SELECT COUNT(*) FROM wish_feedbacks WHERE wish_id = ? AND status = 'active'",
                (wish_id,),
            ).fetchone()[0]
            restored_status = "ready" if remaining_active > 0 else ("done" if (row["notes"] or "").strip() else "draft")
            connection.execute(
                """UPDATE wishes
                   SET spec_md = ?, status = ?, claimed_by_model = '', branch_name = '', started_at = '', updated_at = ?
                   WHERE id = ?""",
                (updated_spec, restored_status, now, wish_id),
            )
            if restored_status != "ready":
                connection.execute(
                    "UPDATE wishlist_config SET target_wish_id = NULL WHERE target_wish_id = ?",
                    (wish_id,),
                )
        return self.snapshot()

    def update_config(self, body: WishConfigUpdate) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            config = self.config_row(connection)
            auto_consume = int(config["auto_consume"])
            consume_top_n = int(config["consume_top_n"])
            target = config["target_wish_id"] or ""
            max_concurrency = int(config["max_concurrency"])
            max_in_review = int(config["max_in_review"])
            max_batch_size = int(config["max_batch_size"]) if "max_batch_size" in config.keys() else DEFAULT_BATCH_SIZE
            if body.clear_target:
                target = ""
            elif body.target_wish_id is not None:
                target = body.target_wish_id
            if body.auto_consume is not None:
                auto_consume = 1 if body.auto_consume else 0
            if body.consume_top_n is not None:
                consume_top_n = body.consume_top_n
            if body.max_concurrency is not None:
                max_concurrency = body.max_concurrency
            if body.max_in_review is not None:
                max_in_review = body.max_in_review
            if body.max_batch_size is not None:
                max_batch_size = body.max_batch_size
            if target:
                row = connection.execute("SELECT status FROM wishes WHERE id = ?", (target,)).fetchone()
                if row is None:
                    raise HTTPException(404, "指定的许愿不存在。")
                auto_consume = 1
                consume_top_n = 0
            connection.execute(
                """UPDATE wishlist_config
                   SET auto_consume = ?, consume_top_n = ?, target_wish_id = ?, max_concurrency = ?, max_in_review = ?, max_batch_size = ?
                   WHERE id = 1""",
                (auto_consume, consume_top_n, target or None, max_concurrency, max_in_review, max_batch_size),
            )
        return self.snapshot()

    def add_attachment(self, wish_id: str, filename: str, mime_type: str, content: bytes, feedback_id: str = "") -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self.wish_row(connection, wish_id)
            clean_feedback_id = (feedback_id or "").strip()
            if clean_feedback_id:
                fb = connection.execute(
                    "SELECT id FROM wish_feedbacks WHERE id = ? AND wish_id = ?",
                    (clean_feedback_id, wish_id),
                ).fetchone()
                if fb is None:
                    raise HTTPException(404, "关联的体验反馈不存在。")
            used = connection.execute("SELECT COUNT(*) FROM wish_attachments WHERE wish_id = ?", (wish_id,)).fetchone()[0]
            if used >= MAX_ATTACHMENTS:
                raise HTTPException(413, f"每条许愿最多 {MAX_ATTACHMENTS} 个附件。")
            folder = self.attachments_dir / wish_id
            folder.mkdir(parents=True, exist_ok=True)
            attachment_id = uuid4().hex[:12]
            stored = folder / f"{attachment_id}_{safe_filename(filename)}"
            try:
                stored.write_bytes(content)
                connection.execute(
                    """INSERT INTO wish_attachments (id, wish_id, filename, file_path, mime_type, size_bytes, created_at, feedback_id)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (attachment_id, wish_id, filename[:200], str(stored), mime_type[:120], len(content), timestamp(), clean_feedback_id),
                )
            except Exception:
                stored.unlink(missing_ok=True)
                raise
        return self.snapshot()

    def replace_attachment(self, wish_id: str, attachment_id: str, mime_type: str, content: bytes) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT * FROM wish_attachments WHERE id = ? AND wish_id = ?", (attachment_id, wish_id)
            ).fetchone()
            if row is None:
                raise HTTPException(404, "附件不存在。")
            path = Path(row["file_path"])
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
            now = timestamp()
            connection.execute(
                "UPDATE wish_attachments SET mime_type = ?, size_bytes = ?, created_at = ? WHERE id = ? AND wish_id = ?",
                (mime_type[:120], len(content), now, attachment_id, wish_id),
            )
            connection.execute("UPDATE wishes SET updated_at = ? WHERE id = ?", (now, wish_id))
        return self.snapshot()

    def attachment(self, wish_id: str, attachment_id: str):
        with self.connection() as connection:
            row = connection.execute(
                "SELECT * FROM wish_attachments WHERE id = ? AND wish_id = ?", (attachment_id, wish_id)
            ).fetchone()
        if row is None:
            raise HTTPException(404, "附件不存在。")
        path = Path(row["file_path"])
        try:
            return row, path.read_bytes()
        except FileNotFoundError as error:
            raise HTTPException(404, "附件文件已丢失。") from error


def _build_explain_prompt(
    wish: dict,
    all_attachments: list[dict],
    image_attachments: list[dict],
    question: str = "",
    feedback_id: str = "",
    selection: str = "",
    locale: str = "zh-CN",
) -> str:
    """Copy-ready prompt asking Web AI to translate Agent work & technical changes into plain language."""
    is_en = (locale or "").lower().startswith("en")
    feedbacks = list(wish.get("feedbacks") or [])
    target_round_no = 0
    target_fb = None
    if feedback_id.strip():
        for idx, fb in enumerate(feedbacks, start=1):
            if str(fb.get("id") or "") == feedback_id.strip():
                target_fb = fb
                target_round_no = idx
                break

    if is_en:
        lines = [
            f"# Understand What the Agent Did ({wish['title']})",
            "",
            "You are explaining a software engineering delivery inside TorchCode to the site owner.",
            "Please explain **clearly in plain, jargon-free language** so I can immediately understand what changed and why it matters:",
            "1. **One-Sentence Plain Summary**: What problem did the Agent actually solve and what changed?",
            "2. **Decode Technical Terms & Changes**: Translate code/architecture/CSS/API jargon, file changes, and metrics into intuitive everyday concepts (if I highlighted a specific excerpt below, explain that excerpt first).",
            "3. **Real User Impact & How to Verify**: What feels different when I use the site, and where should I click/look to verify it myself?",
            "4. **Caveats or Follow-up Questions (Optional)**: Mention any hidden trade-offs, gaps, or smart follow-up questions worth asking the Agent; skip if none.",
            "",
            f"**Wish Metadata**: scope `{wish['scope']}` | status `{wish['status']}` | model `{wish.get('claimed_by_model') or '—'}`",
        ]
        if selection.strip():
            lines += ["", "## Highlighted Excerpt (Explain This First)", f"> {selection.strip()[:3000]}"]
        if question.strip():
            lines += ["", f"**My Specific Question**: {question.strip()}"]
        if wish.get("spec_md"):
            lines += ["", "## Original Wish / Goal", "```markdown", wish["spec_md"][:MAX_SPEC_CHARS], "```"]
        if target_fb is not None:
            lines += ["", f"## Target Iteration: Round #{target_round_no}"]
            feel_text = str(target_fb.get("feel") or "").strip()
            if feel_text:
                lines += ["### My Feedback", feel_text]
            reply_text = str(target_fb.get("agent_reply") or "").strip()
            if reply_text:
                lines += [f"### Agent Delivery Reply ({target_fb.get('resolved_by_model') or wish.get('claimed_by_model') or 'Agent'})", reply_text]
            if wish.get("notes", "").strip() and wish["notes"].strip() != reply_text:
                lines += ["", "## Initial Delivery Summary (Context)", wish["notes"].strip()[:2500]]
        else:
            if wish.get("notes", "").strip():
                lines += ["", "## Agent Delivery Summary", wish["notes"].strip()]
            if feedbacks:
                lines += ["", "## Multi-Round Feedback & Agent Replies"]
                for idx, fb in enumerate(feedbacks, start=1):
                    feel_text = str(fb.get("feel") or "").strip()
                    reply_text = str(fb.get("agent_reply") or "").strip()
                    if feel_text:
                        lines += [f"### Round #{idx} · User Feedback", feel_text]
                    if reply_text:
                        lines += [f"### Round #{idx} · Agent Delivery Reply", reply_text]
        if image_attachments:
            lines += ["", f"## Screenshots ({len(image_attachments)} attached; pasted alongside if needed)"]
            for item in image_attachments:
                lines.append(f"- {item['filename']}")
        return "\n".join(lines)

    lines = [
        f"# 帮我解读 Agent 这次做了什么（{wish['title']}）",
        "",
        "你是我的技术解说伙伴。下面是一条 TorchCode 许愿的原始需求和 Agent 交付记录，里面可能包含不少代码、架构或工程术语。",
        "请用**通俗、直白、不绕弯的人话**帮我彻底看懂：",
        "1. **一句话人话总结**：Agent 这次到底帮我改了什么、解决了什么痛点？",
        "2. **专业名词与改动拆解**：把交付里提到的代码模块、工程术语、文件改动和数据变化翻成大白话（如果下方有「我划选的重点片段」，请最先重点解释那一段）。",
        "3. **实际体验变化 & 怎么自己验收**：我打开网站哪个页面、点哪里、看什么现象，就能亲眼确认它生效了？",
        "4. **潜在边界或值得追问的点（可选）**：有没有潜在副作用、没覆盖到的角落，或建议我下一轮追问 Agent 的问题？没有就略过。",
        "",
        f"**许愿信息**：范围 `{wish['scope']}` ｜ 状态 `{wish['status']}` ｜ 执行模型 `{wish.get('claimed_by_model') or '—'}`",
    ]
    if selection.strip():
        lines += ["", "## 我划选的重点片段（请优先重点解释这段）", f"> {selection.strip()[:3000]}"]
    if question.strip():
        lines += ["", f"**我最想弄明白的问题**：{question.strip()}"]
    if wish.get("spec_md"):
        lines += ["", "## 原始许愿背景", "```markdown", wish["spec_md"][:MAX_SPEC_CHARS], "```"]
    if target_fb is not None:
        lines += ["", f"## 本次重点解读：Round #{target_round_no}"]
        feel_text = str(target_fb.get("feel") or "").strip()
        if feel_text:
            lines += ["### 我当时提的体验反馈", feel_text]
        reply_text = str(target_fb.get("agent_reply") or "").strip()
        if reply_text:
            lines += [f"### Agent 本轮交付说明（{target_fb.get('resolved_by_model') or wish.get('claimed_by_model') or 'Agent'}）", reply_text]
        if wish.get("notes", "").strip() and wish["notes"].strip() != reply_text:
            lines += ["", "## 首轮交付背景（参考）", wish["notes"].strip()[:2500]]
    else:
        if wish.get("notes", "").strip():
            lines += ["", "## Agent 交付说明", wish["notes"].strip()]
        if feedbacks:
            lines += ["", "## 多轮反馈与 Agent 交付记录"]
            for idx, fb in enumerate(feedbacks, start=1):
                feel_text = str(fb.get("feel") or "").strip()
                reply_text = str(fb.get("agent_reply") or "").strip()
                if feel_text:
                    lines += [f"### Round #{idx} · 我的反馈", feel_text]
                if reply_text:
                    lines += [f"### Round #{idx} · Agent 交付回复", reply_text]
    if image_attachments:
        lines += ["", f"## 相关截图（共 {len(image_attachments)} 张，如需对照画面我会贴在消息里）"]
        for item in image_attachments:
            lines.append(f"- {item['filename']}")
    elif all_attachments:
        lines += ["", "## 附件"]
        for item in all_attachments:
            lines.append(f"- {item['filename']}（{item['mime_type']}，{item['size_bytes']} 字节）")
    return "\n".join(lines)


def build_wish_prompt(
    wish: dict,
    attachments: list[dict],
    question: str = "",
    draft_feedback: str = "",
    mode: Literal["refine", "explain"] = "refine",
    feedback_id: str = "",
    selection: str = "",
    locale: str = "zh-CN",
) -> str:
    """Copy-ready prompt for Web AI: either clarify feeling/pain-points ('refine') or decode Agent work ('explain')."""
    feedbacks = list(wish.get("feedbacks") or [])
    seen_att_ids: set[str] = set()
    all_attachments: list[dict] = []
    for item in [*(attachments or []), *(att for fb in feedbacks for att in (fb.get("attachments") or []))]:
        aid = str(item.get("id") or item.get("filename") or "")
        if aid and aid in seen_att_ids:
            continue
        if aid:
            seen_att_ids.add(aid)
        all_attachments.append(item)
    image_attachments = [item for item in all_attachments if str(item.get("mime_type", "")).startswith("image/")]
    if mode == "explain":
        return _build_explain_prompt(
            wish,
            all_attachments,
            image_attachments,
            question=question,
            feedback_id=feedback_id,
            selection=selection,
            locale=locale,
        )
    active_feedback = next((fb for fb in reversed(feedbacks) if fb.get("status") == "active"), None)
    has_new_feedback = bool(draft_feedback.strip() or active_feedback)
    if (locale or "").lower().startswith("en"):
        lines = [
            f"# Clarify Wish Pain Points & Feel ({wish['title']})",
            "",
            "**Strict Boundaries**:",
            "1. **Focus ONLY on symptoms, pain points, and desired user feel — NO technical implementation plans**: do not write code, filenames, CSS/API designs, or step-by-step architecture; the Agent owns all implementation and verification.",
            "2. **Short & crisp**: skip filler; keep each bullet <= 2–3 sentences with key pain points bolded.",
            "",
            f"**Wish Info**: scope `{wish['scope']}` | priority `{wish['priority']}` | status `{wish['status']}`",
        ]
        if question.strip():
            lines += ["", f"**Specific feel I want to articulate**: {question.strip()}"]
        lines += [
            "",
            "Please organize this into a crisp description of **pain points, feel, and expected experience** ready to paste back to the Agent:",
            "1. **Current friction**: what feels awkward, slow, inconsistent, or confusing (call out visual issues directly if I pasted screenshots).",
            "2. **Ideal experience**: what should feel right at first glance and during interaction (feel & outcome only).",
            "3. **Ambiguities to clarify (optional)**: at most 1–2 short questions if anything is genuinely unclear; omit otherwise.",
        ]
        if wish.get("spec_md"):
            lines += ["", "## Original Idea & Context", "```markdown", wish["spec_md"][:MAX_SPEC_CHARS], "```"]
        if feedbacks or draft_feedback.strip():
            lines += ["", "## Feedback & Iteration History"]
            for idx, fb in enumerate(feedbacks, start=1):
                feel_text = str(fb.get("feel") or "").strip()
                if feel_text:
                    lines += [f"### Round #{idx} ({fb.get('status') or 'active'})", feel_text]
                reply_text = str(fb.get("agent_reply") or "").strip()
                if reply_text:
                    lines.append(f"> Agent delivery: {reply_text[:400]}")
            if draft_feedback.strip():
                lines += ["### Latest Draft Feedback", draft_feedback.strip()[:4000]]
        if image_attachments:
            lines += ["", f"## Screenshots ({len(image_attachments)} stitched via Copy Stitched Image)"]
            for item in image_attachments:
                lines.append(f"- {item['filename']}")
        return "\n".join(lines)
    lines = [
        f"# 许愿体验梳理（{wish['title']}）",
        "",
        "**严格边界（必须遵守）**：",
        "1. **只梳理「问题、现象与真实感受」，严禁输出技术方案**：请不要写任何代码实现、文件名、CSS/API 设计、架构建议或步骤清单——所有设计与开发全权交给后续执行 Agent 自主完成。",
        "2. **简短清晰、分点直击本质**：禁止客套与长篇铺垫，每条 ≤ 2–3 句，关键痛点加粗。",
        "",
        f"**许愿信息**：范围 {wish['scope']} ｜ 优先级 {wish['priority']} ｜ 状态 {wish['status']}",
    ]
    if question.strip():
        lines += ["", f"**我特别想表达清楚的感受**：{question.strip()}"]
    if has_new_feedback:
        lines += [
            "",
            "请结合原始需求与下方**最新一轮体验反馈**，帮我把最新这轮反馈整理成一段**只描述痛点、感受与期望体验**的清晰说明（可直接贴回许愿池反馈给 Agent 继续改）：",
            "1. **当前现象与不舒服的地方**：具体哪里仍然难用、割裂、别扭或让人出戏（如有配图，请结合我贴给你的合成长图直接指出画面问题）。",
            "2. **理想中的直观体验**：改完后希望第一眼看到什么、操作起来是什么感觉（只谈感受与效果，不谈实现技术）。",
            "3. **需补充确认的感受盲区（可选）**：仅当描述明显有歧义时，用 1–2 个极短问题帮我确认偏好；没有则省略。",
        ]
    else:
        lines += [
            "",
            "请帮我把这条想法整理成一段**只描述痛点、感受与期望体验**的清晰说明（可直接贴回许愿池给 Agent）：",
            "1. **当前现象与不舒服的地方**：具体哪里难用、割裂、别扭或让人出戏（如有配图，请结合我贴给你的合成长图直接指出画面问题）。",
            "2. **理想中的直观体验**：用完后希望用户第一眼看到什么、操作起来是什么感觉（只谈感受与效果，不谈实现技术）。",
            "3. **需补充确认的感受盲区（可选）**：仅当描述明显有歧义时，用 1–2 个极短问题帮我确认偏好；没有则省略。",
        ]
    if wish.get("spec_md"):
        lines += ["", "## 原始想法与背景", "```markdown", wish["spec_md"][:MAX_SPEC_CHARS], "```"]
    if feedbacks or draft_feedback.strip():
        lines += ["", "## 体验反馈与多轮迭代"]
        for idx, fb in enumerate(feedbacks, start=1):
            status = fb.get("status") or "active"
            tag = "当前最新待处理反馈" if status == "active" else ("已交付" if status == "resolved" else "已撤回")
            feel_text = str(fb.get("feel") or "").strip()
            if feel_text:
                lines += [f"### Round #{idx}（{tag}）", feel_text]
            reply_text = str(fb.get("agent_reply") or "").strip()
            if reply_text:
                lines.append(f"> Agent 交付记录：{reply_text[:400]}")
        if draft_feedback.strip():
            lines += ["### 本轮待完善的最新体验反馈（草稿）", draft_feedback.strip()[:4000]]
    if image_attachments:
        lines += [
            "",
            f"## 配图说明（共 {len(image_attachments)} 张截图，我已用「合成长图并复制」直接粘贴在消息里，请直接看图分析）",
        ]
        for item in image_attachments:
            lines.append(f"- {item['filename']}")
    elif all_attachments:
        lines += ["", "## 附件"]
        for item in all_attachments:
            lines.append(f"- {item['filename']}（{item['mime_type']}，{item['size_bytes']} 字节）")
    return "\n".join(lines)


VISUAL_MANIFEST_PATH = Path(__file__).resolve().parent.parent / "docs" / "visual-assets-manifest.json"
VISUAL_PUBLIC_DIR = Path(__file__).resolve().parent.parent / "web" / "public" / "visuals"
VISUAL_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


def load_visual_assets_payload() -> dict:
    """Return the locked brand visual anchor and all Nano Banana visual assets (active + drafts)."""
    manifest: dict = {}
    if VISUAL_MANIFEST_PATH.is_file():
        try:
            manifest = json.loads(VISUAL_MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}
    anchor = manifest.get("anchor") or {
        "name": "Obsidian Smoked-Glass Micro-Architecture",
        "palette": {"canvas_dark": "#0B0C0E", "accent_ember": "#E06C38", "accent_mint": "#54CC95", "canvas_light": "#F5F7FA"},
        "material": "Smoked obsidian glass, isometric geometry, subtle optical micro-circuits, zero text",
        "theme_blending": "Dark #0B0C0E blends seamlessly into --surface-1; light mode uses architectural grid fallback.",
    }
    by_filename: dict[str, dict] = {}
    assets: list[dict] = []
    for entry in manifest.get("assets") or []:
        fname = Path(str(entry.get("filename") or "")).name
        if not fname:
            continue
        disk_path = VISUAL_PUBLIC_DIR / fname
        item = {
            **entry,
            "filename": fname,
            "url": entry.get("url") or f"/visuals/{fname}",
            "exists": disk_path.is_file(),
            "size_bytes": disk_path.stat().st_size if disk_path.is_file() else 0,
            "status": entry.get("status") or "active",
        }
        by_filename[fname] = item
        assets.append(item)
    if VISUAL_PUBLIC_DIR.is_dir():
        for child in sorted(VISUAL_PUBLIC_DIR.iterdir()):
            if not child.is_file() or child.suffix.lower() not in VISUAL_EXTENSIONS:
                continue
            if child.name in by_filename:
                continue
            assets.append({
                "id": child.stem,
                "filename": child.name,
                "url": f"/visuals/{child.name}",
                "surface": "未绑定临时草稿",
                "surface_en": "Unbound temporary draft",
                "generator": "Nano Banana",
                "status": "draft",
                "summary": "尚未绑定正式页面的临时生成素材，确认不需要后可一键清理。",
                "summary_en": "Temporary generated draft not bound to a live surface; safe to clean up.",
                "exists": True,
                "size_bytes": child.stat().st_size,
            })
    return {
        "schema_version": manifest.get("schema_version") or "torchcode-visual-assets/v1",
        "updated_at": manifest.get("updated_at") or "",
        "anchor": anchor,
        "assets": assets,
    }


def delete_draft_visual_asset(filename: str) -> dict:
    clean = Path(filename or "").name
    if not clean or clean != filename or Path(clean).suffix.lower() not in VISUAL_EXTENSIONS:
        raise HTTPException(400, "无效的素材文件名。")
    payload = load_visual_assets_payload()
    target = next((item for item in payload["assets"] if item["filename"] == clean), None)
    if target is None:
        raise HTTPException(404, "视觉素材不存在。")
    if target.get("status") == "active":
        raise HTTPException(409, "当前素材正在正式页面使用中，无法直接删除；仅可清理临时草稿。")
    disk_path = (VISUAL_PUBLIC_DIR / clean).resolve()
    if disk_path.parent != VISUAL_PUBLIC_DIR.resolve():
        raise HTTPException(400, "非法路径。")
    disk_path.unlink(missing_ok=True)
    return load_visual_assets_payload()


def create_wish_router(store: WishStore, agent_token: str = "") -> APIRouter:
    router = APIRouter(prefix="/api/wishes", tags=["wishes"])

    def guard(request: Request, mutate: bool) -> None:
        account = getattr(request.state, "account", None)
        if getattr(request.state, "wish_agent", False):
            return
        if account is None:
            return
        if account.role == "guest":
            raise HTTPException(403, "测试用户不能使用许愿池。")
        if mutate and account.role != "owner":
            raise HTTPException(403, "只有站点所有者可以操作许愿池。")

    @router.get("")
    def list_wishes(request: Request):
        key = wish_review_key(request)
        if key is not None:
            return review_response(store, key)
        guard(request, False)
        return JSONResponse(store.snapshot(), headers={"Cache-Control": "private, no-store"})

    @router.post("", status_code=201)
    def create_wish(body: WishCreate, request: Request):
        guard(request, True)
        return JSONResponse(store.create(body), status_code=201)

    @router.patch("/config")
    def update_config(body: WishConfigUpdate, request: Request):
        guard(request, True)
        return JSONResponse(store.update_config(body))

    @router.post("/reorder")
    def reorder(body: WishReorder, request: Request):
        guard(request, True)
        return JSONResponse(store.reorder(body.ids))

    @router.post("/claim")
    def claim(body: WishClaim, request: Request):
        guard(request, True)
        wishes, reason = store.claim(body.model, limit=body.limit, batch=body.batch)
        return JSONResponse({"wish": wishes[0] if wishes else None, "wishes": wishes, "reason": reason})

    def require_review_access_owner(request: Request) -> None:
        account = getattr(request.state, "account", None)
        if account is None or account.role != "owner" or getattr(request.state, "wish_agent", False):
            raise HTTPException(403, "Only the site owner can manage reviewer access.", headers=WISH_REVIEW_HEADERS)

    @router.get("/review-access")
    def list_review_access(request: Request):
        require_review_access_owner(request)
        return JSONResponse({"grants": store.review_access()}, headers=WISH_REVIEW_HEADERS)

    @router.post("/review-access", status_code=201)
    def issue_review_access(body: WishReviewAccessCreate, request: Request):
        require_review_access_owner(request)
        return JSONResponse(store.issue_review_access(body), status_code=201, headers=WISH_REVIEW_HEADERS)

    @router.patch("/review-access/{grant_id}")
    def update_review_access(grant_id: str, body: WishReviewSelection, request: Request):
        require_review_access_owner(request)
        return JSONResponse(store.update_review_access(grant_id, body), headers=WISH_REVIEW_HEADERS)

    @router.delete("/review-access/{grant_id}", status_code=204)
    def revoke_review_access(grant_id: str, request: Request):
        require_review_access_owner(request)
        store.revoke_review_access(grant_id)
        return Response(status_code=204, headers=WISH_REVIEW_HEADERS)

    @router.get("/visual-assets")
    def list_visual_assets(request: Request):
        guard(request, False)
        return JSONResponse(load_visual_assets_payload(), headers={"Cache-Control": "private, no-store"})

    @router.delete("/visual-assets/{filename}")
    def remove_draft_visual_asset(filename: str, request: Request):
        guard(request, True)
        return JSONResponse(delete_draft_visual_asset(filename))

    @router.get("/{wish_id}/prompt")
    def wish_prompt(
        wish_id: str,
        request: Request,
        question: str = Query(default="", max_length=2000),
        draft_feedback: str = Query(default="", max_length=8000),
        mode: Literal["refine", "explain"] = Query(default="refine"),
        feedback_id: str = Query(default="", max_length=64),
        selection: str = Query(default="", max_length=3000),
        locale: str = Query(default="zh-CN", max_length=16),
    ):
        guard(request, False)
        snapshot = store.snapshot()
        wish = next((item for item in snapshot["wishes"] if item["id"] == wish_id), None)
        if wish is None:
            raise HTTPException(404, "许愿不存在，可能已被删除。")
        return JSONResponse({
            "mode": mode,
            "prompt": build_wish_prompt(
                wish,
                wish["attachments"],
                question=question,
                draft_feedback=draft_feedback,
                mode=mode,
                feedback_id=feedback_id,
                selection=selection,
                locale=locale,
            ),
        })

    @router.patch("/{wish_id}")
    def update_wish(wish_id: str, body: WishUpdate, request: Request):
        guard(request, True)
        return JSONResponse(store.update(wish_id, body))

    @router.delete("/{wish_id}")
    def delete_wish(wish_id: str, request: Request):
        guard(request, True)
        return JSONResponse(store.delete(wish_id))

    @router.post("/{wish_id}/done")
    def finish_wish(wish_id: str, body: WishDone, request: Request):
        guard(request, True)
        return JSONResponse(store.finish(wish_id, body))

    @router.post("/{wish_id}/block")
    def block_wish(wish_id: str, body: WishBlock, request: Request):
        guard(request, True)
        return JSONResponse(store.block(wish_id, body))

    @router.post("/{wish_id}/release")
    def release_wish(wish_id: str, request: Request):
        guard(request, True)
        return JSONResponse(store.release(wish_id))

    @router.post("/{wish_id}/feedback")
    def feedback_wish(wish_id: str, body: WishFeedback, request: Request):
        guard(request, True)
        return JSONResponse(store.add_feedback(wish_id, body))

    @router.patch("/{wish_id}/feedback/{feedback_id}")
    def edit_feedback_wish(wish_id: str, feedback_id: str, body: WishFeedbackEdit, request: Request):
        guard(request, True)
        return JSONResponse(store.edit_feedback(wish_id, feedback_id, body))

    @router.post("/{wish_id}/cancel-feedback")
    def cancel_feedback_wish(wish_id: str, request: Request):
        guard(request, True)
        return JSONResponse(store.cancel_feedback(wish_id))

    @router.post("/{wish_id}/attachments", status_code=201)
    async def upload_attachment(
        wish_id: str,
        request: Request,
        filename: str = Query(min_length=1, max_length=200),
        feedback_id: str = Query(default="", max_length=64),
    ):
        guard(request, True)
        mime_type = request.headers.get("content-type", "application/octet-stream").split(";")[0].strip()[:120]
        content = bytearray()
        async for chunk in request.stream():
            if len(content) + len(chunk) > MAX_ATTACHMENT_BYTES:
                raise HTTPException(413, "单个附件不能超过 8 MB。")
            content.extend(chunk)
        if not content:
            raise HTTPException(400, "附件内容为空。")
        return JSONResponse(
            store.add_attachment(wish_id, filename, mime_type or "application/octet-stream", bytes(content), feedback_id=feedback_id),
            status_code=201,
        )

    @router.put("/{wish_id}/attachments/{attachment_id}")
    async def update_attachment(wish_id: str, attachment_id: str, request: Request):
        guard(request, True)
        mime_type = request.headers.get("content-type", "image/png").split(";")[0].strip()[:120]
        content = bytearray()
        async for chunk in request.stream():
            if len(content) + len(chunk) > MAX_ATTACHMENT_BYTES:
                raise HTTPException(413, "单个附件不能超过 8 MB。")
            content.extend(chunk)
        if not content:
            raise HTTPException(400, "附件内容为空。")
        return JSONResponse(store.replace_attachment(wish_id, attachment_id, mime_type or "image/png", bytes(content)))

    @router.delete("/{wish_id}/attachments/{attachment_id}")
    def delete_attachment(wish_id: str, attachment_id: str, request: Request):
        guard(request, True)
        return JSONResponse(store.delete_attachment(wish_id, attachment_id))

    @router.get("/{wish_id}/attachments/{attachment_id}")
    def download_attachment(wish_id: str, attachment_id: str, request: Request):
        guard(request, False)
        row, content = store.attachment(wish_id, attachment_id)
        return Response(
            content,
            media_type=row["mime_type"],
            headers={"Content-Disposition": f'attachment; filename="{safe_filename(row["filename"])}"'},
        )

    return router


def review_response(store: WishStore, key: str) -> JSONResponse:
    wishes = None
    if re.fullmatch(rf"{WISH_REVIEW_PREFIX}[A-Za-z0-9_-]{{43}}", key):
        wishes = store.shared_wishes(digest(key))
    if wishes is None:
        raise HTTPException(
            401,
            "Use a valid Wish Pool API key in X-API-Key or Authorization: Bearer.",
            headers={**WISH_REVIEW_HEADERS, "WWW-Authenticate": 'Bearer realm="Wish Pool Review"'},
        )
    return JSONResponse(
        {"format": "torchcode-wish-review", "version": 1, "wishes": wishes},
        headers=WISH_REVIEW_HEADERS,
    )


def create_wish_review_router(store: WishStore) -> APIRouter:
    router = APIRouter(tags=["wish-review"])

    @router.get(WISH_REVIEW_PATH)
    def shared_wishes(request: Request):
        return review_response(store, wish_review_key(request) or "")

    return router


def wish_store_for(database_path: Path) -> WishStore:
    path = Path(database_path)
    return WishStore(path.with_suffix(".wishes.db"))


def wish_agent_token() -> str:
    return os.environ.get("TORCHCODE_WISH_TOKEN", "").strip()
