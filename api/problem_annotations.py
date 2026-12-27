"""Account-scoped highlights and margin notes for problem statements and solutions."""

import json
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_PROBLEM_DRAWINGS_BYTES = 2 * 1024 * 1024
ALLOWED_DRAWING_LAYERS = {"problem", "solution", "notes", "tests", "results", "code"}


class ProblemDrawingStroke(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=80)
    tool: Literal["pen", "highlighter", "text"] = "pen"
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    size: float = Field(ge=0.5, le=80.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    points: list[list[float]] = Field(min_length=1, max_length=4000)
    style: Literal["calligraphy", "mono"] | None = None
    text: str | None = Field(default=None, max_length=240)
    font: Literal["handwriting", "serif", "sans", "mono"] | None = None


class ProblemDrawingsPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pages: dict[str, list[ProblemDrawingStroke]] = Field(default_factory=dict)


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


def sanitize_problem_drawings_pages(raw_pages: dict) -> tuple[dict[str, list[dict]], int]:
    cleaned_pages: dict[str, list[dict]] = {}
    stroke_count = 0
    for layer_key, raw_strokes in (raw_pages or {}).items():
        key = str(layer_key).strip()
        if key not in ALLOWED_DRAWING_LAYERS or not isinstance(raw_strokes, list) or not raw_strokes:
            continue
        compact_strokes = []
        for stroke in raw_strokes[:500]:
            s = stroke.model_dump() if hasattr(stroke, "model_dump") else (stroke if isinstance(stroke, dict) else None)
            if not s or not isinstance(s.get("points"), list):
                continue
            compact_points = [
                [round(max(0.0, min(1.0, float(pt[0]))), 5), round(max(0.0, min(1.0, float(pt[1]))), 5)]
                for pt in s["points"]
                if isinstance(pt, (list, tuple)) and len(pt) >= 2
            ]
            if not compact_points:
                continue
            item: dict = {
                "id": str(s.get("id", ""))[:80],
                "tool": s.get("tool", "pen"),
                "color": str(s.get("color", "#f59e0b")),
                "size": round(float(s.get("size", 4.0)), 2),
                "opacity": round(float(s.get("opacity", 1.0)), 2),
                "points": compact_points,
            }
            if s.get("style"):
                item["style"] = s["style"]
            if s.get("text"):
                item["text"] = str(s["text"]).strip()[:240]
            if s.get("font"):
                item["font"] = s["font"]
            compact_strokes.append(item)
        if compact_strokes:
            cleaned_pages[key] = compact_strokes
            stroke_count += len(compact_strokes)
    return cleaned_pages, stroke_count


def initialize_problem_annotations(connection):
    connection.execute("""CREATE TABLE IF NOT EXISTS problem_annotations (
        task_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (task_id, id)
    )""")
    connection.execute("""CREATE TABLE IF NOT EXISTS problem_drawings (
        task_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL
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

    @router.get("/{task_id}/drawings")
    def get_drawings(task_id: str):
        store = workspace()
        with store.connection() as connection:
            require_task(connection, task_id)
            row = connection.execute(
                "SELECT payload FROM problem_drawings WHERE task_id = ?", (task_id,)
            ).fetchone()
        raw = row[0] if row else "{}"
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {}
        pages = parsed.get("pages") if isinstance(parsed, dict) and isinstance(parsed.get("pages"), dict) else {}
        return JSONResponse({"pages": pages}, headers={"Cache-Control": "private, no-store"})

    @router.put("/{task_id}/drawings")
    def save_drawings(task_id: str, body: ProblemDrawingsPayload):
        cleaned_pages, stroke_count = sanitize_problem_drawings_pages(body.pages)
        encoded = json.dumps({"pages": cleaned_pages}, ensure_ascii=False, separators=(",", ":"))
        if len(encoded.encode("utf-8")) > MAX_PROBLEM_DRAWINGS_BYTES:
            raise HTTPException(413, "题目涂鸦数据超过 2 MB 上限，请清理部分笔迹后重试。")
        store = workspace()
        with store.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            require_task(connection, task_id)
            connection.execute(
                """INSERT INTO problem_drawings (task_id, payload) VALUES (?, ?)
                   ON CONFLICT(task_id) DO UPDATE SET payload = excluded.payload""",
                (task_id, encoded),
            )
        return {"saved": True, "stroke_count": stroke_count}

    return router
