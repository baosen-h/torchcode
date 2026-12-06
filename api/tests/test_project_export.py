"""Tests for local runnable project ZIP export (/api/library/export-project)."""

from __future__ import annotations

import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from fastapi.testclient import TestClient

from api.main import create_app


class ProjectExportTests(unittest.TestCase):
    def test_export_project_zip_prefers_user_draft_and_includes_runner_and_prompt(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "library.db"
            app = create_app(db_path)
            with TestClient(app) as client:
                # Save a user draft for built-in task 'relu'
                draft_code = "import torch\n\ndef my_relu(x):\n    return torch.clamp(x, min=0)\n"
                saved = client.patch("/api/tasks/relu/progress", json={"code": draft_code})
                self.assertEqual(saved.status_code, 200, saved.text)

                # Create a study plan containing relu + softmax
                plan_resp = client.post(
                    "/api/study-plans",
                    json={
                        "title": "TinyStories Mini Lab",
                        "description": "End-to-end local experiment",
                        "category": "personal",
                        "items": [
                            {"task_id": "relu", "section": "Core"},
                            {"task_id": "softmax", "section": "Core"},
                        ],
                    },
                )
                self.assertEqual(plan_resp.status_code, 201, plan_resp.text)
                plan_id = plan_resp.json()["id"]

                resp = client.post(
                    "/api/library/export-project",
                    json={
                        "study_plan_id": plan_id,
                        "goal": "Run single-batch overfit and generate stories locally",
                        "code_source": "draft_or_solution",
                        "env_mode": "reuse",
                    },
                )
                self.assertEqual(resp.status_code, 200, resp.text)
                self.assertEqual(resp.headers["content-type"], "application/zip")
                self.assertIn("tinystories-mini-lab.zip", resp.headers["content-disposition"])

                with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
                    names = set(zf.namelist())
                    self.assertIn("tinystories-mini-lab/run.py", names)
                    self.assertIn("tinystories-mini-lab/check_env.py", names)
                    self.assertIn("tinystories-mini-lab/COMPOSE_PROMPT.md", names)
                    self.assertIn("tinystories-mini-lab/README.md", names)
                    self.assertIn("tinystories-mini-lab/manifest.json", names)

                    manifest = json.loads(zf.read("tinystories-mini-lab/manifest.json").decode("utf-8"))
                    self.assertEqual(len(manifest["modules"]), 2)
                    self.assertEqual(manifest["modules"][0]["code_source"], "draft")
                    self.assertEqual(manifest["modules"][1]["code_source"], "reference")
                    self.assertIn("torch", manifest["modules"][0]["imports"])

                    relu_file = zf.read("tinystories-mini-lab/" + manifest["modules"][0]["file"]).decode("utf-8")
                    self.assertIn("def my_relu(x):", relu_file)
                    prompt_md = zf.read("tinystories-mini-lab/COMPOSE_PROMPT.md").decode("utf-8")
                    self.assertIn("Run single-batch overfit and generate stories locally", prompt_md)
                    self.assertIn("Preserve Learner Implementations", prompt_md)

    def test_project_library_web_ai_roundtrip_and_live_draft_sync(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "library.db"
            app = create_app(db_path)
            with TestClient(app) as client:
                # 1. Generate Web AI prompt bundle with multiple 4KB real data clips + shared data_dir.
                bundle_resp = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "project_name": "Mini Activations Lab",
                        "task_ids": ["relu", "softmax"],
                        "goal": "Benchmark ReLU+Softmax",
                        "data_mode": "real",
                        "data_dir": r"F:\Desktop\job\agent\assignment1-basics\data",
                        "data_clips": [
                            {
                                "filename": "TinyStoriesV2-GPT4-train.txt",
                                "total_bytes": 524288000,
                                "preview_text": "Once upon a time there was a little cat.<|endoftext|>",
                            },
                            {
                                "filename": "TinyStoriesV2-GPT4-valid.txt",
                                "total_bytes": 22000000,
                                "preview_text": "u don't have to be scared of the loud dog.<|endoftext|>",
                            },
                        ],
                    },
                )
                self.assertEqual(bundle_resp.status_code, 200, bundle_resp.text)
                bundle = bundle_resp.json()
                self.assertEqual(bundle["module_count"], 2)
                self.assertIn("torchcode-project-plan/v1", bundle["bundle_markdown"])
                self.assertIn("from modules.m01_", bundle["bundle_markdown"])
                self.assertIn("TinyStoriesV2-GPT4-train.txt", bundle["bundle_markdown"])
                self.assertIn("TinyStoriesV2-GPT4-valid.txt", bundle["bundle_markdown"])
                self.assertIn("Once upon a time", bundle["bundle_markdown"])
                self.assertIn("scared of the loud dog", bundle["bundle_markdown"])

                # 2. Invalid syntax in Web AI JSON must be rejected with 422.
                bad_plan = {
                    "title": "Broken",
                    "modules": [{"task_id": "relu", "module": "m01_relu"}],
                    "files": [{"path": "experiment.py", "content": "def broken(:\n    pass\n"}],
                }
                bad_resp = client.post("/api/projects/plan?apply=false", json={"raw_text": json.dumps(bad_plan)})
                self.assertEqual(bad_resp.status_code, 422)

                # 3. Path traversal / reserved path must be rejected with 422.
                evil_plan = {
                    "title": "Evil",
                    "modules": [{"task_id": "relu", "module": "m01_relu"}],
                    "files": [{"path": "../escape.py", "content": "x = 1\n"}],
                }
                self.assertEqual(client.post("/api/projects/plan?apply=false", json={"raw_text": json.dumps(evil_plan)}).status_code, 422)

                # 4. Valid fenced Web AI reply -> preview -> apply -> list -> live draft update -> export runnable ZIP.
                good_plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "Mini Activations Lab",
                    "slug": "mini-activations-lab",
                    "description": "Benchmark ReLU+Softmax",
                    "modules": [
                        {"task_id": "relu", "module": "m01_relu", "role": "ReLU activation"},
                        {"task_id": "softmax", "module": "m02_softmax", "role": "Softmax"},
                    ],
                    "files": [
                        {"path": "adapters.py", "content": "def wrap(x):\n    return x\n"},
                        {"path": "experiment.py", "content": "import argparse\nimport adapters\nfrom modules.m01_relu import *\nprint('ok')\n"},
                    ],
                    "commands": {"smoke": "python run.py smoke"},
                }
                fenced = f"Here is your plan:\n```json\n{json.dumps(good_plan)}\n```\nDone!"
                preview_resp = client.post("/api/projects/plan?apply=false", json={"raw_text": fenced})
                self.assertEqual(preview_resp.status_code, 200, preview_resp.text)
                self.assertFalse(preview_resp.json()["applied"])
                self.assertTrue(preview_resp.json()["preview"]["has_experiment_entry"])

                saved_resp = client.post(
                    "/api/projects/plan?apply=true",
                    json={
                        "raw_text": fenced,
                        "data_mode": "real",
                        "data_dir": r"F:\Desktop\job\agent\assignment1-basics\data",
                        "data_clips": [
                            {
                                "filename": "TinyStoriesV2-GPT4-train.txt",
                                "total_bytes": 524288000,
                                "preview_text": "Once upon a time there was a little cat.<|endoftext|>",
                            }
                        ],
                        "local_python": r"F:\venv\Scripts\python.exe",
                    },
                )
                self.assertEqual(saved_resp.status_code, 200, saved_resp.text)
                saved_proj = saved_resp.json()["project"]
                project_id = saved_proj["id"]
                self.assertEqual(saved_proj["data_mode"], "real")
                self.assertEqual(saved_proj["data_dir"], r"F:\Desktop\job\agent\assignment1-basics\data")
                self.assertEqual(len(saved_proj["data_clips"]), 1)
                self.assertEqual(saved_proj["local_python"], r"F:\venv\Scripts\python.exe")

                # Update per-project settings via PATCH with a full PowerShell Activate.ps1 command!
                ps_cmd = r"(base) PS F:\Desktop\7-2-tinystories> (Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned) ; (& F:\venv2\Scripts\Activate.ps1)"
                patch_resp = client.patch(
                    f"/api/projects/{project_id}",
                    json={"local_python": ps_cmd},
                )
                self.assertEqual(patch_resp.status_code, 200, patch_resp.text)
                self.assertEqual(patch_resp.json()["project"]["local_python"], ps_cmd)

                # User now writes a real draft for relu AFTER saving the project!
                client.patch("/api/tasks/relu/progress", json={"code": "def custom_relu_v2(x):\n    return max(0, x)\n"})
                listed = client.get("/api/projects").json()["projects"]
                self.assertEqual(len(listed), 1)
                self.assertEqual(listed[0]["draft_count"], 1)
                self.assertEqual(listed[0]["data_mode"], "real")
                self.assertEqual(listed[0]["local_python"], ps_cmd)

                # Export saved project with empty body -> automatically uses saved per-project local_python & data_dir!
                zip_resp = client.post(
                    f"/api/projects/{project_id}/export",
                    json={},
                )
                self.assertEqual(zip_resp.status_code, 200, zip_resp.text)
                with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
                    names = set(zf.namelist())
                    self.assertIn("mini-activations-lab/experiment.py", names)
                    self.assertIn("mini-activations-lab/requirements.txt", names)
                    self.assertIn("mini-activations-lab/run.cmd", names)
                    self.assertIn("mini-activations-lab/modules/m01_relu.py", names)
                    self.assertIn("custom_relu_v2", zf.read("mini-activations-lab/modules/m01_relu.py").decode("utf-8"))
                    check_env_src = zf.read("mini-activations-lab/check_env.py").decode("utf-8")
                    self.assertNotIn('"adapters"', check_env_src)
                    self.assertNotIn('"experiment"', check_env_src)
                    self.assertIn(r'F:\venv2\Scripts\python.exe', zf.read("mini-activations-lab/run.cmd").decode("utf-8"))
                    self.assertIn(json.dumps(r'F:\Desktop\job\agent\assignment1-basics\data'), zf.read("mini-activations-lab/run.py").decode("utf-8"))

                # Delete saved project cleanly.
                del_resp = client.delete(f"/api/projects/{project_id}")
                self.assertEqual(del_resp.status_code, 200)
                self.assertEqual(client.get("/api/projects").json()["projects"], [])


if __name__ == "__main__":
    unittest.main()
