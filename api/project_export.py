"""Assemble selected TorchCode problems into a runnable local project ZIP bundle."""

from __future__ import annotations

import ast
import io
import json
from pathlib import Path
import re
from typing import Any, Callable, Literal
import zipfile

from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
SOLUTIONS_DIR = ROOT / "solutions"
MAX_PROJECT_TASKS = 40
FENCED_PYTHON_RE = re.compile(r"```python\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)
STDLIB_HINT = {
    "abc", "argparse", "collections", "contextlib", "copy", "dataclasses", "datetime",
    "functools", "hashlib", "heapq", "inspect", "io", "itertools", "json", "math",
    "os", "pathlib", "random", "re", "shutil", "sqlite3", "statistics", "string",
    "subprocess", "sys", "tempfile", "time", "typing", "unittest", "urllib", "uuid", "zipfile",
}


class ProjectExportRequest(BaseModel):
    project_name: str = Field(default="", max_length=120)
    study_plan_id: str | None = None
    task_ids: list[str] | None = None
    goal: str = Field(default="", max_length=1000)
    code_source: Literal["draft_or_solution", "solution", "draft_only"] = "draft_or_solution"
    env_mode: Literal["reuse", "venv"] = "reuse"


def slugify_name(text: str, fallback: str = "torchcode-project") -> str:
    ascii_part = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    if ascii_part:
        return ascii_part[:48].strip("-") or fallback
    return fallback


def module_slug(task: dict[str, Any], index: int) -> str:
    raw = str(task.get("title_en") or task.get("id") or f"module_{index}")
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", raw.strip().lower()).strip("_")
    cleaned = cleaned[:36].strip("_") or f"task_{index}"
    return f"{index:02d}_{cleaned}"


def extract_solution_python(solution: str) -> str:
    text = (solution or "").strip()
    if not text:
        return ""
    blocks = FENCED_PYTHON_RE.findall(text)
    if blocks:
        return "\n\n".join(block.strip() for block in blocks if block.strip())
    return text


def load_builtin_solution_python(task_id: str) -> str:
    if not SOLUTIONS_DIR.is_dir():
        return ""
    suffix = f"_{task_id}_solution.ipynb"
    for notebook_path in sorted(SOLUTIONS_DIR.glob("*.ipynb")):
        if not notebook_path.name.endswith(suffix):
            continue
        try:
            nb = json.loads(notebook_path.read_text(encoding="utf-8"))
        except Exception:
            return ""
        code_cells = [
            "".join(cell.get("source", [])).strip()
            for cell in nb.get("cells", [])
            if cell.get("cell_type") == "code"
        ]
        # Keep definition cells (skip bare test/assert-only cells when multiple cells exist).
        defs = [c for c in code_cells if c and ("def " in c or "class " in c)]
        return "\n\n".join(defs or [c for c in code_cells if c])
    return ""


def select_task_code(task: dict[str, Any], mode: str) -> tuple[str, str]:
    progress = task.get("progress") or {}
    draft = str(progress.get("code") or "")
    starter = str(task.get("initial_code") or "")
    has_meaningful_draft = bool(draft.strip()) and draft.strip() != starter.strip()
    ref_code = extract_solution_python(str(task.get("solution") or task.get("solution_en") or ""))
    if not ref_code and task.get("source") == "builtin":
        ref_code = load_builtin_solution_python(str(task.get("id") or ""))

    if mode == "draft_only":
        return (draft if draft.strip() else starter), ("draft" if has_meaningful_draft else "starter")
    if mode == "solution":
        return (ref_code or starter), ("reference" if ref_code else "starter")
    if has_meaningful_draft:
        return draft, "draft"
    if ref_code:
        return ref_code, "reference"
    return starter, "starter"


def extract_signature_summary(description: str) -> str:
    text = (description or "").strip()
    if not text:
        return ""
    sig_match = re.search(r"###\s*Signature\s*\n```python\s*\n(.*?)```", text, re.DOTALL | re.IGNORECASE)
    if sig_match:
        return sig_match.group(1).strip()
    first_para = text.split("\n\n", 1)[0].strip()
    return first_para[:240]


def detect_top_level_imports(code: str) -> list[str]:
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                found.add(alias.name.split(".", 1)[0])
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            found.add(node.module.split(".", 1)[0])
    return sorted(found)


def _render_module_file(task: dict[str, Any], code: str, source_label: str) -> str:
    title = str(task.get("title") or task.get("id") or "")
    title_en = str(task.get("title_en") or "")
    status = str((task.get("progress") or {}).get("status") or "todo")
    sig = extract_signature_summary(str(task.get("description") or task.get("description_en") or ""))
    header = [
        f'"""TorchCode module: {title}' + (f" ({title_en})" if title_en and title_en != title else ""),
        f"task_id: {task.get('id', '')} | status: {status} | code_source: {source_label}",
    ]
    if sig:
        header.append("")
        header.append("Reference signature / summary:")
        header.append(sig)
    header.append('"""')
    return "\n".join(header) + "\n\n" + code.rstrip() + "\n"


def _render_check_env_py(third_party: list[str]) -> str:
    pkgs_literal = json.dumps(third_party, ensure_ascii=False)
    return f'''"""Zero-dependency pre-flight environment checker for TorchCode exported projects."""

from __future__ import annotations

import importlib
import platform
import sys

REQUIRED_HINT = {pkgs_literal}


def main() -> int:
    print(f"Python : {{sys.version.split()[0]}} ({{sys.executable}})")
    print(f"OS     : {{platform.platform()}}")
    missing = []
    for pkg in REQUIRED_HINT:
        try:
            mod = importlib.import_module(pkg)
            ver = getattr(mod, "__version__", "installed")
            print(f"  [OK] {{pkg}} ({{ver}})")
        except Exception:
            print(f"  [MISSING] {{pkg}}")
            missing.append(pkg)

    try:
        import torch
        cuda_ok = torch.cuda.is_available()
        mps_ok = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        device = "cuda (" + torch.cuda.get_device_name(0) + ")" if cuda_ok else ("mps" if mps_ok else "cpu")
        print(f"Device : {{device}}")
    except Exception:
        print("Device : cpu (PyTorch not detected in this interpreter)")

    if missing:
        non_torch = [p for p in missing if p != "torch"]
        if "torch" in missing:
            print("\\nTip: Activate your existing PyTorch Conda/venv environment instead of reinstalling torch.")
        if non_torch:
            print("Install lightweight missing packages: pip install " + " ".join(non_torch))
        return 1
    print("\\nEnvironment looks ready!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''


def _render_run_py(project_name: str, module_names: list[str]) -> str:
    mods_literal = json.dumps(module_names, ensure_ascii=False)
    return f'''"""Cross-platform single-command launcher for {project_name} (PowerShell & POSIX safe)."""

from __future__ import annotations

import argparse
import importlib
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

MODULES = {mods_literal}


def cmd_check() -> int:
    return subprocess.call([sys.executable, str(ROOT / "check_env.py")])


def cmd_test() -> int:
    failed = 0
    for name in MODULES:
        try:
            importlib.import_module(f"modules.{{name}}")
            print(f"[PASS] import modules.{{name}}")
        except Exception as exc:
            print(f"[FAIL] import modules.{{name}}: {{exc}}")
            failed += 1
    return 1 if failed else 0


def cmd_experiment(preset: str, device: str) -> int:
    entry = ROOT / "experiment.py"
    if not entry.is_file():
        print("No experiment.py assembled yet.")
        print("Next step: hand this folder + COMPOSE_PROMPT.md to your coding AI to generate experiment.py,")
        print("then re-run `python run.py smoke` (CPU <= 30s) or `python run.py full` (GPU/full scale).")
        return 0
    return subprocess.call([sys.executable, str(entry), "--preset", preset, "--device", device])


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="{project_name} runner")
    parser.add_argument("command", choices=["check", "test", "smoke", "full"], help="Stage to run")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    args = parser.parse_args()
    (ROOT / "outputs").mkdir(exist_ok=True)
    if args.command == "check":
        return cmd_check()
    if args.command == "test":
        return cmd_test()
    return cmd_experiment(args.command, args.device)


if __name__ == "__main__":
    raise SystemExit(main())
'''


def _render_compose_prompt(
    project_name: str,
    goal: str,
    env_mode: str,
    module_rows: list[dict[str, Any]],
) -> str:
    env_rule = (
        "Reuse the user's currently active Python/Conda PyTorch environment — NEVER reinstall or overwrite PyTorch."
        if env_mode == "reuse"
        else "Use an isolated `.venv` (`uv venv` or `python -m venv .venv`) and install only minimal required packages."
    )
    table_lines = [
        "| File | Problem | Status | Code Source | Imports |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in module_rows:
        imports_text = ", ".join(row["imports"]) if row["imports"] else "stdlib"
        table_lines.append(
            f"| `{row['file']}` | {row['title']} | `{row['status']}` | `{row['code_source']}` | `{imports_text}` |"
        )
    resolved_goal = goal.strip() or (
        f"Assemble the {len(module_rows)} modules below into a clean runnable experiment (`experiment.py`) "
        "with a fast CPU smoke test and an optional full-scale run."
    )
    return "\n".join([
        f"# Project Assembly Brief: {project_name}",
        "",
        f"> **Goal**: {resolved_goal}",
        "",
        "## 1. Included TorchCode Modules",
        "",
        *table_lines,
        "",
        "## 2. Hard Assembly Rules",
        "",
        "1. **Preserve Learner Implementations**: Import directly from `modules/*.py`. If two modules have slightly different signatures, write thin glue/adapters in `adapters.py` — **NEVER rewrite or bypass the learner's core algorithm**.",
        "2. **Two Presets in `experiment.py`** (invoked by `python run.py smoke` and `python run.py full`):",
        "   - `--preset smoke` (default): runs end-to-end on **CPU in <= 30s** with tiny dimensions/synthetic or mini data so every module executes cleanly.",
        "   - `--preset full`: auto-selects `cuda`/`mps` when available (or `--device`) and runs full experiment scale.",
        f"3. **Local Environment**: {env_rule} Keep all commands Windows PowerShell & POSIX compatible via `python run.py ...`.",
        "4. **Structured Outputs**: Write all metrics, checkpoints, and generated samples to `outputs/` (`outputs/metrics.json`, `outputs/checkpoints/`, `outputs/samples.txt`).",
        "",
        "## 3. Definition of Done",
        "",
        "- `python run.py check` passes.",
        "- `python run.py test` imports every module cleanly.",
        "- `python run.py smoke` runs end-to-end with 0 errors and writes `outputs/metrics.json`.",
        "",
    ])


def _render_readme(project_name: str, slug: str, goal: str, env_mode: str, module_count: int) -> str:
    env_block = (
        "```powershell\n"
        "# Activate your existing PyTorch Conda/venv environment first, then:\n"
        "python run.py check\n"
        "python run.py test\n"
        "```"
        if env_mode == "reuse"
        else "```powershell\n"
        "python -m venv .venv\n"
        ".\\.venv\\Scripts\\Activate.ps1\n"
        "python run.py check\n"
        "python run.py test\n"
        "```"
    )
    return "\n".join([
        f"# {project_name}",
        "",
        f"> Exported from TorchCode ({module_count} modules)." + (f" {goal.strip()}" if goal.strip() else ""),
        "",
        "## Quick Start",
        "",
        env_block,
        "",
        "## Assemble & Run Locally",
        "",
        f"1. Open `{slug}/` in your coding AI (e.g. Antigravity) and say: **\"Follow `COMPOSE_PROMPT.md` to build `experiment.py` and verify `python run.py smoke`.\"**",
        "2. Run the 30-second CPU smoke verification:",
        "   ```powershell",
        "   python run.py smoke",
        "   ```",
        "3. Run full-scale training/evaluation (auto CUDA/MPS when available):",
        "   ```powershell",
        "   python run.py full",
        "   ```",
        "",
    ])


def build_project_zip(
    request: ProjectExportRequest,
    *,
    task_reader: Callable[[str], dict[str, Any]],
    study_plan: dict[str, Any] | None = None,
) -> tuple[str, bytes]:
    raw_ids = list(request.task_ids or [])
    if not raw_ids and study_plan is not None:
        raw_ids = [item["task_id"] for item in study_plan.get("items", []) if item.get("task_id")]
    # Deduplicate while preserving order.
    seen: set[str] = set()
    ordered_ids: list[str] = []
    for task_id in raw_ids:
        if task_id not in seen:
            seen.add(task_id)
            ordered_ids.append(task_id)
    if not ordered_ids:
        raise ValueError("请至少选择一道要导出的题目。")
    if len(ordered_ids) > MAX_PROJECT_TASKS:
        raise ValueError(f"单次最多导出 {MAX_PROJECT_TASKS} 道题目。")

    project_name = (
        request.project_name.strip()
        or (study_plan.get("title") if study_plan else "")
        or "TorchCode Local Project"
    )
    slug = slugify_name(
        request.project_name.strip()
        or (study_plan.get("title_en") if study_plan else "")
        or (study_plan.get("title") if study_plan else "")
        or "torchcode-project"
    )
    goal = request.goal.strip() or (str(study_plan.get("description") or "").strip() if study_plan else "")

    module_rows: list[dict[str, Any]] = []
    module_files: list[tuple[str, str]] = []
    all_third_party: set[str] = set()

    for idx, task_id in enumerate(ordered_ids, start=1):
        task = task_reader(task_id)
        code, source_label = select_task_code(task, request.code_source)
        mod_name = module_slug(task, idx)
        rel_path = f"modules/{mod_name}.py"
        imports = detect_top_level_imports(code)
        third_party = [pkg for pkg in imports if pkg not in STDLIB_HINT and not pkg.startswith("_")]
        all_third_party.update(third_party)
        module_files.append((rel_path, _render_module_file(task, code, source_label)))
        module_rows.append(
            {
                "module": mod_name,
                "file": rel_path,
                "task_id": task_id,
                "title": str(task.get("title") or task_id),
                "title_en": str(task.get("title_en") or ""),
                "status": str((task.get("progress") or {}).get("status") or "todo"),
                "code_source": source_label,
                "imports": third_party,
            }
        )

    manifest = {
        "schema": "torchcode-project-bundle/v1",
        "project_name": project_name,
        "slug": slug,
        "study_plan_id": request.study_plan_id,
        "goal": goal,
        "code_source_mode": request.code_source,
        "env_mode": request.env_mode,
        "modules": module_rows,
    }

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        def add_text(rel: str, content: str) -> None:
            archive.writestr(f"{slug}/{rel}", content.encode("utf-8"))

        add_text("modules/__init__.py", '"""Exported TorchCode modules."""\n')
        for rel_path, content in module_files:
            add_text(rel_path, content)
        add_text("check_env.py", _render_check_env_py(sorted(all_third_party)))
        add_text("run.py", _render_run_py(project_name, [row["module"] for row in module_rows]))
        add_text("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        add_text("COMPOSE_PROMPT.md", _render_compose_prompt(project_name, goal, request.env_mode, module_rows))
        add_text("README.md", _render_readme(project_name, slug, goal, request.env_mode, len(module_rows)))
        add_text("outputs/.gitkeep", "")

    return f"{slug}.zip", buffer.getvalue()
