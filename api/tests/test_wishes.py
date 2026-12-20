"""Tests for the shared wish pool (/api/wishes)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import create_app


class WishPoolTests(unittest.TestCase):
    def setUp(self):
        self._directory = tempfile.TemporaryDirectory()
        db_path = Path(self._directory.name) / "library.db"
        self.app = create_app(db_path)
        self.client = TestClient(self.app).__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self._directory.cleanup()

    def create_wish(self, title="需求", scope="ui", status="ready", priority=3):
        response = self.client.post("/api/wishes", json={"title": title, "spec_md": "细节", "scope": scope, "status": status, "priority": priority})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["wishes"][-1]

    def test_create_pinned_target_can_be_claimed_once(self):
        self.create_wish("旧条目")
        response = self.client.post("/api/wishes", json={"title": "新指定条目", "target_execution": True})
        self.assertEqual(response.status_code, 201, response.text)
        snapshot = response.json()
        identifier = snapshot["created_wish_id"]
        self.assertEqual(snapshot["wishes"][0]["id"], identifier)
        self.assertEqual(snapshot["config"]["target_wish_id"], identifier)
        claimed = self.client.post("/api/wishes/claim", json={"model": "test"}).json()["wish"]
        self.assertEqual(claimed["id"], identifier)
        self.assertFalse(self.client.get("/api/wishes").json()["config"]["auto_consume"])

    def test_publish_staged_attachments_and_target_together(self):
        wish = self.create_wish("带附件的草稿", status="draft")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 1})
        self.assertIsNone(self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"])
        self.client.post(f"/api/wishes/{wish['id']}/attachments?filename=details.log", content=b"details", headers={"Content-Type": "text/plain"})
        published = self.client.patch(f"/api/wishes/{wish['id']}", json={"status": "ready", "target_execution": True})
        self.assertEqual(published.status_code, 200, published.text)
        claimed = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        self.assertEqual(claimed["id"], wish["id"])
        self.assertEqual(len(claimed["attachments"]), 1)

    def test_targeted_draft_keeps_consumption_paused(self):
        response = self.client.post("/api/wishes", json={"title": "草稿", "status": "draft", "target_execution": True})
        self.assertEqual(response.status_code, 201, response.text)
        self.assertFalse(response.json()["config"]["auto_consume"])

    def test_claim_requires_the_valve(self):
        self.create_wish("需要有人来拉")
        refused = self.client.post("/api/wishes/claim", json={"model": "gpt-5.5"})
        self.assertEqual(refused.status_code, 200)
        self.assertIsNone(refused.json()["wish"])
        self.assertIn("阀门", refused.json()["reason"])

    def test_top_n_consumes_once_then_closes(self):
        self.create_wish("第一条")
        self.create_wish("第二条")
        opened = self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 1})
        self.assertEqual(opened.status_code, 200, opened.text)
        claimed = self.client.post("/api/wishes/claim", json={"model": "gpt-5.5"}).json()
        self.assertEqual(claimed["wish"]["title"], "第一条")
        self.assertEqual(claimed["wish"]["status"], "running")
        self.assertEqual(claimed["wish"]["branch_name"], f"wish/{claimed['wish']['id']}")
        again = self.client.post("/api/wishes/claim", json={"model": "gpt-5.5"}).json()
        self.assertIsNone(again["wish"])
        snapshot = self.client.get("/api/wishes").json()
        self.assertFalse(snapshot["config"]["auto_consume"])
        self.assertEqual(snapshot["config"]["consume_top_n"], 0)

    def test_concurrency_cap_blocks_second_claim(self):
        self.create_wish("第一条", scope="ui")
        self.create_wish("第二条", scope="api")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 5, "max_concurrency": 1})
        self.assertIsNotNone(self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"])
        blocked = self.client.post("/api/wishes/claim", json={"model": "b"}).json()
        self.assertIsNone(blocked["wish"])
        self.assertIn("并发", blocked["reason"])

    def test_same_scope_is_skipped_while_running(self):
        self.create_wish("界面一", scope="ui")
        self.create_wish("界面二", scope="ui")
        self.create_wish("接口一", scope="api")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 5, "max_concurrency": 2})
        first = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        second = self.client.post("/api/wishes/claim", json={"model": "b"}).json()["wish"]
        self.assertEqual(first["scope"], "ui")
        self.assertEqual(second["scope"], "api")

    def test_target_wish_claim_clears_the_valve(self):
        target = self.create_wish("指定条目", scope="ops")
        self.create_wish("别的条目", scope="api")
        self.client.patch("/api/wishes/config", json={"target_wish_id": target["id"]})
        claimed = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        self.assertEqual(claimed["id"], target["id"])
        config = self.client.get("/api/wishes").json()["config"]
        self.assertEqual(config["target_wish_id"], "")
        self.assertFalse(config["auto_consume"])

    def test_in_review_cap_blocks_claims(self):
        self.create_wish("待审一", scope="ui")
        self.create_wish("待审二", scope="api")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 5, "max_in_review": 1})
        claimed = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        self.client.post(f"/api/wishes/{claimed['id']}/done", json={"pr_url": "https://github.com/x/y/pull/1"})
        blocked = self.client.post("/api/wishes/claim", json={"model": "b"}).json()
        self.assertIsNone(blocked["wish"])
        self.assertIn("待审", blocked["reason"])

    def test_done_block_and_release(self):
        wish = self.create_wish("生命周期")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "target_wish_id": wish["id"]})
        claimed = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        finished = self.client.post(f"/api/wishes/{claimed['id']}/done", json={"pr_url": "https://github.com/x/y/pull/7"})
        states = {item["id"]: item for item in finished.json()["wishes"]}
        self.assertEqual(states[claimed["id"]]["status"], "in_review")
        self.assertEqual(states[claimed["id"]]["pr_url"], "https://github.com/x/y/pull/7")

        other = self.create_wish("另一个")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "target_wish_id": other["id"]})
        running = self.client.post("/api/wishes/claim", json={"model": "a"}).json()["wish"]
        released = self.client.post(f"/api/wishes/{running['id']}/release")
        self.assertEqual(released.status_code, 200, released.text)
        states = {item["id"]: item["status"] for item in released.json()["wishes"]}
        self.assertEqual(states[running["id"]], "ready")

        blocked = self.client.post(f"/api/wishes/{running['id']}/block", json={"reason": "环境缺依赖"})
        states = {item["id"]: item for item in blocked.json()["wishes"]}
        self.assertEqual(states[running["id"]]["status"], "blocked")
        self.assertEqual(states[running["id"]]["error_log"], "环境缺依赖")

    def test_attachments_round_trip(self):
        wish = self.create_wish("带附件")
        payload = b"\x89PNG\r\n\x1a\n-fake-image-bytes"
        uploaded = self.client.post(
            f"/api/wishes/{wish['id']}/attachments?filename=shot.png",
            content=payload,
            headers={"Content-Type": "image/png"},
        )
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        attachments = uploaded.json()["wishes"][0]["attachments"]
        self.assertEqual(len(attachments), 1)
        download = self.client.get(attachments[0]["url"])
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.content, payload)

    def test_reorder_changes_priority_order(self):
        first = self.create_wish("一")
        second = self.create_wish("二")
        reordered = self.client.post("/api/wishes/reorder", json={"ids": [second["id"], first["id"]]})
        self.assertEqual(reordered.status_code, 200, reordered.text)
        titles = [item["title"] for item in reordered.json()["wishes"]]
        self.assertEqual(titles[-2:], ["二", "一"])

    def test_window_rank_marks_the_consumable_cut(self):
        self.create_wish("一")
        self.create_wish("二")
        self.create_wish("三")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 2})
        snapshot = self.client.get("/api/wishes").json()
        self.assertIsNotNone(snapshot["window_rank"])
        self.assertEqual(snapshot["telemetry"]["ready"], 3)


if __name__ == "__main__":
    unittest.main()