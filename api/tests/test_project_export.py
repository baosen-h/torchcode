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


if __name__ == "__main__":
    unittest.main()
