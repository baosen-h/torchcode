from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from fastapi.testclient import TestClient

from api.environments import EnvironmentManager
from api.main import create_app
from api.problem_agent import ProviderResponseError


class DocumentAndAgentTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        environment = patch.dict("os.environ", {"TORCHCODE_AUTH_ORIGIN": "", "TORCHCODE_GUEST_ORIGIN": ""})
        environment.start()
        self.addCleanup(environment.stop)
        client = TestClient(create_app(self.root / "library.db"))
        self.client = client.__enter__()
        self.addCleanup(client.__exit__, None, None, None)

    def test_document_upload_progress_rename_and_delete(self):
        content = "# 学习笔记\n\n测试 UTF-8、公式和代码。".encode()
        result = self.client.post("/api/documents", params={"name": "机器学习.md"}, content=content)
        self.assertEqual(result.status_code, 201, result.text)
        document = result.json()
        identifier = document["id"]
        self.assertNotIn("content", document)
        fetched = self.client.get(f"/api/documents/{identifier}/content")
        self.assertEqual(fetched.content, content)
        self.assertIn("nosniff", fetched.headers["x-content-type-options"])
        self.assertIn("filename*=UTF-8", fetched.headers["content-disposition"])
        self.assertEqual(self.client.patch(f"/api/documents/{identifier}/progress", json={"page": 3, "zoom": 130, "scroll_top": 400}).status_code, 200)
        saved = self.client.get("/api/documents").json()["documents"][0]
        self.assertEqual((saved["page"], saved["zoom"]), (3, 130))
        self.assertEqual(saved["scroll_top"], 400)
        self.assertTrue(saved["last_opened_at"])
        self.assertEqual(self.client.patch(f"/api/documents/{identifier}", json={"name": "改名.md"}).status_code, 200)
        self.assertEqual(self.client.patch(f"/api/documents/{identifier}", json={"name": "改名.html"}).status_code, 400)
        # Document freehand painting, highlights & answer areas save & load roundtrip
        empty_ann = self.client.get(f"/api/documents/{identifier}/annotations")
        self.assertEqual(empty_ann.status_code, 200)
        self.assertEqual(empty_ann.json(), {"pages": {}, "highlights": [], "answer_areas": []})
        strokes_payload = {
            "pages": {
                "1": [
                    {
                        "id": "s1",
                        "tool": "pen",
                        "color": "#3b82f6",
                        "size": 4,
                        "opacity": 0.96,
                        "points": [[0.1, 0.2], [0.35, 0.45]],
                    },
                    {
                        "id": "s2",
                        "tool": "highlighter",
                        "color": "#ffe082",
                        "size": 12,
                        "opacity": 0.36,
                        "points": [[0.2, 0.5], [0.8, 0.5]],
                    },
                ]
            },
            "answer_areas": [
                {
                    "id": "aa_1",
                    "page": 1,
                    "x": 0.0,
                    "y": 0.52,
                    "width": 1.0,
                    "height": 1.25,
                    "paper": "blank",
                    "text": "Step 1: apply Cauchy-Schwarz",
                    "strokes": [
                        {
                            "id": "as1",
                            "tool": "pen",
                            "color": "#111114",
                            "size": 3,
                            "opacity": 0.95,
                            "points": [[0.1, 0.1], [0.5, 0.6]],
                        }
                    ],
                    "collapsed": False,
                }
            ],
        }
        put_ann = self.client.put(f"/api/documents/{identifier}/annotations", json=strokes_payload)
        self.assertEqual(put_ann.status_code, 200, put_ann.text)
        self.assertEqual(put_ann.json()["stroke_count"], 2)
        self.assertEqual(put_ann.json()["answer_area_count"], 1)
        loaded_ann = self.client.get(f"/api/documents/{identifier}/annotations").json()
        self.assertEqual(len(loaded_ann["pages"]["1"]), 2)
        self.assertEqual(loaded_ann["pages"]["1"][0]["tool"], "pen")
        self.assertEqual(len(loaded_ann["answer_areas"]), 1)
        self.assertEqual(loaded_ann["answer_areas"][0]["text"], "Step 1: apply Cauchy-Schwarz")
        self.assertEqual(len(loaded_ann["answer_areas"][0]["strokes"]), 1)
        # Single-page text extraction parameter works cleanly on non-PDF docs too
        page_text = self.client.get(f"/api/documents/{identifier}/text", params={"page": 1})
        self.assertEqual(page_text.status_code, 200)
        self.assertIn("学习笔记", page_text.json()["text"])
        self.assertEqual(self.client.delete(f"/api/documents/{identifier}").status_code, 200)
        self.assertEqual(self.client.get(f"/api/documents/{identifier}/content").status_code, 404)

    def test_document_validation_and_quota(self):
        for name, content in [("../escape.md", b"text"), ("a.html", b"<script>"), ("a.pdf", b"fake"),
                              ("a.docx", b"not a zip"), ("a.doc", b"not a word document"), ("a.md", b""), ("a.txt", b"\xff")]:
            with self.subTest(name=name):
                self.assertEqual(self.client.post("/api/documents", params={"name": name}, content=content).status_code, 400)
        with patch("api.documents.MAX_DOCUMENT_BYTES", 5):
            self.assertEqual(self.client.post("/api/documents?name=large.md", content=b"123456").status_code, 413)
        with patch("api.documents.DOCUMENT_QUOTA_BYTES", 5):
            self.assertEqual(self.client.post("/api/documents?name=quota.md", content=b"123456").status_code, 413)

    def test_legacy_doc_is_saved_when_converter_is_unavailable(self):
        with patch("api.documents.shutil.which", return_value=None), patch.dict("os.environ", {"TORCHCODE_LIBREOFFICE": ""}):
            content = bytes.fromhex("D0CF11E0A1B11AE1") + b"test data"
            response = self.client.post("/api/documents?name=legacy.doc", content=content)
        self.assertEqual(response.status_code, 201)
        identifier = response.json()["id"]
        self.assertIn("LibreOffice", response.json()["preview_error"])
        self.assertEqual(self.client.get(f"/api/documents/{identifier}/content").content, content)
        self.assertEqual(self.client.get(f"/api/documents/{identifier}/content?preview=true").status_code, 422)

    def test_docx_requires_word_document_entry(self):
        content = BytesIO()
        with ZipFile(content, "w") as archive:
            archive.writestr("random.txt", "not a document")
        self.assertEqual(self.client.post("/api/documents?name=invalid.docx", content=content.getvalue()).status_code, 400)

    def connect_model(self):
        with patch("api.problem_agent.list_available_models", return_value=["test-model"]):
            response = self.client.post("/api/problem-agent/test", json={"provider": "deepseek", "api_key": "test-only-key"})
        self.assertEqual(response.status_code, 200)


    def test_document_organization_preview_apply_and_stale_batch(self):
        self.connect_model()
        first = self.client.post("/api/documents?name=Python.md", content=b"Python notes").json()
        second = self.client.post("/api/documents?name=PyTorch.md", content=b"PyTorch notes").json()
        identifiers = [first["id"], second["id"]]
        model_changes = [
            {"id": identifier, "title_zh": "中文 " + str(index), "title_en": "English " + str(index),
             "category_zh": "编程", "category_en": ("Programming" if index == 0 else "programming")}
            for index, identifier in enumerate(identifiers)
        ]
        payload = {"provider": "deepseek", "model": "test-model", "document_ids": identifiers}
        with patch("api.problem_agent.complete", return_value=json.dumps({"changes": model_changes})) as model:
            response = self.client.post("/api/problem-agent/documents/preview", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("Python notes", model.call_args.args[3][1]["content"])
        changes = response.json()["changes"]
        self.assertEqual(changes[0]["category_en"], changes[1]["category_en"])
        self.assertEqual(self.client.get("/api/documents").json()["categories"], [])

        self.client.patch(f"/api/documents/{second['id']}", json={"name": "new-name.md"})
        apply_url = "/api/problem-agent/documents/apply"
        self.assertEqual(self.client.post(apply_url, json={"changes": changes}).status_code, 409)
        self.assertEqual(self.client.get("/api/documents").json()["categories"], [])

        with patch("api.problem_agent.complete", return_value=json.dumps({"changes": model_changes})):
            changes = self.client.post("/api/problem-agent/documents/preview", json=payload).json()["changes"]
        self.client.patch(f"/api/documents/{first['id']}/progress", json={"page": 2})
        self.assertEqual(self.client.post(apply_url, json={"changes": changes}).json(), {"updated": 2})
        library = self.client.get("/api/documents").json()
        self.assertEqual(len(library["categories"]), 1)
        for item in library["documents"]:
            self.assertEqual(item["category_id"], library["categories"][0]["id"])
            self.assertTrue(item["title_zh"] and item["title_en"])
        saved_first = next(item for item in library["documents"] if item["id"] == first["id"])
        self.assertEqual(saved_first["page"], 2)
        self.assertEqual(saved_first["name"], first["name"])
        self.assertEqual(self.client.get(f"/api/documents/{first['id']}/content").content, b"Python notes")

    def test_generation_accepts_embedded_pack_and_applies_document_collection_only_on_import(self):
        self.connect_model()
        document = self.client.post("/api/documents?name=Study%20notes.md", content=b"# First topic\n\nLast topic.").json()
        example = Path(__file__).resolve().parents[2] / "web/public/problem-import/example.json"
        pack = json.loads(example.read_text(encoding="utf-8"))
        pack["problems"][0].update(key="study-notes.exercise", title="Study exercise", categories=["Python"])
        model_result = {"choices": [{"message": {"content": f"Here are the exercises:\n```json\n{json.dumps(pack)}\n```"}}]}
        payload = {"provider": "deepseek", "model": "test-model", "prompt": "Write an exercise",
                   "document": {"mode": "whole", "document_id": document["id"]}}
        with patch("api.problem_agent.provider_request", return_value=model_result) as request_model:
            response = self.client.post("/api/problem-agent/generate", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        model_payload = request_model.call_args.args[5]
        self.assertEqual(model_payload["response_format"], {"type": "json_object"})
        self.assertIn("immediately return exactly one complete", model_payload["messages"][0]["content"])
        self.assertEqual(json.loads(model_payload["messages"][1]["content"])["document_text"], "# First topic\n\nLast topic.")
        result = response.json()
        self.assertEqual(result["preview"]["study_plan"]["title"], "Study notes")
        self.assertNotIn("Study notes", result["preview"]["new_categories"])
        self.assertEqual(self.client.get("/api/library").json()["study_plans"], [])
        applied = self.client.post("/api/problem-import?apply=true", json=result["pack"])
        self.assertEqual(applied.json()["added"], 1)
        created = self.client.get("/api/library").json()["study_plans"][0]
        self.assertEqual(created["title"], "Study notes")
        self.assertEqual(created["items"], [{"task_id": applied.json()["problems"][0]["id"], "section": ""}])
        repeated = self.client.post("/api/problem-import?apply=true", json=result["pack"]).json()
        self.assertEqual(repeated["study_plan"]["added"], 0)

    def test_document_content_supports_head_and_byte_ranges(self):
        content = b"%PDF-1.7\nfixture data"
        document = self.client.post("/api/documents?name=Range.pdf", content=content).json()
        url = f"/api/documents/{document['id']}/content"
        head = self.client.head(url)
        self.assertEqual(head.headers["content-length"], str(len(content)))
        self.assertEqual(head.headers["accept-ranges"], "bytes")
        self.assertEqual(head.content, b"")
        for header, start, end in [("bytes=0-4", 0, 4), ("bytes=-4", len(content) - 4, len(content) - 1)]:
            result = self.client.get(url, headers={"range": header})
            self.assertEqual(result.status_code, 206)
            self.assertEqual(result.content, content[start:end + 1])
            self.assertEqual(result.headers["content-range"], f"bytes {start}-{end}/{len(content)}")
        self.assertEqual(self.client.get(url, headers={"range": "bytes=999-"}).status_code, 416)
        self.assertEqual(self.client.get(url, headers={"range": "bytes=1-4", "if-range": '"stale"'}).content, content)

    def test_document_annotations_preserve_side_margin_stroke_coordinates(self):
        doc = self.client.post("/api/documents?name=Margins.pdf", content=b"%PDF-1.7\nmargin test").json()
        payload = {
            "pages": {
                "1": [
                    {
                        "id": "s_left_margin",
                        "tool": "pen",
                        "color": "#3b82f6",
                        "size": 4,
                        "opacity": 0.96,
                        "style": "calligraphy",
                        "points": [[-0.35, 0.2], [-0.15, 0.3], [1.28, 0.45], [-2.5, 0.5], [3.5, 0.6]],
                    }
                ]
            },
            "highlights": [],
            "answer_areas": [],
        }
        put = self.client.put(f"/api/documents/{doc['id']}/annotations", json=payload)
        self.assertEqual(put.status_code, 200, put.text)
        got = self.client.get(f"/api/documents/{doc['id']}/annotations").json()
        pts = got["pages"]["1"][0]["points"]
        self.assertEqual(pts[0], [-0.35, 0.2])
        self.assertEqual(pts[2], [1.28, 0.45])
        self.assertEqual(pts[3], [-1.0, 0.5])
        self.assertEqual(pts[4], [2.0, 0.6])

    def test_problem_drawings_persist_across_problem_solution_and_code_layers(self):
        payload = {
            "pages": {
                "problem": [
                    {
                        "id": "ps_1",
                        "tool": "pen",
                        "color": "#f59e0b",
                        "size": 4,
                        "opacity": 0.96,
                        "style": "calligraphy",
                        "points": [[0.1, 0.2], [0.4, 0.25]],
                    }
                ],
                "code": [
                    {
                        "id": "cs_1",
                        "tool": "highlighter",
                        "color": "#22c55e",
                        "size": 10,
                        "opacity": 0.36,
                        "points": [[0.2, 0.3], [0.6, 0.3]],
                    }
                ],
                "ignored_layer": [
                    {
                        "id": "bad_1",
                        "tool": "pen",
                        "color": "#ffffff",
                        "size": 3,
                        "opacity": 1.0,
                        "points": [[0.5, 0.5]],
                    }
                ],
            }
        }
        put = self.client.put("/api/tasks/relu/drawings", json=payload)
        self.assertEqual(put.status_code, 200, put.text)
        self.assertEqual(put.json()["stroke_count"], 2)
        got = self.client.get("/api/tasks/relu/drawings").json()
        self.assertEqual(set(got["pages"].keys()), {"problem", "code"})
        self.assertEqual(got["pages"]["problem"][0]["id"], "ps_1")
        self.assertEqual(got["pages"]["code"][0]["tool"], "highlighter")

        # Also verify custom-problem drawings survive backup/restore and are cleaned up on delete
        custom = self.client.post("/api/tasks", json={"title": "Paintable custom task"}).json()
        self.assertEqual(self.client.put(f"/api/tasks/{custom['id']}/drawings", json=payload).status_code, 200)
        backup = self.client.get("/api/library/backup").json()
        self.assertIn(custom["id"], backup["problem_drawings"])
        self.assertEqual(self.client.delete(f"/api/tasks/{custom['id']}").status_code, 200)
        after_delete = self.client.get("/api/library/backup").json()
        self.assertNotIn(custom["id"], after_delete["problem_drawings"])
        self.assertEqual(self.client.post("/api/library/restore", json=backup).status_code, 200)
        restored = self.client.get(f"/api/tasks/{custom['id']}/drawings").json()
        self.assertEqual(restored["pages"]["problem"][0]["id"], "ps_1")

    def test_generation_rejects_missing_examples_but_legacy_import_still_works(self):
        self.connect_model()
        pack = json.loads((Path(__file__).resolve().parents[2] / "web/public/problem-import/example.json").read_text(encoding="utf-8"))
        pack["problems"][0].pop("examples")
        model_result = {"choices": [{"message": {"content": json.dumps(pack)}}]}
        with patch("api.problem_agent.provider_request", return_value=model_result):
            response = self.client.post("/api/problem-agent/generate", json={"provider": "deepseek", "model": "test-model", "prompt": "出一道题"})
        self.assertEqual(response.status_code, 502, response.text)
        self.assertIn("examples", response.json()["detail"]["message"])
        self.assertEqual(self.client.post("/api/problem-import", json=pack).status_code, 200)

    def test_generation_preserves_requested_study_plan(self):
        self.connect_model()
        pack = json.loads((Path(__file__).resolve().parents[2] / "web/public/problem-import/example.json").read_text(encoding="utf-8"))
        pack["study_plan"] = {"key": "python-basics", "title": "Python 基础", "sections": [{"title": "整数", "keys": ["python.sum-two"]}]}
        model_result = {"choices": [{"message": {"content": json.dumps(pack)}}]}
        with patch("api.problem_agent.provider_request", return_value=model_result):
            response = self.client.post("/api/problem-agent/generate", json={"provider": "deepseek", "model": "test-model", "prompt": "按章节出一套题集"})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["pack"]["study_plan"]["sections"], [{"title": "整数", "title_en": "", "keys": ["python.sum-two"]}])
        self.assertEqual(result["preview"]["study_plan"]["title"], "Python 基础")

    def test_study_plan_order_reuses_tasks_and_survives_backup(self):
        old = self.client.post("/api/tasks", json={"title": "Existing problem"}).json()
        self.client.patch(f"/api/tasks/{old['id']}/progress", json={"status": "solved"})
        payload = {"title": "My plan", "items": [{"task_id": "relu", "section": "First"}, {"task_id": old["id"], "section": "Second"}]}
        created = self.client.post("/api/study-plans", json=payload)
        self.assertEqual(created.status_code, 201, created.text)
        plan = created.json()
        updated = self.client.put(f"/api/study-plans/{plan['id']}", json={**payload, "items": payload["items"][::-1]})
        self.assertEqual(updated.json()["items"][0]["task_id"], old["id"])
        backup = self.client.get("/api/library/backup").json()
        self.assertEqual(backup["study_plans"][0]["items"][0]["task_id"], old["id"])
        self.assertEqual(self.client.delete(f"/api/study-plans/{plan['id']}").status_code, 204)
        self.assertEqual(self.client.get(f"/api/tasks/{old['id']}").json()["progress"]["status"], "solved")
        self.assertEqual(self.client.post("/api/library/restore", json=backup).status_code, 200)
        self.client.delete(f"/api/tasks/{old['id']}")
        self.assertEqual(self.client.get("/api/library").json()["study_plans"][0]["items"], [{**payload["items"][0], "section_en": ""}])

    def test_generation_shows_all_received_text_and_retries_only_unsupported_json_mode(self):
        self.connect_model()
        payload = {"provider": "deepseek", "model": "test-model", "prompt": "Write an exercise",
                   "document": {"mode": "selection", "selection": "This passage only."}}
        output = "## Draft\n" + "content " * 4_000 + "test-only-key\nLast line"
        rejected = ProviderResponseError(400, "Bad request", "response_format is not supported", "")
        model_result = {"choices": [{"message": {"content": output}, "finish_reason": "length"}]}
        with patch("api.problem_agent.provider_request", side_effect=[rejected, model_result]) as request_model:
            response = self.client.post("/api/problem-agent/generate", json=payload)
        self.assertEqual(response.status_code, 502, response.text)
        self.assertEqual(request_model.call_count, 2)
        fallback_payload = request_model.call_args.args[5]
        self.assertNotIn("response_format", fallback_payload)
        self.assertEqual(json.loads(fallback_payload["messages"][1]["content"])["document_excerpt"], "This passage only.")
        self.assertEqual(response.json()["detail"]["raw_response"], output.replace("test-only-key", "[REDACTED]"))
        self.assertTrue(response.json()["detail"]["truncated"])

    def test_document_text_and_long_document_limit(self):
        document = self.client.post("/api/documents?name=Long.txt", content=b"x" * 120_001).json()
        response = self.client.get(f"/api/documents/{document['id']}/text")
        self.assertEqual(response.json(), {"text": "x" * 120_000, "truncated": True})
        with patch("api.problem_agent.provider_request") as request_model:
            response = self.client.post("/api/problem-agent/generate", json={
                "provider": "deepseek", "model": "test-model", "prompt": "Write an exercise",
                "document": {"mode": "whole", "document_id": document["id"]},
            })
        self.assertEqual(response.status_code, 413, response.text)
        request_model.assert_not_called()

    def test_two_level_document_categories_and_web_ai_organization(self):
        # 1. Manual 2-level category creation (Machine Learning -> CS336)
        parent = self.client.post("/api/documents/categories", json={
            "name_zh": "机器学习",
            "name_en": "Machine Learning",
        })
        self.assertEqual(parent.status_code, 201, parent.text)
        parent_cat = parent.json()
        self.assertIsNone(parent_cat["parent_id"])

        child = self.client.post("/api/documents/categories", json={
            "name_zh": "CS336",
            "name_en": "CS336",
            "parent_id": parent_cat["id"],
        })
        self.assertEqual(child.status_code, 201, child.text)
        child_cat = child.json()
        self.assertEqual(child_cat["parent_id"], parent_cat["id"])

        # 2. Upload two CS336 documents and request Web AI prompt
        doc1 = self.client.post("/api/documents?name=cs336_assignment1_basics.md", content=b"# BPE Tokenizer\nBuild a BPE tokenizer.").json()
        doc2 = self.client.post("/api/documents?name=cs336_assignment2_systems.md", content=b"# GPU Kernels\nFlashAttention and DDP.").json()

        prompt_res = self.client.post("/api/documents/organization/prompt", json={"document_ids": [doc1["id"], doc2["id"]]})
        self.assertEqual(prompt_res.status_code, 200, prompt_res.text)
        prompt_data = prompt_res.json()
        self.assertEqual(prompt_data["document_count"], 2)
        self.assertIn("机器学习", prompt_data["prompt"])
        self.assertIn("CS336", prompt_data["prompt"])

        # 3. Parse Web AI JSON supporting both explicit parent_category_* and slash syntax
        web_ai_reply = "```json\n" + json.dumps({
            "changes": [
                {
                    "document_id": doc1["id"],
                    "title_zh": "CS336 作业 1：基础与 BPE",
                    "title_en": "CS336 Assignment 1: Basics & BPE",
                    "parent_category_zh": "机器学习",
                    "parent_category_en": "Machine Learning",
                    "category_zh": "CS336",
                    "category_en": "CS336",
                    "reason": "Stanford CS336 course assignment.",
                },
                {
                    "document_id": doc2["id"],
                    "title_zh": "CS336 作业 2：系统优化",
                    "title_en": "CS336 Assignment 2: Systems",
                    "category_zh": "系统与底层 / CUDA 内核",
                    "category_en": "Systems / CUDA Kernels",
                    "reason": "GPU kernel systems assignment.",
                },
            ]
        }, ensure_ascii=False) + "\n```"
        parsed = self.client.post("/api/documents/organization/parse", json={
            "document_ids": [doc1["id"], doc2["id"]],
            "raw_text": web_ai_reply,
        })
        self.assertEqual(parsed.status_code, 200, parsed.text)
        changes = parsed.json()["changes"]
        self.assertEqual(len(changes), 2)
        self.assertEqual(changes[0]["parent_category_zh"], "机器学习")
        self.assertEqual(changes[0]["category_zh"], "CS336")
        self.assertEqual(changes[1]["parent_category_zh"], "系统与底层")
        self.assertEqual(changes[1]["category_zh"], "CUDA 内核")

        # 4. Apply parsed changes and verify 2-level hierarchy persisted in SQLite
        applied = self.client.post("/api/documents/organization/apply", json={"changes": changes})
        self.assertEqual(applied.status_code, 200, applied.text)
        self.assertEqual(applied.json()["updated"], 2)

        listing = self.client.get("/api/documents").json()
        cats_by_id = {c["id"]: c for c in listing["categories"]}
        docs_by_id = {d["id"]: d for d in listing["documents"]}
        doc1_cat = cats_by_id[docs_by_id[doc1["id"]]["category_id"]]
        self.assertEqual(doc1_cat["id"], child_cat["id"])
        self.assertEqual(doc1_cat["parent_id"], parent_cat["id"])

        doc2_cat = cats_by_id[docs_by_id[doc2["id"]]["category_id"]]
        self.assertEqual(doc2_cat["name_zh"], "CUDA 内核")
        self.assertIsNotNone(doc2_cat["parent_id"])
        self.assertEqual(cats_by_id[doc2_cat["parent_id"]]["name_zh"], "系统与底层")

        # 5. Verify text highlights + margin notes persist alongside drawing strokes and support clearing a page
        save_ann = self.client.put(f"/api/documents/{doc1['id']}/annotations", json={
            "pages": {"1": [{"id": "s1", "tool": "pen", "color": "#3b82f6", "size": 3.0, "opacity": 1.0, "points": [[0.1, 0.2], [0.3, 0.4]]}]},
            "highlights": [
                {"id": "hl1", "page": 1, "color": "yellow", "quote": "BPE tokenizer", "note": "Key byte merges", "rects": [[0.1, 0.2, 0.4, 0.03]]},
                {"id": "hl2", "page": 2, "color": "green", "quote": "FlashAttention", "note": "IO-aware tiling", "rects": [[0.15, 0.3, 0.5, 0.03]]},
            ],
        })
        self.assertEqual(save_ann.status_code, 200, save_ann.text)
        self.assertEqual(save_ann.json()["highlight_count"], 2)
        fetched = self.client.get(f"/api/documents/{doc1['id']}/annotations").json()
        self.assertEqual(len(fetched["pages"]["1"]), 1)
        self.assertEqual(len(fetched["highlights"]), 2)
        self.assertEqual(fetched["highlights"][0]["note"], "Key byte merges")

    def test_extract_docx_and_report_pdf_without_text(self):
        word = BytesIO()
        with ZipFile(word, "w") as archive:
            archive.writestr("word/document.xml", '''<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                <w:body><w:p><w:r><w:t>First paragraph</w:t></w:r></w:p>
                <w:p><w:r><w:t>Last paragraph</w:t></w:r></w:p></w:body></w:document>''')
        document = self.client.post("/api/documents?name=Notes.docx", content=word.getvalue()).json()
        self.assertEqual(self.client.get(f"/api/documents/{document['id']}/text").json()["text"],
                         "First paragraph\n\nLast paragraph")
        from pypdf import PdfWriter
        writer = PdfWriter()
        writer.add_blank_page(width=200, height=200)
        pdf = BytesIO()
        writer.write(pdf)
        document = self.client.post("/api/documents?name=Blank.pdf", content=pdf.getvalue()).json()
        response = self.client.get(f"/api/documents/{document['id']}/text")
        self.assertEqual(response.status_code, 422)
        self.assertIn("没有可提取的文字", response.json()["detail"])

    def test_agent_reads_real_task_and_returns_reviewable_plan_without_installing(self):
        self.connect_model()
        plan = {"name": "tensor-study", "python_version": "3.10", "packages": ["torch", "numpy", "numpy"],
                "summary": "运行题目需要张量库。", "notes": ["GPU 版需核对服务器驱动。"]}
        with patch("api.problem_agent.complete", return_value=json.dumps(plan)) as complete:
            response = self.client.post("/api/problem-agent/environments/preview", json={"provider": "deepseek", "model": "test-model", "task_id": "relu"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["plan"]["packages"], ["torch", "numpy"])
        self.assertIn("initial_code", complete.call_args.args[3][1]["content"])
        self.assertIsNone(self.client.get("/api/environments").json()["job"])
        self.assertEqual(self.client.post("/api/problem-agent/environments/preview", json={"provider": "deepseek", "model": "test-model"}).status_code, 400)

    def test_agent_rejects_commands_and_reports_raw_invalid_response(self):
        self.connect_model()
        plan = {"name": "study", "python_version": "3.10", "packages": ["numpy;whoami"], "summary": "Test", "notes": []}
        with patch("api.problem_agent.complete", return_value=json.dumps(plan)):
            response = self.client.post("/api/problem-agent/environments/preview", json={"provider": "deepseek", "model": "test-model", "prompt": "import numpy"})
        self.assertGreaterEqual(response.status_code, 400)
        self.assertIn("raw_response", response.json()["detail"])
        self.assertIsNone(self.client.get("/api/environments").json()["job"])


class IndependentEnvironmentTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        with patch("api.environments.find_conda", return_value=None):
            self.manager = EnvironmentManager(Path(temporary.name) / "runtime.json")
        self.addCleanup(self.manager.close)
        self.version = f"{sys.version_info.major}.{sys.version_info.minor}"

    def wait_for_job(self):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            state = self.manager.snapshot()
            if state["job"]["status"] != "running":
                return state
            time.sleep(.1)
        self.fail("environment creation timed out")

    def test_creates_selects_and_restores_real_environment_without_conda(self):
        with patch("api.environments.shutil.which", return_value=None):
            self.manager.create("independent", self.version, kind="venv")
        state = self.wait_for_job()
        self.assertEqual(state["job"]["status"], "succeeded", state["job"]["log"])
        target = next(item for item in state["environments"] if item["name"] == "independent")
        self.assertTrue(target["can_install"])
        self.assertEqual(target["kind"], "venv")
        self.manager.select(target["id"])
        restored = EnvironmentManager(self.manager.path)
        self.addCleanup(restored.close)
        self.assertEqual(restored.current()["selected"]["id"], target["id"])
        result = subprocess.check_output([target["python"], "-I", "-c", "import sys; print(sys.prefix != sys.base_prefix)"], text=True)
        self.assertEqual(result.strip(), "True")

    def test_virtual_environment_rejects_existing_directories_and_invalid_packages(self):
        with self.assertRaises(ValueError):
            self.manager.create("unsafe", self.version, kind="venv", packages=["--index-url"])
        self.assertFalse((self.manager.path.parent / "environments" / "unsafe").exists())
        with self.assertRaises(ValueError):
            self.manager.create(None, self.version, str(self.manager.path.parent), kind="venv")
        with self.assertRaisesRegex(ValueError, "其他版本"):
            self.manager.create("wrong-version", "0.0", kind="venv")

    def test_auto_creation_uses_installed_python_when_version_is_omitted(self):
        with patch.object(self.manager, "start_job", return_value="new") as start:
            self.manager.create("auto-study", None, kind="auto")
        self.assertIn("venv", start.call_args.args[1][0])
        self.assertIsNotNone(start.call_args.kwargs["register_prefix"])

    def test_creation_and_dependency_commands_share_one_reserved_directory(self):
        with patch("api.environments.shutil.which", return_value=None), patch("api.environments.subprocess.Popen") as spawn:
            spawn.return_value.wait.return_value = 0
            self.manager.create("multi-step", self.version, kind="venv", packages=["numpy"])
            state = self.wait_for_job()
        self.assertEqual(state["job"]["status"], "succeeded", state["job"]["log"])
        self.assertEqual(spawn.call_count, 2)
        self.assertEqual(spawn.call_args_list[1].args[0][-1], "numpy")


if __name__ == "__main__":
    unittest.main()
