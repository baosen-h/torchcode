"""Tests for the shared wish pool (/api/wishes)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from api.wishes import WishStore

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

    def upload_file(self, wish_id, name="report.md"):
        response = self.client.post(f"/api/wishes/{wish_id}/attachments?filename={name}",
                                    content=b"details", headers={"Content-Type": "text/plain"})
        self.assertEqual(response.status_code, 201, response.text)
        return next(wish for wish in response.json()["wishes"] if wish["id"] == wish_id)["attachments"][-1]

    def test_delete_attachment_updates_count_and_removes_file(self):
        wish = self.create_wish("附件删除")
        item = self.upload_file(wish["id"])
        retained = self.upload_file(wish["id"], "keep.log")
        files = list(Path(self._directory.name).rglob("*_report.md"))
        self.assertEqual(len(files), 1)
        deleted = self.client.delete(item["url"])
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertEqual(deleted.json()["wishes"][0]["attachments"], [retained])
        self.assertFalse(files[0].exists())
        self.assertEqual(self.client.get(item["url"]).status_code, 404)
        self.assertEqual(self.client.get(retained["url"]).status_code, 200)
        self.assertEqual(self.client.delete(item["url"]).status_code, 200)

    def test_delete_attachment_is_scoped_and_accepts_missing_file(self):
        first = self.create_wish("一")
        second = self.create_wish("二")
        item = self.upload_file(first["id"])
        wrong_url = f"/api/wishes/{second['id']}/attachments/{item['id']}"
        self.assertEqual(self.client.delete(wrong_url).status_code, 200)
        self.assertEqual(self.client.get(item["url"]).status_code, 200)
        next(Path(self._directory.name).rglob("*_report.md")).unlink()
        self.assertEqual(self.client.delete(item["url"]).status_code, 200)
        self.assertEqual(self.client.get("/api/wishes").json()["wishes"][0]["attachments"], [])

    def test_file_delete_failure_keeps_metadata_and_allows_retry(self):
        wish = self.create_wish("失败重试")
        item = self.upload_file(wish["id"])
        with patch("api.wishes.Path.unlink", side_effect=PermissionError("locked")):
            self.assertEqual(self.client.delete(item["url"]).status_code, 503)
            self.assertEqual(self.client.delete(f"/api/wishes/{wish['id']}").status_code, 503)
        self.assertEqual(self.client.get(item["url"]).status_code, 200)
        self.assertEqual(len(self.client.get("/api/wishes").json()["wishes"][0]["attachments"]), 1)
        self.assertEqual(self.client.delete(item["url"]).status_code, 200)

    def test_delete_wish_removes_files_and_closes_target_valve(self):
        wish = self.create_wish("完整删除")
        retained = self.create_wish("保留条目", scope="api")
        item = self.upload_file(wish["id"])
        self.client.patch("/api/wishes/config", json={"target_wish_id": wish["id"]})
        response = self.client.delete(f"/api/wishes/{wish['id']}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([item["id"] for item in response.json()["wishes"]], [retained["id"]])
        self.assertEqual(response.json()["telemetry"]["total"], 1)
        self.assertEqual(response.json()["config"]["target_wish_id"], "")
        self.assertFalse(response.json()["config"]["auto_consume"])
        self.assertFalse(list(Path(self._directory.name).rglob("*_report.md")))
        self.assertEqual(self.client.get(item["url"]).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/wishes/{wish['id']}").status_code, 200)
        self.assertEqual(self.client.delete(f"/api/wishes/{retained['id']}").json()["wishes"], [])

    def test_partial_wish_delete_keeps_only_remaining_files_and_can_retry(self):
        wish = self.create_wish("部分删除重试")
        first = self.upload_file(wish["id"], "first.log")
        second = self.upload_file(wish["id"], "locked.log")
        unlink = Path.unlink

        def fail_locked(path, **kwargs):
            if path.name.endswith("_locked.log"):
                raise PermissionError("locked")
            return unlink(path, **kwargs)

        with patch("api.wishes.Path.unlink", fail_locked):
            self.assertEqual(self.client.delete(f"/api/wishes/{wish['id']}").status_code, 503)
        remaining = self.client.get("/api/wishes").json()["wishes"][0]["attachments"]
        self.assertEqual(remaining, [second])
        self.assertEqual(self.client.get(first["url"]).status_code, 404)
        self.assertEqual(self.client.get(second["url"]).status_code, 200)
        self.assertEqual(self.client.delete(f"/api/wishes/{wish['id']}").json()["wishes"], [])

    def test_delete_wish_waits_for_attachment_upload(self):
        import threading
        from concurrent.futures import ThreadPoolExecutor
        store = WishStore(Path(self._directory.name) / "race.db")
        store.initialize()
        from api.wishes import WishCreate
        wish_id = store.create(WishCreate(title="并发附件"))["created_wish_id"]
        writing = threading.Event()
        resume = threading.Event()
        write_bytes = Path.write_bytes

        def delayed_write(path, data):
            writing.set()
            self.assertTrue(resume.wait(timeout=5))
            return write_bytes(path, data)

        with ThreadPoolExecutor(max_workers=2) as executor:
            with patch("api.wishes.Path.write_bytes", delayed_write):
                uploading = executor.submit(store.add_attachment, wish_id, "race.log", "text/plain", b"data")
                self.assertTrue(writing.wait(timeout=5))
                deleting = executor.submit(store.delete, wish_id)
                resume.set()
                uploading.result(timeout=10)
                deleting.result(timeout=10)
        self.assertEqual(store.snapshot()["wishes"], [])
        self.assertFalse(list(store.attachments_dir.rglob("*race.log")))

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

    def test_prompt_focuses_on_completing_idea_without_verification_commands(self):
        wish = self.create_wish("优化许愿池交互")
        response = self.client.get(f"/api/wishes/{wish['id']}/prompt", params={"question": "入口放哪里更顺手？"})
        self.assertEqual(response.status_code, 200, response.text)
        prompt = response.json()["prompt"]
        self.assertIn("严禁输出技术方案", prompt)
        self.assertIn("当前现象与不舒服的地方", prompt)
        self.assertIn("理想中的直观体验", prompt)
        self.assertIn("入口放哪里更顺手？", prompt)
        self.assertNotIn("验收清单", prompt)
        self.assertNotIn("验证命令", prompt)

    def test_batch_claim_respects_max_batch_size_and_direct_merge_done(self):
        w1 = self.create_wish("批一", scope="ui")
        w2 = self.create_wish("批二", scope="ui")
        w3 = self.create_wish("批三", scope="api")
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 5, "max_batch_size": 2})
        claimed = self.client.post("/api/wishes/claim", json={"model": "gemini", "batch": True}).json()
        self.assertEqual([w["id"] for w in claimed["wishes"]], [w1["id"], w2["id"]])
        self.assertEqual(claimed["wish"]["id"], w1["id"])
        snap = self.client.get("/api/wishes").json()
        self.assertEqual(snap["config"]["consume_top_n"], 3)
        self.assertEqual(snap["config"]["max_batch_size"], 2)
        for item in claimed["wishes"]:
            finished = self.client.post(f"/api/wishes/{item['id']}/done", json={"merged": True, "note": "已直合 main"})
            self.assertEqual(finished.status_code, 200, finished.text)
        states = {w["id"]: w["status"] for w in self.client.get("/api/wishes").json()["wishes"]}
        self.assertEqual(states[w1["id"]], "done")
        self.assertEqual(states[w2["id"]], "done")
        self.assertEqual(states[w3["id"]], "ready")

    def test_rename_wish_and_replace_attachment_for_markup(self):
        wish = self.create_wish("旧标题")
        renamed = self.client.patch(f"/api/wishes/{wish['id']}", json={"title": "  新标题  "})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(renamed.json()["wishes"][0]["title"], "新标题")
        item = self.upload_file(wish["id"], "shot.png")
        updated = self.client.put(
            item["url"],
            content=b"\x89PNG\r\n\x1a\n-annotated-bytes",
            headers={"Content-Type": "image/png"},
        )
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(self.client.get(item["url"]).content, b"\x89PNG\r\n\x1a\n-annotated-bytes")

    def test_wish_cli_local_config_precedence_and_masking(self):
        import os
        from scripts import wish as wish_cli

        cfg = Path(self._directory.name) / "wish.json"
        wish_cli.save_local_config("https://torchcode.duckdns.org/", "tc_secret_token_9988", cfg)
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TORCHCODE_API_URL", None)
            os.environ.pop("TORCHCODE_WISH_TOKEN", None)
            self.assertEqual(wish_cli.resolve_connection(cfg), ("https://torchcode.duckdns.org", "tc_secret_token_9988"))
        with patch.dict(os.environ, {"TORCHCODE_API_URL": "http://127.0.0.1:8000/", "TORCHCODE_WISH_TOKEN": "env_tok_1234"}):
            self.assertEqual(wish_cli.resolve_connection(cfg), ("http://127.0.0.1:8000", "env_tok_1234"))
        self.assertEqual(wish_cli.mask_token("tc_secret_token_9988"), "tc_s…9988")
        self.assertEqual(wish_cli.mask_token("short"), "****")

    def test_agent_manifest_exposes_machine_readable_capabilities(self):
        response = self.client.get("/api/agent/manifest")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["schema_version"], "torchcode-agent-manifest/v1")
        self.assertEqual(body["llms_txt"], "/llms.txt")
        self.assertNotIn("mcp_endpoint", body)
        self.assertIn("wishlist", body["routes"])
        self.assertIn("wish_pool_batch_claim", body["capabilities"])

    def test_feedback_appends_human_feel_and_reopens_to_top_of_queue(self):
        w1 = self.create_wish("第一条愿望", scope="ui")
        w2 = self.create_wish("第二条愿望", scope="api")
        done = self.client.post(f"/api/wishes/{w1['id']}/done", json={"merged": True, "note": "首版已上线"})
        self.assertEqual(done.status_code, 200, done.text)
        fb = self.client.post(
            f"/api/wishes/{w1['id']}/feedback",
            json={"feel": "用起来弹窗还是有点宽，想更紧凑一点。", "reopen": True},
        )
        self.assertEqual(fb.status_code, 200, fb.text)
        wishes = fb.json()["wishes"]
        self.assertEqual(wishes[0]["id"], w1["id"])
        self.assertEqual(wishes[0]["status"], "ready")
        self.assertEqual(wishes[0]["rank"], 0)
        # Feedback is stored in immutable wish_feedbacks timeline without mutating spec_md
        self.assertEqual(wishes[0]["spec_md"], "细节")
        self.assertEqual(len(wishes[0]["feedbacks"]), 1)
        self.assertEqual(wishes[0]["feedbacks"][0]["status"], "active")
        self.assertEqual(wishes[0]["feedbacks"][0]["feel"], "用起来弹窗还是有点宽，想更紧凑一点。")
        self.assertEqual(wishes[1]["id"], w2["id"])
        # Empty whitespace feedback is rejected
        bad = self.client.post(f"/api/wishes/{w1['id']}/feedback", json={"feel": "   "})
        self.assertEqual(bad.status_code, 400)

    def test_cancel_feedback_strips_latest_feel_and_restores_done_or_draft(self):
        w = self.create_wish("测试撤回反馈", scope="ui")
        self.client.post(f"/api/wishes/{w['id']}/done", json={"merged": True, "note": "已交付首版"})
        fb_res = self.client.post(f"/api/wishes/{w['id']}/feedback", json={"feel": "按钮位置可以微调", "reopen": True})
        fb_id = fb_res.json()["created_feedback_id"]
        # Active feedback can be edited and receive bound screenshots
        edited = self.client.patch(f"/api/wishes/{w['id']}/feedback/{fb_id}", json={"feel": "按钮再宽一点"})
        self.assertEqual(edited.status_code, 200, edited.text)
        att = self.client.post(
            f"/api/wishes/{w['id']}/attachments?filename=fb.png&feedback_id={fb_id}",
            content=b"\x89PNG\r\n\x1a\n-fb",
            headers={"Content-Type": "image/png"},
        )
        self.assertEqual(att.status_code, 201, att.text)
        item_after = next(x for x in att.json()["wishes"] if x["id"] == w["id"])
        self.assertEqual(item_after["feedbacks"][0]["feel"], "按钮再宽一点")
        self.assertEqual(len(item_after["feedbacks"][0]["attachments"]), 1)
        # Cancel marks active feedback as canceled while preserving history
        canceled = self.client.post(f"/api/wishes/{w['id']}/cancel-feedback")
        self.assertEqual(canceled.status_code, 200, canceled.text)
        item = next(x for x in canceled.json()["wishes"] if x["id"] == w["id"])
        self.assertEqual(item["status"], "done")
        self.assertEqual(item["spec_md"], "细节")
        self.assertEqual(len(item["feedbacks"]), 1)
        self.assertEqual(item["feedbacks"][0]["status"], "canceled")
        # Editing a non-active historical feedback is rejected (409)
        immutable = self.client.patch(f"/api/wishes/{w['id']}/feedback/{fb_id}", json={"feel": "想改历史"})
        self.assertEqual(immutable.status_code, 409)

    def test_vps_languages_and_local_companion_safety_and_stop(self):
        import base64
        import io
        import zipfile
        from scripts import torchcode_local

        envs = self.client.get("/api/environments")
        self.assertEqual(envs.status_code, 200, envs.text)
        vps_langs = envs.json().get("vps_languages", [])
        self.assertTrue(any(item["id"] == "python" and item["installed"] for item in vps_langs))

        info = torchcode_local.detect_runtime_info()
        self.assertTrue(info["ok"])
        self.assertEqual(info["service"], "torchcode-local")
        with self.assertRaises(ValueError):
            torchcode_local.safe_relpath("../escape.py")
        # Verify zip_base64 unpacking strips top-level project dir cleanly
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("demo-proj/run.py", "print('ok')\n")
            zf.writestr("demo-proj/modules/m01.py", "x = 1\n")
        target = Path(self._directory.name) / "unpacked"
        torchcode_local.unpack_project_workspace(target, {"zip_base64": base64.b64encode(buf.getvalue()).decode("ascii")})
        self.assertTrue((target / "run.py").is_file())
        self.assertTrue((target / "modules" / "m01.py").is_file())
        cmd, display = torchcode_local.resolve_project_command(target, "smoke")
        self.assertIn("run.py", display)
        self.assertTrue(cmd)
        # Verify stop_project_job handles unknown id cleanly
        with self.assertRaises(KeyError):
            torchcode_local.stop_project_job("nonexistent")

    def test_each_feedback_round_records_specific_agent_handoff_reply(self):
        created = self.client.post(
            "/api/wishes",
            json={"title": "分轮交付回复测试", "spec_md": "原始需求", "scope": "ui", "priority": 2, "status": "ready"},
        ).json()
        wid = created["created_wish_id"]
        self.client.patch("/api/wishes/config", json={"auto_consume": True, "consume_top_n": 5})
        # Round 0 initial completion
        self.client.post("/api/wishes/claim", json={"model": "gemini-3-pro"})
        self.client.post(f"/api/wishes/{wid}/done", json={"merged": True, "note": "首版上线"})
        # Round 1 feedback + specific reply
        fb1 = self.client.post(f"/api/wishes/{wid}/feedback", json={"feel": "第一轮反馈：卡片太高", "reopen": True}).json()
        fb1_id = fb1["created_feedback_id"]
        self.client.post("/api/wishes/claim", json={"model": "gemini-3-pro"})
        done1 = self.client.post(
            f"/api/wishes/{wid}/done",
            json={"merged": True, "note": "第一轮已完成：已支持折叠项目卡片。"},
        ).json()
        w1 = next(x for x in done1["wishes"] if x["id"] == wid)
        self.assertEqual(w1["notes"], "首版上线")
        self.assertEqual(w1["feedbacks"][0]["id"], fb1_id)
        self.assertEqual(w1["feedbacks"][0]["status"], "resolved")
        self.assertEqual(w1["feedbacks"][0]["agent_reply"], "第一轮已完成：已支持折叠项目卡片。")
        self.assertEqual(w1["feedbacks"][0]["resolved_by_model"], "gemini-3-pro")
        self.assertTrue(w1["feedbacks"][0]["resolved_at"])
        # Round 2 feedback + its own distinct reply must NOT overwrite Round 1 reply or initial notes
        fb2 = self.client.post(f"/api/wishes/{wid}/feedback", json={"feel": "第二轮反馈：精简筛选标签", "reopen": True}).json()
        fb2_id = fb2["created_feedback_id"]
        self.client.post("/api/wishes/claim", json={"model": "gemini-3-pro"})
        done2 = self.client.post(
            f"/api/wishes/{wid}/done",
            json={"merged": True, "note": "第二轮已完成：仅保留待认领/进行中/已完成。"},
        ).json()
        w2 = next(x for x in done2["wishes"] if x["id"] == wid)
        self.assertEqual(w2["notes"], "首版上线")
        self.assertEqual(len(w2["feedbacks"]), 2)
        self.assertEqual(w2["feedbacks"][0]["agent_reply"], "第一轮已完成：已支持折叠项目卡片。")
        self.assertEqual(w2["feedbacks"][1]["id"], fb2_id)
        self.assertEqual(w2["feedbacks"][1]["agent_reply"], "第二轮已完成：仅保留待认领/进行中/已完成。")

    def test_feeling_only_prompt_visual_assets_and_companion_installer(self):
        created = self.client.post(
            "/api/wishes",
            json={"title": "左侧竖条不好看", "spec_md": "感觉左侧竖条很突兀", "scope": "ui", "priority": 3, "status": "ready"},
        ).json()
        wid = created["created_wish_id"]
        self.client.post(
            f"/api/wishes/{wid}/attachments?filename=shot.png",
            content=b"\x89PNG\r\n\x1a\n-demo",
            headers={"Content-Type": "image/png"},
        )
        prompt = self.client.get(f"/api/wishes/{wid}/prompt").json()["prompt"]
        self.assertIn("严禁输出技术方案", prompt)
        self.assertIn("合成长图并复制", prompt)

        assets_res = self.client.get("/api/wishes/visual-assets")
        self.assertEqual(assets_res.status_code, 200, assets_res.text)
        assets_data = assets_res.json()
        self.assertIn("anchor", assets_data)
        self.assertTrue(any(a["id"] == "hero-tensor-core" for a in assets_data["assets"]))
        # Active brand assets cannot be deleted directly
        blocked_del = self.client.delete("/api/wishes/visual-assets/hero-tensor-core.jpg")
        self.assertEqual(blocked_del.status_code, 409)

        script_res = self.client.get("/api/local-companion/script")
        self.assertEqual(script_res.status_code, 200)
        self.assertIn("torchcode-local", script_res.text)
        bat_res = self.client.get("/api/local-companion/installer?os=bat")
        self.assertEqual(bat_res.status_code, 200)
        self.assertIn("torchcode_local.py", bat_res.text)
        self.assertNotIn("Installing & starting", bat_res.text)
        self.assertTrue(bat_res.text.isascii())
        self.assertIn("if not exist \"%TC_SCRIPT%\"", bat_res.text)

        # Verify companion script & installer work WITHOUT auth cookies (needed on fresh PCs)
        import os as _os
        from unittest import mock as _mock
        with tempfile.TemporaryDirectory() as auth_dir:
            auth_root = Path(auth_dir)
            with _mock.patch.dict(_os.environ, {"TORCHCODE_AUTH_ORIGIN": "https://torchcode.duckdns.org"}):
                auth_app = create_app(auth_root / "lib.db")
                with TestClient(auth_app) as anon_client:
                    self.assertEqual(anon_client.get("/api/wishes").status_code, 401)
                    self.assertEqual(anon_client.get("/api/local-companion/script").status_code, 200)
                    self.assertEqual(anon_client.get("/api/local-companion/installer?os=bat").status_code, 200)
                    self.assertEqual(anon_client.get("/api/local-companion/installer?os=ps1").status_code, 200)
                    self.assertEqual(anon_client.get("/api/local-companion/installer?os=sh").status_code, 200)
        ps1_res = self.client.get("/api/local-companion/installer?os=ps1")
        self.assertEqual(ps1_res.status_code, 200)
        self.assertIn("Invoke-WebRequest", ps1_res.text)
        sh_res = self.client.get("/api/local-companion/installer?os=sh")
        self.assertEqual(sh_res.status_code, 200)
        self.assertIn("curl -fsSL", sh_res.text)

        from scripts import torchcode_local
        wsl_utf16 = "wsl: 检测到 localhost 代理配置，但未镜像到 WSL。\r\n".encode("utf-16-le")
        decoded = torchcode_local.decode_mixed_output(wsl_utf16)
        self.assertIn("wsl: 检测到 localhost 代理配置", decoded)
        self.assertNotIn("\x00", decoded)
        self.assertEqual(torchcode_local.decode_mixed_output("正常 UTF-8 日志\n".encode("utf-8")), "正常 UTF-8 日志\n")
        self.assertFalse(torchcode_local._probe_windows_python(r"Z:\nonexistent\python.exe"))

        from api.project_templates import _render_run_sh
        fallback_sh = _render_run_sh("", slug="7-2-tinystories")
        self.assertIn('import torch, numpy', fallback_sh)
        self.assertIn('自动复用本机 WSL2 GPU/PyTorch 环境', fallback_sh)

    def test_auto_scope_inference_classifies_wishes_across_domains(self):
        from api.wishes import infer_wish_scope

        self.assertEqual(infer_wish_scope("换另一台电脑也能一键安装运行 WSL GPU 环境"), "ops")
        self.assertEqual(infer_wish_scope("文档标准清单有很多旧的日报文档"), "docs")
        self.assertEqual(infer_wish_scope("支持 PyTorch 刷题与测试用例沙箱"), "course")
        self.assertEqual(infer_wish_scope("后端 SQLite 数据库 API 401 鉴权报错"), "api")
        self.assertEqual(infer_wish_scope("导航栏图标和按钮对齐更好看一点"), "ui")

        # Default scope ("auto") resolves automatically on POST /api/wishes
        created = self.client.post(
            "/api/wishes",
            json={"title": "修复另一台电脑 WSL2 一键安装脚本", "spec_md": "bat 启动报错", "status": "ready"},
        )
        self.assertEqual(created.status_code, 201, created.text)
        wid = created.json()["created_wish_id"]
        saved = next(w for w in created.json()["wishes"] if w["id"] == wid)
        self.assertEqual(saved["scope"], "ops")

        # Explicit scope override still works verbatim
        explicit = self.client.post(
            "/api/wishes",
            json={"title": "WSL2 页面配色", "spec_md": "", "scope": "ui", "status": "ready"},
        )
        self.assertEqual(explicit.status_code, 201, explicit.text)
        wid2 = explicit.json()["created_wish_id"]
        saved2 = next(w for w in explicit.json()["wishes"] if w["id"] == wid2)
        self.assertEqual(saved2["scope"], "ui")

    def test_local_companion_short_gpu_label_and_clean_env_discovery(self):
        from scripts import torchcode_local

        self.assertEqual(torchcode_local._short_gpu_label("NVIDIA GeForce RTX 3060 Laptop GPU"), "RTX 3060")
        self.assertEqual(torchcode_local._short_gpu_label("NVIDIA RTX 4090"), "RTX 4090")
        self.assertEqual(torchcode_local._short_gpu_label(""), "CPU")

        fake_runtime = {"wsl_available": True, "gpu_name": "NVIDIA GeForce RTX 3060 Laptop GPU"}
        fake_wsl_stdout = (
            "HOME|/home/tt\n"
            "UV_DIR|/home/tt/assignment2-systems-main\n"
            "ISOLATED_PY|/home/tt/.local/share/torchcode-venvs/cs336-2/bin/python\n"
        )
        fake_proc = type("Proc", (), {"returncode": 0, "stdout": fake_wsl_stdout.encode("utf-8")})()
        with patch.object(torchcode_local, "detect_runtime_info", return_value=fake_runtime), \
             patch.object(torchcode_local.subprocess, "run", return_value=fake_proc), \
             patch.object(torchcode_local.shutil, "which", return_value=r"E:\Deep_Learing\Anaconda3\python.EXE"), \
             patch.object(torchcode_local.platform, "system", return_value="Windows"):
            envs = torchcode_local.discover_local_environments()

        commands = [e["command"] for e in envs]
        self.assertEqual(commands, ["cd ~/assignment2-systems-main && uv run", r"E:\Deep_Learing\Anaconda3\python.EXE"])
        self.assertNotIn("auto:wsl-uv", commands)
        self.assertTrue(all("Laptop GPU" not in e["name"] for e in envs))
        self.assertTrue(all("cs336-2" not in e["command"] for e in envs))
        self.assertEqual(envs[0]["name"], "WSL2 · assignment2-systems-main")
        self.assertIn("RTX 3060", envs[0]["note"])

    def test_prompt_includes_latest_feedback_draft_and_feedback_attachments(self):
        wish = self.create_wish("测试反馈接入问 Web AI")
        self.client.post(f"/api/wishes/{wish['id']}/done", json={"merged": True, "note": "首版上线"})
        fb_res = self.client.post(
            f"/api/wishes/{wish['id']}/feedback",
            json={"feel": "文字变细发灰，颜色太素看不清重点", "reopen": True},
        )
        fb_id = fb_res.json()["created_feedback_id"]
        self.client.post(
            f"/api/wishes/{wish['id']}/attachments?filename=feedback_shot.png&feedback_id={fb_id}",
            content=b"\x89PNG\r\n\x1a\n-fbshot",
            headers={"Content-Type": "image/png"},
        )
        resp = self.client.get(
            f"/api/wishes/{wish['id']}/prompt",
            params={"draft_feedback": "希望顺便区分核心要求和边界检查"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        prompt = resp.json()["prompt"]
        self.assertIn("体验反馈与多轮迭代", prompt)
        self.assertIn("文字变细发灰，颜色太素看不清重点", prompt)
        self.assertIn("希望顺便区分核心要求和边界检查", prompt)
        self.assertIn("feedback_shot.png", prompt)

    def test_long_webai_feedback_create_and_edit_succeeds(self):
        wish = self.create_wish("长回复回填体验反馈测试")
        self.client.post(f"/api/wishes/{wish['id']}/done", json={"merged": True, "note": "首版上线"})
        long_reply = "Web AI 整理后的详细体验反馈：\n" + ("这是清晰的现象与感受描述。" * 420)
        self.assertGreater(len(long_reply), 5000)

        created = self.client.post(
            f"/api/wishes/{wish['id']}/feedback",
            json={"feel": long_reply, "reopen": True},
        )
        self.assertEqual(created.status_code, 200, created.text)
        fb_id = created.json()["created_feedback_id"]
        self.assertTrue(fb_id)

        longer_reply = long_reply + "\n补充细节：" + ("更多观察。" * 300)
        edited = self.client.patch(
            f"/api/wishes/{wish['id']}/feedback/{fb_id}",
            json={"feel": longer_reply},
        )
        self.assertEqual(edited.status_code, 200, edited.text)
        updated_wish = next(w for w in edited.json()["wishes"] if w["id"] == wish["id"])
        self.assertEqual(updated_wish["feedbacks"][-1]["feel"], longer_reply)

        prompt_res = self.client.get(
            f"/api/wishes/{wish['id']}/prompt",
            params={"draft_feedback": "草稿" * 2000},
        )
        self.assertEqual(prompt_res.status_code, 200, prompt_res.text)

    def test_wish_explain_prompt_decodes_agent_delivery_rounds_selection_and_locale(self):
        created = self.client.post(
            "/api/wishes",
            json={"title": "拆离全局 CSS 并修复 500", "spec_md": "想看懂 Agent 具体改了啥", "scope": "ui", "priority": 2, "status": "ready"},
        ).json()
        wid = created["created_wish_id"]
        long_delivery = "首轮交付说明：" + ("拆分了 Radix 桶文件并修复 PrivateInputRoute 500。" * 25)
        self.client.post(f"/api/wishes/{wid}/done", json={"merged": True, "note": long_delivery})

        fb_res = self.client.post(
            f"/api/wishes/{wid}/feedback",
            json={"feel": "第二轮想确认构建体积", "reopen": True},
        ).json()
        fb_id = fb_res["created_feedback_id"]
        round_reply = "Round 1 已将 867 KB JSON 迁回 Server Components，客户端 JS 下降 657 KB。"
        self.client.post(f"/api/wishes/{wid}/done", json={"merged": True, "note": round_reply})

        # Full explain prompt (ZH) includes untruncated delivery + round reply
        zh_res = self.client.get(f"/api/wishes/{wid}/prompt", params={"mode": "explain", "locale": "zh-CN"})
        self.assertEqual(zh_res.status_code, 200, zh_res.text)
        zh_prompt = zh_res.json()["prompt"]
        self.assertIn("帮我解读 Agent 这次做了什么", zh_prompt)
        self.assertIn(long_delivery, zh_prompt)
        self.assertIn(round_reply, zh_prompt)

        # Round-scoped + selection + English explain prompt
        en_res = self.client.get(
            f"/api/wishes/{wid}/prompt",
            params={
                "mode": "explain",
                "feedback_id": fb_id,
                "selection": "867 KB JSON 迁回 Server Components",
                "question": "How do I verify this?",
                "locale": "en",
            },
        )
        self.assertEqual(en_res.status_code, 200, en_res.text)
        en_prompt = en_res.json()["prompt"]
        self.assertIn("# Understand What the Agent Did", en_prompt)
        self.assertIn("Target Iteration: Round #1", en_prompt)
        self.assertIn("867 KB JSON 迁回 Server Components", en_prompt)
        self.assertIn("How do I verify this?", en_prompt)

        # Invalid mode returns 422
        bad = self.client.get(f"/api/wishes/{wid}/prompt", params={"mode": "bogus"})
        self.assertEqual(bad.status_code, 422)

    def test_api_emits_owasp_baseline_security_headers(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(health.headers.get("x-frame-options"), "SAMEORIGIN")
        self.assertEqual(health.headers.get("referrer-policy"), "strict-origin-when-cross-origin")
        self.assertEqual(health.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()")


if __name__ == "__main__":
    unittest.main()