"""Isolated Public Demo visitor capacity gate, bounded code-run semaphore, and lightweight community lounge."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
import json


DEFAULT_MAX_VISITORS = 50
DEFAULT_VISITOR_TTL_SECONDS = 120
DEFAULT_MAX_CONCURRENT_RUNS = 2
DEFAULT_POST_COOLDOWN_SECONDS = 8
MAX_MESSAGES_KEPT = 200
VISITOR_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

DEFAULT_SHOWCASE_VISUALS: dict[str, object] = {
    "bgVisual": "/visuals/anime-ghibli-summer.jpg",
    "bgOpacity": 0.36,
    "heroVisual": "/visuals/anime-naruto-leaf.jpg",
    "pipelineVisual": "/visuals/wishlist-agent-core.jpg",
    "uiFont": "inter",
    "codeFont": "jetbrains",
    "motionPreset": "tactile",
    "transitionPreset": "fade-slide",
    "cursorEffect": "sakura",
    "styleEffect": "gradient-title",
    "scrollEffect": "progress-bar",
    "celebrationEffect": "confetti",
    "ambientEffect": "snow",
    "accentPalette": "ember",
    "cardStyle": "crisp",
    "inputStyle": "recessed",
    "buttonStyle": "pill",
    "surfaceTexture": "clean",
    "brandEdition": "default",
}
ALLOWED_VISUAL_KEYS = set(DEFAULT_SHOWCASE_VISUALS.keys())


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


class DemoPresenceRequest(BaseModel):
    visitor_id: str = Field(min_length=8, max_length=64)


class DemoMessageCreate(BaseModel):
    nickname: str = Field(default="", max_length=24)
    kind: Literal["chat", "feedback", "checkin"] = "chat"
    body: str = Field(min_length=1, max_length=500)


class DemoHub:
    """Thread-safe visitor slot limiter, run concurrency cap, and isolated demo lounge DB."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self._lock = threading.Lock()
        self._visitors: dict[str, float] = {}
        self._last_post_by_key: dict[str, float] = {}
        self._max_runs = max(1, min(8, int(os.environ.get("TORCHCODE_DEMO_MAX_RUNS", DEFAULT_MAX_CONCURRENT_RUNS))))
        self._run_semaphore = threading.BoundedSemaphore(self._max_runs)

    @property
    def max_visitors(self) -> int:
        try:
            return max(1, min(500, int(os.environ.get("TORCHCODE_DEMO_MAX_VISITORS", DEFAULT_MAX_VISITORS))))
        except ValueError:
            return DEFAULT_MAX_VISITORS

    @property
    def visitor_ttl(self) -> int:
        try:
            return max(30, min(3600, int(os.environ.get("TORCHCODE_DEMO_VISITOR_TTL", DEFAULT_VISITOR_TTL_SECONDS))))
        except ValueError:
            return DEFAULT_VISITOR_TTL_SECONDS

    def _prune_locked(self, now: float) -> None:
        cutoff = now - self.visitor_ttl
        expired = [vid for vid, ts in self._visitors.items() if ts < cutoff]
        for vid in expired:
            del self._visitors[vid]

    def heartbeat(self, visitor_id: str) -> dict:
        if not VISITOR_ID_RE.match(visitor_id):
            raise HTTPException(status_code=400, detail="无效的访客标识。")
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            limit = self.max_visitors
            if visitor_id in self._visitors:
                self._visitors[visitor_id] = now
                admitted = True
            elif len(self._visitors) < limit:
                self._visitors[visitor_id] = now
                admitted = True
            else:
                admitted = False
            active = len(self._visitors)
        return {
            "admitted": admitted,
            "active": active,
            "limit": limit,
            "retry_after_seconds": 15 if not admitted else 0,
            "can_run_code": admitted,
            "max_concurrent_runs": self._max_runs,
        }

    def leave(self, visitor_id: str) -> dict:
        if VISITOR_ID_RE.match(visitor_id):
            with self._lock:
                self._visitors.pop(visitor_id, None)
                active = len(self._visitors)
                limit = self.max_visitors
        else:
            with self._lock:
                active = len(self._visitors)
                limit = self.max_visitors
        return {"ok": True, "active": active, "limit": limit}

    def status(self, visitor_id: str = "") -> dict:
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            limit = self.max_visitors
            active = len(self._visitors)
            admitted = (visitor_id in self._visitors) or (active < limit)
        return {
            "admitted": admitted,
            "active": active,
            "limit": limit,
            "can_run_code": admitted,
            "max_concurrent_runs": self._max_runs,
        }

    @contextmanager
    def run_slot(self, visitor_id: str = ""):
        """Guard public code execution with both visitor admission and concurrent run cap."""
        if visitor_id and VISITOR_ID_RE.match(visitor_id):
            res = self.heartbeat(visitor_id)
            if not res["admitted"]:
                raise HTTPException(
                    status_code=429,
                    detail=f"当前公开体验席位已满（{res['active']} / {res['limit']}），请稍候重试或按 README 本地自部署。",
                )
        acquired = self._run_semaphore.acquire(timeout=4.0)
        if not acquired:
            raise HTTPException(
                status_code=429,
                detail="当前同时运行代码的访客较多，请 3 秒后再点一次「运行测试」。",
            )
        try:
            yield
        finally:
            self._run_semaphore.release()

    @contextmanager
    def _connect(self):
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 10000")
        conn.execute("PRAGMA synchronous = NORMAL")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def initialize(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS demo_messages (
                    id TEXT PRIMARY KEY,
                    nickname TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    body TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS demo_messages_by_created ON demo_messages(created_at DESC)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS demo_settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            count = conn.execute("SELECT COUNT(*) FROM demo_messages").fetchone()[0]
            if count == 0:
                now = utc_now()
                seeds = [
                    (
                        "welcome-1",
                        "TorchCode",
                        "checkin",
                        "欢迎体验 TorchCode 公开演示站！这里精选了 41 道经典 PyTorch 算子题 + CS336 Assignment 1 配套题集与实战项目，可以直接在浏览器编写并运行测试。",
                        now,
                    ),
                    (
                        "welcome-2",
                        "TorchCode",
                        "feedback",
                        "如果你有使用体验反馈、想交流某道算子题思路，或成功打卡了 CS336 Assignment 1，欢迎直接在这里留言～",
                        now,
                    ),
                ]
                conn.executemany(
                    "INSERT OR IGNORE INTO demo_messages (id, nickname, kind, body, created_at) VALUES (?, ?, ?, ?, ?)",
                    seeds,
                )

    def list_messages(self, limit: int = 60) -> list[dict]:
        self.initialize()
        cap = max(1, min(120, limit))
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, nickname, kind, body, created_at FROM demo_messages ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (cap,),
            ).fetchall()
        return [dict(row) for row in rows]

    def post_message(self, nickname: str, kind: str, body: str, rate_key: str) -> dict:
        self.initialize()
        cleaned_body = " ".join((body or "").strip().splitlines()).strip()
        if not cleaned_body:
            raise HTTPException(status_code=400, detail="留言内容不能为空。")
        cleaned_nick = (nickname or "").strip()[:24] or "访客"
        now_mono = time.monotonic()
        with self._lock:
            last = self._last_post_by_key.get(rate_key, 0.0)
            if now_mono - last < DEFAULT_POST_COOLDOWN_SECONDS:
                wait = max(1, int(DEFAULT_POST_COOLDOWN_SECONDS - (now_mono - last)) + 1)
                raise HTTPException(status_code=429, detail=f"发送太频繁，请 {wait} 秒后再试。")
            self._last_post_by_key[rate_key] = now_mono
            if len(self._last_post_by_key) > 512:
                cutoff = now_mono - 120
                self._last_post_by_key = {k: v for k, v in self._last_post_by_key.items() if v >= cutoff}

        entry = {
            "id": uuid4().hex[:12],
            "nickname": cleaned_nick,
            "kind": kind if kind in ("chat", "feedback", "checkin") else "chat",
            "body": cleaned_body[:500],
            "created_at": utc_now(),
        }
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO demo_messages (id, nickname, kind, body, created_at) VALUES (?, ?, ?, ?, ?)",
                (entry["id"], entry["nickname"], entry["kind"], entry["body"], entry["created_at"]),
            )
            conn.execute(
                """
                DELETE FROM demo_messages WHERE id NOT IN (
                    SELECT id FROM demo_messages ORDER BY created_at DESC, rowid DESC LIMIT ?
                )
                """,
                (MAX_MESSAGES_KEPT,),
            )
        return entry

    def get_visual_defaults(self) -> dict:
        self.initialize()
        with self._connect() as conn:
            row = conn.execute("SELECT value_json FROM demo_settings WHERE key = 'visual_defaults'").fetchone()
        merged = dict(DEFAULT_SHOWCASE_VISUALS)
        if row:
            try:
                saved = json.loads(row["value_json"])
                if isinstance(saved, dict):
                    for key, value in saved.items():
                        if key in ALLOWED_VISUAL_KEYS:
                            merged[key] = value
            except json.JSONDecodeError:
                pass
        return merged

    def save_visual_defaults(self, updates: dict) -> dict:
        current = self.get_visual_defaults()
        for key, value in (updates or {}).items():
            if key not in ALLOWED_VISUAL_KEYS:
                continue
            if key == "bgOpacity":
                try:
                    num = float(value)
                    if 0.08 <= num <= 0.72:
                        current[key] = round(num, 2)
                except (TypeError, ValueError):
                    pass
            elif isinstance(value, str) and len(value) <= 300:
                if key in ("bgVisual", "heroVisual", "pipelineVisual") and value.startswith("data:"):
                    continue
                current[key] = value
        with self._connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO demo_settings (key, value_json, updated_at) VALUES ('visual_defaults', ?, ?)",
                (json.dumps(current, ensure_ascii=False), utc_now()),
            )
        return current


def create_demo_router(hub: DemoHub) -> APIRouter:
    router = APIRouter(prefix="/api/demo", tags=["demo"])

    @router.get("/visual-defaults")
    def get_visual_defaults():
        return {"visuals": hub.get_visual_defaults()}

    @router.put("/visual-defaults")
    async def put_visual_defaults(request: Request):
        account = getattr(request.state, "account", None)
        if account is not None and account.role != "owner":
            raise HTTPException(status_code=403, detail="仅站点所有者可同步默认视觉配置。")
        payload = await request.json()
        if not isinstance(payload, dict):
            raise HTTPException(status_code=400, detail="无效的视觉配置。")
        return {"visuals": hub.save_visual_defaults(payload)}

    @router.get("/status")
    def get_demo_status(request: Request):
        visitor_id = request.headers.get("x-torchcode-demo-visitor", "").strip()
        return hub.status(visitor_id)

    @router.post("/presence")
    def post_demo_presence(body: DemoPresenceRequest):
        return hub.heartbeat(body.visitor_id.strip())

    @router.delete("/presence")
    def delete_demo_presence(request: Request):
        visitor_id = request.headers.get("x-torchcode-demo-visitor", "").strip()
        return hub.leave(visitor_id)

    @router.get("/messages")
    def get_demo_messages(limit: int = 60):
        return {"messages": hub.list_messages(limit=limit)}

    @router.post("/messages", status_code=201)
    def create_demo_message(body: DemoMessageCreate, request: Request):
        visitor_id = request.headers.get("x-torchcode-demo-visitor", "").strip()
        client_host = request.client.host if request.client else "anon"
        rate_key = visitor_id or client_host
        return hub.post_message(body.nickname, body.kind, body.body, rate_key)

    return router
