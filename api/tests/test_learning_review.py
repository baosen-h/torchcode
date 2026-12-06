from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.library import LibraryStore
from api.main import create_app
from api.daily_lessons import Exercise, verify_discrimination, make_exercise


class LearningReviewTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "library.db"
        settings = patch.dict("os.environ", {"TORCHCODE_AUTH_ORIGIN": "", "TORCHCODE_GUEST_ORIGIN": ""})
        settings.start()
        self.addCleanup(settings.stop)
        manager = TestClient(create_app(self.path))
        self.client = manager.__enter__()
        self.addCleanup(manager.__exit__, None, None, None)
        self.task = self.client.post("/api/tasks", json={"title": "Review", "description": "Statement", "initial_code": "starter"}).json()
        self.identifier = self.task["id"]

    def make_due(self):
        self.client.patch(f"/api/tasks/{self.identifier}/progress", json={"status": "solved", "code": "my code", "notes": "my notes"})
        with LibraryStore(self.path).connection() as database:
            database.execute("UPDATE progress SET solved_at=? WHERE task_id=?", ((datetime.now(timezone.utc) - timedelta(days=2)).isoformat(), self.identifier))

    def test_review_is_explicit_due_only_atomic_and_does_not_change_drafts(self):
        endpoint = f"/api/tasks/{self.identifier}/review"
        self.assertEqual(self.client.post(endpoint, json={"rating": "again"}).status_code, 400)
        self.make_due()
        before = self.client.get(f"/api/tasks/{self.identifier}").json()["progress"]
        self.assertEqual(self.client.post(endpoint, json={"rating": "independent"}).status_code, 422)
        response = self.client.post(endpoint, json={"rating": "independent", "reflection": "Keep the invariant; test an empty input."})
        self.assertEqual(response.status_code, 200, response.text)
        review = response.json()
        self.assertEqual(review["stage"], 1)
        self.assertEqual(datetime.fromisoformat(review["due_at"]) - datetime.fromisoformat(review["reviewed_at"]), timedelta(days=3))
        self.assertEqual(self.client.post(endpoint, json={"rating": "again"}).status_code, 409)
        self.assertEqual(self.client.post(endpoint, json={"rating": "again", "expected_reviewed_at": review["reviewed_at"]}).status_code, 409)
        after = self.client.get(f"/api/tasks/{self.identifier}").json()
        for field in ("code", "notes", "status", "solved_at"):
            self.assertEqual(before[field], after["progress"][field])
        self.assertEqual(after["review"], review)
        listed = self.client.get("/api/library?view=compact").json()["learning_reviews"]
        self.assertNotIn("reflection", listed[0])
        backup = self.client.get("/api/library/backup").json()
        self.assertEqual(backup["learning_reviews"][0], review)
        self.assertEqual(self.client.post("/api/library/restore", json=backup).status_code, 200)
        self.assertEqual(self.client.get(f"/api/tasks/{self.identifier}").json()["review"], review)
        self.client.delete(f"/api/tasks/{self.identifier}")
        self.assertEqual(self.client.get("/api/library").json()["learning_reviews"], [])

    def test_guided_and_again_schedule_shorter_intervals(self):
        from api.learning_review import ReviewInput, schedule_review
        now = datetime.now(timezone.utc)
        for rating, stage, days in (("again", 0, 1), ("guided", 2, 7), ("independent", 4, 30)):
            result = schedule_review("id", ReviewInput(rating=rating, reflection="Reason"), {"stage": 3}, now)
            self.assertEqual(result["stage"], stage)
            self.assertEqual(datetime.fromisoformat(result["due_at"]).date(), (now + timedelta(days=days)).date())


class ExerciseQualityTests(unittest.TestCase):
    def exercise(self, wrong):
        return Exercise(title="Counterexample", title_en="Counterexample", description="x" * 30, description_en="x" * 30,
                        approach="x" * 30, approach_en="x" * 30, complexity="O(1)", complexity_en="O(1)",
                        reference="def solve(x):\n    return x + 1", wrong_reference=wrong, misconception="Forgets to add one",
                        examples=[{"name": str(i), "args": [i], "expected": i + 1, "explanation": "Add one", "explanation_en": "Add one"} for i in range(4)])

    def test_counterexample_rejects_wrong_logic_but_not_invalid_syntax(self):
        verify_discrimination(self.exercise("def solve(x):\n    return x"))
        short = self.exercise("def solve(x):\n    return x")
        short.examples = short.examples[:3]
        with self.assertRaisesRegex(ValueError, "four distinct cases"):
            verify_discrimination(short)
        for wrong in ("def solve(x):\n    return x + 1", "not valid python", "def solve(x, y):\n    return x"):
            with self.assertRaises((ValueError, SyntaxError)):
                verify_discrimination(self.exercise(wrong))

    def test_independent_content_review_blocks_mechanically_correct_exercise(self):
        from api.daily_lessons import ExerciseReview
        exercise = self.exercise("def solve(x):\n    return x")
        replies = [item for _ in range(2) for item in (exercise, ExerciseReview(approved=False, issues=["Unrelated learning objective"]))]
        with patch("api.daily_lessons.request_json", side_effect=replies) as request:
            with self.assertRaisesRegex(ValueError, "exercise did not pass reference verification"):
                make_exercise(None, {"id": "uncurated-test"})
        self.assertEqual(request.call_count, 4)
