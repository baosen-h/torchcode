"""A small, explicit recall schedule; self-assessment is not a mastery score."""

from datetime import datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, Field, model_validator


REVIEW_INTERVAL_DAYS = (1, 3, 7, 14, 30)


class ReviewInput(BaseModel):
    rating: Literal["again", "guided", "independent"]
    reflection: str = Field(default="", max_length=2000)
    expected_reviewed_at: str | None = Field(default=None, max_length=50)

    @model_validator(mode="after")
    def require_recall(self):
        self.reflection = self.reflection.strip()
        if self.rating == "independent" and not self.reflection:
            raise ValueError("先写下回忆出的关键思路，再记录独立想起。")
        return self


class LearningReview(BaseModel):
    task_id: str = Field(min_length=1, max_length=100)
    rating: Literal["again", "guided", "independent"]
    stage: int = Field(ge=0, le=4)
    reviewed_at: datetime
    due_at: datetime
    reflection: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_dates(self):
        if self.reviewed_at.tzinfo is None or self.due_at.tzinfo is None or self.due_at <= self.reviewed_at:
            raise ValueError("回顾时间须包含时区，且下次时间须晚于本次。")
        return self


class ReviewConflictError(Exception):
    pass


def review_due_at(progress, previous):
    if previous:
        return datetime.fromisoformat(previous["due_at"])
    return datetime.fromisoformat(progress["solved_at"]) + timedelta(days=1)


def schedule_review(task_id, request, previous, now):
    stage = previous["stage"] if previous else 0
    if request.rating == "independent":
        stage = min(stage + 1, len(REVIEW_INTERVAL_DAYS) - 1)
    if request.rating == "guided":
        stage = max(stage - 1, 0)
    if request.rating == "again":
        stage = 0
    return {"task_id": task_id, "rating": request.rating, "stage": stage,
            "reviewed_at": now.isoformat(timespec="milliseconds"),
            "due_at": (now + timedelta(days=REVIEW_INTERVAL_DAYS[stage])).isoformat(timespec="milliseconds"),
            "reflection": request.reflection}


def write_review(database, values):
    values = {**values, **{key: value.isoformat(timespec="milliseconds")
                          for key, value in values.items() if isinstance(value, datetime)}}
    database.execute("""INSERT INTO learning_reviews (task_id, rating, stage, reviewed_at, due_at, reflection)
        VALUES (:task_id, :rating, :stage, :reviewed_at, :due_at, :reflection)
        ON CONFLICT(task_id) DO UPDATE SET rating=excluded.rating, stage=excluded.stage,
        reviewed_at=excluded.reviewed_at, due_at=excluded.due_at, reflection=excluded.reflection""", values)


def record_review(store, task_id, request):
    now = datetime.now(timezone.utc)
    with store.connection() as database:
        database.execute("BEGIN IMMEDIATE")
        progress = database.execute("SELECT status, solved_at FROM progress WHERE task_id=?", (task_id,)).fetchone()
        if not progress or progress["status"] != "solved" or not progress["solved_at"]:
            raise ValueError("先完成这道题，再进行间隔回顾。")
        row = database.execute("SELECT * FROM learning_reviews WHERE task_id=?", (task_id,)).fetchone()
        previous = dict(row) if row else None
        if request.expected_reviewed_at != (previous["reviewed_at"] if previous else None):
            raise ReviewConflictError("回顾记录已更新，请重新打开本题。")
        if now < review_due_at(progress, previous):
            raise ReviewConflictError("这道题已安排下次回顾，今天可以继续新题。")
        values = schedule_review(task_id, request, previous, now)
        write_review(database, values)
    return values
