"""Account-scoped highlights and margin notes for problem statements and solutions."""

import json
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator


class ProblemAnnotation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    section: Literal["problem", "solution"]
    locale: Literal["zh-CN", "en"]
    quote: str = Field(min_length=1, max_length=4000)
    note: str = Field(default="", max_length=8000)
    color: Literal["yellow", "green", "blue", "rose"] = "yellow"
    start: int = Field(ge=0, le=2_000_000)
    end: int = Field(ge=1, le=2_000_000)
    prefix: str = Field(default="", max_length=80)
    suffix: str = Field(default="", max_length=80)
    created_at: str = Field(max_length=64)

    @model_validator(mode="after")
    def validate_range(self):
        if self.end <= self.start or not self.quote.strip():
            raise ValueError("请选择需要批注的文字。")
        return self


def initialize_problem_annotations(connection):
    connection.execute("""CREATE TABLE IF NOT EXISTS problem_annotations (
        task_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (task_id, id)
    )""")


def create_problem_annotations_router(workspace, builtin_ids):
    router = APIRouter(prefix="/api/tasks", tags=["problem annotations"])

    def require_task(connection, task_id):
        if task_id not in builtin_ids and connection.execute(
            "SELECT 1 FROM custom_tasks WHERE id = ?", (task_id,)
        ).fetchone() is None:
            raise HTTPException(404, "题目不存在，可能已被删除")

    @router.get("/{task_id}/annotations")
    def list_annotations(task_id: str):
        store = workspace()
        with store.connection() as connection:
            require_task(connection, task_id)
            rows = connection.execute(
                "SELECT payload FROM problem_annotations WHERE task_id = ? ORDER BY rowid", (task_id,)
            )
            return {"annotations": [json.loads(row[0]) for row in rows]}

    @router.put("/{task_id}/annotations/{annotation_id}")
    def save_annotation(task_id: str, annotation_id: str, body: ProblemAnnotation):
        store = workspace()
        if annotation_id != body.id:
            raise HTTPException(400, "批注 ID 不一致。")
        with store.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            require_task(connection, task_id)
            existing = connection.execute(
                "SELECT 1 FROM problem_annotations WHERE task_id = ? AND id = ?", (task_id, annotation_id)
            ).fetchone()
            count = connection.execute(
                "SELECT COUNT(*) FROM problem_annotations WHERE task_id = ?", (task_id,)
            ).fetchone()[0]
            if not existing and count >= 300:
                raise HTTPException(413, "每道题最多保存 300 条批注。")
            connection.execute(
                """INSERT INTO problem_annotations (task_id, id, payload) VALUES (?, ?, ?)
                   ON CONFLICT(task_id, id) DO UPDATE SET payload = excluded.payload""",
                (task_id, annotation_id, body.model_dump_json()),
            )
        return body

    @router.delete("/{task_id}/annotations")
    def clear_annotations(task_id: str):
        store = workspace()
        with store.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            require_task(connection, task_id)
            cursor = connection.execute("DELETE FROM problem_annotations WHERE task_id = ?", (task_id,))
        return {"deleted_count": cursor.rowcount}

    @router.delete("/{task_id}/annotations/{annotation_id}")
    def delete_annotation(task_id: str, annotation_id: str):
        store = workspace()
        with store.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            require_task(connection, task_id)
            connection.execute("DELETE FROM problem_annotations WHERE task_id = ? AND id = ?", (task_id, annotation_id))
        return {"deleted": annotation_id}

    return router
