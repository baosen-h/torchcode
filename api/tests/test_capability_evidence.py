from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from api.capability_evidence import build_profile, graph_with_explorations, save_assessment, saved_assessment
from api.library import LibraryStore
from api.universe_coach import CoachRequest, parse_assessment


def task(identifier, status="solved", source="tests", title="动态规划背包"):
    return {"id": identifier, "title": title, "title_en": "Knapsack dynamic programming", "difficulty": "Medium", "category_ids": [],
            "progress": {"status": status, "completion_source": source, "solved_at": "2026-11-20T00:00:00Z", "updated_at": "2026-11-20T00:00:00Z"}}


def direction(identifier="planned-state-invariants", mode="deepen"):
    return {"id": identifier, "title_zh": "状态不变量", "title_en": "State invariants", "mode": mode, "anchor_regions": ["dp"],
            "reason": "Use the observed state-transition practice to test a new constraint and justify its invariant.",
            "goal_alignment": "This checks the requested algorithm design goal.", "prerequisites": ["Define a state precisely"],
            "probe": "Change the input constraint and explain which part of the recurrence must change.",
            "pass_condition": "Derive the new recurrence and verify two boundary examples without hints."}


class CapabilityEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.body = CoachRequest(provider="deepseek", model="fixture", locale="en", goals="Improve algorithm design")
        self.envelope = build_profile([task("a"), task("b")], [], [{"task_id": "a", "rating": "independent", "stage": 1,
            "reviewed_at": "2026-11-25T00:00:00Z"}], datetime(2026, 11, 28, tzinfo=timezone.utc))
        self.answer = {"summary": "There is limited multi-problem evidence in dynamic programming, but no independent transfer check.",
            "strengths": [{"region": "dp", "reason": "Two tested problems and one self-reported independent recall support a tentative strength.", "evidence_ids": ["a", "b"]}],
            "gaps": [], "uncertainties": ["No unseen transfer checks or timing data are available."],
            "directions": [direction(), direction("planned-dependency-reasoning", "explore")]}

    def parse(self, answer=None, envelope=None):
        return parse_assessment(json.dumps(answer or self.answer), self.body, envelope or self.envelope)

    def test_test_and_recall_evidence_overlap_without_inflating_problem_count(self):
        profile = next(region for region in self.envelope["regions"] if region["region"] == "dp")
        self.assertEqual((profile["total"], profile["tests"], profile["recall"]), (2, 2, 1))
        self.assertEqual(profile["status"], "supported")
        self.assertEqual(self.parse().strengths[0].evidence_ids, ["a", "b"])

    def test_manual_only_and_empty_regions_are_unknown_not_weak(self):
        envelope = build_profile([task("manual", source="manual")], [], [])
        self.assertTrue(all(region["status"] == "unknown" for region in envelope["regions"]))
        with self.assertRaises(ValueError):
            self.parse(envelope=envelope)

    def test_fabricated_citations_and_unsupported_strengths_are_rejected(self):
        answer = deepcopy(self.answer)
        answer["strengths"][0]["evidence_ids"] = ["invented"]
        with self.assertRaises(ValueError):
            self.parse(answer)
        answer["strengths"][0]["region"] = "models"
        with self.assertRaises(ValueError):
            self.parse(answer)

    def test_difficulty_evidence_is_required_for_gap_claim(self):
        answer = deepcopy(self.answer)
        answer["strengths"] = []
        answer["gaps"] = [{"region": "dp", "reason": "This unsupported weakness claim must be rejected.", "evidence_ids": ["a"]}]
        with self.assertRaises(ValueError):
            self.parse(answer)
        envelope = build_profile([task("attempt", status="attempted", source=None)], [], [])
        answer["gaps"][0]["evidence_ids"] = ["attempt"]
        self.assertEqual(self.parse(answer, envelope).gaps[0].region, "dp")

    def test_unknown_anchor_missing_pass_condition_and_duplicate_directions_are_rejected(self):
        for mutation in ("anchor", "condition", "duplicate"):
            answer = deepcopy(self.answer)
            if mutation == "anchor":
                answer["directions"][0]["anchor_regions"] = ["invented"]
            if mutation == "condition":
                answer["directions"][0]["pass_condition"] = ""
            if mutation == "duplicate":
                answer["directions"][1] = answer["directions"][0]
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                self.parse(answer)

    def test_saved_goals_and_proposed_regions_survive_reopen_without_creating_problems(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "profile.db"
            store = LibraryStore(path)
            store.initialize(set())
            report = save_assessment(store, self.parse(), self.body, self.envelope)
            self.assertEqual(saved_assessment(LibraryStore(path)), report)
            graph = graph_with_explorations({"edges": [], "frontier_edges": [], "recommended": []}, report)
            self.assertEqual(len(graph["proposed_regions"]), 2)
            self.assertEqual(graph["proposed_edges"][0][0], "dp")
            self.assertEqual(graph_with_explorations(graph, report)["proposed_regions"], graph["proposed_regions"])
            with store.connection() as database:
                self.assertEqual(database.execute("SELECT count(*) FROM custom_tasks").fetchone()[0], 0)

    def test_stale_records_and_unmapped_problem_coverage_are_explicit(self):
        problem = task("old", title="unclassified xyz")
        problem["title_en"] = "xyz"
        problem["progress"]["solved_at"] = "2026-01-01T00:00:00Z"
        envelope = build_profile([problem], [], [], datetime(2026, 11, 28, tzinfo=timezone.utc))
        self.assertEqual(envelope["coverage"]["unmapped"], 1)
        self.assertTrue(envelope["records"][0]["is_stale"])

    def test_model_uses_server_records_instead_of_client_counts_and_rejects_invalid_updates(self):
        from unittest.mock import patch
        from cryptography.fernet import Fernet
        from fastapi.testclient import TestClient
        from api.main import create_app
        from api.problem_agent import credential_cipher
        with TemporaryDirectory() as directory:
            path = Path(directory) / "profile.db"
            path.with_suffix('.model-credentials.key').write_bytes(Fernet.generate_key())
            store = LibraryStore(path)
            with TestClient(create_app(path)) as client:
                with store.connection() as database:
                    database.execute("INSERT INTO model_connections(provider,base_url,encrypted_key,models_json,wire_api) VALUES (?,?,?,?,?)",
                        ("deepseek", "https://api.deepseek.com/v1", credential_cipher(store).encrypt(b"fixture"), '["fixture"]', "chat_completions"))
                body = {"provider": "deepseek", "model": "fixture", "locale": "en", "goals": "Learn reliable systems",
                        "evidence": [{"region": "dp", "total": 100, "recall": 100, "tests": 0, "guided": 0, "manual": 0}]}
                answer = deepcopy(self.answer)
                answer["strengths"] = []
                with patch('api.problem_agent.complete', return_value=json.dumps(answer)) as model:
                    response = client.post('/api/problem-agent/universe/coach?update_graph=true', json=body)
                    self.assertEqual(response.status_code, 200, response.text)
                    payload = json.loads(model.call_args.args[3][1]['content'])
                    self.assertNotEqual(next(region for region in payload['regions'] if region['region']=='dp')['recall'], 100)
                    self.assertIn('records', payload)
                saved = client.get('/api/problem-agent/universe/assessment').json()['report']
                self.assertEqual(saved['goals'], body['goals'])
                graph = client.get('/api/universe/graph').json()
                self.assertEqual(len(graph['proposed_regions']), 2)
                answer['directions'][0]['anchor_regions'] = ['invented']
                with patch('api.problem_agent.complete', return_value=json.dumps(answer)):
                    self.assertEqual(client.post('/api/problem-agent/universe/coach?update_graph=true', json=body).status_code, 502)
                self.assertEqual(client.get('/api/problem-agent/universe/assessment').json()['report'], saved)

    def test_invalid_first_answer_is_repaired_once_with_precise_validation_trace(self):
        from api.universe_coach import assess_with_repair, assessment_attempt
        from unittest.mock import Mock
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'repair.db')
            store.initialize(set())
            invalid = deepcopy(self.answer)
            invalid['directions'][0]['probe'] = {'wrong': 'type'}
            model = Mock(side_effect=[json.dumps(invalid), json.dumps(self.answer)])
            result = assess_with_repair(store, self.body, self.envelope, ('base','key','fixture','chat_completions'), model)
            self.assertEqual(len(result.directions), 2)
            self.assertEqual(model.call_count, 2)
            self.assertIn('directions.0.probe', model.call_args.args[3][-1]['content'])
            trace = assessment_attempt(store)
            self.assertEqual([attempt['state'] for attempt in trace['attempts']], ['rejected','accepted'])
            self.assertNotIn('wrong', json.dumps(trace))

    def test_two_rejected_answers_leave_existing_report_and_proposals_unchanged(self):
        from api.universe_coach import assess_with_repair, assessment_attempt
        from unittest.mock import Mock
        from fastapi import HTTPException
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'repair.db')
            store.initialize(set())
            saved = save_assessment(store, self.parse(), self.body, self.envelope)
            model = Mock(return_value='{}')
            with self.assertRaises(HTTPException) as raised:
                assess_with_repair(store, self.body, self.envelope, ('base','key','fixture','chat_completions'), model)
            self.assertEqual(raised.exception.status_code, 502)
            self.assertEqual(model.call_count, 2)
            self.assertEqual(saved_assessment(store), saved)
            self.assertEqual(assessment_attempt(store)['state'], 'rejected')

    def test_flash_assessment_request_enables_low_effort_thinking(self):
        from api.model_usage import reserve_request, usage_scope
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'thinking.db')
            store.initialize(set())
            with usage_scope(store, workflow='universe/coach', stage='assessment'):
                ticket = reserve_request({'model':'deepseek-flash','thinking':{'type':'enabled'},
                    'reasoning_effort':'low','messages':[{'role':'user','content':'fixture'}],'max_tokens':12288})
            self.assertIsNotNone(ticket)
            with store.connection() as database:
                row = database.execute('SELECT thinking_mode,reasoning_effort FROM model_usage').fetchone()
            self.assertEqual(tuple(row), ('enabled','low'))

    def test_vibe_request_persists_and_places_proposals_on_anchor_track(self):
        with TemporaryDirectory() as directory:
            store = LibraryStore(Path(directory) / 'vibe.db')
            store.initialize(set())
            vibe_body = CoachRequest(provider="deepseek", model="fixture", locale="en", vibe="follow-momentum", goals="")
            report = save_assessment(store, self.parse(), vibe_body, self.envelope)
            self.assertEqual(report["vibe"], "follow-momentum")
            graph = graph_with_explorations({"edges": [], "frontier_edges": [], "recommended": []}, report)
            self.assertEqual(graph["proposed_regions"][0]["track"], "algorithms")
            self.assertEqual(graph["proposed_regions"][0]["stage"], 4)
