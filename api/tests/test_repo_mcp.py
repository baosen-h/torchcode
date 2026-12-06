"""Tests for OAuth 2.1 + plain-text surgical Repo MCP (/api/repo-mcp) and drop-in change files."""

from __future__ import annotations

import base64
from hashlib import sha256
import json
from pathlib import Path
import re
import tempfile
import unittest
from urllib.parse import parse_qs, urlsplit

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.library import LibraryStore
from api.repo_mcp import create_repo_mcp, initialize_repo_mcp


class FakeGitHubClient:
    repo = "baosen-h/torchcode"

    def __init__(self):
        self.branches = {
            "main": {
                "README.md": "line1\nline2\nline3\n",
                "web/demo.ts": "const x = 1;\nconst y = 2;\n",
                "AGENTS.md": "# TorchCode Co-Developer\n",
                "docs/COLLABORATION_STANDARD.md": "# Collab\n",
                "docs/HANDOFF.md": "# Handoff\n",
            }
        }
        self.prs = []

    def list_dir(self, path="", ref="main"):
        files = self.branches.get(ref, {})
        return [{"name": k, "path": k, "type": "file", "size": len(v)} for k, v in files.items()]

    def read_file(self, path, ref="main"):
        files = self.branches.get(ref)
        if files is None or path not in files:
            raise ValueError(f"Not found: {path}@{ref}")
        text = files[path]
        return {"path": path, "sha": f"sha_{len(text)}", "size": len(text), "text": text}

    def search_code(self, query, path_prefix=""):
        return [{"path": p, "name": Path(p).name, "sha": "s1"} for p, txt in self.branches["main"].items() if query in txt]

    def branch_exists(self, branch):
        return branch in self.branches

    def create_branch(self, branch, from_ref="main"):
        if not branch.startswith("gemini/"):
            raise ValueError("Branch must start with 'gemini/'")
        created = branch not in self.branches
        if created:
            self.branches[branch] = dict(self.branches[from_ref])
        return {"branch": branch, "sha": "base_sha", "created": created}

    def put_file(self, branch, path, content, commit_message, sha=None):
        if not branch.startswith("gemini/"):
            raise ValueError("Branch must start with 'gemini/'")
        self.branches.setdefault(branch, {})[path] = content
        return {"branch": branch, "path": path, "commit_sha": "c_new", "file_sha": f"sha_{len(content)}"}

    def commit_files(self, branch, files, commit_message):
        if not branch.startswith("gemini/"):
            raise ValueError("Branch must start with 'gemini/'")
        target = self.branches.setdefault(branch, {})
        for path, content in files.items():
            target[path] = content
        return {"branch": branch, "commit_sha": "c_batch", "files": sorted(files.keys())}

    def open_pr(self, branch, title, body="", base="main"):
        if not branch.startswith("gemini/"):
            raise ValueError("Branch must start with 'gemini/'")
        pr = {"number": len(self.prs) + 1, "url": f"https://github.com/baosen-h/torchcode/pull/{len(self.prs) + 1}", "state": "open", "created": True}
        self.prs.append(pr)
        return pr

    def get_pr_checks(self, pr_number):
        return {"number": pr_number, "state": "open", "merged": False, "mergeable": True, "head_branch": "gemini/test", "head_sha": "abc", "checks": [{"name": "Python API tests", "status": "completed", "conclusion": "success", "summary": "192 passed"}]}

    def list_commits(self, branch="main", limit=10):
        return [{"sha": "12345678", "message": "init", "date": "2026-12-06T00:00:00Z"}]


class RepoMcpTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.store = LibraryStore(Path(self.temp_dir.name) / "library.db")
        self.store.initialize(set())
        initialize_repo_mcp(self.store)
        self.fake_gh = FakeGitHubClient()
        router, sessions, mcp_app = create_repo_mcp(
            self.store, accounts=None, public_origin="https://torchcode.duckdns.org", github_client=self.fake_gh
        )
        from contextlib import asynccontextmanager

        @asynccontextmanager
        async def lifespan(_app):
            async with sessions.run():
                yield

        app = FastAPI(lifespan=lifespan)
        app.include_router(router)
        app.mount("/api/repo-mcp", mcp_app)
        self._cm = TestClient(app, base_url="http://testserver")
        self.client = self._cm.__enter__()

    def tearDown(self):
        self._cm.__exit__(None, None, None)
        self.temp_dir.cleanup()

    def _obtain_oauth_token(self) -> tuple[str, str, str]:
        reg = self.client.post(
            "/api/oauth/register",
            json={"client_name": "Gemini Web", "redirect_uris": ["https://oauth-redirect.googleusercontent.com/r/test"]},
        )
        self.assertEqual(reg.status_code, 201, reg.text)
        client_id = reg.json()["client_id"]

        verifier = "verifier_abcdefghijklmnopqrstuvwxyz_1234567890"
        challenge = base64.urlsafe_b64encode(sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
        auth_page = self.client.get(
            "/api/oauth/authorize",
            params={
                "client_id": client_id,
                "redirect_uri": "https://oauth-redirect.googleusercontent.com/r/test",
                "response_type": "code",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": "st123",
            },
        )
        self.assertEqual(auth_page.status_code, 200)
        match = re.search(r"name='nonce' value='([^']+)'", auth_page.text)
        self.assertIsNotNone(match)
        nonce = match.group(1)

        approved = self.client.post(
            "/api/oauth/authorize",
            data={"nonce": nonce, "decision": "approve"},
            follow_redirects=False,
        )
        self.assertEqual(approved.status_code, 302)
        qs = parse_qs(urlsplit(approved.headers["location"]).query)
        self.assertEqual(qs["state"][0], "st123")
        code = qs["code"][0]

        # Wrong PKCE verifier must fail.
        bad_tok = self.client.post(
            "/api/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": code,
                "redirect_uri": "https://oauth-redirect.googleusercontent.com/r/test",
                "code_verifier": "wrong_verifier",
            },
        )
        self.assertEqual(bad_tok.status_code, 400)

        tok = self.client.post(
            "/api/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": code,
                "redirect_uri": "https://oauth-redirect.googleusercontent.com/r/test",
                "code_verifier": verifier,
            },
        )
        self.assertEqual(tok.status_code, 200, tok.text)
        data = tok.json()
        return client_id, data["access_token"], data["refresh_token"]

    def _mcp_call(self, token: str, tool_name: str, arguments: dict) -> dict:
        resp = self.client.post(
            "/api/repo-mcp",
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
            },
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": tool_name, "arguments": arguments},
            },
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        payload = resp.json()["result"]
        self.assertFalse(payload.get("isError"), payload)
        # Ensure tool returns plain TextContent (never EmbeddedResource!).
        self.assertEqual(payload["content"][0]["type"], "text")
        return json.loads(payload["content"][0]["text"])

    def test_oauth_discovery_pkce_refresh_and_surgical_mcp_tools(self):
        # 1. Discovery endpoints advertise OAuth 2.1 + DCR.
        prm = self.client.get("/.well-known/oauth-protected-resource").json()
        self.assertEqual(prm["resource"], "https://torchcode.duckdns.org/api/repo-mcp")
        asm = self.client.get("/.well-known/oauth-authorization-server").json()
        self.assertEqual(asm["registration_endpoint"], "https://torchcode.duckdns.org/api/oauth/register")

        # 2. Unauthenticated MCP returns 401 with RFC 9728 resource_metadata header.
        unauth = self.client.post("/api/repo-mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertEqual(unauth.status_code, 401)
        self.assertIn("resource_metadata=", unauth.headers["www-authenticate"])

        # 3. Full PKCE OAuth flow + refresh token rotation.
        client_id, token, refresh_token = self._obtain_oauth_token()
        refreshed = self.client.post(
            "/api/oauth/token",
            data={"grant_type": "refresh_token", "client_id": client_id, "refresh_token": refresh_token},
        )
        self.assertEqual(refreshed.status_code, 200, refreshed.text)
        token = refreshed.json()["access_token"]

        # 3b. Verify every MCP tool schema uses Gemini-safe primitive types (no empty items, additionalProperties, or $defs).
        list_resp = self.client.post(
            "/api/repo-mcp/",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"},
            json={"jsonrpc": "2.0", "id": 10, "method": "tools/list", "params": {}},
        )
        self.assertEqual(list_resp.status_code, 200)
        tools_list = list_resp.json()["result"]["tools"]
        for tool in tools_list:
            schema_text = json.dumps(tool["inputSchema"])
            self.assertNotIn('"items": {}', schema_text, f"Empty array items in {tool['name']}")
            self.assertNotIn('"additionalProperties": true', schema_text, f"Untyped object in {tool['name']}")
            self.assertNotIn('"$defs"', schema_text, f"Nested $defs in {tool['name']}")

        # 4. Single-call project context bootstrap + plain-text line-range read.
        ctx_res = self._mcp_call(token, "get_project_context", {})
        self.assertIn("AGENTS.md", ctx_res["files"])
        self.assertIn("TorchCode Co-Developer", ctx_res["files"]["AGENTS.md"])
        self.assertEqual(len(ctx_res["recent_commits"]), 1)

        read_res = self._mcp_call(token, "read_file_lines", {"path": "README.md", "start_line": 1, "end_line": 2})
        self.assertEqual(read_res["total_lines"], 3)
        self.assertTrue(read_res["has_more"])
        self.assertIn("1: line1", read_res["content"])
        self.assertIn("2: line2", read_res["content"])

        # 5. Surgical edit on gemini/* branch + open PR.
        branch_res = self._mcp_call(token, "create_branch", {"branch": "gemini/perf-fix"})
        self.assertTrue(branch_res["created"])

        edit_res = self._mcp_call(
            token,
            "edit_file_on_branch",
            {
                "branch": "gemini/perf-fix",
                "path": "web/demo.ts",
                "target": "const x = 1;",
                "replacement": "const x = 42;",
                "commit_message": "Optimize x",
            },
        )
        self.assertEqual(edit_res["occurrences_replaced"], 1)
        self.assertEqual(self.fake_gh.branches["gemini/perf-fix"]["web/demo.ts"], "const x = 42;\nconst y = 2;\n")

        pr_res = self._mcp_call(token, "open_pull_request", {"branch": "gemini/perf-fix", "title": "Perf fix"})
        self.assertEqual(pr_res["number"], 1)

        # 5b. Batch read + atomic multi-file edit (auto-creates branch, supports multiple edits on one file + rollback).
        batch_read = self._mcp_call(
            token,
            "read_files_batch",
            {"paths": ["README.md:1-2", "web/demo.ts", "missing.txt"]},
        )
        self.assertEqual(batch_read["count"], 3)
        self.assertIn("1: line1", batch_read["results"][0]["content"])
        self.assertIn("const x = 1;", batch_read["results"][1]["content"])
        self.assertIn("error", batch_read["results"][2])

        # Failing edit in batch must NOT create branch or partially commit.
        fail_batch = self.client.post(
            "/api/repo-mcp",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"},
            json={
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "apply_edits_on_branch",
                    "arguments": {
                        "branch": "gemini/should-rollback",
                        "commit_message": "Atomic fail test",
                        "edits_json": json.dumps([
                            {"path": "web/demo.ts", "target": "const x = 1;", "replacement": "const x = 9;"},
                            {"path": "web/demo.ts", "target": "NO_SUCH_TEXT", "replacement": "boom"},
                        ]),
                    },
                },
            },
        )
        self.assertTrue(fail_batch.json()["result"]["isError"])
        self.assertNotIn("gemini/should-rollback", self.fake_gh.branches)

        batch_edit = self._mcp_call(
            token,
            "apply_edits_on_branch",
            {
                "branch": "gemini/atomic-batch",
                "commit_message": "Batch optimize",
                "edits_json": json.dumps([
                    {"path": "web/demo.ts", "target": "const x = 1;", "replacement": "const x = 7;"},
                    {"path": "web/demo.ts", "target": "const y = 2;", "replacement": "const y = 8;"},
                    {"path": "docs/changes/atomic.json", "content": "{\"ok\": true}\n"},
                ]),
            },
        )
        self.assertTrue(batch_edit["branch_created"])
        self.assertEqual(batch_edit["commit_sha"], "c_batch")
        self.assertEqual(self.fake_gh.branches["gemini/atomic-batch"]["web/demo.ts"], "const x = 7;\nconst y = 8;\n")
        self.assertEqual(self.fake_gh.branches["gemini/atomic-batch"]["docs/changes/atomic.json"], "{\"ok\": true}\n")

        # 6. Writing directly to main is strictly rejected.
        bad_resp = self.client.post(
            "/api/repo-mcp",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"},
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "write_file_on_branch", "arguments": {"branch": "main", "path": "x.txt", "content": "hi", "commit_message": "bad"}},
            },
        )
        self.assertTrue(bad_resp.json()["result"]["isError"])

    def test_apply_change_drops_folds_small_json_cleanly(self):
        import sys
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
        from apply_change_drops import fold_change_drops, stable_problem_id

        arch = {"coursePlanId": "p1", "requestPath": [{"id": "web", "paths": []}], "services": [], "changes": []}
        course = {"problems": [], "study_plan": {"sections": [{"title": "六、实现练习", "keys": []}]}}
        drop = {
            "change": {
                "id": "demo-drop",
                "date": "2026-12-06",
                "title": {"zh-CN": "标题", "en": "Title"},
                "summary": {"zh-CN": "摘要", "en": "Summary"},
            },
            "problem": {
                "key": "torchcode-build.demo-drop",
                "title": "示例",
                "title_en": "Demo",
                "description": "d",
                "description_en": "d",
                "solution": "s",
                "solution_en": "s",
                "test_cases": [{"id": "t1", "name": "t", "code": "assert True", "enabled": True}],
            },
            "paths": {"web": ["api/repo_mcp.py"]},
        }
        changed = fold_change_drops(arch, course, [(Path("demo-drop.json"), drop)])
        self.assertTrue(changed)
        self.assertEqual(arch["changes"][0]["id"], "demo-drop")
        self.assertEqual(arch["changes"][0]["problemId"], stable_problem_id("torchcode-build.demo-drop"))
        self.assertEqual(course["study_plan"]["sections"][0]["keys"], ["torchcode-build.demo-drop"])
        self.assertIn("api/repo_mcp.py", arch["requestPath"][0]["paths"])
        # Idempotent on second fold.
        self.assertFalse(fold_change_drops(arch, course, [(Path("demo-drop.json"), drop)]))


if __name__ == "__main__":
    unittest.main()
