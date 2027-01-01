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
                    "local_python": "cd ~/assignment2-systems-main && uv run",
                    "context_tree": "assignment2-systems-main/\n├── pyproject.toml\n└── cs336-basics/\n    └── pyproject.toml",
                    "context_files": [
                        {
                            "path": "cs336-basics/pyproject.toml",
                            "content": "[project]\nname = \"cs336-basics\"\nrequires-python = \">=3.12\"\n",
                            "total_bytes": 56,
                        }
                    ],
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
                self.assertIn("assignment2-systems-main/", bundle["bundle_markdown"])
                self.assertIn("cs336-basics/pyproject.toml", bundle["bundle_markdown"])
                self.assertIn("WSL2/Linux", bundle["bundle_markdown"])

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

                # User now writes an untested draft for relu AFTER saving the project!
                client.patch("/api/tasks/relu/progress", json={"code": "def custom_relu_v2(x):\n    return max(0, x)\n"})
                listed = client.get("/api/projects").json()["projects"]
                self.assertEqual(len(listed), 1)
                self.assertEqual(listed[0]["draft_count"], 1)
                self.assertEqual(listed[0]["data_mode"], "real")
                self.assertEqual(listed[0]["local_python"], ps_cmd)

                # Default export (passed_draft_or_solution) safely falls back to reference for untested draft!
                safe_zip_resp = client.post(f"/api/projects/{project_id}/export", json={})
                self.assertEqual(safe_zip_resp.status_code, 200, safe_zip_resp.text)
                with zipfile.ZipFile(io.BytesIO(safe_zip_resp.content), "r") as zf:
                    relu_safe = zf.read("mini-activations-lab/modules/m01_relu.py").decode("utf-8")
                    self.assertIn("code_source: reference", relu_safe)
                    self.assertNotIn("custom_relu_v2", relu_safe)

                # Explicit draft_or_solution mode syncs the live draft + saved per-project local_python & data_dir!
                zip_resp = client.post(
                    f"/api/projects/{project_id}/export",
                    json={"code_source": "draft_or_solution"},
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

    def test_create_project_and_problems_simultaneously_from_document_content(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "library.db"
            app = create_app(db_path)
            with TestClient(app) as client:
                # 1. Upload a document to the bookshelf
                doc_resp = client.post(
                    "/api/documents?name=scaling-laws.md",
                    content="# Scaling Laws\n\nFit Chinchilla IsoFLOPs power laws C = 6ND.".encode("utf-8"),
                )
                self.assertEqual(doc_resp.status_code, 201, doc_resp.text)
                doc_id = doc_resp.json()["id"]

                # 2. Request content-based prompt bundles: flexible (None), custom > 8 (15), and explicit (2)
                bundle_auto = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "from_content",
                        "document_id": doc_id,
                        "project_name": "Scaling Laws Lab",
                    },
                )
                self.assertEqual(bundle_auto.status_code, 200, bundle_auto.text)
                self.assertIn("choose the count based on the source material", bundle_auto.json()["bundle_markdown"])

                bundle_many = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "from_content",
                        "document_id": doc_id,
                        "problem_count": 15,
                        "project_name": "Scaling Laws Lab",
                    },
                )
                self.assertEqual(bundle_many.status_code, 200, bundle_many.text)
                self.assertIn("15", bundle_many.json()["bundle_markdown"])

                bundle_resp = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "from_content",
                        "document_id": doc_id,
                        "source_content": "Focus on power-law fitting and IsoFLOPs frontier",
                        "problem_count": 2,
                        "project_name": "Scaling Laws Lab",
                    },
                )
                self.assertEqual(bundle_resp.status_code, 200, bundle_resp.text)
                bundle = bundle_resp.json()
                self.assertEqual(bundle["mode"], "from_content")
                self.assertIn("Chinchilla IsoFLOPs", bundle["bundle_markdown"])
                self.assertIn("problem_key", bundle["bundle_markdown"])
                self.assertIn("problems", bundle["bundle_markdown"])

                # 3. Paste a unified JSON containing BOTH new problems AND the project wiring
                unified_plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "Scaling Laws Lab",
                    "slug": "scaling-laws-lab",
                    "description": "Fit IsoFLOPs power laws from scratch",
                    "problems": [
                        {
                            "key": "scaling.isoflops-fit",
                            "title": "IsoFLOPs 幂律拟合",
                            "title_en": "IsoFLOPs Power-Law Fit",
                            "difficulty": "Medium",
                            "categories": ["模型训练与优化"],
                            "description": "实现 log-log 线性回归拟合 $N_{opt} = a C^b$。",
                            "description_en": "Implement log-log linear regression to fit $N_{opt} = a C^b$.",
                            "examples": [
                                {"input": "C=[1,10], N=[2,20]", "output": "(2.0, 1.0)", "explanation": "精确幂律。", "explanation_en": "Exact power law."}
                            ],
                            "images": [],
                            "initial_code": "import math\n\n# ✏️ YOUR IMPLEMENTATION HERE\n\ndef fit_power_law(cs, ns):\n    pass\n",
                            "solution": "```python\nimport math\n\ndef fit_power_law(cs, ns):\n    xs = [math.log(c) for c in cs]\n    ys = [math.log(n) for n in ns]\n    mx = sum(xs) / len(xs)\n    my = sum(ys) / len(ys)\n    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)\n    a = math.exp(my - b * mx)\n    return a, b\n```",
                            "solution_en": "```python\nimport math\n\ndef fit_power_law(cs, ns):\n    xs = [math.log(c) for c in cs]\n    ys = [math.log(n) for n in ns]\n    mx = sum(xs) / len(xs)\n    my = sum(ys) / len(ys)\n    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)\n    a = math.exp(my - b * mx)\n    return a, b\n```",
                            "test_cases": [
                                {"id": "basic", "name": "Basic fit", "code": "a, b = fit_power_law([1.0, 10.0], [2.0, 20.0])\nassert abs(a - 2.0) < 1e-6 and abs(b - 1.0) < 1e-6", "enabled": True}
                            ],
                        }
                    ],
                    "modules": [
                        {"problem_key": "scaling.isoflops-fit", "module": "m01_isoflops_fit", "role": "Power-law fitter"}
                    ],
                    "files": [
                        {
                            "path": "experiment.py",
                            "content": "from modules.m01_isoflops_fit import fit_power_law\nprint(fit_power_law([1.0, 10.0], [2.0, 20.0]))\n",
                        }
                    ],
                }

                # Preview first (must NOT mutate DB yet)
                prev_resp = client.post("/api/projects/plan?apply=false", json={"raw_text": json.dumps(unified_plan)})
                self.assertEqual(prev_resp.status_code, 200, prev_resp.text)
                prev_data = prev_resp.json()["preview"]
                self.assertEqual(len(prev_data["new_problems"]), 1)
                self.assertEqual(prev_data["module_count"], 1)
                self.assertEqual(client.get("/api/projects").json()["projects"], [])

                # Apply -> imports problem AND creates project atomically
                apply_resp = client.post("/api/projects/plan?apply=true", json={"raw_text": json.dumps(unified_plan)})
                self.assertEqual(apply_resp.status_code, 200, apply_resp.text)
                body = apply_resp.json()
                self.assertEqual(body["problem_import"]["added"], 1)
                project_id = body["project"]["id"]
                linked_task_id = body["project"]["modules"][0]["task_id"]

                # Verify the newly created problem actually exists in /api/tasks/{id}
                task_resp = client.get(f"/api/tasks/{linked_task_id}")
                self.assertEqual(task_resp.status_code, 200, task_resp.text)
                self.assertEqual(task_resp.json()["title"], "IsoFLOPs 幂律拟合")

                # Verify exporting the project ZIP embeds the newly imported problem's reference solution
                zip_resp = client.post(f"/api/projects/{project_id}/export", json={})
                self.assertEqual(zip_resp.status_code, 200, zip_resp.text)
                with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
                    mod_src = zf.read("scaling-laws-lab/modules/m01_isoflops_fit.py").decode("utf-8")
                    self.assertIn("def fit_power_law", mod_src)

                # 4. Verify 2-level project categories creation, assignment, and listing
                p_cat = client.post("/api/projects/categories", json={"name_zh": "机器学习", "name_en": "Machine Learning"})
                self.assertEqual(p_cat.status_code, 201, p_cat.text)
                c_cat = client.post("/api/projects/categories", json={
                    "name_zh": "CS336",
                    "name_en": "CS336",
                    "parent_id": p_cat.json()["id"],
                })
                self.assertEqual(c_cat.status_code, 201, c_cat.text)
                self.assertEqual(c_cat.json()["parent_id"], p_cat.json()["id"])

                # 3rd-level nesting must be rejected
                too_deep = client.post("/api/projects/categories", json={
                    "name_zh": "Lab 3",
                    "parent_id": c_cat.json()["id"],
                })
                self.assertEqual(too_deep.status_code, 400)

                patched = client.patch(f"/api/projects/{project_id}", json={"category_id": c_cat.json()["id"]})
                self.assertEqual(patched.status_code, 200, patched.text)
                self.assertEqual(patched.json()["project"]["category_id"], c_cat.json()["id"])

                listed = client.get("/api/projects").json()
                self.assertEqual(len(listed["categories"]), 2)
                self.assertEqual(listed["projects"][0]["category_id"], c_cat.json()["id"])

    def test_exported_project_auto_syncs_external_files_and_keeps_outputs_inside_project(self):
        import subprocess
        import sys

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            external_repo = root / "starter-repo"
            (external_repo / "cs336-basics").mkdir(parents=True)
            (external_repo / "cs336-basics" / "pyproject.toml").write_text(
                '[project]\nname = "cs336-basics"\n', encoding="utf-8"
            )
            outside_cwd = root / "unrelated-cwd"
            outside_cwd.mkdir()

            app = create_app(root / "library.db")
            with TestClient(app) as client:
                plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "External Sync Lab",
                    "slug": "external-sync-lab",
                    "description": "Verify local auto-copy and in-project outputs/",
                    "modules": [{"task_id": "relu", "module": "m01_relu", "role": "ReLU"}],
                    "external_files": [
                        {
                            "src": "cs336-basics/pyproject.toml",
                            "dst": "cs336-basics/pyproject.toml",
                            "reason": "Keep starter dependency metadata",
                        }
                    ],
                    "files": [
                        {
                            "path": "experiment.py",
                            "content": (
                                "import os\nfrom pathlib import Path\n"
                                "out = Path('outputs') / 'marker.txt'\n"
                                "out.parent.mkdir(parents=True, exist_ok=True)\n"
                                "out.write_text(os.environ.get('TORCHCODE_OUTPUT_DIR', ''), encoding='utf-8')\n"
                            ),
                        }
                    ],
                }
                saved_resp = client.post(
                    "/api/projects/plan?apply=true",
                    json={
                        "raw_text": json.dumps(plan),
                        "local_python": "cd ~/assignment2-systems-main && uv run",
                        "external_source_dir": str(external_repo),
                    },
                )
                self.assertEqual(saved_resp.status_code, 200, saved_resp.text)
                project = saved_resp.json()["project"]
                self.assertEqual(project["external_source_dir"], str(external_repo))
                self.assertEqual(len(project["external_files"]), 1)

                zip_resp = client.post(f"/api/projects/{project['id']}/export")
                self.assertEqual(zip_resp.status_code, 200, zip_resp.text)

                unzip_root = root / "unzipped"
                with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
                    names = set(zf.namelist())
                    self.assertIn("external-sync-lab/run.sh", names)
                    self.assertIn("external-sync-lab/outputs/.gitkeep", names)
                    run_sh = zf.read("external-sync-lab/run.sh").decode("utf-8")
                    self.assertIn("uv run --project", run_sh)
                    self.assertIn('cd "$SCRIPT_DIR"', run_sh)
                    zf.extractall(unzip_root)

                proj_dir = unzip_root / "external-sync-lab"
                proc = subprocess.run(
                    [sys.executable, str(proj_dir / "run.py"), "smoke"],
                    cwd=str(outside_cwd),
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
                # 1. External starter file was auto-copied into the project folder
                copied_toml = proj_dir / "cs336-basics" / "pyproject.toml"
                self.assertTrue(copied_toml.is_file(), proc.stdout)
                self.assertIn('name = "cs336-basics"', copied_toml.read_text(encoding="utf-8"))
                # 2. outputs/ was written strictly INSIDE the project folder, never in outside_cwd
                self.assertTrue((proj_dir / "outputs" / "marker.txt").is_file())
                self.assertFalse((outside_cwd / "outputs").exists())

    def test_content_project_prompt_unified_with_canonical_problem_and_deep_solution_standard(self):
        from api.problem_content import QUALITY_RULES, build_canonical_example_problem
        from api.project_export import ProjectExportRequest, build_content_project_prompt_bundle, extract_solution_python

        bundle = build_content_project_prompt_bundle(
            ProjectExportRequest(
                mode="from_content",
                project_name="CS336 Systems Lab",
                source_content="Implement FlashAttention-2 forward and backward kernels in PyTorch/Triton.",
            ),
            source_text="Implement FlashAttention-2 forward and backward kernels in PyTorch/Triton.",
            source_name="cs336_assignment2_systems.pdf",
        )
        md = bundle["bundle_markdown"]
        for expected_marker in (
            "### Architecture",
            "### Signature",
            "### Requirements",
            "### API Implementation Steps",
            "### 架构",
            "### 函数签名",
            "### 行为要求",
            "### API 实现步骤",
            "RFC 8259 JSON Output",
            "### 背景与直觉",
            "### 核心思路与手算推演",
            "### 完整代码",
            "### 复杂度分析",
            "### 常见误区",
            "一句话记住",
            "### Context & Intuition",
            "### Core Idea & Hand-Worked Trace",
            "### Complete Code",
            "### Complexity Analysis",
            "### Common Pitfalls",
            "Key Takeaway",
        ):
            self.assertIn(expected_marker, md, f"Missing unified section marker: {expected_marker}")

        # Verify web/public/problem-import/format.md and QUALITY_RULES share the same 6-part deep solution standard
        format_md = (Path(__file__).resolve().parents[2] / "web/public/problem-import/format.md").read_text(encoding="utf-8")
        for heading in ("### 背景与直觉", "### 核心思路与手算推演", "### 完整代码", "### 复杂度分析", "### 常见误区", "一句话记住"):
            self.assertIn(heading, format_md)
            self.assertIn(heading, QUALITY_RULES)

        # Verify the canonical few-shot example merges submodules into API steps (no duplicate Components section)
        # and its solution & test cases are valid Python
        example = build_canonical_example_problem("demo")
        self.assertNotIn("### 子模块与辅助组件", example["description"])
        self.assertNotIn("### Components", example["description_en"])
        self.assertIn("### API 实现步骤", example["description"])
        self.assertIn("### API Implementation Steps", example["description_en"])
        sol_code = extract_solution_python(example["solution"])
        compile(sol_code, "<canonical_solution>", "exec")
        for tc in example["test_cases"]:
            compile(tc["code"], f"<canonical_test_{tc['id']}>", "exec")

    def test_problem_quality_health_check_and_repair_prompt_in_preview(self):
        from api.problem_content import build_canonical_example_problem, inspect_problem_quality

        gold = build_canonical_example_problem("gold")
        gold_q = inspect_problem_quality(gold)
        self.assertTrue(gold_q["ok"], gold_q)
        self.assertEqual(gold_q["passed"], gold_q["total"])

        weak = {
            "key": "weak.demo",
            "title": "极简占位题",
            "title_en": "Weak Demo",
            "difficulty": "Easy",
            "categories": ["基础算子"],
            "description": "实现 f(x)。",
            "description_en": "Implement f(x).",
            "examples": [{"input": "1", "output": "1", "explanation": "ok", "explanation_en": "ok"}],
            "images": [],
            "initial_code": "def f(x):\n    pass\n",
            "solution": "```python\ndef f(x):\n    return x\n```",
            "solution_en": "```python\ndef f(x):\n    return x\n```",
            "test_cases": [{"id": "t1", "name": "t1", "code": "assert f(1) == 1", "enabled": True}],
        }
        weak_q = inspect_problem_quality(weak)
        self.assertFalse(weak_q["ok"])
        self.assertIn("Signature 签名", weak_q["missing_zh"])
        self.assertIn("常见误区 + 一句话记住", weak_q["missing_zh"])

        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                # 1. /api/problem-import preview exposes quality_summary & repair_prompt
                imp_resp = client.post(
                    "/api/problem-import?apply=false",
                    json={"format": "torchcode-problems", "version": 1, "problems": [gold, weak]},
                )
                self.assertEqual(imp_resp.status_code, 200, imp_resp.text)
                imp_body = imp_resp.json()
                self.assertEqual(imp_body["quality_summary"]["total_problems"], 2)
                self.assertEqual(imp_body["quality_summary"]["passed_problems"], 1)
                self.assertFalse(imp_body["quality_summary"]["all_ok"])
                self.assertIn("weak.demo", imp_body["quality_summary"]["repair_prompt"])

                # 2. /api/projects/plan preview also returns per-problem quality & repair_prompt
                plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "Quality Preview Lab",
                    "problems": [weak],
                    "modules": [{"problem_key": "weak.demo", "module": "m01_weak", "role": "demo"}],
                    "files": [{"path": "experiment.py", "content": "from modules.m01_weak import f\nprint(f(1))\n"}],
                }
                plan_resp = client.post("/api/projects/plan?apply=false", json={"raw_text": json.dumps(plan)})
                self.assertEqual(plan_resp.status_code, 200, plan_resp.text)
                preview = plan_resp.json()["preview"]
                self.assertFalse(preview["quality_summary"]["all_ok"])
                self.assertIn("weak.demo", preview["quality_summary"]["repair_prompt"])
                self.assertFalse(preview["new_problems"][0]["quality"]["ok"])

    def test_wsl_run_sh_sets_uv_path_and_infers_external_dir_from_local_python(self):
        from api.project_export import _infer_external_source_dir, _render_run_cmd, _render_run_py, _render_run_sh

        self.assertEqual(
            _infer_external_source_dir("cd ~/assignment2-systems-main && uv run", ""),
            "~/assignment2-systems-main",
        )
        self.assertEqual(
            _infer_external_source_dir("~/assignment2-systems-main/.venv/bin/python", ""),
            "~/assignment2-systems-main",
        )
        self.assertEqual(
            _infer_external_source_dir(r"F:\Desktop\job\agent\assignment2-systems-main\.venv\Scripts\python.exe", ""),
            r"F:\Desktop\job\agent\assignment2-systems-main",
        )

        run_sh = _render_run_sh("cd ~/assignment2-systems-main && uv run", r"F:\Desktop\job\agent\other-repo", slug="cs336-2")
        self.assertIn("$HOME/.local/bin", run_sh)
        self.assertIn('if [ "${1:-}" = "sync-external" ]; then', run_sh)
        self.assertIn('exec python3 "$SCRIPT_DIR/run.py" "$@"', run_sh)
        self.assertIn('UV_PROJECT_DIR="$HOME/assignment2-systems-main"', run_sh)
        self.assertIn('$UV_PROJECT_DIR/.venv/bin/python', run_sh)
        self.assertNotIn("other-repo", run_sh)

        # auto:wsl-uv isolates venv on fast native Linux disk via UV_PROJECT_ENVIRONMENT
        auto_sh = _render_run_sh("auto:wsl-uv", r"F:\Desktop\job\agent\assignment2-systems-main", slug="cs336-2")
        self.assertIn('FAST_VENV="$HOME/.local/share/torchcode-venvs/cs336-2"', auto_sh)
        self.assertIn('export UV_PROJECT_ENVIRONMENT="$FAST_VENV"', auto_sh)
        self.assertIn('python3 "$SCRIPT_DIR/run.py" sync-external --quiet', auto_sh)

        run_cmd = _render_run_cmd("auto:wsl-uv")
        self.assertIn("wsl.exe bash ./run.sh %*", run_cmd)

        # Prompt clearly separates runtime env vs read-only external copy source
        from api.project_export import ProjectExportRequest, build_content_project_prompt_bundle
        prompt_out = build_content_project_prompt_bundle(
            ProjectExportRequest(
                mode="from_content",
                project_name="CS336 A2",
                local_python="auto:wsl-uv",
                external_source_dir=r"F:\Desktop\job\agent\assignment2-systems-main",
                source_content="Benchmark transformer forward/backward.",
            ),
            source_text="Benchmark transformer forward/backward.",
        )["bundle_markdown"]
        self.assertIn("UV_PROJECT_ENVIRONMENT", prompt_out)
        self.assertIn("read-only copy source", prompt_out)
        self.assertIn("/mnt/f/Desktop/job/agent/assignment2-systems-main", prompt_out)

        run_py = _render_run_py("Demo", ["m01"], "", "~/assignment2-systems-main", [{"src": "a.py", "dst": "a.py"}])
        self.assertIn('EXTERNAL_SOURCE_DIR = "~/assignment2-systems-main"', run_py)
        self.assertNotIn("<path-to-starter-repo>", run_py)

    def test_project_ai_iteration_prompt_supports_adding_new_problems_and_preserving_existing_modules(self):
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                # 1. Create initial project with 1 existing module (`relu`)
                init_plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "CS336 A2",
                    "slug": "cs336-2",
                    "modules": [{"task_id": "relu", "module": "m01_relu", "role": "Base op"}],
                    "files": [{"path": "experiment.py", "content": "from modules.m01_relu import relu\nprint('v1')\n"}],
                    "external_files": [{"src": "pyproject.toml", "dst": "pyproject.toml", "reason": "deps"}],
                }
                created = client.post("/api/projects/plan?apply=true", json={"raw_text": json.dumps(init_plan)}).json()
                project_id = created["project"]["id"]

                # 2. Request iteration prompt in `existing_tasks` mode with project_id
                iter_existing = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "existing_tasks",
                        "project_id": project_id,
                        "project_name": "CS336 A2",
                        "task_ids": ["relu"],
                        "goal": "add Problem (nsys_profile): Nsight Systems Profiling",
                    },
                )
                self.assertEqual(iter_existing.status_code, 200, iter_existing.text)
                md1 = iter_existing.json()["bundle_markdown"]
                self.assertIn("Add Companion Exercises", md1)
                self.assertIn('"problems":', md1)
                self.assertIn('"problem_key":', md1)
                self.assertIn("print('v1')", md1)

                # 3. Request iteration prompt in `from_content` mode with project_id
                iter_content = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "from_content",
                        "project_id": project_id,
                        "project_name": "CS336 A2",
                        "source_content": "Problem (nsys_profile): profile forward/backward with NVTX ranges.",
                        "problem_count": 1,
                    },
                )
                self.assertEqual(iter_content.status_code, 200, iter_content.text)
                md2 = iter_content.json()["bundle_markdown"]
                self.assertIn("Existing Project Context", md2)
                self.assertIn("torchcode-project-patch/v1", md2)
                self.assertIn("`task_id`: `relu`", md2)
                self.assertIn('"problem_key":', md2)

                # 4. Apply hybrid JSON (existing task_id + new problem via problem_key) -> updates project in-place AND imports problem
                hybrid_plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "CS336 A2",
                    "slug": "cs336-2",
                    "problems": [
                        {
                            "key": "cs336.nsys-profile",
                            "title": "NVTX 标注与 Nsight 剖析",
                            "title_en": "NVTX Annotated Attention & Nsight Profiling",
                            "difficulty": "Medium",
                            "categories": ["性能优化与系统/性能分析"],
                            "description": "实现带 NVTX 标注的注意力包装函数。",
                            "description_en": "Implement an NVTX-annotated attention wrapper.",
                            "examples": [{"input": "make_nvtx_tag('attn')", "output": "'attn'", "explanation": "返回标签。", "explanation_en": "Returns tag."}],
                            "images": [],
                            "initial_code": "def make_nvtx_tag(name):\n    pass\n",
                            "solution": "```python\ndef make_nvtx_tag(name):\n    return str(name)\n```",
                            "solution_en": "```python\ndef make_nvtx_tag(name):\n    return str(name)\n```",
                            "test_cases": [{"id": "t1", "name": "basic", "code": "assert make_nvtx_tag('attn') == 'attn'", "enabled": True}],
                        }
                    ],
                    "modules": [
                        {"task_id": "relu", "module": "m01_relu", "role": "Base op"},
                        {"problem_key": "cs336.nsys-profile", "module": "m02_nsys_profile", "role": "NVTX profiling"},
                    ],
                    "files": [{"path": "experiment.py", "content": "from modules.m01_relu import relu\nfrom modules.m02_nsys_profile import make_nvtx_tag\nprint(make_nvtx_tag('v2'))\n"}],
                }
                updated = client.post(
                    "/api/projects/plan?apply=true",
                    json={"raw_text": json.dumps(hybrid_plan), "project_id": project_id},
                )
                self.assertEqual(updated.status_code, 200, updated.text)
                body = updated.json()
                self.assertEqual(body["project"]["id"], project_id)
                self.assertEqual(body["problem_import"]["added"], 1)
                self.assertEqual(len(body["project"]["modules"]), 2)
                self.assertEqual(body["project"]["modules"][0]["task_id"], "relu")
                self.assertTrue(body["project"]["modules"][1]["task_id"].startswith("custom_"))

                # 5. Structure-only mode with ZERO selected task_ids still sends full project tree + public API signatures
                from api.project_export import extract_module_interface
                iface = extract_module_interface(
                    "MODEL_CONFIGS = {'small': 1}\n\ndef _hidden():\n    return 999\n\ndef make_nvtx_tag(name: str) -> str:\n    secret_body = 'DO_NOT_LEAK_BODY'\n    return str(name)\n"
                )
                self.assertIn("MODEL_CONFIGS = ...", iface)
                self.assertIn("def make_nvtx_tag(name: str) -> str: ...", iface)
                self.assertNotIn("_hidden", iface)
                self.assertNotIn("DO_NOT_LEAK_BODY", iface)

                struct_resp = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "existing_tasks",
                        "project_id": project_id,
                        "task_ids": [],
                        "module_context_mode": "structure",
                        "goal": "Optimize report formatting",
                    },
                )
                self.assertEqual(struct_resp.status_code, 200, struct_resp.text)
                struct_md = struct_resp.json()["bundle_markdown"]
                self.assertIn("Project Directory Layout", struct_md)
                self.assertIn("m01_relu.py", struct_md)
                self.assertIn("m02_nsys_profile.py", struct_md)
                self.assertIn("def make_nvtx_tag(name): ...", struct_md)
                self.assertNotIn("return str(name)", struct_md)

    def test_extract_json_object_repairs_llm_latex_escapes_trailing_commas_and_reports_line(self):
        from api.project_export import extract_json_object

        # 1. Nested ```python inside ```json fence + unescaped LaTeX backslashes + trailing comma + // comment
        raw_llm = (
            "```json\n"
            "{\n"
            "  // trailing comment from LLM\n"
            '  "schema_version": "torchcode-project-plan/v1",\n'
            '  "title": "CS336 Lab",\n'
            '  "description": "Complexity O(B \\cdot T \\cdot d) and path F:\\Desktop\\proj",\n'
            '  "solution": "```python\\ndef f():\\n    return 1\\n```",\n'
            '  "commands": {"smoke": "python run.py smoke",},\n'
            "}\n"
            "```"
        )
        parsed = extract_json_object(raw_llm)
        self.assertEqual(parsed["title"], "CS336 Lab")
        self.assertIn("\\cdot", parsed["description"])
        self.assertIn("F:\\Desktop\\proj", parsed["description"])
        self.assertIn("```python", parsed["solution"])

        # 2. Truly broken JSON reports exact line/column diagnostic instead of generic opaque message
        with self.assertRaises(ValueError) as ctx:
            extract_json_object('{"title": "broken", "files": [{"path": "a.py" "content": "x"}]}')
        self.assertIn("无法解析 JSON", str(ctx.exception))
        self.assertIn("第 1 行第", str(ctx.exception))


    def test_deleting_a_problem_detaches_it_from_projects_and_export_prompt_survive_ghost_modules(self):
        from api.project_export import find_dangling_module_refs

        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "Ghost Lab",
                    "slug": "ghost-lab",
                    "problems": [
                        {
                            "key": "ghost.mixed-precision",
                            "title": "混合精度累加",
                            "title_en": "Mixed Precision Accumulation",
                            "difficulty": "Easy",
                            "categories": ["性能优化与系统/性能分析"],
                            "description": "实现 `acc(x)`。",
                            "description_en": "Implement `acc(x)`.",
                            "examples": [{"input": "acc(1)", "output": "1", "explanation": "e", "explanation_en": "e"}],
                            "images": [],
                            "initial_code": "def acc(x):\n    pass\n",
                            "solution": "```python\ndef acc(x):\n    return x\n```",
                            "solution_en": "```python\ndef acc(x):\n    return x\n```",
                            "test_cases": [{"id": "t1", "name": "basic", "code": "assert acc(1) == 1", "enabled": True}],
                        }
                    ],
                    "modules": [
                        {"task_id": "relu", "module": "m01_relu", "role": "ReLU"},
                        {"problem_key": "ghost.mixed-precision", "module": "m02_mixed_precision_accumulation", "role": "Mixed precision"},
                    ],
                    "files": [
                        {
                            "path": "experiment.py",
                            "content": "from modules.m01_relu import relu\nfrom modules.m02_mixed_precision_accumulation import acc\nprint(relu, acc)\n",
                        }
                    ],
                }
                created = client.post("/api/projects/plan?apply=true", json={"raw_text": json.dumps(plan)})
                self.assertEqual(created.status_code, 200, created.text)
                project = created.json()["project"]
                project_id = project["id"]
                ghost_task_id = project["modules"][1]["task_id"]
                self.assertTrue(ghost_task_id.startswith("custom_"))

                # 1. Delete the problem from the bank -> project modules are detached automatically
                self.assertEqual(client.delete(f"/api/tasks/{ghost_task_id}").status_code, 200)
                listed = next(p for p in client.get("/api/projects").json()["projects"] if p["id"] == project_id)
                self.assertEqual([m["module"] for m in listed["modules"]], ["m01_relu"])

                # 2. experiment.py still imports the deleted module -> reported as dangling and cleaned via prompt
                stored = client.get("/api/projects").json()["projects"][0]
                dangling = find_dangling_module_refs(stored)
                self.assertEqual(dangling, {"experiment.py": ["m02_mixed_precision_accumulation"]})
                bundle = client.post(
                    "/api/projects/prompt-bundle",
                    json={"mode": "existing_tasks", "project_id": project_id, "module_context_mode": "structure"},
                )
                self.assertEqual(bundle.status_code, 200, bundle.text)
                self.assertIn("Dangling References", bundle.json()["bundle_markdown"])
                self.assertIn("modules.m02_mixed_precision_accumulation", bundle.json()["bundle_markdown"])

                # 3. Export still works and no longer 404s on the ghost module
                exported = client.post(f"/api/projects/{project_id}/export", json={})
                self.assertEqual(exported.status_code, 200, exported.text[:200])

                # 4. Legacy orphan (module row left in the project) can be removed by hand + 404s are clear
                missing_resp = client.delete(f"/api/projects/{project_id}/modules/not-there")
                self.assertEqual(missing_resp.status_code, 404)
                removed = client.delete(f"/api/projects/{project_id}/modules/relu")
                self.assertEqual(removed.status_code, 200, removed.text)
                self.assertEqual(removed.json()["project"]["modules"], [])
                self.assertIn("experiment.py", removed.json()["dangling_refs"])

    def test_passed_draft_or_solution_uses_draft_only_when_solved(self):
        from api.project_export import select_task_code

        base_task = {
            "id": "custom_demo",
            "source": "custom",
            "initial_code": "def f(x):\n    pass\n",
            "solution": "```python\ndef f(x):\n    return x + 1\n```",
        }
        # 1. Untested (in_progress) draft -> falls back to reference solution
        code, label = select_task_code(
            {**base_task, "progress": {"status": "in_progress", "code": "def f(x):\n    return x - 999\n"}},
            "passed_draft_or_solution",
        )
        self.assertEqual(label, "reference")
        self.assertIn("return x + 1", code)

        # 2. Failed draft -> falls back to reference solution
        code_fail, label_fail = select_task_code(
            {**base_task, "progress": {"status": "failed", "code": "def f(x):\n    return 0\n"}},
            "passed_draft_or_solution",
        )
        self.assertEqual(label_fail, "reference")
        self.assertIn("return x + 1", code_fail)

        # 3. Passed (solved) meaningful draft -> uses user's draft
        code_ok, label_ok = select_task_code(
            {**base_task, "progress": {"status": "solved", "code": "def f(x):\n    return x + 1  # mine\n"}},
            "passed_draft_or_solution",
        )
        self.assertEqual(label_ok, "draft")
        self.assertIn("# mine", code_ok)

    def test_intuition_schema_import_roundtrip_and_prompt_sync(self):
        from api.problem_content import (
            ProblemIntuition,
            append_intuition,
            build_canonical_example_problem,
            extract_intuition,
            strip_intuition,
        )
        from api.project_export import ProjectExportRequest, build_content_project_prompt_bundle

        # 1. Embedded comment round-trips KaTeX math and `--` safely without corrupting solution body
        intuition_model = ProblemIntuition.model_validate({
            "analogy": "方差公式 $\\frac{1}{d}\\sum (x_i - \\mu)^2$ 需在 fp32 归约 -- 避免溢出。",
            "analogy_en": "Compute variance $\\frac{1}{d}\\sum (x_i - \\mu)^2$ in fp32 -- avoid overflow.",
            "takeaway": "先升 `fp32` 再降回原精度。",
            "checkpoints": [
                {
                    "title": f"核心检查点 {i}",
                    "before_lines": ["def f(x):"],
                    "after_lines": [],
                    "indent": "    ",
                    "prefix": "return ",
                    "answer": f"x + {i}",
                    "explanation": f"保持第 {i} 步数值稳定。",
                    "distractors": [{"code": f"x - {i}", "reason": "符号错误。"}],
                }
                for i in range(1, 5)
            ],
        })
        embedded = append_intuition("### 完整代码\n```python\ndef f(x):\n    return x + 1\n```", intuition_model)
        self.assertNotIn("-- 避免", embedded)  # HTML comment-safe escaping
        recovered = extract_intuition(embedded)
        self.assertIsNotNone(recovered)
        self.assertEqual(len(recovered["checkpoints"]), 4)
        self.assertIn("-- 避免溢出", recovered["analogy"])
        self.assertNotIn("torchcode:intuition", strip_intuition(embedded))

        # 2. Import via /api/problem-import & export back cleanly preserves AI-authored intuition
        canonical = build_canonical_example_problem("intuition-demo")
        self.assertIn("intuition", canonical)
        self.assertEqual(len(canonical["intuition"]["checkpoints"]), 2)
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                imp = client.post(
                    "/api/problem-import?apply=true",
                    json={"format": "torchcode-problems", "version": 1, "problems": [canonical]},
                )
                self.assertEqual(imp.status_code, 200, imp.text)
                tid = imp.json()["problems"][0]["id"]
                detail = client.get(f"/api/tasks/{tid}").json()
                self.assertIn("<!-- torchcode:intuition", detail["solution"])
                exported = client.post("/api/library/export-pack", json={"task_ids": [tid]})
                self.assertEqual(exported.status_code, 200, exported.text)
                exp_prob = exported.json()["problems"][0]
                self.assertEqual(len(exp_prob["intuition"]["checkpoints"]), 2)
                self.assertNotIn("torchcode:intuition", exp_prob["solution"])

        # 3. Both format.md and Web AI project prompt bundles document Easy Learning (`intuition`)
        format_md = (Path(__file__).resolve().parents[2] / "web/public/problem-import/format.md").read_text(encoding="utf-8")
        self.assertIn("## 4. Easy Learning (`intuition`)", format_md)
        self.assertIn('"intuition"', format_md)
        bundle = build_content_project_prompt_bundle(
            ProjectExportRequest(mode="from_content", project_name="Easy Learn Sync"),
            source_text="Explain RMSNorm and autocast.",
        )
        self.assertIn("Easy Learning", bundle["bundle_markdown"])
        self.assertIn('"intuition"', bundle["bundle_markdown"])

    def test_intuition_allows_agent_decided_checkpoint_count_and_connected_chain_guidance(self):
        from api.problem_content import PROBLEM_AUTHORING_SPEC, ProblemIntuition

        # Agent can freely decide checkpoint count beyond the old 8-item cap (e.g. 10 connected steps)
        many = ProblemIntuition.model_validate({
            "analogy": "把长流水线拆成连续 10 步因果链。",
            "takeaway": "按执行顺序串起整条推导链。",
            "checkpoints": [
                {
                    "title": f"步骤 {i}",
                    "before_lines": [f"x_{i - 1} = step_{i - 1}(x)"],
                    "after_lines": [],
                    "indent": "    ",
                    "prefix": f"x_{i} = ",
                    "answer": f"transform_{i}(x_{i - 1})",
                    "explanation": f"衔接第 {i - 1} 步与第 {i + 1} 步。",
                    "distractors": [{"code": f"wrong_{i}(x_{i - 1})", "reason": "破坏下游形状。"}],
                }
                for i in range(1, 11)
            ],
        })
        self.assertEqual(len(many.checkpoints), 10)

        format_md = (Path(__file__).resolve().parents[2] / "web/public/problem-import/format.md").read_text(encoding="utf-8")
        for source in (PROBLEM_AUTHORING_SPEC, format_md):
            for phrase in ("number of checkpoints freely", "no fixed minimum or maximum", "one connected reasoning chain"):
                self.assertIn(phrase, source)

        # Unified format.md: both creation + patch modes, canonical categories, zero local CLI clutter
        self.assertIn("torchcode-problems", format_md)
        self.assertIn("torchcode-problem-patch", format_md)
        self.assertIn("推理、解码与量化/KV Cache", format_md)
        self.assertNotIn("注意力与模型结构/KV Cache", format_md)
        self.assertNotIn("推理与量化部署/量化", format_md)
        self.assertNotIn("## 导入命令", format_md)
        self.assertNotIn("import_problems.py", format_md)

        example_json = json.loads(
            (Path(__file__).resolve().parents[2] / "web/public/problem-import/example.json").read_text(encoding="utf-8")
        )
        self.assertEqual(example_json["format"], "torchcode-problems")
        self.assertIn("### 背景与直觉", example_json["problems"][0]["solution"])
        self.assertIn("**一句话记住**", example_json["problems"][0]["solution"])

    def test_local_companion_bat_installer_uses_safe_quoting_and_health_verification(self):
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                resp = client.get("/api/local-companion/installer?os=bat")
                self.assertEqual(resp.status_code, 200)
                bat = resp.text
                # Must NOT use broken cmd.exe backslash-quote escaping
                self.assertNotIn('\\"%TC_SCRIPT%\\"', bat)
                self.assertNotIn('cmd /c "%PY_CMD%', bat)
                # Must launch verified Python directly, skip WindowsApps stub, verify /health with --noproxy, and pause on error
                self.assertIn('start "TorchCode Local Companion" /min "!PY_EXE!" -u "%TC_SCRIPT%"', bat)
                self.assertIn("WindowsApps", bat)
                self.assertIn('--noproxy "*"', bat)
                self.assertIn("http://127.0.0.1:4190/health", bat)
                self.assertIn("pause", bat)

                ps1 = client.get("/api/local-companion/installer?os=ps1").text
                self.assertIn("WindowsApps", ps1)
                self.assertIn("http://127.0.0.1:4190/health", ps1)

    def test_exported_module_raw_docstring_has_zero_syntax_warnings_and_checks_triton_headers(self):
        import warnings
        from api.project_templates import _render_check_env_py, _render_module_file

        rendered = _render_module_file(
            {
                "id": "custom_attn",
                "title": "PyTorch 注意力基准测试",
                "title_en": "PyTorch Attention Benchmarking",
                "description": r'计算 $O(B \cdot S^2)$ 复杂度与 $\frac{1}{\sqrt{d_k}}$，含 """ 引号测试。',
                "progress": {"status": "solved"},
            },
            "def attn(q, k, v):\n    return q\n",
            "draft",
        )
        self.assertTrue(rendered.startswith('r"""'))
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always", SyntaxWarning)
            compile(rendered, "m10_pytorch_attention.py", "exec")
        syntax_warns = [w for w in caught if issubclass(w.category, SyntaxWarning)]
        self.assertEqual(syntax_warns, [], f"Unexpected SyntaxWarning in exported module: {syntax_warns}")

        check_env_src = _render_check_env_py(["torch"])
        self.assertIn("Python.h", check_env_src)
        self.assertIn("python{ver}-dev", check_env_src)

    def test_modernized_project_standards_runner_pythonpath_and_wsl_fallback(self):
        from api.project_export import ProjectExportRequest, build_content_project_prompt_bundle
        from api.project_templates import _render_readme, _render_run_py, _render_run_sh

        bundle = build_content_project_prompt_bundle(
            ProjectExportRequest(mode="from_content", project_name="Modern Lab"),
            source_text="Benchmark attention with torch.compile.",
        )["bundle_markdown"]
        self.assertIn("torch.set_float32_matmul_precision('high')", bundle)
        self.assertIn("torch.cuda.OutOfMemoryError", bundle)
        self.assertIn("推理、解码与量化/KV Cache", bundle)
        self.assertNotIn("注意力与模型结构/注意力机制", bundle)

        run_py = _render_run_py("Modern Lab", ["m01_attn"])
        compile(run_py, "run.py", "exec")
        self.assertIn("_discover_pythonpath_entries", run_py)
        self.assertIn('env["PYTHONUNBUFFERED"] = "1"', run_py)
        self.assertIn('"-u", str(entry)', run_py)

        run_sh = _render_run_sh("cd ~/assignment2-systems-main && uv run", slug="modern-lab")
        self.assertIn("_run_auto_venv", run_sh)
        self.assertIn("export PYTHONUNBUFFERED=1", run_sh)

        readme = _render_readme("Modern Lab", "modern-lab", "Run benchmarks", "reuse", 2)
        self.assertIn("bash run.sh check", readme)
        self.assertIn("Local Companion", readme)

    def test_problem_import_auto_repairs_latex_escapes_and_formats_caret_diagnostics(self):
        # 1. Exact real-world Web AI failure case: unescaped \vert + colliding \text / \frac + trailing comma
        broken_latex_json = r'''{
  "format": "torchcode-problems",
  "version": 1,
  "problems": [
    {
      "key": "algo.gcd-of-strings",
      "title": "字符串的最大公因子",
      "title_en": "Greatest Common Divisor of Strings",
      "difficulty": "Easy",
      "categories": ["算法与数据结构/字符串"],
      "description": "满足 $$\text{str1} + \text{str2} = \text{str2} + \text{str1}, \quad \vert{}x\vert{} = \gcd(\vert{}\text{str1}\vert{}, \vert{}\text{str2}\vert{})$$ 与 $\frac{1}{2}$。\n\n### 函数签名\n```python\ndef gcd_of_strings(str1: str, str2: str) -> str:\n    pass\n```",
      "description_en": "Return largest $x$ with $\vert x \vert = \gcd(\vert s_1 \vert, \vert s_2 \vert)$ and $\frac{a}{b}$.",
      "examples": [{"input": "gcd_of_strings('ABCABC', 'ABC')", "output": "'ABC'", "explanation": "ok", "explanation_en": "ok"}],
      "images": [],
      "initial_code": "def gcd_of_strings(str1, str2):\n    pass\n",
      "solution": "```python\nimport math\ndef gcd_of_strings(str1, str2):\n    return '' if str1 + str2 != str2 + str1 else str1[:math.gcd(len(str1), len(str2))]\n```",
      "solution_en": "```python\nimport math\ndef gcd_of_strings(str1, str2):\n    return '' if str1 + str2 != str2 + str1 else str1[:math.gcd(len(str1), len(str2))]\n```",
      "test_cases": [{"id": "t1", "name": "basic", "code": "assert gcd_of_strings('ABCABC', 'ABC') == 'ABC'", "enabled": true}],
    }
  ]
}'''
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                resp = client.post("/api/problem-import?apply=true", content=broken_latex_json.encode("utf-8"))
                self.assertEqual(resp.status_code, 200, resp.text)
                body = resp.json()
                self.assertEqual(body["added"], 1)
                self.assertTrue(body.get("auto_repairs"), f"Expected auto_repairs report, got {body}")
                tid = body["problems"][0]["id"]
                saved = client.get(f"/api/tasks/{tid}").json()
                # Verify \text and \frac were NOT corrupted into tab (\t) or form-feed (\x0c)!
                self.assertNotIn("\t", saved["description"])
                self.assertNotIn("\x0c", saved["description"])
                self.assertIn(r"\vert", saved["description"])
                self.assertIn(r"\frac{1}{2}", saved["description"])
                self.assertIn(r"\text{str1}", saved["description"])

                # 2. Genuinely truncated JSON returns line/column + caret diagnostic
                truncated = '{"format": "torchcode-problems", "version": 1, "problems": [{"key": "cut'
                bad_resp = client.post("/api/problem-import", content=truncated.encode("utf-8"))
                self.assertEqual(bad_resp.status_code, 422)
                detail = bad_resp.json()["detail"]
                self.assertIn("第 1 行", detail)
                self.assertIn("^", detail)
                self.assertIn("截断", detail)

    def test_incremental_project_patch_protocol_preserves_modules_and_patches_scripts_surgically(self):
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                # 1. Seed existing project with 1 module, 2 scripts, and 1 external_file
                init_plan = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "CS336 A2 Systems",
                    "slug": "cs336-2",
                    "description": "End-to-end systems benchmark",
                    "modules": [{"task_id": "relu", "module": "m01_relu", "role": "Base op"}],
                    "files": [
                        {
                            "path": "experiment.py",
                            "content": (
                                "from modules.m01_relu import relu\n\n"
                                "def run_all():\n"
                                "    return {'stage1': 'ok'}\n\n"
                                "if __name__ == '__main__':\n"
                                "    print(run_all())\n"
                            ),
                        },
                        {
                            "path": "utils.py",
                            "content": "HELPER_VERSION = 1\n",
                        },
                    ],
                    "external_files": [{"src": "pyproject.toml", "dst": "pyproject.toml", "reason": "deps"}],
                }
                created = client.post("/api/projects/plan?apply=true", json={"raw_text": json.dumps(init_plan)}).json()
                project_id = created["project"]["id"]

                # 2. Iteration prompt with problem_count=0 omits huge problem example & uses compact patch schema
                prompt_resp = client.post(
                    "/api/projects/prompt-bundle",
                    json={
                        "mode": "existing_tasks",
                        "project_id": project_id,
                        "task_ids": [],
                        "module_context_mode": "structure",
                        "problem_count": 0,
                        "goal": "Add timing log to experiment.py",
                    },
                )
                self.assertEqual(prompt_resp.status_code, 200, prompt_resp.text)
                prompt_md = prompt_resp.json()["bundle_markdown"]
                self.assertIn("torchcode-project-patch/v1", prompt_md)
                self.assertIn('"file_edits":', prompt_md)
                self.assertNotIn('"schema_version": "torchcode-project-plan/v1"', prompt_md)

                # 3. Apply tiny incremental patch: add 1 new problem + surgical file_edits + 1 new helper script
                #    Notice: NO title/slug/description/old modules/utils.py/external_files repeated!
                patch_payload = {
                    "schema_version": "torchcode-project-patch/v1",
                    "problems": [
                        {
                            "key": "cs336.flash-kernel",
                            "title": "FlashAttention 分块内核",
                            "title_en": "Tiled FlashAttention Kernel",
                            "difficulty": "Hard",
                            "categories": ["注意力与模型结构/多头与高效注意力"],
                            "description": "计算 $\\frac{QK^T}{\\sqrt{d}}$ 的分块 softmax。",
                            "description_en": "Compute tiled softmax of $\\frac{QK^T}{\\sqrt{d}}$.",
                            "examples": [{"input": "flash_step(1)", "output": "1", "explanation": "ok", "explanation_en": "ok"}],
                            "images": [],
                            "initial_code": "def flash_step(x):\n    pass\n",
                            "solution": "```python\ndef flash_step(x):\n    return x\n```",
                            "solution_en": "```python\ndef flash_step(x):\n    return x\n```",
                            "test_cases": [{"id": "t1", "name": "basic", "code": "assert flash_step(1) == 1", "enabled": True}],
                        }
                    ],
                    "add_modules": [
                        {"problem_key": "cs336.flash-kernel", "module": "m02_flash_kernel", "role": "Tiled FlashAttention"}
                    ],
                    "file_edits": [
                        {
                            "path": "experiment.py",
                            "edits": [
                                {
                                    "find": "from modules.m01_relu import relu",
                                    "replace": "from modules.m01_relu import relu\nfrom modules.m02_flash_kernel import flash_step",
                                },
                                {
                                    "find": "    return {'stage1': 'ok'}",
                                    "replace": "    return {'stage1': 'ok', 'stage2': flash_step(1)}",
                                },
                            ],
                        }
                    ],
                    "files": [
                        {"path": "stages/s02_flash.py", "content": "STAGE_NAME = 'flash'\n"}
                    ],
                    "add_external_files": [
                        {"src": "cs336_systems/common.py", "dst": "cs336_systems/common.py", "reason": "shared"}
                    ],
                }
                prev = client.post(
                    "/api/projects/plan?apply=false",
                    json={"raw_text": json.dumps(patch_payload), "project_id": project_id},
                )
                self.assertEqual(prev.status_code, 200, prev.text)
                prev_body = prev.json()["preview"]
                self.assertTrue(prev_body["patch_summary"]["is_patch"])
                self.assertEqual(prev_body["patch_summary"]["preserved_modules_count"], 1)
                self.assertEqual(prev_body["patch_summary"]["added_modules_count"], 1)
                self.assertEqual(prev_body["patch_summary"]["preserved_files_count"], 1)
                self.assertEqual(prev_body["patch_summary"]["edited_files"], [{"path": "experiment.py", "edits": 2}])

                applied = client.post(
                    "/api/projects/plan?apply=true",
                    json={"raw_text": json.dumps(patch_payload), "project_id": project_id},
                )
                self.assertEqual(applied.status_code, 200, applied.text)
                saved = applied.json()["project"]
                self.assertEqual(saved["title"], "CS336 A2 Systems")
                self.assertEqual(saved["slug"], "cs336-2")
                self.assertEqual(len(saved["modules"]), 2)
                self.assertEqual(saved["modules"][0]["task_id"], "relu")
                self.assertEqual(saved["modules"][1]["module"], "m02_flash_kernel")
                files_by_path = {f["path"]: f["content"] for f in saved["files"]}
                self.assertIn("from modules.m02_flash_kernel import flash_step", files_by_path["experiment.py"])
                self.assertIn("flash_step(1)", files_by_path["experiment.py"])
                # Untouched utils.py and existing external_files preserved 100%!
                self.assertEqual(files_by_path["utils.py"], "HELPER_VERSION = 1\n")
                self.assertEqual(files_by_path["stages/s02_flash.py"], "STAGE_NAME = 'flash'\n")
                self.assertEqual(len(saved["external_files"]), 2)

                # 4. Unmatched find anchor in file_edits returns a clear 422 diagnostic
                bad_patch = {
                    "schema_version": "torchcode-project-patch/v1",
                    "file_edits": [
                        {"path": "experiment.py", "edits": [{"find": "NON_EXISTENT_ANCHOR_LINE", "replace": "pass"}]}
                    ],
                }
                bad_resp = client.post(
                    "/api/projects/plan?apply=false",
                    json={"raw_text": json.dumps(bad_patch), "project_id": project_id},
                )
                self.assertEqual(bad_resp.status_code, 422)
                self.assertIn("未找到匹配的原文片段", bad_resp.json()["detail"])

    def test_project_plan_stores_english_metadata_for_english_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            app = create_app(Path(directory) / "library.db")
            with TestClient(app) as client:
                payload = {
                    "schema_version": "torchcode-project-plan/v1",
                    "title": "中文项目",
                    "title_en": "Chinese Project",
                    "slug": "chinese-project",
                    "description": "中文简介",
                    "description_en": "English description",
                    "modules": [{"task_id": "relu", "module": "m01_relu", "role": "实现 ReLU", "role_en": "Implement ReLU"}],
                    "files": [{"path": "experiment.py", "content": "print('ok')\n"}],
                }
                applied = client.post("/api/projects/plan?apply=true", json={"raw_text": json.dumps(payload, ensure_ascii=False)})
                self.assertEqual(applied.status_code, 200, applied.text)
                saved = applied.json()["project"]
                self.assertEqual(saved["title_en"], "Chinese Project")
                self.assertEqual(saved["description_en"], "English description")
                self.assertEqual(saved["modules"][0]["role_en"], "Implement ReLU")
                listed = client.get("/api/projects").json()["projects"][0]
                self.assertEqual(listed["title_en"], "Chinese Project")
                self.assertEqual(listed["modules"][0]["role_en"], "Implement ReLU")
                bundle = client.post("/api/projects/prompt-bundle", json={"task_ids": ["relu"], "project_name": "中文项目"})
                self.assertEqual(bundle.status_code, 200, bundle.text)
                markdown = bundle.json()["bundle_markdown"]
                self.assertIn('"title_en"', markdown)
                self.assertIn('"role_en"', markdown)
                self.assertIn("Bilingual project metadata", markdown)


if __name__ == "__main__":
    unittest.main()
