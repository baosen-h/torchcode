"""History must constrain first selection, replacement and final publication."""
from datetime import date
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from api.daily_classic_topics import (classic_candidates_from_catalog, classic_identity,
                                     eligible_classic, validate_classic_coverage)
from api.daily import save_issue
from api.daily_pipeline import initialize_jobs, select_job
from api.library import LibraryStore
from api.main import ProblemPack
from api.tests.test_daily_progressive import lesson


CATALOG = [
    ['resnet', 'ResNet', 2015, 'https://arxiv.org/abs/1512.03385', 'Residual networks', 'ai'],
    ['fresh', 'New topic', 2016, 'https://example.org/fresh', 'Uncovered mechanism', 'ai'],
]


def overview():
    return {**lesson('resnet', 'classic'), 'url': CATALOG[0][3],
            'mechanism_en': 'Identity residual addition and optimization. ' * 10}


class ClassicCoverageTests(unittest.TestCase):
    def test_arxiv_pdf_and_version_are_one_paper(self):
        self.assertEqual(classic_identity(overview()),
                         classic_identity({'url': 'https://arxiv.org/pdf/1512.03385v3.pdf'}))
        self.assertNotEqual(classic_identity(overview()),
                            classic_identity({'url': 'https://notarxiv.org/abs/1512.03385'}))

    def test_new_topics_precede_explicit_revisits(self):
        selected = classic_candidates_from_catalog(CATALOG, [overview()], 0, 5)
        self.assertEqual([item['id'] for item in selected], ['fresh', 'resnet--projection-shortcuts'])
        self.assertIn('previous_coverage', selected[1])
        self.assertIn('projection', selected[1]['coverage_difference'])
        self.assertEqual(classic_candidates_from_catalog(CATALOG, [], 0, 0), [])

    def test_title_change_or_focus_label_alone_cannot_reuse_coverage(self):
        old = overview()
        self.assertFalse(eligible_classic({**old, 'title': 'A renamed ResNet'}, [old]))
        self.assertFalse(eligible_classic({**old, 'focus_id': 'new'}, [old]))
        copied = {**old, 'focus_id': 'projection', 'coverage_difference': 'Projection dimensions'}
        with self.assertRaisesRegex(ValueError, 'repeats the previous'):
            validate_classic_coverage(copied, [old])

    def test_distinct_mechanism_is_allowed_once(self):
        revisit = {**overview(), 'source_id': 'resnet--projection', 'focus_id': 'projection',
                   'coverage_difference': 'Project changed channel dimensions with 1x1 weights',
                   'mechanism_en': 'A projection maps C input channels to K output channels. ' * 10}
        validate_classic_coverage(revisit, [overview()])
        self.assertFalse(eligible_classic(revisit, [overview(), revisit]))

    def test_finite_catalog_does_not_silently_recycle(self):
        history = [overview()]
        for _ in range(6):
            selected = classic_candidates_from_catalog(CATALOG[:1], history, 0, 5)
            history.extend({**item, 'section': 'classic'} for item in selected)
        self.assertEqual(classic_candidates_from_catalog(CATALOG[:1], history, 0, 5), [])

    def test_publication_guard_and_initialization_consult_history(self):
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'library.db')
            store.initialize(set())
            save_issue(store, '2026-11-27', [overview()], ProblemPack)
            with self.assertRaisesRegex(ValueError, 'already published'):
                save_issue(store, '2026-11-28', [overview()], ProblemPack)
            with patch('api.daily.classic_candidates', return_value=[]) as candidates, \
                    patch('api.daily.recent_candidates', return_value=[]):
                initialize_jobs(store, date(2026, 11, 28))
                self.assertEqual(candidates.call_args.args[1][0]['source_id'], 'resnet')
            job = {'job_id': 1, 'section': 'classic', 'candidates_json': json.dumps([CATALOG_ARTICLE])}
            with patch('api.daily.edit_articles') as editor:
                self.assertEqual(select_job(None, store, date(2026, 11, 28), job), [])
                editor.assert_not_called()

    def test_revision_preserves_old_task_progress_and_is_idempotent(self):
        from api.daily_revision import article_fingerprint, revise_classic_article
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'library.db')
            store.initialize(set())
            save_issue(store, '2026-11-28', [overview()], ProblemPack)
            with store.connection() as database:
                old = json.loads(database.execute('SELECT articles_json FROM daily_issues').fetchone()[0])[0]
                old_task = tuple(database.execute('SELECT * FROM custom_tasks WHERE id=?', (old['task_id'],)).fetchone())
                database.execute("INSERT INTO progress(task_id,status,notes,updated_at) VALUES (?,'solved','keep','before')", (old['task_id'],))
            revised = {**overview(), 'focus_id': 'projection', 'coverage_difference': '1x1 channel projection',
                       'mechanism_en': 'A projection aligns changed dimensions. ' * 10}
            with self.assertRaisesRegex(ValueError, 'changed since'):
                revise_classic_article(store, '2026-11-28', 'resnet', revised, 'wrong', ProblemPack)
            audit = revise_classic_article(store, '2026-11-28', 'resnet', revised, article_fingerprint(old), ProblemPack)
            self.assertNotEqual(audit['new_task_id'], old['task_id'])
            self.assertFalse(revise_classic_article(store, '2026-11-28', 'resnet', revised, article_fingerprint(old), ProblemPack))
            with store.connection() as database:
                self.assertEqual(tuple(database.execute('SELECT * FROM custom_tasks WHERE id=?', (old['task_id'],)).fetchone()), old_task)
                self.assertEqual(tuple(database.execute('SELECT status,notes FROM progress').fetchone()), ('solved','keep'))
                self.assertEqual(json.loads(database.execute('SELECT items_json FROM study_plans').fetchone()[0])[0]['task_id'], audit['new_task_id'])
                self.assertEqual(database.execute('SELECT COUNT(*) FROM custom_tasks').fetchone()[0], 2)
            # A later progressive append must understand the revised exercise key.
            self.assertTrue(save_issue(self.store if hasattr(self, 'store') else store, '2026-11-28', [lesson('extra')], ProblemPack))

    def test_catalog_has_thirty_day_runway_and_unique_identities(self):
        from api.daily_classic_topics import classic_runway_summary
        catalog = json.loads((Path(__file__).resolve().parents[1] / 'daily_classics.json').read_text(encoding='utf-8'))
        identities = [classic_identity({'id': item[0], 'url': item[3]}) for item in catalog]
        self.assertEqual(len(identities), len(set(identities)))
        summary = classic_runway_summary(catalog, [])
        self.assertGreaterEqual(summary['total_slots'], 200)
        self.assertGreaterEqual(summary['runway_days'], 40.0)

    def test_pool_exhausted_is_distinct_from_generation_budget_and_review_uses_low_effort(self):
        from api.daily_lessons import STAGE_REASONING_EFFORT
        from api.daily_pipeline import publication_status, record_publication_attempt
        self.assertEqual(STAGE_REASONING_EFFORT['LessonDraft'], 'low')
        self.assertEqual(STAGE_REASONING_EFFORT['ExerciseReview'], 'low')
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'library.db')
            store.initialize(set())
            record_publication_attempt(store, '2026-12-03', 'failed', 'classic source pool exhausted; expand daily_classics.json')
            status = publication_status(store, '2026-12-03')
            self.assertEqual(status['last_attempt']['reason'], 'pool_exhausted')
            self.assertGreaterEqual(status['classic_runway']['unused_slots'], 200)


CATALOG_ARTICLE = {**overview(), 'id': 'resnet'}


if __name__ == '__main__':
    unittest.main()
