from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from api.library import LibraryStore
from api.model_usage import GenerationBudgetExceeded, finish_request, mark_validation, reserve_request, usage_report, usage_scope
from api.problem_agent import complete, provider_request


class GenerationUsageTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = LibraryStore(Path(self.directory.name) / 'usage.db')
        self.store.initialize(set())
        self.payload = {'model': 'deepseek-flash', 'messages': [{'role': 'user', 'content': 'private content'}], 'max_tokens': 100}

    def test_actual_usage_includes_rejected_output_and_cache_without_counting_reasoning_twice(self):
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='sample', stage='exercise'):
            ticket = reserve_request(self.payload)
            finish_request(ticket, {'usage': {'prompt_tokens': 100, 'completion_tokens': 40,
                'prompt_cache_hit_tokens': 60, 'prompt_cache_miss_tokens': 40,
                'completion_tokens_details': {'reasoning_tokens': 12}}})
            mark_validation('rejected')
        report = usage_report(self.store, '2026-11-28')
        self.assertEqual(report['known_total_tokens'], 140)
        self.assertEqual(report['groups']['daily/exercise']['rejected'], 1)
        self.assertEqual(report['budget_accounted_tokens'], 140)
        self.assertEqual(report['limits']['edition_tokens'], 240_000)
        self.assertEqual(report['limits']['article_tokens'], 45_000)
        self.assertEqual(report['stage_output_tokens']['review'], 6144)
        self.assertEqual(report['truncation_retry_tokens']['review'], 10240)
        self.assertEqual(report['daily_cost_cap_cny'], 1.50)
        self.assertAlmostEqual(report['estimated_flash_peak_usd'], (60*.006+40*.3+40*1.2)/1000000, places=8)
        self.assertNotIn('private content', json.dumps(report))

    def test_timeout_with_unknown_billable_usage_retains_reservation_and_survives_reopen(self):
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='sample', stage='tutorial'):
            ticket = reserve_request(self.payload)
            finish_request(ticket, status='error', error_type='timeout')
        report = usage_report(LibraryStore(self.store.path), '2026-11-28')
        self.assertEqual(report['unknown_usage_calls'], 1)
        self.assertGreater(report['budget_accounted_tokens'], 100)
        self.assertEqual(report['records'][0]['total_tokens'], None)
        self.assertIsNone(report['estimated_flash_peak_usd'])

    def test_reservations_are_atomic_across_workers_and_stage_limit_survives_new_scope(self):
        def attempt(_):
            try:
                with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='same', stage='exercise'):
                    reserve_request(self.payload)
                    return True
            except GenerationBudgetExceeded:
                return False
        with ThreadPoolExecutor(max_workers=6) as workers:
            accepted = list(workers.map(attempt, range(12)))
        self.assertEqual(sum(accepted), 2)
        self.assertFalse(attempt(None))

    def test_episode_and_article_budget_stop_before_transport(self):
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='large', stage='tutorial'):
            with patch('api.problem_agent._provider_request') as transport:
                with self.assertRaises(GenerationBudgetExceeded):
                    provider_request('https://api.deepseek.com/v1', 'fixture', 'POST', '/chat/completions', 10,
                                     {**self.payload, 'max_tokens': 200000})
                transport.assert_not_called()

    def test_edition_call_limit_counts_all_sources_and_does_not_reset_after_restart(self):
        from api.model_usage import DAILY_MAX_CALLS
        for index in range(DAILY_MAX_CALLS):
            with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id=str(index), stage='tutorial'):
                reserve_request(self.payload)
        with usage_scope(LibraryStore(self.store.path), workflow='daily', issue_date='2026-11-28', source_id='new', stage='tutorial'):
            with self.assertRaises(GenerationBudgetExceeded):
                reserve_request(self.payload)

    def test_api_probe_is_accounted_and_usage_endpoint_rejects_a_different_origin(self):
        from cryptography.fernet import Fernet
        from fastapi.testclient import TestClient
        from api.main import create_app
        from api.problem_agent import credential_cipher
        self.store.path.with_suffix('.model-credentials.key').write_bytes(Fernet.generate_key())
        response = {'choices': [{'message': {'content': 'OK'}, 'finish_reason': 'stop'}],
                    'usage': {'prompt_tokens': 50, 'completion_tokens': 2}}
        with TestClient(create_app(self.store.path)) as client:
            with self.store.connection() as database:
                database.execute('INSERT INTO model_connections VALUES (?,?,?,?,?)',
                    ('deepseek', 'https://api.deepseek.com/v1', credential_cipher(self.store).encrypt(b'fixture'), '["deepseek-flash"]', 'chat_completions'))
            with patch('api.problem_agent._provider_request', return_value=response):
                result = client.post('/api/problem-agent/probe', json={'provider':'deepseek','model':'deepseek-flash'})
                self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(client.get('/api/problem-agent/usage').json()['known_total_tokens'], 52)
            self.assertEqual(client.get('/api/problem-agent/usage', headers={'Origin':'https://different.example'}).status_code, 403)

    def test_stream_consumes_usage_after_finish_reason_stop(self):
        from api.model_generation import GenerationDeadline, read_generation_stream
        from api.problem_agent import ProviderResponseError, response_detail, response_error, responses_text
        messages = [
            {'choices':[{'delta':{'content':'{}'},'finish_reason':'stop'}]},
            {'choices':[],'usage':{'prompt_tokens':150,'completion_tokens':2}}]
        class Connection:
            status = 200
            def __init__(self):
                self.sock = self
                self.parts = iter([('data: '+json.dumps(message)+'\n\n').encode() for message in messages] + [b'data: [DONE]\n\n'])
            def connect(self):
                pass
            def settimeout(self, value):
                pass
            def request(self, method, endpoint, body, headers):
                self.payload = json.loads(body)
            def getresponse(self):
                return self
            def getheader(self, name, default):
                return 'text/event-stream'
            def read1(self, count):
                return next(self.parts, b'')
            def close(self):
                pass
        connection = Connection()
        with usage_scope(self.store, workflow='generate', stage='request'):
            answer = read_generation_stream('/v1','fixture','deepseek-flash',[],'chat_completions',GenerationDeadline(lambda:None),deepseek=True,
                open_connection=lambda _:connection, full_text=responses_text, provider_error=ProviderResponseError,
                response_error=response_error, response_detail=response_detail)
        self.assertEqual(answer, '{}')
        self.assertEqual(usage_report(self.store)['known_total_tokens'], 152)
        self.assertNotIn('max_tokens', connection.payload)
        self.assertEqual(connection.payload['thinking'], {'type':'enabled'})
        self.assertEqual(connection.payload['reasoning_effort'], 'high')

    def test_flash_thinking_and_non_daily_pro_allowed_while_daily_enforces_flash(self):
        response = {'choices': [{'message': {'content': '{}'}, 'finish_reason': 'stop'}],
                    'usage': {'prompt_tokens': 50, 'completion_tokens': 2}}
        with usage_scope(self.store, workflow='generate', stage='request'):
            with patch('api.problem_agent._provider_request', return_value=response) as transport:
                complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-flash', [], 4096)
                payload = transport.call_args.args[-1]
                self.assertEqual(payload['thinking'], {'type': 'enabled'})
                self.assertEqual(payload['reasoning_effort'], 'high')
                self.assertEqual(payload['max_tokens'], 4096)
                complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-v4-pro', [], None)
                self.assertNotIn('max_tokens', transport.call_args.args[-1])
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='s', stage='lesson'):
            with patch('api.problem_agent._provider_request') as transport:
                with self.assertRaises(GenerationBudgetExceeded):
                    complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-v4-pro', [], 4096)
                transport.assert_not_called()
        self.assertEqual(usage_report(self.store)['recorded_calls'], 2)

    def test_high_responses_default_and_explicit_comparison_effort(self):
        response = {'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '{}'}]}], 'status': 'completed'}
        with patch('api.problem_agent._provider_request', return_value=response) as transport:
            complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-flash', [], 4096, 'responses')
            self.assertEqual(transport.call_args.args[-1]['reasoning'], {'effort': 'high'})
            complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-flash', [], 4096, 'responses', reasoning_effort='low')
            self.assertEqual(transport.call_args.args[-1]['reasoning'], {'effort': 'low'})
            with self.assertRaises(ValueError):
                complete('https://api.deepseek.com/v1', 'fixture', 'deepseek-flash', [], 4096, reasoning_effort='invalid')
            self.assertEqual(transport.call_count, 2)

    def test_tutorial_checkpoint_is_reused_after_exercise_failure(self):
        from api.daily_lessons import Exercise, LessonDraft, Tutorial, develop_article
        tutorial = Tutorial(**{field: 'A concrete mechanism, worked example and limitation. ' * 6 for field in Tutorial.model_fields})
        exercise = Exercise.model_validate(next(iter(json.loads((Path(__file__).parents[2] / 'api/daily_curated_exercises.json').read_text(encoding='utf-8')).values())))
        lesson = LessonDraft(tutorial=tutorial, exercise=exercise)
        article = {'source_id': 'sample', 'title_en': 'Example', 'url': 'https://example.com/paper'}
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='sample'):
            with patch('api.daily_lessons.source_excerpt', return_value='source'), patch('api.daily_lessons.request_json', return_value=lesson) as model:
                with patch('api.daily_lessons.make_exercise', side_effect=ValueError('bad exercise')):
                    with self.assertRaises(ValueError):
                        develop_article(('base','key','deepseek-flash','chat_completions'), article)
                with patch('api.daily_lessons.make_exercise', return_value={'test_cases': [1,2,3]}):
                    result = develop_article(('base','key','deepseek-flash','chat_completions'), article)
                self.assertEqual(model.call_count, 1)
                self.assertEqual(result['background'], tutorial.background)

    def test_per_article_and_stage_limits_are_distinguished_from_the_edition_fuse(self):
        from api.model_usage import CandidateGenerationBudgetExceeded, DailyGenerationBudgetExceeded
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='same', stage='tutorial'):
            for _ in range(2):
                reserve_request(self.payload)
            with self.assertRaises(CandidateGenerationBudgetExceeded):
                reserve_request(self.payload)
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='different', stage='tutorial'):
            with patch('api.model_usage.DAILY_TOKEN_BUDGET', 150):
                with self.assertRaises(DailyGenerationBudgetExceeded):
                    reserve_request({**self.payload, 'max_tokens': 200})

    def test_truncated_lesson_gets_one_higher_cap_retry_without_changing_quality_checks(self):
        from fastapi import HTTPException
        from api.daily_lessons import Tutorial, request_json
        tutorial = Tutorial(**{field: 'A concrete mechanism, worked example and limitation. ' * 3
                               for field in Tutorial.model_fields})
        with patch('api.daily_lessons.complete', side_effect=[
                HTTPException(502, {'message': '模型用完输出额度', 'truncated': True}),
                tutorial.model_dump_json()]) as complete_request:
            result = request_json(('base', 'key', 'deepseek-flash', 'chat_completions'),
                                  'preserve tutorial quality', {'topic': 'example'}, Tutorial)
        self.assertEqual(result, tutorial)
        self.assertEqual([call.args[4] for call in complete_request.call_args_list], [12288, 16384])
        self.assertIn('complete object again', complete_request.call_args_list[1].args[3][-1]['content'])

    def test_truncated_editorial_digest_gets_one_targeted_higher_cap_retry(self):
        from fastapi import HTTPException
        from api.daily import edit_articles
        from api.daily import EditorialArticle, EditorialResponse
        response = EditorialResponse(articles=[EditorialArticle(
            source_id='source', title='技术发布', title_en='Technical release',
            summary='来源描述了一个实际的软件技术变化。', summary_en='The source describes a concrete software change.',
            mechanism='系统将一个明确组件用于给定的工程目的。', mechanism_en='A defined component serves an engineering purpose.',
            significance='这一做法带来可测的工程取舍。', significance_en='The approach creates a measurable engineering tradeoff.')])
        with patch('api.daily.complete', side_effect=[
                HTTPException(502, {'message': '模型用完输出额度', 'truncated': True}),
                response.model_dump_json()]) as complete_request:
            articles = edit_articles(('base', 'key', 'deepseek-flash', 'chat_completions'), [{
                'id': 'source', 'title': 'Source', 'source': 'Publisher', 'url': 'https://example.com/source',
                'published': '2026-11-29', 'evidence': 'An evidence-backed release.'}], 'news')
        self.assertEqual(len(articles), 1)
        self.assertEqual([call.args[4] for call in complete_request.call_args_list], [6144, 10240])

    def test_independent_review_has_thinking_headroom_and_a_bounded_truncation_retry(self):
        from fastapi import HTTPException
        from api.daily_lessons import ExerciseReview, request_json
        answer = ExerciseReview(approved=True, issues=[])
        with patch('api.daily_lessons.complete', side_effect=[
                HTTPException(502, {'message': '模型用完输出额度', 'truncated': True}), answer.model_dump_json()]) as complete_request:
            result = request_json(('base', 'key', 'deepseek-flash', 'chat_completions'),
                                  'preserve the full review rubric', {'exercise': 'fixture'}, ExerciseReview)
        self.assertEqual(result, answer)
        self.assertEqual([call.args[4] for call in complete_request.call_args_list], [6144, 10240])

    def test_editorial_batch_exhaustion_is_skipped_without_spending_more_tokens(self):
        from datetime import date
        from api.daily_pipeline import run_editorial_jobs
        from api.model_usage import CandidateGenerationBudgetExceeded
        with self.store.connection() as database:
            database.execute("INSERT INTO daily_editorial_jobs VALUES (?,?,?,?,?,?)",
                             ('2026-11-28', 0, 'news', '[]', 0, ''))
        with patch('api.daily_pipeline.select_job', side_effect=CandidateGenerationBudgetExceeded('editorial cap')):
            run_editorial_jobs(self.store, date.fromisoformat('2026-11-28'), object())
        with self.store.connection() as database:
            completed, detail = database.execute(
                'SELECT completed,last_error FROM daily_editorial_jobs WHERE issue_date=?', ('2026-11-28',)).fetchone()
        self.assertEqual(completed, 1)
        self.assertIn('editorial cap', detail)

    def test_legacy_truncated_steps_get_one_recovery_without_resetting_history(self):
        from api.model_usage import CandidateGenerationBudgetExceeded, article_has_budget
        for _ in range(2):
            with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='legacy', stage='review'):
                ticket = reserve_request({**self.payload, 'max_tokens': 2048})
                finish_request(ticket, {'usage': {'prompt_tokens': 100, 'completion_tokens': 2048}})
                mark_validation('rejected')
        self.assertTrue(article_has_budget(self.store, '2026-11-28', 'legacy'))
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='legacy', stage='review'):
            reserve_request({**self.payload, 'max_tokens': 32768})
            with self.assertRaises(CandidateGenerationBudgetExceeded):
                reserve_request({**self.payload, 'max_tokens': 32768})
        self.assertEqual(usage_report(self.store)['recorded_calls'], 3)

    def test_incomplete_transport_does_not_trigger_a_larger_output_retry(self):
        from fastapi import HTTPException
        from api.daily_lessons import ExerciseReview, request_json
        with patch('api.daily_lessons.complete', side_effect=HTTPException(502, {
                'message': '模型网关提前断开了连接', 'truncated': True})) as model:
            with self.assertRaises(HTTPException):
                request_json(('base', 'key', 'deepseek-flash', 'chat_completions'), 'review', {}, ExerciseReview)
        self.assertEqual(model.call_count, 1)

    def test_combined_generation_preserves_quality_gates_and_uses_two_calls(self):
        from api.daily_lessons import ExerciseReview, LessonDraft, Tutorial, develop_article
        from api.tests.test_learning_review import ExerciseQualityTests
        exercise = ExerciseQualityTests().exercise('def solve(x):\n    return x')
        tutorial = Tutorial(**{field: 'A concrete mechanism, worked example and limitation. ' * 6 for field in Tutorial.model_fields})
        lesson = LessonDraft(tutorial=tutorial, exercise=exercise)
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='fresh'):
            with patch('api.daily_lessons.source_excerpt', return_value='source'), patch('api.daily_lessons.complete',
                    side_effect=[lesson.model_dump_json(), ExerciseReview(approved=True).model_dump_json()]) as model:
                result = develop_article(('base','key','deepseek-flash','chat_completions'),
                                         {'source_id':'fresh','title_en':'Example','url':'https://example.com'})
        self.assertEqual(model.call_count, 2)
        self.assertEqual([call.args[4] for call in model.call_args_list], [16384, 6144])
        self.assertEqual(len(result['exercise']['test_cases']), 4)
        self.assertEqual(result['background'], tutorial.background)

    def test_daily_calendar_cost_cap_blocks_requests_above_1_50_cny(self):
        from api.model_usage import DailyGenerationBudgetExceeded
        with usage_scope(self.store, workflow='daily', issue_date='2026-12-05', source_id='s1', stage='lesson'):
            ticket = reserve_request(self.payload)
            finish_request(ticket, {'usage': {'prompt_tokens': 20000, 'completion_tokens': 160000,
                'prompt_cache_hit_tokens': 0, 'prompt_cache_miss_tokens': 20000}})
        with usage_scope(self.store, workflow='daily', issue_date='2026-12-04', source_id='s2', stage='lesson'):
            with self.assertRaises(DailyGenerationBudgetExceeded):
                reserve_request(self.payload)

    def test_review_cache_is_bound_to_exact_tutorial_and_exercise(self):
        from api.daily_lessons import ExerciseReview, reviewed_exercise
        from api.tests.test_learning_review import ExerciseQualityTests
        exercise = ExerciseQualityTests().exercise('def solve(x):\n    return x')
        with usage_scope(self.store, workflow='daily', issue_date='2026-11-28', source_id='fingerprint'):
            with patch('api.daily_lessons.request_json', return_value=ExerciseReview(approved=True)) as model:
                reviewed_exercise(None, {'id':'fingerprint','mechanism':'one'}, exercise)
                reviewed_exercise(None, {'id':'fingerprint','mechanism':'one'}, exercise)
                self.assertEqual(model.call_count, 1)
                reviewed_exercise(None, {'id':'fingerprint','mechanism':'changed'}, exercise)
                self.assertEqual(model.call_count, 2)
