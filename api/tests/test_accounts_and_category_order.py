import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from api.auth import AccountStore
from api.library import LibraryStore
from api.main import create_app
from api.wishes import wish_store_for


ORIGIN = "https://practice.example"
DEMO_ORIGIN = "https://demo.practice.example"
AGENT_TOKEN = "test-only-wish-agent-credential"


class WorkspaceAccessTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        settings = patch.dict("os.environ", {
            "TORCHCODE_AUTH_ORIGIN": ORIGIN,
            "TORCHCODE_GUEST_ORIGIN": DEMO_ORIGIN,
            "TORCHCODE_WISH_TOKEN": AGENT_TOKEN,
        })
        settings.start()
        self.addCleanup(settings.stop)
        database = Path(temporary.name) / "library.db"
        self.database = database
        self.accounts = AccountStore(database.with_suffix(".accounts.db"))
        self.app = create_app(database)
        owner = TestClient(self.app, base_url=ORIGIN)
        self.owner = owner.__enter__()
        self.addCleanup(owner.__exit__, None, None, None)
        self.member = TestClient(self.app, base_url=ORIGIN)
        self.addCleanup(self.member.close)

    def register(self, client, role, email):
        self.credentials = {"email": email, "password": "test-password-123"}
        invitation = self.accounts.invite(role, email)
        with patch("api.auth.send_email_code") as send_email:
            requested = client.post("/api/auth/email-code", headers={"Origin": ORIGIN},
                                    json={"email": email, "purpose": "register", "invite": invitation})
        self.assertEqual(requested.status_code, 200, requested.text)
        response = client.post("/api/auth/register", headers={"Origin": ORIGIN},
                               json={**self.credentials, "invite": invitation,
                                     "verification_code": send_email.call_args.args[1]})
        self.assertEqual(response.status_code, 201, response.text)
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        self.assertIn("Secure", response.headers["set-cookie"])
        with patch("api.auth.send_email_code"):
            reused_code = client.post("/api/auth/email-code", headers={"Origin": ORIGIN},
                                      json={"email": email, "purpose": "register", "invite": invitation})
        self.assertEqual(reused_code.status_code, 400)
        return {"Origin": ORIGIN, "X-TorchCode-Account": response.json()["id"]}, invitation

    def test_wish_deletion_requires_owner_permissions(self):
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        member_headers, _ = self.register(self.member, "member", "member@example.com")
        wish_id = self.owner.post("/api/wishes", headers=owner_headers, json={"title": "Owner wish"}).json()["created_wish_id"]
        uploaded = self.owner.post(f"/api/wishes/{wish_id}/attachments?filename=report.log", headers=owner_headers, content=b"log").json()
        attachment_url = uploaded["wishes"][0]["attachments"][0]["url"]
        self.assertEqual(self.member.delete(attachment_url, headers=member_headers).status_code, 403)
        self.assertEqual(self.member.delete(f"/api/wishes/{wish_id}", headers=member_headers).status_code, 403)
        self.assertEqual(self.owner.get(attachment_url).status_code, 200)
        self.assertEqual(self.owner.delete(attachment_url, headers=owner_headers).status_code, 200)
        self.assertEqual(self.owner.delete(f"/api/wishes/{wish_id}", headers=owner_headers).status_code, 200)

    def test_reviewer_key_reads_full_pool_read_only_and_revocable(self):
        admin_url = "/api/wishes/review-access"
        feed_url = "/api/wish-review"
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        member_headers, _ = self.register(self.member, "member", "member@example.com")

        def create(title, status, day):
            with patch("api.wishes.timestamp", return_value=f"2026-12-{day}T00:00:00.000+00:00"):
                return self.owner.post(
                    "/api/wishes", headers=owner_headers,
                    json={"title": title, "status": status, "spec_md": f"Spec for {title}"},
                ).json()["created_wish_id"]

        older = create("Older", "ready", 27)
        newer = create("Newer", "ready", 28)
        draft = create("Draft", "draft", 29)
        # Legacy selected-scope payloads are accepted and ignored.
        body = {"label": "Reviewer A", "mode": "selected", "wish_ids": [older], "expires_in_days": 7}
        self.assertEqual(self.member.get(admin_url).status_code, 403)
        self.assertEqual(self.member.post(admin_url, headers=member_headers, json=body).status_code, 403)

        with TestClient(self.app, base_url=ORIGIN) as reviewer:
            agent_headers = {"Authorization": f"Bearer {AGENT_TOKEN}"}
            self.assertEqual(reviewer.post(admin_url, headers=agent_headers, json=body).status_code, 403)
            self.assertEqual(reviewer.get(feed_url, headers=agent_headers).status_code, 401)
            self.assertIn("config", reviewer.get("/api/wishes", headers=agent_headers).json())

            issued = self.owner.post(admin_url, headers=owner_headers, json=body)
            self.assertEqual(issued.status_code, 201)
            self.assertIn("no-store", issued.headers["Cache-Control"])
            grant = issued.json()
            self.assertNotIn("mode", grant)
            self.assertNotIn("wish_ids", grant)
            token = grant.pop("token")
            auth = {"Authorization": f"Bearer {token}"}
            self.assertEqual(self.owner.get(admin_url).json(), {"grants": [grant]})
            with wish_store_for(self.database).connection() as db:
                stored = db.execute("SELECT token_digest FROM wish_review_grants").fetchone()[0]
                self.assertNotEqual(stored, token)

            self.assertEqual(reviewer.get(feed_url, params={"token": token}).status_code, 401)
            self.assertEqual(reviewer.get(feed_url, headers={**auth, "Origin": DEMO_ORIGIN}).status_code, 403)
            self.assertEqual(reviewer.get(admin_url, headers=auth).status_code, 403)
            for path, payload in [
                ("/api/wishes/claim", {"model": "reviewer"}),
                (f"/api/wishes/{newer}/done", {"merged": True}),
                (f"/api/wishes/{newer}/block", {"reason": "no"}),
                (f"/api/wishes/{newer}/release", {}),
            ]:
                self.assertEqual(reviewer.post(path, headers=auth, json=payload).status_code, 403)
            self.assertEqual(reviewer.post(feed_url, headers={**auth, "Origin": ORIGIN}).status_code, 405)

            feed = reviewer.get(feed_url, headers=auth)
            self.assertEqual(feed.status_code, 200)
            self.assertIn("no-store", feed.headers["Cache-Control"])
            self.assertEqual([wish["id"] for wish in feed.json()["wishes"]], [newer, older])
            self.assertEqual(set(feed.json()["wishes"][0]),
                             {"id", "title", "spec_md", "scope", "status", "updated_at"})

            key_header = {"X-API-Key": token}
            for path in (feed_url, "/api/wishes"):
                for headers in (auth, key_header, {"Authorization": token}):
                    response = reviewer.get(path, headers=headers)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.json(), feed.json())
                    self.assertIn("no-store", response.headers["Cache-Control"])
                self.assertEqual(reviewer.get(path, headers={**auth, **key_header}).status_code, 401)
                self.assertEqual(reviewer.get(path, headers={**key_header, "Origin": DEMO_ORIGIN}).status_code, 403)
                self.assertEqual(reviewer.get(path, headers={"X-API-Key": "invalid"}).status_code, 401)
            self.assertEqual(reviewer.get(admin_url, headers=key_header).status_code, 401)
            self.assertEqual(reviewer.post("/api/wishes/claim", headers={**key_header, "Origin": ORIGIN},
                                           json={"model": "reviewer"}).status_code, 401)

            future = create("Future", "ready", 30)
            self.assertEqual([wish["id"] for wish in reviewer.get(feed_url, headers=auth).json()["wishes"]],
                             [future, newer, older])
            self.owner.patch(f"/api/wishes/{newer}", headers=owner_headers, json={"spec_md": "Updated"})
            wishes = reviewer.get(feed_url, headers=auth).json()["wishes"]
            self.assertEqual(next(wish for wish in wishes if wish["id"] == newer)["spec_md"], "Updated")
            self.owner.patch(f"/api/wishes/{draft}", headers=owner_headers, json={"status": "ready"})
            self.assertEqual([wish["id"] for wish in reviewer.get(feed_url, headers=auth).json()["wishes"]],
                             [future, draft, newer, older])

            grant_url = f"{admin_url}/{grant['id']}"
            self.assertEqual(self.member.patch(grant_url, headers=member_headers,
                                               json={"mode": "latest"}).status_code, 403)
            updated = self.owner.patch(grant_url, headers=owner_headers, json={"mode": "latest"})
            self.assertEqual(updated.status_code, 200)
            self.assertEqual(updated.json(), grant)
            self.assertEqual([wish["id"] for wish in reviewer.get(feed_url, headers=auth).json()["wishes"]],
                             [future, draft, newer, older])
            self.assertEqual(self.member.delete(grant_url, headers=member_headers).status_code, 403)
            self.assertEqual(self.owner.delete(grant_url, headers=owner_headers).status_code, 204)
            self.assertEqual(reviewer.get(feed_url, headers=auth).status_code, 401)
            self.assertEqual(reviewer.get("/api/wishes", headers=key_header).status_code, 401)

            expiring = self.owner.post(admin_url, headers=owner_headers,
                                       json={"label": "Expiring", "expires_in_days": 7}).json()
            with wish_store_for(self.database).connection() as db:
                db.execute("UPDATE wish_review_grants SET expires_at = 0 WHERE id = ?", (expiring["id"],))
            expired_auth = {"Authorization": "Bearer " + expiring["token"]}
            self.assertEqual(reviewer.get(feed_url, headers=expired_auth).status_code, 401)
            self.assertEqual(self.owner.get(admin_url).json()["grants"], [])

    def test_reviewer_key_reads_many_wishes_newest_first(self):
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        wish_ids = [f"{index:012x}" for index in range(101)]
        earlier = "2026-12-30T10:00:00.000+00:00"
        later = "2026-12-31T10:00:00.000+00:00"
        draft_id = "draft"
        store = wish_store_for(self.database)
        with store.connection() as db:
            db.executemany(
                "INSERT INTO wishes (id, title, rank, status, created_at, updated_at) VALUES (?, ?, ?, 'ready', ?, ?)",
                [(wish_id, wish_id, index, earlier, later if index == 100 else earlier)
                 for index, wish_id in enumerate(wish_ids)],
            )
            db.execute("INSERT INTO wishes (id, title, created_at, updated_at) VALUES (?, 'Draft', ?, ?)",
                       (draft_id, later, later))

        admin_url = "/api/wishes/review-access"
        issued = self.owner.post(admin_url, headers=owner_headers, json={"label": "All wishes"})
        self.assertEqual(issued.status_code, 201)
        grant = issued.json()
        self.assertNotIn("wish_ids", grant)
        self.assertNotIn("mode", grant)

        later_id = self.owner.post("/api/wishes", headers=owner_headers,
                                   json={"title": "Later wish", "status": "ready"}).json()["created_wish_id"]
        with TestClient(self.app, base_url=ORIGIN) as reviewer:
            auth = {"Authorization": "Bearer " + grant["token"]}
            response = reviewer.get("/api/wish-review", headers=auth)
            self.assertEqual(response.status_code, 200)
            self.assertEqual([wish["id"] for wish in response.json()["wishes"]],
                             [later_id, *reversed(wish_ids)])

    def test_old_selected_and_latest_keys_now_read_full_pool(self):
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        admin_url = "/api/wishes/review-access"

        def create(title, status, day):
            with patch("api.wishes.timestamp", return_value=f"2026-12-{day}T00:00:00.000+00:00"):
                response = self.owner.post("/api/wishes", headers=owner_headers,
                                           json={"title": title, "status": status})
            return response.json()["created_wish_id"]

        first = create("First wish", "ready", 27)
        second = create("Second wish", "ready", 28)
        draft = create("Newer draft", "draft", 29)
        selected = self.owner.post(admin_url, headers=owner_headers,
                                   json={"label": "Old selected", "mode": "selected",
                                         "wish_ids": [first]}).json()
        latest = self.owner.post(admin_url, headers=owner_headers,
                                 json={"label": "Old latest", "mode": "latest"}).json()
        # Simulate grants stored by the previous release, including grant items.
        with wish_store_for(self.database).connection() as db:
            db.execute("UPDATE wish_review_grants SET mode = 'selected' WHERE id = ?", (selected["id"],))
            db.execute("INSERT INTO wish_review_grant_items (grant_id, wish_id) VALUES (?, ?)",
                       (selected["id"], first))
            db.execute("UPDATE wish_review_grants SET mode = 'latest' WHERE id = ?", (latest["id"],))

        with TestClient(self.app, base_url=ORIGIN) as reviewer:
            for grant in (selected, latest):
                auth = {"X-API-Key": grant["token"]}
                for path in ("/api/wish-review", "/api/wishes"):
                    response = reviewer.get(path, headers=auth)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual([wish["id"] for wish in response.json()["wishes"]], [second, first])

            future = create("Future wish", "ready", 30)
            for grant in (selected, latest):
                auth = {"X-API-Key": grant["token"]}
                response = reviewer.get("/api/wish-review", headers=auth)
                self.assertEqual([wish["id"] for wish in response.json()["wishes"]],
                                 [future, second, first])
                self.assertNotIn(draft, [wish["id"] for wish in response.json()["wishes"]])

            self.owner.patch(f"/api/wishes/{draft}", headers=owner_headers, json={"status": "ready"})
            auth = {"Authorization": "Bearer " + selected["token"]}
            self.assertEqual([wish["id"] for wish in reviewer.get("/api/wish-review", headers=auth).json()["wishes"]],
                             [future, draft, second, first])
            for path, payload in [
                ("/api/wishes/claim", {"model": "reviewer"}),
                (f"/api/wishes/{future}/done", {"merged": True}),
                (f"/api/wishes/{future}/block", {"reason": "no"}),
                (f"/api/wishes/{future}/release", {}),
            ]:
                self.assertEqual(reviewer.post(path, headers=auth, json=payload).status_code, 403)
            self.assertEqual(reviewer.get(admin_url, headers=auth).status_code, 403)

            self.assertEqual(self.owner.delete(f"{admin_url}/{selected['id']}",
                                               headers=owner_headers).status_code, 204)
            self.assertEqual(reviewer.get("/api/wish-review", headers=auth).status_code, 401)

    def test_problem_annotations_are_private_to_each_account(self):
        from api.tests.test_problem_annotations import annotation
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        member_headers, _ = self.register(self.member, "member", "member@example.com")
        url = "/api/tasks/relu/annotations/note-1"
        self.assertEqual(self.owner.put(url, headers=owner_headers, json=annotation()).status_code, 200)
        self.assertEqual(self.member.get("/api/tasks/relu/annotations").json()["annotations"], [])
        self.assertEqual(self.member.delete(url, headers=member_headers).status_code, 200)
        self.assertEqual(len(self.owner.get("/api/tasks/relu/annotations").json()["annotations"]), 1)
        self.assertEqual(self.member.put(url, headers=member_headers, json=annotation(note="Member")).status_code, 200)
        self.assertEqual(self.owner.get("/api/tasks/relu/annotations").json()["annotations"][0]["note"], "我的理解")

    def test_documents_are_isolated_between_accounts(self):
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        member_headers, _ = self.register(self.member, "member", "member@example.com")
        saved = self.owner.post("/api/documents?name=private.md", headers=owner_headers, content=b"# Private")
        self.assertEqual(saved.status_code, 201, saved.text)
        identifier = saved.json()["id"]
        self.assertEqual(self.member.get("/api/documents").json()["documents"], [])
        self.assertEqual(self.member.get(f"/api/documents/{identifier}/content").status_code, 404)
        self.assertEqual(self.member.delete(f"/api/documents/{identifier}", headers=member_headers).status_code, 404)
        own = self.member.post("/api/documents?name=member.md", headers=member_headers, content=b"# Member")
        self.assertEqual(own.status_code, 201, own.text)
        self.assertEqual(len(self.owner.get("/api/documents").json()["documents"]), 1)

    def test_invite_and_session_keep_member_workspaces_separate(self):
        self.assertEqual(self.owner.get("/api/library").status_code, 401)
        owner_headers, _ = self.register(self.owner, "owner", "owner@example.com")
        category = self.owner.post("/api/categories", headers=owner_headers, json={"name": "Owner category"}).json()
        member_headers, _ = self.register(self.member, "member", "member@example.com")
        library = self.member.get("/api/library").json()
        self.assertNotIn(category["id"], {item["id"] for item in library["categories"]})
        self.assertEqual(self.member.get("/api/environments").status_code, 403)
        self.assertEqual(self.member.get("/api/problem-agent/connections").status_code, 403)
        self.assertEqual(self.member.post("/api/submit/relu", headers=member_headers, json={"code": "pass"}).status_code, 403)
        self.assertEqual(self.member.post("/api/categories", headers=owner_headers, json={"name": "Wrong account"}).status_code, 409)
        self.assertEqual(self.member.patch("/api/tasks/relu/progress", headers=member_headers,
                                           json={"status": "solved"}).status_code, 200)
        self.assertNotEqual(self.owner.get("/api/tasks/relu").json()["progress"]["status"], "solved")
        image = BytesIO()
        Image.new("RGB", (32, 24), "#df854c").save(image, format="JPEG")
        avatar = self.member.put("/api/auth/profile/avatar", headers=member_headers, content=image.getvalue())
        self.assertEqual(avatar.status_code, 200, avatar.text)
        avatar_revision = avatar.json()["avatar_revision"]
        self.assertEqual(self.member.get(f"/api/auth/profile/avatar/{avatar_revision}").headers["content-type"], "image/png")
        self.assertEqual(self.member.get(f"/api/auth/profile/avatar/{avatar_revision}").content[:8], b"\x89PNG\r\n\x1a\n")
        self.assertNotEqual(self.owner.get(f"/api/auth/profile/avatar/{avatar_revision}").status_code, 200)
        self.assertEqual(self.member.get("/api/auth/profile/invitation", headers=member_headers).status_code, 200)
        self.assertEqual(self.member.post("/api/auth/logout", headers=member_headers).status_code, 200)
        self.assertEqual(self.member.get("/api/library").status_code, 401)
        self.assertEqual(self.member.post("/api/auth/login", json=self.credentials).status_code, 403)
        logged_in = self.member.post("/api/auth/login", headers={"Origin": ORIGIN}, json=self.credentials)
        self.assertEqual(logged_in.status_code, 200)
        self.assertEqual(self.member.get("/api/tasks/relu").json()["progress"]["status"], "solved")
        me = self.member.get("/api/auth/profile/invitation", headers=member_headers)
        self.assertEqual(me.status_code, 200)
        invite = me.json()["invitation"]
        with TestClient(create_app(self.database), base_url=ORIGIN) as friend:
            with patch("api.auth.send_email_code") as send_email:
                friend.post("/api/auth/email-code", headers={"Origin": ORIGIN},
                            json={"email": "friend@example.com", "purpose": "register", "invite": invite["code"]})
            friend_code = send_email.call_args.args[1]
            joined = friend.post("/api/auth/register", headers={"Origin": ORIGIN},
                                 json={"email": "friend@example.com", "password": "test-password-456",
                                       "invite": invite["code"], "verification_code": friend_code})
            self.assertEqual(joined.status_code, 201, joined.text)
            self.assertEqual(friend.get("/api/auth/profile/invitation").status_code, 200)
            self.assertEqual(friend.post("/api/auth/register", headers={"Origin": ORIGIN},
                                         json={"email": "other@example.com", "password": "test-password-789",
                                               "invite": invite["code"], "verification_code": friend_code}).status_code, 400)

    def test_email_code_login_rejects_reuse(self):
        self.register(self.owner, "owner", "owner@example.com")
        with patch("api.auth.send_email_code") as send_email:
            requested = self.owner.post("/api/auth/email-code", headers={"Origin": ORIGIN},
                                        json={"email": "owner@example.com", "purpose": "login"})
        self.assertEqual(requested.status_code, 200)
        code = send_email.call_args.args[1]
        self.assertEqual(len(code), 6)
        invalid = self.owner.post("/api/auth/login-code", headers={"Origin": ORIGIN},
                                  json={"email": "owner@example.com", "verification_code": "000000" if code != "000000" else "000001"})
        self.assertEqual(invalid.status_code, 400)
        valid = self.owner.post("/api/auth/login-code", headers={"Origin": ORIGIN},
                                json={"email": "owner@example.com", "verification_code": code})
        self.assertEqual(valid.status_code, 200, valid.text)
        self.assertEqual(self.owner.get("/api/auth/session").json()["email"], "owner@example.com")
        reused = self.owner.post("/api/auth/login-code", headers={"Origin": ORIGIN},
                                 json={"email": "owner@example.com", "verification_code": code})
        self.assertEqual(reused.status_code, 400)

    def test_ai_title_preview_applies_selected_titles_and_preserves_originals(self):
        headers, _ = self.register(self.owner, "owner", "owner@example.com")
        with patch("api.problem_agent.list_available_models", return_value=["mock"]):
            self.assertEqual(self.owner.post("/api/problem-agent/test", headers=headers,
                json={"provider": "deepseek", "api_key": "test-key"}).status_code, 200)

        def translate_batch(base, key, model, messages, max_tokens, wire_api, **_kwargs):
            tasks = json.loads(messages[-1]["content"])
            return json.dumps({"changes": [{"task_id": task_id, "title_zh": "示例", "title_en": task["title"]}
                                           for task_id, task in tasks.items()]})

        endpoint = "/api/problem-agent/titles"
        with patch("api.problem_agent.complete", side_effect=translate_batch):
            response = self.owner.post(endpoint + "/preview", headers=headers,
                                       json={"provider": "deepseek", "model": "mock"})
        self.assertEqual(response.status_code, 200, response.text)
        plan = response.json()
        self.assertGreater(plan["remaining"], 0)
        change = plan["changes"][0]
        payload = {"revision": plan["revision"], "changes": [change]}
        self.assertEqual(self.owner.post(endpoint + "/apply", headers=headers, json=payload).json(), {"updated": 1})
        task = self.owner.get("/api/tasks/" + change["task_id"]).json()
        self.assertEqual(task["title"], plan["tasks"][task["id"]]["title"])
        self.assertEqual(task["title_zh"], change["title_zh"])
        backup = self.owner.get("/api/library/backup").json()
        self.assertEqual(backup["task_titles"][task["id"]]["title_zh"], change["title_zh"])
        self.assertEqual(self.owner.post(endpoint + "/apply", headers=headers, json=payload).status_code, 400)

    def test_responses_provider_keeps_invalid_model_output_for_inspection(self):
        headers, _ = self.register(self.owner, "owner", "owner@example.com")
        settings = {"provider": "newapi", "base_url": "https://gateway.example/v1",
                    "api_key": "test-secret-key", "wire_api": "responses"}
        with patch("api.problem_agent.list_available_models", return_value=["sample-model"]):
            connection = self.owner.post("/api/problem-agent/test", headers=headers, json=settings)
        self.assertEqual(connection.json()["wire_api"], "responses")
        payload = {"provider": "newapi", "base_url": settings["base_url"],
                   "model": "sample-model", "prompt": "Generate one practice problem"}
        model_output = {"status": "completed", "output": [
            {"type": "reasoning", "summary": []},
            {"type": "message", "content": [{"type": "output_text", "text": "Invalid JSON test-secret-key"}]},
        ]}
        with patch("api.problem_agent.provider_request", return_value=model_output) as provider_request:
            response = self.owner.post("/api/problem-agent/generate", headers=headers, json=payload)
        request_args = provider_request.call_args.args
        self.assertEqual(request_args[3], "/responses")
        self.assertFalse(request_args[5]["store"])
        self.assertEqual(request_args[5]["text"], {"format": {"type": "json_object"}})
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["detail"]["raw_response"], "Invalid JSON [REDACTED]")

    def test_ai_order_and_merge_apply_together_and_reject_a_stale_plan(self):
        headers, _ = self.register(self.owner, "owner", "owner@example.com")
        with patch("api.problem_agent.list_available_models", return_value=["mock"]):
            response = self.owner.post("/api/problem-agent/test", headers=headers,
                                       json={"provider": "deepseek", "api_key": "test-key"})
        self.assertEqual(response.status_code, 200, response.text)
        target = self.owner.post("/api/categories", headers=headers, json={"name": "Arrays"}).json()["id"]
        source = self.owner.post("/api/categories", headers=headers, json={"name": "数组"}).json()["id"]
        original = [item["id"] for item in self.owner.get("/api/library").json()["categories"]]
        order = list(reversed(original))
        changes = [{"target_id": target, "source_ids": [source], "name_zh": "数组", "name_en": "Arrays"}]
        analysis = {"changes": changes, "category_ids": order}
        with patch("api.problem_agent.complete", return_value=json.dumps(analysis)):
            response = self.owner.post("/api/problem-agent/categories/preview", headers=headers,
                                       json={"provider": "deepseek", "model": "mock"})
        self.assertEqual(response.status_code, 200, response.text)
        preview = response.json()
        self.assertEqual(preview["category_ids"], order)
        endpoint = "/api/problem-agent/categories/apply"
        payload = {"revision": preview["revision"], "changes": changes, "category_ids": order}
        self.assertEqual(self.owner.post(endpoint, headers=headers, json=payload).status_code, 400)
        self.assertEqual([item["id"] for item in self.owner.get("/api/library").json()["categories"]], original)
        payload["category_ids"] = [item for item in order if item != source]
        result = self.owner.post(endpoint, headers=headers, json=payload)
        self.assertEqual(result.json(), {"merged": 1, "renamed": 1, "ordered": True})
        self.assertEqual([item["id"] for item in self.owner.get("/api/library").json()["categories"]], payload["category_ids"])
        self.assertEqual(self.owner.post(endpoint, headers=headers, json=payload).status_code, 400)

    def test_ai_category_order_changes_only_order(self):
        headers, _ = self.register(self.owner, "owner", "owner@example.com")
        with patch("api.problem_agent.list_available_models", return_value=["mock"]):
            connected = self.owner.post("/api/problem-agent/test", headers=headers,
                                        json={"provider": "deepseek", "api_key": "test-key"})
        self.assertEqual(connected.status_code, 200, connected.text)
        before = self.owner.get("/api/library").json()["categories"]
        original_names = {item["id"]: (item["name"], item["name_zh"], item["name_en"]) for item in before}
        original_order = [item["id"] for item in before]
        suggested_order = list(reversed(original_order))
        with patch("api.problem_agent.complete", return_value=json.dumps({"category_ids": suggested_order})):
            response = self.owner.post("/api/problem-agent/categories/order-preview", headers=headers,
                                       json={"provider": "deepseek", "model": "mock"})
        self.assertEqual(response.status_code, 200, response.text)
        plan = response.json()
        self.assertEqual(plan["category_ids"], suggested_order)
        result = self.owner.post("/api/problem-agent/categories/order-apply", headers=headers,
                                 json={"revision": plan["revision"], "category_ids": suggested_order})
        self.assertEqual(result.json(), {"ordered": True})
        after = self.owner.get("/api/library").json()["categories"]
        self.assertEqual([item["id"] for item in after], suggested_order)
        self.assertEqual({item["id"]: (item["name"], item["name_zh"], item["name_en"]) for item in after}, original_names)

    def test_public_guest_reads_builtins_and_cannot_change_any_data(self):
        demo_origin = "https://demo.example"
        with patch.dict("os.environ", {"TORCHCODE_GUEST_ORIGIN": demo_origin, "TORCHCODE_DEMO_MAX_VISITORS": "2"}):
            guest_app = create_app(self.database)
            with TestClient(guest_app, base_url=demo_origin) as guest:
                library = guest.get("/api/library", headers={"Origin": demo_origin})
                self.assertEqual(library.status_code, 200, library.text)
                tasks = library.json()["tasks"]
                self.assertEqual(len(tasks), 46)
                self.assertEqual(sum(1 for task in tasks if task["source"] == "builtin"), 41)
                self.assertEqual(sum(1 for task in tasks if task["source"] == "custom"), 5)
                plans = library.json()["study_plans"]
                self.assertEqual(len(plans), 1)
                self.assertEqual(plans[0]["title"], "CS336 Assignment 1")
                projects = guest.get("/api/projects", headers={"Origin": demo_origin})
                self.assertEqual(projects.status_code, 200)
                self.assertEqual(len(projects.json()["projects"]), 1)
                self.assertEqual(projects.json()["projects"][0]["title"], "CS336 Assignment 1")
                guest_database = self.database.with_suffix(".guest.db")
                self.assertNotEqual(library.json()["database_id"], LibraryStore(self.database).database_id())
                headers = {"X-TorchCode-Guest": "1"}
                self.assertEqual(guest.get("/api/auth/session", headers=headers).status_code, 403)
                self.assertEqual(guest.get("/api/environments/current", headers=headers).status_code, 403)
                self.assertEqual(guest.get("/api/mcp/", headers=headers).status_code, 404)
                self.assertEqual(guest.get("/api/wishes", headers=headers).status_code, 403)
                self.assertEqual(guest.post("/api/tasks", headers=headers, json={"title": "Guest"}).status_code, 403)
                self.assertEqual(guest.patch("/api/tasks/relu/progress", headers=headers,
                                             json={"status": "solved"}).status_code, 403)
                self.assertEqual(guest.post("/api/problem-import?apply=true", headers=headers, json={"problems": []}).status_code, 403)
                self.assertEqual(guest.put("/api/categories/order", headers=headers,
                                           json={"category_ids": []}).status_code, 403)
                # Visitor concurrency gate deduplicates repeat heartbeats for the same user and caps distinct visitors
                p1 = guest.post("/api/demo/presence", headers=headers, json={"visitor_id": "visitor_demo_001"})
                p1_again = guest.post("/api/demo/presence", headers=headers, json={"visitor_id": "visitor_demo_001"})
                self.assertEqual(p1_again.json()["active"], 1)
                p2 = guest.post("/api/demo/presence", headers=headers, json={"visitor_id": "visitor_demo_002"})
                p3 = guest.post("/api/demo/presence", headers=headers, json={"visitor_id": "visitor_demo_003"})
                self.assertTrue(p1.json()["admitted"])
                self.assertTrue(p2.json()["admitted"])
                self.assertFalse(p3.json()["admitted"])
                # Public visual assets & synced showcase defaults are readable by guests (writes stay forbidden)
                vis = guest.get("/api/visual-assets", headers=headers)
                self.assertEqual(vis.status_code, 200)
                self.assertTrue(all(item.get("status") != "draft" for item in vis.json().get("assets", [])))
                vdef = guest.get("/api/demo/visual-defaults", headers=headers)
                self.assertEqual(vdef.status_code, 200)
                self.assertEqual(vdef.json()["visuals"]["ambientEffect"], "snow")
                self.assertEqual(vdef.json()["visuals"]["cursorEffect"], "sakura")
                self.assertEqual(guest.put("/api/demo/visual-defaults", headers=headers, json={"ambientEffect": "rain"}).status_code, 403)
                # Public community lounge accepts messages without touching owner DB
                msg = guest.post("/api/demo/messages", headers={**headers, "X-TorchCode-Demo-Visitor": "visitor_demo_001"},
                                 json={"nickname": "Alice", "kind": "feedback", "body": "Love CS336 Assignment 1!"})
                self.assertEqual(msg.status_code, 201, msg.text)
                opened = guest.get("/api/tasks/relu", headers=headers)
                self.assertEqual(opened.status_code, 200)
                self.assertIsNone(opened.json()["progress"]["last_opened_at"])
                with LibraryStore(guest_database).connection() as database:
                    opened_row = database.execute(
                        "SELECT last_opened_at FROM progress WHERE task_id = 'relu'"
                    ).fetchone()
                    self.assertTrue(opened_row is None or opened_row[0] is None)
