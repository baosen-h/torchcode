"""Publication must survive bad lessons, interruption, and repeated delivery."""

from datetime import date
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from api.daily import publish_issue, recover_issue, save_issue
from api.daily_lessons import Exercise, verified_exercise
from api.library import LibraryStore
from api.main import ProblemPack
from api.model_usage import CandidateGenerationBudgetExceeded, reserve_request, usage_scope

DAY = "2026-11-27"
ISSUE_DATE = date.fromisoformat(DAY)
ROOT = Path(__file__).resolve().parents[2]


def lesson(identifier, section="news"):
    curated = json.loads((ROOT / "api/daily_curated_exercises.json").read_text(encoding="utf-8"))
    exercise = verified_exercise(Exercise.model_validate(next(iter(curated.values()))))
    return {"source_id": identifier, "section": section, "title": "已校验的文章", "title_en": "Verified article",
            "url": "https://example.com/" + identifier, "lesson_version": 1, "exercise": exercise}


class ProgressivePublicationTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = LibraryStore(Path(self.directory.name) / "library.db")
        self.store.initialize(set())

    def articles(self):
        with self.store.connection() as database:
            row = database.execute("SELECT articles_json FROM daily_issues WHERE issue_date=?", (DAY,)).fetchone()
        return json.loads(row[0]) if row else []

    def seed_queue(self, articles):
        with self.store.connection() as database:
            database.execute("INSERT INTO daily_editorial_jobs VALUES (?,0,'news','[]',1,'')", (DAY,))
            database.executemany("INSERT INTO daily_generation_queue VALUES (?,?,?)",
                [(DAY, article["source_id"], json.dumps(article)) for article in articles])

    def test_single_section_publishes_and_append_preserves_previous_content_and_progress(self):
        first = lesson("first")
        self.assertTrue(save_issue(self.store, DAY, [first], ProblemPack))
        identifier = self.articles()[0]["task_id"]
        with self.store.connection() as database:
            database.execute("INSERT INTO progress(task_id,status,notes,updated_at) VALUES (?,'solved','keep','before')", (identifier,))
            before = tuple(database.execute("SELECT * FROM custom_tasks WHERE id=?", (identifier,)).fetchone())
        self.assertTrue(save_issue(self.store, DAY, [lesson("second", "classic")], ProblemPack))
        self.assertFalse(save_issue(self.store, DAY, [first], ProblemPack))
        self.assertEqual(len(self.articles()), 2)
        with self.store.connection() as database:
            self.assertEqual(tuple(database.execute("SELECT * FROM custom_tasks WHERE id=?", (identifier,)).fetchone()), before)
            self.assertEqual(tuple(database.execute("SELECT status,notes FROM progress WHERE task_id=?", (identifier,)).fetchone()), ("solved", "keep"))
            self.assertEqual(len(json.loads(database.execute("SELECT items_json FROM study_plans").fetchone()[0])), 2)

    def test_failed_lesson_does_not_block_first_publication_and_only_missing_work_is_retried(self):
        articles = [lesson("good"), lesson("bad", "classic")]
        self.seed_queue(articles)
        calls = []

        def develop(connection, article):
            calls.append(article["source_id"])
            if article["source_id"] == "bad":
                raise ValueError("reference failed case 1")
            return article

        with patch("api.daily_pipeline.replenish_jobs"), patch("api.daily.model_connection", return_value=object()), patch("api.daily_lessons.develop_article", side_effect=develop):
            with self.assertRaises(ValueError):
                publish_issue(self.store, ISSUE_DATE, ProblemPack)
        self.assertEqual([article["source_id"] for article in self.articles()], ["good"])
        with patch("api.daily_pipeline.replenish_jobs"), patch("api.daily.model_connection", return_value=object()), patch("api.daily_lessons.develop_article", side_effect=lambda connection, article: article) as generator:
            with self.assertRaisesRegex(ValueError, "five verified"):
                publish_issue(self.store, ISSUE_DATE, ProblemPack)
            self.assertEqual(generator.call_count, 1)
            self.assertEqual(generator.call_args.args[1]["source_id"], "bad")
        for section in ("news", "classic"):
            save_issue(self.store, DAY, [lesson(f"{section}-{index}", section) for index in range(10)], ProblemPack)
        with patch("api.daily.model_connection", side_effect=AssertionError("Completed issues must not call models")):
            self.assertFalse(publish_issue(self.store, ISSUE_DATE, ProblemPack))

    def test_interrupt_after_verification_is_recovered_even_with_one_section(self):
        with self.store.connection() as database:
            database.execute("INSERT INTO daily_lesson_drafts VALUES (?,?,?)", (DAY, "ready", json.dumps(lesson("ready"))))
        self.assertTrue(recover_issue(self.store, ISSUE_DATE, ProblemPack))
        self.assertEqual(len(self.articles()), 1)
        self.assertFalse(recover_issue(self.store, ISSUE_DATE, ProblemPack))

    def test_import_failure_rolls_back_issue_and_tasks_together(self):
        original = self.store.import_problem_pack

        def fail_after_import(*arguments, **keywords):
            original(*arguments, **keywords)
            raise ValueError("simulated interruption")

        with patch.object(self.store, "import_problem_pack", side_effect=fail_after_import):
            with self.assertRaises(ValueError):
                save_issue(self.store, DAY, [lesson("new")], ProblemPack)
        self.assertEqual(self.articles(), [])
        with self.store.connection() as database:
            self.assertEqual(database.execute("SELECT count(*) FROM custom_tasks").fetchone()[0], 0)

    def test_failed_editorial_batch_stays_pending_without_discarding_other_batches(self):
        from api.daily_pipeline import run_editorial_jobs, pending_dates
        with self.store.connection() as database:
            database.executemany("INSERT INTO daily_editorial_jobs VALUES (?,?,'news','[]',0,'')", [(DAY, 0), (DAY, 1)])

        def select(connection, store, issue_date, job):
            if job["job_id"] == 0:
                raise ValueError("editorial response failed")
            return [lesson("selected")]

        with patch("api.daily_pipeline.select_job", side_effect=select):
            run_editorial_jobs(self.store, ISSUE_DATE, object())
        with self.store.connection() as database:
            self.assertEqual([row[0] for row in database.execute("SELECT completed FROM daily_editorial_jobs ORDER BY job_id")], [0, 1])
            self.assertEqual(database.execute("SELECT count(*) FROM daily_generation_queue").fetchone()[0], 1)
        self.assertEqual(pending_dates(self.store, ISSUE_DATE), [DAY])

    def test_quota_is_per_section_and_short_issues_remain_pending(self):
        from api.daily_pipeline import publication_status, pending_dates
        self.seed_queue([])
        save_issue(self.store, DAY, [lesson(str(index)) for index in range(20)], ProblemPack)
        status = publication_status(self.store, DAY)
        self.assertFalse(status["is_complete"])
        self.assertEqual(status["missing"]["classic"], 5)
        self.assertEqual(pending_dates(self.store, ISSUE_DATE), [DAY])
        save_issue(self.store, DAY, [lesson("classic-" + str(index), "classic") for index in range(10)], ProblemPack)
        self.assertTrue(publication_status(self.store, DAY)["is_complete"])
        self.assertEqual(pending_dates(self.store, ISSUE_DATE), [])

    def test_provider_failure_is_recorded_without_leaking_private_error_text(self):
        from api.daily_pipeline import publication_status, record_publication_attempt
        record_publication_attempt(self.store, DAY, "failed", "secret upstream detail: insufficient_user_quota")
        attempt = publication_status(self.store, DAY)["last_attempt"]
        self.assertEqual(attempt["reason"], "provider_unavailable")
        self.assertNotIn("secret", json.dumps(attempt))

    def test_daily_generation_uses_flash_only_and_never_falls_back_to_pro(self):
        from api.daily import model_connection
        from api.problem_agent import initialize_problem_agent
        initialize_problem_agent(self.store)
        class Cipher:
            def decrypt(self, value):
                return b"fixture"
        with self.store.connection() as database:
            database.executemany("INSERT INTO model_connections(provider,base_url,encrypted_key,models_json,wire_api) VALUES (?,?,?,?,?)", [
                ("deepseek", "https://api.deepseek.com/v1", b"fixture", '["deepseek-v4-pro","deepseek-flash"]', "chat_completions"),
                ("newapi", "https://example.com/v1", b"fixture", '["gpt-6.2-sol"]', "responses")])
        with patch('api.daily.credential_cipher', return_value=Cipher()), patch('api.daily.check_publication_provider') as check:
            self.assertEqual(model_connection(self.store)[2], 'deepseek-flash')
            self.assertEqual(check.call_count, 1)
        with patch('api.daily.credential_cipher', return_value=Cipher()), patch('api.daily.check_publication_provider', side_effect=ValueError('余额不足')) as check:
            with self.assertRaisesRegex(ValueError, '余额不足'):
                model_connection(self.store)
            self.assertEqual(check.call_count, 1)

    def test_two_gaps_generate_two_articles_even_with_an_old_oversized_queue(self):
        from api.daily_pipeline import pending_articles
        save_issue(self.store, DAY, [lesson('news-' + str(index)) for index in range(5)] +
            [lesson('classic-' + str(index), 'classic') for index in range(3)], ProblemPack)
        self.seed_queue([lesson('new-' + str(index), 'classic') for index in range(10)])
        self.assertEqual(len(pending_articles(self.store, DAY)), 2)

    def test_replenishment_replaces_exhausted_sources_instead_of_counting_them_as_available(self):
        from api.daily_pipeline import replenish_jobs
        candidates = [{"id": f"classic-{index}", "title": f"Paper {index}", "year": 2020,
                      "source": "Original reference", "url": f"https://example.com/{index}",
                      "evidence": "A verified mechanism", "topic": "ai"} for index in range(10)]
        with self.store.connection() as database:
            database.executemany("INSERT INTO daily_editorial_jobs VALUES (?,?,?,?,?,?)", [
                (DAY, 0, "news", "[]", 1, ""),
                (DAY, 1, "classic", json.dumps(candidates[:7]), 1, "")])
            database.executemany("INSERT INTO daily_generation_queue VALUES (?,?,?)", [
                (DAY, candidate["id"], json.dumps({**candidate, "source_id": candidate["id"], "section": "classic"})) for candidate in candidates[:7]])
        save_issue(self.store, DAY, [lesson(f"news-{index}") for index in range(5)] +
                   [lesson(f"published-{index}", "classic") for index in range(3)], ProblemPack)
        payload = {"model": "deepseek-flash", "messages": [{"role": "user", "content": "fixture"}], "max_tokens": 100}
        for candidate in candidates[:6]:
            for _ in range(2):
                with usage_scope(self.store, workflow="daily", issue_date=DAY,
                                 source_id=candidate["id"], stage="tutorial"):
                    reserve_request(payload)
        with patch("api.daily.CLASSICS", Path(self.directory.name) / "classics.json") as classics_path:
            classics_path.write_text(json.dumps([
                [candidate["id"], candidate["title"], candidate["year"], candidate["url"], candidate["evidence"], candidate["topic"]]
                for candidate in candidates]), encoding="utf-8")
            replenish_jobs(self.store, ISSUE_DATE)
        with self.store.connection() as database:
            jobs = database.execute("SELECT candidates_json FROM daily_editorial_jobs WHERE issue_date=? AND section='classic' AND job_id>1", (DAY,)).fetchall()
        added = [item["id"] for row in jobs for item in json.loads(row[0])]
        self.assertEqual(len(added), 1)
        self.assertTrue(set(added).isdisjoint({candidate["id"] for candidate in candidates[:7]}))

    def test_one_source_budget_failure_does_not_discard_later_verified_work(self):
        from api.daily_lessons import develop_articles
        articles = [{"source_id": "exhausted", "section": "news"},
                    {"source_id": "ready", "section": "news"}]
        verified = {"source_id": "ready", "section": "news", "lesson_version": 1}
        published = []
        with patch("api.daily_lessons.develop_article", side_effect=[CandidateGenerationBudgetExceeded("article cap"), verified]):
            with self.assertRaisesRegex(ValueError, "another generation attempt"):
                develop_articles(object(), articles, self.store, DAY, on_verified=published.append)
        self.assertEqual(published, [verified])

    def test_initialize_jobs_handles_news_candidates_without_section_and_balances_publishers(self):
        from api.daily_pipeline import diverse_candidates, initialize_jobs
        feed_items = [
            {"id": f"item-{index}", "source": source, "url": f"https://example.com/{index}",
             "title": f"News {index}", "evidence": "Release details", "published": DAY}
            for index, source in enumerate(["InfoQ", "InfoQ", "InfoQ", "OpenAI", "OpenAI", "GitHub Blog"])
        ]
        classic_items = [{"id": "grpc", "title": "gRPC", "year": 2015, "source": "Original reference",
                          "url": "https://grpc.io", "evidence": "RPC", "topic": "code"}]
        with patch("api.daily.recent_candidates", return_value=feed_items), \
                patch("api.daily.classic_candidates", return_value=classic_items):
            initialize_jobs(self.store, ISSUE_DATE)
        with self.store.connection() as database:
            rows = database.execute(
                "SELECT section, candidates_json FROM daily_editorial_jobs WHERE issue_date=? ORDER BY job_id",
                (DAY,)).fetchall()
        self.assertEqual([row["section"] for row in rows], ["news", "classic"])
        selected_news = json.loads(rows[0]["candidates_json"])
        self.assertEqual([item["id"] for item in selected_news], ["item-0", "item-1", "item-3", "item-4", "item-5"])
        # Backfill from skipped candidates if distinct publishers alone cannot fill the section target.
        single_source = [
            {"id": f"single-{index}", "source": "InfoQ", "url": f"https://example.com/s/{index}",
             "title": f"Single {index}", "evidence": "Details", "published": DAY}
            for index in range(5)
        ]
        self.assertEqual(len(diverse_candidates(single_source)), 5)

    def test_pending_articles_interleaves_news_and_classic_sections(self):
        from api.daily_pipeline import pending_articles
        self.seed_queue([
            lesson("01-news", "news"),
            lesson("02-news", "news"),
            lesson("classic-a", "classic"),
            lesson("classic-b", "classic"),
        ])
        ordered = pending_articles(self.store, DAY)
        self.assertEqual([article["section"] for article in ordered], ["news", "classic", "news", "classic"])

    def test_pending_dates_recovers_started_attempt_even_without_editorial_jobs(self):
        from api.daily_pipeline import pending_dates, record_publication_attempt
        record_publication_attempt(self.store, DAY, "running")
        self.assertEqual(pending_dates(self.store, ISSUE_DATE), [DAY])
        save_issue(self.store, DAY, [lesson(f"news-{index}", "news") for index in range(5)] +
                   [lesson(f"classic-{index}", "classic") for index in range(5)], ProblemPack)
        self.assertEqual(pending_dates(self.store, ISSUE_DATE), [])
