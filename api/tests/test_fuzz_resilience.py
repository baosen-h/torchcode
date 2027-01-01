"""Deterministic adversarial & seeded fuzzing resilience tests.

Exercises malformed JSON, non-finite floats, Range header extremes, path traversal,
corrupt binaries, invalid Pydantic payloads across PrivateInputRoute, and parser
edge cases to guarantee zero unhandled 5xx crashes.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import random
import re
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.document_organization import extract_json_payload
from api.main import create_app
from torch_judge.tasks import TASKS
from api.problem_content import (
    extract_examples,
    extract_intuition,
    inspect_problem_quality,
    strip_intuition,
)
from api.project_export import build_saved_project_zip, find_dangling_module_refs


class FuzzResilienceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="torchcode_fuzz_test_")
        self.tmp_path = Path(self._tmp.name)
        self.app = create_app(self.tmp_path / "fuzz.db")
        self.client_cm = TestClient(self.app, raise_server_exceptions=False)
        self.client = self.client_cm.__enter__()

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)
        self._tmp.cleanup()

    def _assert_no_5xx(self, method: str, url: str, **kwargs):
        resp = self.client.request(method, url, **kwargs)
        self.assertLess(
            resp.status_code,
            500,
            f"5xx crash on {method} {url}: status={resp.status_code} body={resp.text[:250]}",
        )
        return resp

    def test_problem_agent_validation_errors_return_redacted_422_not_500(self) -> None:
        endpoints = [
            "/api/problem-agent/test",
            "/api/problem-agent/probe",
            "/api/problem-agent/generate",
            "/api/problem-agent/categories/preview",
            "/api/problem-agent/categories/apply",
            "/api/problem-agent/categories/order-preview",
            "/api/problem-agent/categories/order-apply",
            "/api/problem-agent/categories/assign-preview",
            "/api/problem-agent/categories/assign-apply",
            "/api/problem-agent/titles/preview",
            "/api/problem-agent/titles/apply",
            "/api/problem-agent/documents/preview",
            "/api/problem-agent/documents/apply",
        ]
        for ep in endpoints:
            resp = self._assert_no_5xx("POST", ep, json={"unexpected": "sk-secret-key", "plan": None})
            self.assertEqual(resp.status_code, 422, f"Expected 422 on {ep}, got {resp.status_code}")
            self.assertNotIn("sk-secret-key", resp.text)

    def test_handwriting_recognize_handles_non_finite_floats_without_500(self) -> None:
        payloads = [
            b'{"width":800,"height":600,"ink":[[[1,2],[3,4],[1e309,2]]]}',
            b'{"width":800,"height":600,"ink":[[[1,2],[3,4],[NaN,2]]]}',
            b'{"width":800,"height":600,"ink":[[[Infinity,2],[3,4]]]}',
            b'{"width":800,"height":600,"ink":[[[NaN,NaN],[NaN,NaN]]]}',
            b'{"width":800,"height":600,"ink":[[[1,2],[3,4],[-1e309,1e309]]]}',
        ]
        with patch("api.documents.urlopen", side_effect=OSError("offline in test")):
            for raw in payloads:
                resp = self._assert_no_5xx(
                    "POST",
                    "/api/documents/handwriting/recognize",
                    content=raw,
                    headers={"Content-Type": "application/json"},
                )
                self.assertIn(resp.status_code, {200, 400, 422})

    def test_document_range_headers_and_corrupt_uploads_never_500(self) -> None:
        doc_resp = self._assert_no_5xx(
            "POST",
            "/api/documents?name=seed.pdf",
            content=b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n",
            headers={"Content-Type": "application/pdf"},
        )
        self.assertEqual(doc_resp.status_code, 201)
        doc_id = doc_resp.json()["id"]

        for hdr in [
            "bytes=0-0", "bytes=0-9999999", "bytes=9999999-99999999", "bytes=10-5",
            "bytes=-0", "bytes=-1", "bytes=-9999999", "bytes=abc-def", "bytes=0-",
            "bytes=0-1, 2-3", "bytes=", "items=0-5", "bytes=1-2-3", "bytes=" + "9" * 200 + "-0",
        ]:
            self._assert_no_5xx("GET", f"/api/documents/{doc_id}/content", headers={"Range": hdr})

        for fname, body, ctype in [
            ("empty.pdf", b"", "application/pdf"),
            ("../../evil.pdf", b"%PDF-1.4\x00\xff", "application/pdf"),
            ("bad\x00name.md", b"\xff\xfe\x00", "text/markdown"),
            ("fake.docx", b"PK\x03\x04corrupt", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            ("CON.txt", b"hello", "text/plain"),
        ]:
            self._assert_no_5xx("POST", "/api/documents", params={"name": fname}, content=body, headers={"Content-Type": ctype})

        for patch_body in [
            {"page": -10, "zoom": -5.0},
            {"page": 10**18, "zoom": 9999},
            {"page": "abc", "zoom": "def"},
        ]:
            self._assert_no_5xx("PATCH", f"/api/documents/{doc_id}/progress", json=patch_body)

        for ann_body in [
            {"annotations": "bad"},
            {"annotations": [None, 123, {"id": "", "page": -1}]},
            {"drawings": {"1": "bad"}, "answer_areas": "bad"},
        ]:
            self._assert_no_5xx("PUT", f"/api/documents/{doc_id}/annotations", json=ann_body)

    def test_seeded_mutations_across_core_endpoints_never_500(self) -> None:
        rng = random.Random(20261227)
        wish_id = self._assert_no_5xx(
            "POST", "/api/wishes", json={"title": "Fuzz", "spec_md": "Spec", "scope": "ui", "priority": 2}
        ).json()["created_wish_id"]
        task_id = self._assert_no_5xx(
            "POST",
            "/api/tasks",
            json={
                "title": "Fuzz Task",
                "description": "Desc",
                "initial_code": "def f(): pass",
                "solution": "def f(): return 1",
                "test_cases": [{"name": "t1", "code": "assert f() == 1"}],
            },
        ).json()["id"]

        # Malformed raw bodies across JSON endpoints
        raw_garbage = [b"", b"{", b"null", b"[]", b"\xff\xfe", b'{"title":"a\x00b"}']
        for method, ep in [
            ("POST", "/api/tasks"),
            ("POST", "/api/categories"),
            ("POST", "/api/problem-import"),
            ("POST", "/api/library/restore"),
            ("POST", "/api/projects/plan"),
            ("POST", "/api/wishes"),
            ("POST", "/api/demo/messages"),
            ("PUT", f"/api/tasks/{task_id}/drawings"),
        ]:
            for body in raw_garbage:
                self._assert_no_5xx(method, ep, content=body, headers={"Content-Type": "application/json"})

        # Path traversal & extreme parameters
        for bad_id in ["../../etc/passwd", "..%2F..%2Fetc%2Fpasswd", "%00", "A" * 260, "'; DROP TABLE custom_tasks;--", "CON"]:
            self._assert_no_5xx("GET", f"/api/tasks/{bad_id}")
            self._assert_no_5xx("DELETE", f"/api/wishes/visual-assets/{bad_id}")
            self._assert_no_5xx("GET", f"/api/images/{bad_id}")

        # Wish pool & Demo lounge extremes (including explain prompt query fuzzing)
        self._assert_no_5xx("PATCH", "/api/wishes/config", json={"auto_consume": True, "consume_top_n": -5, "max_batch_size": 999999})
        self._assert_no_5xx("POST", f"/api/wishes/{wish_id}/feedback", json={"feel": ""})
        self._assert_no_5xx("POST", f"/api/wishes/{wish_id}/feedback", json={"feel": "\x00" + "x" * 10000})
        for prompt_params in [
            {"mode": "explain", "feedback_id": "../../bad", "selection": "\x00" + "A" * 2500, "locale": "en"},
            {"mode": "explain", "selection": "B" * 4000, "question": "C" * 3000},
            {"mode": "invalid_mode", "locale": "../../etc"},
            {"mode": "refine", "draft_feedback": "D" * 9000},
        ]:
            self._assert_no_5xx("GET", f"/api/wishes/{wish_id}/prompt", params=prompt_params)
        self._assert_no_5xx("POST", "/api/demo/messages", json={"nickname": "\x00", "body": "<script>alert(1)</script>"})
        self._assert_no_5xx("PUT", "/api/demo/visual-defaults", json={"bgVisual": "javascript:alert(1)", "bgOpacity": -999})

        # Seeded random mutations on project plan parser
        nasty_vals = [None, 0, -1, True, "", "\x00", "../../etc/passwd", [], {}, {"nested": [1, None]}]
        for _ in range(25):
            raw_plan = json.dumps({
                "schema_version": rng.choice(["torchcode-project-plan/v1", "torchcode-project-patch/v1", "bad"]),
                "title": rng.choice(nasty_vals),
                "slug": rng.choice(nasty_vals),
                "modules": rng.choice([[], None, [None, {"task_id": "missing"}]]),
                "files": rng.choice([[], None, [{"path": "../../escape.py", "content": "x"}]]),
            })
            self._assert_no_5xx("POST", "/api/projects/plan", json={"raw_text": raw_plan, "apply": False})

    def test_project_export_and_content_parsers_tolerate_malformed_inputs(self) -> None:
        # None / non-dict modules & files must not raise TypeError/KeyError
        for bad_proj in [
            {},
            {"modules": None, "files": None},
            {"modules": [None, {}, {"module": None}], "files": [None, {"path": None, "content": None}]},
        ]:
            self.assertEqual(find_dangling_module_refs(bad_proj), {})  # type: ignore[arg-type]
            fname, payload = build_saved_project_zip(bad_proj, task_reader=lambda _tid: None)  # type: ignore[arg-type]
            self.assertTrue(fname.endswith(".zip"))
            self.assertGreater(len(payload), 20)

        # Path traversal in project files must still be rejected cleanly with ValueError
        with self.assertRaises(ValueError):
            build_saved_project_zip(
                {"slug": "ok", "title": "Ok", "modules": [], "files": [{"path": "../../escape.py", "content": "x"}]},
                task_reader=lambda _tid: None,
            )

        # Seeded fuzzing of markdown/intuition/JSON parsers
        rng = random.Random(20261227)
        alphabet = "abc123\n\r\t#*`$\\[](){}<>:|-\x00<!--torchcode:intuition-->示例Example输入输出"
        for _ in range(120):
            raw = "".join(rng.choices(alphabet, k=rng.randint(0, 350)))
            extract_examples(raw)
            extract_intuition(raw)
            strip_intuition(raw)
            inspect_problem_quality({"description": raw, "solution": raw, "initial_code": raw, "test_cases": []})
            try:
                extract_json_payload(raw)
            except ValueError:
                pass

    def test_auth_endpoints_handle_malformed_credentials_without_500(self) -> None:
        old_origin = os.environ.get("TORCHCODE_AUTH_ORIGIN")
        os.environ["TORCHCODE_AUTH_ORIGIN"] = "https://auth-fuzz.local"
        try:
            auth_app = create_app(self.tmp_path / "auth_fuzz.db")
            with TestClient(auth_app, raise_server_exceptions=False) as auth_client:
                for body in [
                    {"email": "", "password": "", "invite_code": ""},
                    {"email": "not-an-email", "password": "a" * 4000, "invite_code": "\x00"},
                    {"email": "a\x00@b.com", "password": "ValidPassword123!", "invite_code": "BAD"},
                ]:
                    r = auth_client.post("/api/auth/register", json=body)
                    self.assertLess(r.status_code, 500)
                for body in [
                    {"email": "", "password": ""},
                    {"email": "admin@example.com", "password": "\x00" * 64},
                ]:
                    r = auth_client.post("/api/auth/login", json=body)
                    self.assertLess(r.status_code, 500)
                r = auth_client.get("/api/auth/session", headers={"Cookie": "torchcode_session=" + "A" * 2000})
                self.assertLess(r.status_code, 500)
        finally:
            if old_origin is None:
                os.environ.pop("TORCHCODE_AUTH_ORIGIN", None)
            else:
                os.environ["TORCHCODE_AUTH_ORIGIN"] = old_origin

    def test_malformed_bodies_across_additional_routers_never_500(self) -> None:
        task_id = next(iter(TASKS))
        endpoints = [
            ("PUT", "/api/environments/current"),
            ("POST", "/api/environments/delete"),
            ("POST", "/api/environments/packages/uninstall"),
            ("POST", "/api/environments/packages"),
            ("POST", "/api/environments/python"),
            ("POST", "/api/study-plans"),
            ("PUT", "/api/study-plans/missing"),
            ("POST", "/api/categories/plan"),
            ("PUT", "/api/categories/order"),
            ("POST", "/api/categories/missing/merge"),
            ("POST", "/api/tasks"),
            ("PUT", f"/api/tasks/{task_id}/categories"),
            ("PUT", f"/api/tasks/{task_id}/tests"),
            ("POST", "/api/projects/plan"),
            ("POST", "/api/projects/missing/export"),
            ("POST", "/api/library/backup"),
            ("POST", "/api/library/migrate"),
            ("POST", "/api/library/restore"),
            ("POST", f"/api/tasks/{task_id}/review"),
            ("POST", f"/api/submit/{task_id}"),
            ("PUT", f"/api/tasks/{task_id}/annotations/fuzz"),
            ("PUT", f"/api/tasks/{task_id}/drawings"),
            ("PUT", "/api/demo/visual-defaults"),
        ]
        payloads = [
            "null", "[]", '\"\"', "1", "true", "{",
            '{"environment_id": [], "packages": {}, "name": []}',
        ]
        for method, path in endpoints:
            for payload in payloads:
                with self.subTest(method=method, path=path, payload=payload):
                    response = self._assert_no_5xx(
                        method, path, content=payload,
                        headers={"Content-Type": "application/json"},
                    )
                    self.assertNotEqual(response.status_code, 405, "Incorrect route method in fuzz corpus")

    def test_corrupt_uploads_and_encoded_identifiers_never_500(self) -> None:
        for blob in [b"\x00\x01\x02", b"PK\x03\x04" + b"\xff" * 100, b"%PDF-1.4 garbage", b""]:
            for path in ["/api/documents", "/api/library/restore", "/api/images", "/api/wishes/visual-assets"]:
                with self.subTest(path=path, blob=blob[:16]):
                    self._assert_no_5xx(
                        "POST", path, content=blob,
                        headers={"Content-Type": "application/octet-stream"},
                    )
        for identifier in ["%00", "%2e%2e", "a" * 5000, "%E9%9B%AA", "missing"]:
            for method, path in [
                ("GET", f"/api/tasks/{identifier}"),
                ("DELETE", f"/api/study-plans/{identifier}"),
                ("DELETE", f"/api/projects/{identifier}"),
                ("GET", f"/api/documents/{identifier}/text"),
            ]:
                with self.subTest(method=method, path=path):
                    self._assert_no_5xx(method, path)


    def test_every_route_tolerates_malformed_bodies_and_queries(self) -> None:
        # Route sweep added by the maintenance wish: every registered route,
        # including ones added later, must reject garbage without a 5xx.
        payloads = [b"null", b"{", b'{"x":[1,{"y":null}]}', b"\xff\x00" * 50]
        checked = 0
        for route in self.app.routes:
            for method in sorted(getattr(route, "methods", None) or set()):
                if method not in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
                    continue
                path = re.sub(r"\{[^}]+\}", "missing%00id", route.path)
                for payload in payloads:
                    with self.subTest(method=method, path=path, payload=payload[:16]):
                        self._assert_no_5xx(
                            method, path, content=payload,
                            headers={"Content-Type": "application/json"},
                        )
                with self.subTest(method=method, path=path, payload="query"):
                    self._assert_no_5xx(
                        method, path,
                        params={"q": "\x00" + "A" * 3000, "limit": "-999999999999", "offset": "abc"},
                    )
                checked += 1
        self.assertGreater(checked, 40)


if __name__ == "__main__":
    unittest.main()
