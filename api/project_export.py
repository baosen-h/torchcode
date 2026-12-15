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

from api.problem_content import PROBLEM_AUTHORING_SPEC_ZH, build_canonical_example_problem

ROOT = Path(__file__).resolve().parents[1]
SOLUTIONS_DIR = ROOT / "solutions"
MAX_PROJECT_TASKS = 100
MAX_PROJECT_FILES = 20
MAX_PROJECT_FILE_BYTES = 200_000
RESERVED_PROJECT_PATHS = {"run.py", "run.sh", "run.cmd", "check_env.py", "manifest.json"}
SAFE_REL_PATH_RE = re.compile(r"^[a-zA-Z0-9._/-]{1,140}$")
FENCED_PYTHON_RE = re.compile(r"```python\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)
FENCED_JSON_RE = re.compile(r"```(?:json)?\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)
STDLIB_HINT = {
    "abc", "argparse", "ast", "collections", "contextlib", "copy", "csv", "dataclasses", "datetime",
    "functools", "glob", "gzip", "hashlib", "heapq", "inspect", "io", "itertools", "json", "logging",
    "math", "os", "pathlib", "pickle", "platform", "random", "re", "shutil", "sqlite3", "statistics",
    "string", "struct", "subprocess", "sys", "tempfile", "time", "typing", "unittest", "urllib", "uuid", "zipfile",
}
PIP_PACKAGE_ALIASES = {
    "PIL": "pillow",
    "yaml": "pyyaml",
    "sklearn": "scikit-learn",
    "cv2": "opencv-python",
    "bs4": "beautifulsoup4",
    "dotenv": "python-dotenv",
}


class DataClipInput(BaseModel):
    filename: str = Field(default="", max_length=200)
    total_bytes: int = Field(default=0, ge=0)
    preview_text: str = Field(default="", max_length=4200)
    local_path: str = Field(default="", max_length=400)


class ContextFileInput(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(default="", max_length=32_000)
    total_bytes: int = Field(default=0, ge=0)


class ProjectExportRequest(BaseModel):
    mode: Literal["existing_tasks", "from_content"] = "existing_tasks"
    project_id: str | None = Field(default=None, max_length=80)
    project_name: str = Field(default="", max_length=120)
    study_plan_id: str | None = None
    task_ids: list[str] | None = None
    document_id: str | None = Field(default=None, max_length=120)
    source_content: str = Field(default="", max_length=120_000)
    problem_count: int | None = Field(default=None, ge=1, le=100)
    goal: str = Field(default="", max_length=1000)
    code_source: Literal["draft_or_solution", "solution", "draft_only"] = "draft_or_solution"
    module_context_mode: Literal["structure", "full"] = "full"
    env_mode: Literal["reuse", "venv"] = "reuse"
    data_mode: Literal["none", "synthetic", "real"] = "synthetic"
    data_dir: str = Field(default="", max_length=400)
    data_clip: DataClipInput | None = None
    data_clips: list[DataClipInput] = Field(default_factory=list, max_length=8)
    local_python: str = Field(default="", max_length=400)
    external_source_dir: str = Field(default="", max_length=400)
    context_tree: str = Field(default="", max_length=24_000)
    context_files: list[ContextFileInput] = Field(default_factory=list, max_length=16)


class ProjectPlanModule(BaseModel):
    task_id: str = Field(default="", max_length=120)
    problem_key: str = Field(default="", max_length=120)
    module: str = Field(default="", max_length=80)
    role: str = Field(default="", max_length=240)


class ProjectPlanFile(BaseModel):
    path: str = Field(min_length=1, max_length=140)
    content: str = Field(default="", max_length=MAX_PROJECT_FILE_BYTES)


class ProjectPlanInput(BaseModel):
    schema_version: str = Field(default="torchcode-project-plan/v1", max_length=60)
    project_id: str | None = Field(default=None, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    slug: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=2000)
    study_plan_id: str | None = Field(default=None, max_length=80)
    env_mode: Literal["reuse", "venv"] = "reuse"
    code_source: Literal["draft_or_solution", "solution", "draft_only"] = "draft_or_solution"
    problems: list[dict[str, Any]] = Field(default_factory=list)
    study_plan: dict[str, Any] | None = None
    modules: list[ProjectPlanModule] = Field(default_factory=list)
    files: list[ProjectPlanFile] = Field(default_factory=list)
    external_source_dir: str = Field(default="", max_length=400)
    external_files: list[str | dict[str, Any]] = Field(default_factory=list, max_length=64)
    commands: dict[str, str] = Field(default_factory=dict)


class ProjectCategoryCreate(BaseModel):
    name_zh: str = Field(min_length=1, max_length=60)
    name_en: str = Field(default="", max_length=80)
    parent_id: str | None = Field(default=None, max_length=120)


class ProjectPlanRawRequest(BaseModel):
    raw_text: str = Field(min_length=2, max_length=1_200_000)
    project_id: str | None = Field(default=None, max_length=80)
    study_plan_id: str | None = Field(default=None, max_length=80)
    category_id: str | None = Field(default=None, max_length=120)
    data_mode: Literal["none", "synthetic", "real"] | None = None
    data_dir: str | None = Field(default=None, max_length=400)
    data_clips: list[DataClipInput] | None = Field(default=None, max_length=8)
    local_python: str | None = Field(default=None, max_length=400)
    external_source_dir: str | None = Field(default=None, max_length=400)


class ProjectSettingsPatchRequest(BaseModel):
    local_python: str | None = Field(default=None, max_length=400)
    external_source_dir: str | None = Field(default=None, max_length=400)
    data_mode: Literal["none", "synthetic", "real"] | None = None
    data_dir: str | None = Field(default=None, max_length=400)
    data_clips: list[DataClipInput] | None = Field(default=None, max_length=8)
    category_id: str | None = Field(default=None, max_length=120)


class SavedProjectExportRequest(BaseModel):
    code_source: Literal["draft_or_solution", "solution", "draft_only"] | None = None
    env_mode: Literal["reuse", "venv"] | None = None
    local_python: str = Field(default="", max_length=400)
    data_path: str = Field(default="", max_length=400)


def slugify_name(text: str, fallback: str = "torchcode-project") -> str:
    ascii_part = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    if ascii_part:
        return ascii_part[:48].strip("-") or fallback
    return fallback


def module_slug(task: dict[str, Any], index: int) -> str:
    raw = str(task.get("title_en") or task.get("id") or f"module_{index}")
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", raw.strip().lower()).strip("_")
    cleaned = cleaned[:36].strip("_") or f"task_{index}"
    return f"m{index:02d}_{cleaned}"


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


def _render_requirements_txt(third_party: list[str]) -> str:
    lines = [
        "# Auto-generated external dependencies for TorchCode exported project.",
        "# Install lightweight packages without overwriting an existing GPU PyTorch:",
        "#   pip install -r requirements.txt",
        "",
    ]
    has_torch = "torch" in third_party
    if has_torch:
        lines.append("# torch is intentionally commented out so pip won't replace your CUDA/CPU build.")
        lines.append("# Install manually if missing: https://pytorch.org/get-started/locally/")
        lines.append("# torch")
    others = sorted({PIP_PACKAGE_ALIASES.get(pkg, pkg) for pkg in third_party if pkg != "torch"})
    lines.extend(others)
    if not others and not has_torch:
        lines.append("# No third-party packages required (Python standard library only).")
    return "\n".join(lines) + "\n"


def normalize_local_python(raw: str) -> str:
    """Extract a clean python executable path from either a direct path or a pasted Activate.ps1/terminal command."""
    text = (raw or "").strip().replace("\r", " ").replace("\n", " ")
    if not text:
        return ""
    # Windows venv activation script: ...\.venv\Scripts\Activate.ps1 or activate.bat
    win_act = re.search(
        r"([A-Za-z]:[\\/][^\"';)>\r\n]+?)[\\/]Scripts[\\/](?:Activate\.ps1|activate(?:\.bat)?)",
        text,
        re.IGNORECASE,
    )
    if win_act:
        root = win_act.group(1).strip().strip('"').strip("'").replace("/", "\\").rstrip("\\")
        return f"{root}\\Scripts\\python.exe"
    # POSIX venv activation script: .../bin/activate
    posix_act = re.search(r"(/[^\s\"';)>\r\n]+?)/bin/activate\b", text)
    if posix_act:
        return f"{posix_act.group(1).rstrip('/')}/bin/python"
    # Direct Windows python.exe path inside a longer pasted command
    win_py = re.search(r"([A-Za-z]:[\\/][^\"';)>\r\n]+?python(?:\d+(?:\.\d+)?)?\.exe)", text, re.IGNORECASE)
    if win_py:
        return win_py.group(1).strip().strip('"').strip("'").replace("/", "\\")
    # Direct POSIX python path
    posix_py = re.search(r"(/[^\s\"';)>\r\n]+?/python(?:\d+(?:\.\d+)?)?)\b", text)
    if posix_py:
        return posix_py.group(1).strip()
    # If the user pasted a shell command without a concrete path (e.g. conda activate foo), don't put garbage in run.cmd
    if any(ch in text for ch in (";", ">", "(", ")", "&")):
        return ""
    return text.strip('"').strip("'")


def _extract_uv_project_dir(local_python: str) -> str:
    text = (local_python or "").strip()
    if not text or "uv" not in text.lower():
        return ""
    proj_flag = re.search(r"--project\s+[\"']?([^\"'\s;&|]+)[\"']?", text)
    if proj_flag:
        return proj_flag.group(1).strip()
    cd_match = re.search(r"\bcd\s+[\"']?([^\"'\s;&|]+)[\"']?", text)
    if cd_match:
        return cd_match.group(1).strip()
    return ""


def _infer_external_source_dir(local_python: str = "", external_source_dir: str = "") -> str:
    """Resolve the local starter repo directory from explicit config or local_python hints."""
    explicit = (external_source_dir or "").strip()
    if explicit:
        return explicit
    hint = (local_python or "").strip()
    if not hint:
        return ""
    uv_dir = _extract_uv_project_dir(hint)
    if uv_dir:
        return uv_dir
    posix_venv = re.search(r"(~?\/[^\s\"';&|]+?)\/\.venv(?:\/|$)", hint)
    if posix_venv:
        return posix_venv.group(1).rstrip("/")
    win_venv = re.search(r"([A-Za-z]:[\\/][^\"';)>\r\n]+?)[\\/]\.venv(?:[\\/]|$)", hint, re.IGNORECASE)
    if win_venv:
        return win_venv.group(1).rstrip("\\/")
    return ""


def _is_wsl_or_posix_hint(local_python: str = "") -> bool:
    hint = (local_python or "").strip()
    if not hint:
        return False
    lower = hint.lower()
    return (
        lower == "auto:wsl-uv"
        or "uv " in lower
        or lower.startswith("uv")
        or "wsl" in lower
        or hint.startswith("~/")
        or hint.startswith("/")
    )


def _to_wsl_posix_path(raw_path: str) -> str:
    cleaned = (raw_path or "").strip().strip('"').strip("'")
    win_match = re.match(r"^([A-Za-z]):[\\/](.*)$", cleaned)
    if win_match:
        drive = win_match.group(1).lower()
        rest = win_match.group(2).replace("\\", "/").rstrip("/")
        return f"/mnt/{drive}/{rest}" if rest else f"/mnt/{drive}"
    return cleaned


def _to_bash_path_expr(raw_path: str) -> str:
    """Convert a POSIX, ~/, or Windows drive path into a double-quoted bash path expression."""
    cleaned = _to_wsl_posix_path(raw_path)
    escaped = cleaned.replace('"', '\\"')
    if escaped.startswith("~/"):
        return f'"$HOME/{escaped[2:]}"'
    if escaped == "~":
        return '"$HOME"'
    return f'"{escaped}"'


def _render_run_cmd(local_python: str = "") -> str:
    if _is_wsl_or_posix_hint(local_python):
        return (
            "@echo off\r\n"
            "setlocal\r\n"
            'cd /d "%~dp0"\r\n'
            "wsl.exe bash ./run.sh %*\r\n"
            "exit /b %ERRORLEVEL%\r\n"
        )
    cleaned = normalize_local_python(local_python)
    py_expr = f'"{cleaned}"' if cleaned else "python"
    return (
        "@echo off\r\n"
        "setlocal\r\n"
        'cd /d "%~dp0"\r\n'
        f'{py_expr} "%~dp0run.py" %*\r\n'
        "exit /b %ERRORLEVEL%\r\n"
    )


def _render_run_sh(local_python: str = "", external_source_dir: str = "", slug: str = "torchcode-project") -> str:
    hint = (local_python or "").strip()
    lower_hint = hint.lower()
    safe_slug = slugify_name(slug or "torchcode-project")
    # Strict separation: UV_PROJECT_DIR comes ONLY from local_python (never from external_source_dir!)
    uv_dir = _extract_uv_project_dir(hint)
    ext_dir = (external_source_dir or "").strip()
    posix_py = ""
    if hint.startswith("~/") or hint.startswith("/"):
        posix_py = hint.split()[0]
    lines = [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "# Ensure user tool bins (uv, cargo, conda) are on PATH even in non-login shells (e.g. `bash run.sh` from PowerShell)",
        'export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.rye/shims:$HOME/miniconda3/bin:$HOME/anaconda3/bin:/usr/local/bin:$PATH"',
        'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'cd "$SCRIPT_DIR"',
        f'FAST_VENV="$HOME/.local/share/torchcode-venvs/{safe_slug}"',
        "",
        "# Fast path: sync-external only copies files using stdlib python3 (never triggers uv / .venv rebuilds)",
        'if [ "${1:-}" = "sync-external" ]; then',
        '  exec python3 "$SCRIPT_DIR/run.py" "$@"',
        "fi",
        "",
    ]
    if lower_hint == "auto:wsl-uv":
        lines.extend([
            "# Auto-isolated WSL2 env on fast native Linux disk (never creates .venv on /mnt/ Windows drives)",
            'python3 "$SCRIPT_DIR/run.py" sync-external --quiet || true',
            'export UV_PROJECT_ENVIRONMENT="$FAST_VENV"',
            'if [ -x "$FAST_VENV/bin/python" ] && [ "${TORCHCODE_FORCE_SYNC:-0}" != "1" ]; then',
            '  exec "$FAST_VENV/bin/python" "$SCRIPT_DIR/run.py" "$@"',
            "fi",
            'if command -v uv >/dev/null 2>&1; then',
            '  if [ -f "$SCRIPT_DIR/pyproject.toml" ]; then',
            '    exec uv run --project "$SCRIPT_DIR" python "$SCRIPT_DIR/run.py" "$@"',
        ])
        if ext_dir:
            lines.extend([
                f"  elif [ -f {_to_bash_path_expr(ext_dir)}/pyproject.toml ]; then",
                f'    exec uv run --project {_to_bash_path_expr(ext_dir)} python "$SCRIPT_DIR/run.py" "$@"',
            ])
        lines.extend([
            "  else",
            '    uv venv "$FAST_VENV"',
            '    if [ -f "$SCRIPT_DIR/requirements.txt" ]; then uv pip install --python "$FAST_VENV/bin/python" -r "$SCRIPT_DIR/requirements.txt" || true; fi',
            '    exec "$FAST_VENV/bin/python" "$SCRIPT_DIR/run.py" "$@"',
            "  fi",
            "else",
            '  echo "[ERROR] uv not found in WSL2 PATH. Install uv or select an existing WSL2 env in TorchCode." >&2',
            "  exit 127",
            "fi",
        ])
    elif "uv" in lower_hint:
        if uv_dir:
            lines.append(f"UV_PROJECT_DIR={_to_bash_path_expr(uv_dir)}")
            lines.extend([
                "# Fast path: reuse existing native Linux .venv directly without triggering uv sync/reinstall",
                'case "$UV_PROJECT_DIR" in',
                "  /mnt/*)",
                '    export UV_PROJECT_ENVIRONMENT="$FAST_VENV"',
                '    if [ -x "$FAST_VENV/bin/python" ] && [ "${TORCHCODE_FORCE_SYNC:-0}" != "1" ]; then',
                '      exec "$FAST_VENV/bin/python" "$SCRIPT_DIR/run.py" "$@"',
                "    fi",
                "    ;;",
                "  *)",
                '    if [ -x "$UV_PROJECT_DIR/.venv/bin/python" ] && [ "${TORCHCODE_FORCE_SYNC:-0}" != "1" ]; then',
                '      exec "$UV_PROJECT_DIR/.venv/bin/python" "$SCRIPT_DIR/run.py" "$@"',
                "    fi",
                "    ;;",
                "esac",
                'if command -v uv >/dev/null 2>&1; then',
                '  exec uv run --project "$UV_PROJECT_DIR" python "$SCRIPT_DIR/run.py" "$@"',
                "else",
                '  echo "[ERROR] Neither $UV_PROJECT_DIR/.venv/bin/python nor uv was found in WSL2 PATH." >&2',
                '  echo "Configure your WSL2 env in TorchCode -> Projects -> Local Environments." >&2',
                "  exit 127",
                "fi",
            ])
        else:
            lines.extend([
                'case "$SCRIPT_DIR" in /mnt/*) export UV_PROJECT_ENVIRONMENT="$FAST_VENV" ;; esac',
                'if [ -x "$FAST_VENV/bin/python" ] && [ "${TORCHCODE_FORCE_SYNC:-0}" != "1" ]; then',
                '  exec "$FAST_VENV/bin/python" "$SCRIPT_DIR/run.py" "$@"',
                'elif command -v uv >/dev/null 2>&1; then',
                '  exec uv run python "$SCRIPT_DIR/run.py" "$@"',
                'elif [ -x "$SCRIPT_DIR/.venv/bin/python" ]; then',
                '  exec "$SCRIPT_DIR/.venv/bin/python" "$SCRIPT_DIR/run.py" "$@"',
                "else",
                '  exec python3 "$SCRIPT_DIR/run.py" "$@"',
                "fi",
            ])
    elif posix_py:
        lines.append(f"PY_BIN={_to_bash_path_expr(posix_py)}")
        lines.append('exec "$PY_BIN" "$SCRIPT_DIR/run.py" "$@"')
    else:
        lines.extend([
            'case "$SCRIPT_DIR" in /mnt/*) export UV_PROJECT_ENVIRONMENT="$FAST_VENV" ;; esac',
            'if [ -x "$FAST_VENV/bin/python" ]; then',
            '  exec "$FAST_VENV/bin/python" "$SCRIPT_DIR/run.py" "$@"',
            'elif [ -x "$SCRIPT_DIR/.venv/bin/python" ]; then',
            '  exec "$SCRIPT_DIR/.venv/bin/python" "$SCRIPT_DIR/run.py" "$@"',
            'elif command -v uv >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/pyproject.toml" ]; then',
            '  exec uv run python "$SCRIPT_DIR/run.py" "$@"',
            "else",
            '  exec python3 "$SCRIPT_DIR/run.py" "$@"',
            "fi",
        ])
    return "\n".join(lines) + "\n"


def _render_check_env_py(third_party: list[str]) -> str:
    pkgs_literal = json.dumps(third_party, ensure_ascii=False)
    alias_literal = json.dumps(PIP_PACKAGE_ALIASES, ensure_ascii=False)
    return f'''"""Zero-dependency pre-flight environment checker for TorchCode exported projects."""

from __future__ import annotations

import importlib
import os
from pathlib import Path
import platform
import sys

ROOT = Path(__file__).resolve().parent
REQUIRED_HINT = {pkgs_literal}
PIP_ALIASES = {alias_literal}


def main() -> int:
    env_label = os.environ.get("VIRTUAL_ENV") or os.environ.get("CONDA_DEFAULT_ENV") or "system/default"
    print(f"Python : {{sys.version.split()[0]}} ({{sys.executable}})")
    print(f"Env    : {{env_label}}")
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

    data_dir = ROOT / "data"
    data_files = [p.name for p in sorted(data_dir.iterdir()) if p.is_file() and not p.name.startswith(".")] if data_dir.is_dir() else []
    print(f"Data   : {{', '.join(data_files) if data_files else '(none in data/ — pass --data <path> or use smoke mode)'}}")

    if missing:
        non_torch = [PIP_ALIASES.get(p, p) for p in missing if p != "torch"]
        if "torch" in missing:
            print("\\nTip: Run via your existing PyTorch interpreter (or `.\\\\run check`) instead of reinstalling torch.")
        if non_torch:
            print("Install missing packages: pip install " + " ".join(non_torch))
        return 1
    print("\\nEnvironment looks ready!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''


def _render_run_py(
    project_name: str,
    module_names: list[str],
    default_data_path: str = "",
    external_source_dir: str = "",
    external_files: list[dict[str, str]] | None = None,
) -> str:
    mods_literal = json.dumps(module_names, ensure_ascii=False)
    data_literal = json.dumps((default_data_path or "").strip(), ensure_ascii=False)
    ext_dir_literal = json.dumps((external_source_dir or "").strip(), ensure_ascii=False)
    ext_files_literal = json.dumps(external_files or [], ensure_ascii=False)
    return f'''"""Cross-platform single-command launcher for {project_name} (PowerShell & WSL2/POSIX safe)."""

from __future__ import annotations

import argparse
import importlib
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
OUTPUT_DIR = ROOT / "outputs"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

MODULES = {mods_literal}
DEFAULT_DATA = {data_literal}
EXTERNAL_SOURCE_DIR = {ext_dir_literal}
EXTERNAL_FILES = {ext_files_literal}


def _child_env() -> dict[str, str]:
    env = dict(os.environ)
    env["TORCHCODE_PROJECT_ROOT"] = str(ROOT)
    env["TORCHCODE_OUTPUT_DIR"] = str(OUTPUT_DIR)
    return env


def _resolve_source_dir(raw: str) -> Path:
    text = (raw or "").strip().strip('"').strip("'")
    if os.name == "posix" and len(text) >= 3 and text[1] == ":" and text[2] in ("\\\\", "/"):
        drive = text[0].lower()
        rest = text[3:].replace("\\\\", "/")
        wsl_path = Path(f"/mnt/{{drive}}/{{rest}}")
        if wsl_path.exists():
            return wsl_path
    return Path(text).expanduser()


def sync_external_files(source_dir_override: str = "", force: bool = False, quiet_if_present: bool = False) -> int:
    if not EXTERNAL_FILES:
        if not quiet_if_present:
            print("No external files declared for this project.")
        return 0
    missing = [item for item in EXTERNAL_FILES if force or not (ROOT / item["dst"]).exists()]
    if not missing:
        if not quiet_if_present:
            print(f"[OK] All {{len(EXTERNAL_FILES)}} external files already exist inside {{ROOT}}.")
        return 0

    raw_src = (source_dir_override or os.environ.get("TORCHCODE_EXTERNAL_DIR", "") or EXTERNAL_SOURCE_DIR).strip()
    if not raw_src:
        print("[WARN] Missing external files inside project, and no external source directory is configured:")
        for item in missing:
            print(f"  - {{item['src']}} -> {{item['dst']}}")
        print('Run: bash run.sh sync-external --from "~/your-starter-repo"')
        return 1 if not quiet_if_present else 0

    src_root = _resolve_source_dir(raw_src)
    if not src_root.exists():
        print(f"[WARN] External source directory not found: {{src_root}}")
        print('Pass the correct local path with: bash run.sh sync-external --from "~/your-starter-repo"')
        return 1 if not quiet_if_present else 0

    copied = 0
    errors = 0
    for item in missing:
        src_path = src_root / item["src"]
        dst_path = ROOT / item["dst"]
        if not src_path.exists():
            print(f"[MISSING] {{src_path}} (needed at {{item['dst']}})")
            errors += 1
            continue
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        if src_path.is_dir():
            shutil.copytree(src_path, dst_path, dirs_exist_ok=True)
        else:
            shutil.copy2(src_path, dst_path)
        print(f"[COPY] {{src_path}} -> {{dst_path.relative_to(ROOT)}}")
        copied += 1

    print(f"Synced {{copied}} external item(s) into {{ROOT}}.")
    return 1 if errors else 0


def cmd_check() -> int:
    return subprocess.call([sys.executable, str(ROOT / "check_env.py")], cwd=str(ROOT), env=_child_env())


def cmd_test(from_dir: str) -> int:
    sync_external_files(from_dir, quiet_if_present=True)
    failed = 0
    for name in MODULES:
        try:
            importlib.import_module(f"modules.{{name}}")
            print(f"[PASS] import modules.{{name}}")
        except Exception as exc:
            print(f"[FAIL] import modules.{{name}}: {{exc}}")
            failed += 1
    return 1 if failed else 0


def cmd_experiment(preset: str, device: str, data_path: str, from_dir: str) -> int:
    sync_external_files(from_dir, quiet_if_present=True)
    entry = ROOT / "experiment.py"
    if not entry.is_file():
        print("No experiment.py assembled yet.")
        print("Next step: hand this folder + COMPOSE_PROMPT.md to your AI to generate experiment.py.")
        return 0
    cmd = [sys.executable, str(entry), "--preset", preset, "--device", device]
    resolved_data = (data_path or DEFAULT_DATA).strip()
    if not resolved_data:
        local_data_dir = ROOT / "data"
        if local_data_dir.is_dir() and any(p.is_file() and not p.name.startswith(".") for p in local_data_dir.iterdir()):
            resolved_data = str(local_data_dir)
    if resolved_data:
        cmd.extend(["--data", resolved_data])
    return subprocess.call(cmd, cwd=str(ROOT), env=_child_env())


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="{project_name} runner")
    parser.add_argument("command", choices=["check", "test", "smoke", "full", "sync-external"], help="Stage to run")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--data", default="", help="Optional local dataset file or directory path")
    parser.add_argument("--from", dest="from_dir", default="", help="External starter repo directory for copying needed files")
    parser.add_argument("--force", action="store_true", help="Overwrite existing copied external files during sync-external")
    parser.add_argument("--quiet", action="store_true", help="Silence output when all external files are already present")
    args = parser.parse_args()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (ROOT / "data").mkdir(parents=True, exist_ok=True)
    if args.command == "sync-external":
        return sync_external_files(args.from_dir, force=args.force, quiet_if_present=args.quiet)
    if args.command == "check":
        return cmd_check()
    if args.command == "test":
        return cmd_test(args.from_dir)
    return cmd_experiment(args.command, args.device, args.data, args.from_dir)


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
        default_data_hint = (
            request.data_dir.strip()
            or (request.data_clips[0].local_path.strip() if request.data_clips else "")
            or (request.data_clip.local_path.strip() if request.data_clip else "")
        )
        inferred_ext = _infer_external_source_dir(request.local_python, request.external_source_dir)
        add_text("requirements.txt", _render_requirements_txt(sorted(all_third_party)))
        add_text("run.py", _render_run_py(project_name, [row["module"] for row in module_rows], default_data_hint, inferred_ext))
        add_text("run.cmd", _render_run_cmd(request.local_python))
        sh_info = zipfile.ZipInfo(f"{slug}/run.sh")
        sh_info.external_attr = 0o100755 << 16
        archive.writestr(sh_info, _render_run_sh(request.local_python, inferred_ext, slug=slug).encode("utf-8"))
        add_text("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        add_text("COMPOSE_PROMPT.md", _render_compose_prompt(project_name, goal, request.env_mode, module_rows))
        add_text("README.md", _render_readme(project_name, slug, goal, request.env_mode, len(module_rows)))
        add_text("data/.gitkeep", "")
        add_text("outputs/.gitkeep", "")

    return f"{slug}.zip", buffer.getvalue()


def extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("请粘贴 Web AI 返回的 JSON 内容。")
    candidates = [text]
    for match in FENCED_JSON_RE.findall(text):
        cleaned = match.strip()
        if cleaned:
            candidates.insert(0, cleaned)
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(text[first_brace : last_brace + 1])
    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    raise ValueError("无法解析 JSON，请确认粘贴的是完整的 torchcode-project-plan/v1 JSON 对象。")


def _normalize_external_files(raw_items: list[str | dict[str, Any]]) -> list[dict[str, str]]:
    normalized: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in (raw_items or [])[:64]:
        if isinstance(item, str):
            src_raw, dst_raw, reason = item, item, ""
        elif isinstance(item, dict):
            src_raw = str(item.get("src") or item.get("path") or "").strip()
            dst_raw = str(item.get("dst") or src_raw).strip()
            reason = str(item.get("reason") or "").strip()[:240]
        else:
            continue
        src = src_raw.replace("\\", "/").strip("/")
        dst = dst_raw.replace("\\", "/").strip("/")
        if not src or not dst:
            continue
        if ".." in src.split("/") or ".." in dst.split("/") or ":" in src or ":" in dst:
            continue
        if not SAFE_REL_PATH_RE.fullmatch(src) or not SAFE_REL_PATH_RE.fullmatch(dst):
            continue
        if dst in RESERVED_PROJECT_PATHS or dst.startswith("modules/") or dst.startswith("outputs/"):
            continue
        if dst in seen:
            continue
        seen.add(dst)
        normalized.append({"src": src, "dst": dst, "reason": reason})
    return normalized


def _validate_project_file_path(raw_path: str) -> str:
    cleaned = (raw_path or "").strip().replace("\\", "/").lstrip("/")
    if not cleaned or cleaned.endswith("/") or ".." in cleaned.split("/") or not SAFE_REL_PATH_RE.fullmatch(cleaned):
        raise ValueError(f"非法项目文件路径：{raw_path}")
    if cleaned in RESERVED_PROJECT_PATHS or cleaned.startswith("modules/") or cleaned.startswith("outputs/"):
        raise ValueError(f"路径 {cleaned} 为系统保留路径；请把组装代码写入 experiment.py、adapters.py 或子目录中。")
    return cleaned


def _clean_module_stem(raw: str, fallback: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", (raw or "").strip().removesuffix(".py")).strip("_")
    if not cleaned:
        return fallback
    if cleaned[0].isdigit():
        cleaned = f"m{cleaned}"
    return cleaned[:48]


def extract_module_interface(code: str, fallback_description: str = "") -> str:
    """Extract a compact public API skeleton (constants, functions, classes + methods) via AST."""
    src = (code or "").strip()
    if src:
        try:
            tree = ast.parse(src)
            lines: list[str] = []
            for node in tree.body:
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    if node.name.startswith("_"):
                        continue
                    prefix = "async def" if isinstance(node, ast.AsyncFunctionDef) else "def"
                    args_str = ast.unparse(node.args)
                    ret_str = f" -> {ast.unparse(node.returns)}" if node.returns is not None else ""
                    lines.append(f"{prefix} {node.name}({args_str}){ret_str}: ...")
                elif isinstance(node, ast.ClassDef):
                    if node.name.startswith("_"):
                        continue
                    bases = ", ".join(ast.unparse(b) for b in node.bases)
                    header = f"class {node.name}({bases}):" if bases else f"class {node.name}:"
                    lines.append(header)
                    methods = [
                        m for m in node.body
                        if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
                        and (not m.name.startswith("_") or m.name in ("__init__", "__call__"))
                    ]
                    if not methods:
                        lines.append("    ...")
                    for m in methods[:10]:
                        prefix = "async def" if isinstance(m, ast.AsyncFunctionDef) else "def"
                        args_str = ast.unparse(m.args)
                        ret_str = f" -> {ast.unparse(m.returns)}" if m.returns is not None else ""
                        lines.append(f"    {prefix} {m.name}({args_str}){ret_str}: ...")
                elif isinstance(node, ast.Assign):
                    for target in node.targets:
                        if isinstance(target, ast.Name) and target.id.isupper() and not target.id.startswith("_"):
                            lines.append(f"{target.id} = ...")
                elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                    if node.target.id.isupper() and not node.target.id.startswith("_"):
                        ann = ast.unparse(node.annotation)
                        lines.append(f"{node.target.id}: {ann} = ...")
            if lines:
                return "\n".join(lines[:40])
        except SyntaxError:
            pass
    fallback = extract_signature_summary(fallback_description)
    return fallback or "# (interface unavailable)"


def _render_existing_project_context(
    existing_project: dict[str, Any] | None,
    *,
    task_reader: Callable[[str], dict[str, Any]] | None = None,
    code_source: str = "draft_or_solution",
    include_module_interfaces: bool = True,
) -> list[str]:
    if not existing_project:
        return []
    slug = str(existing_project.get("slug") or "torchcode-project")
    existing_modules = existing_project.get("modules") or []
    existing_ext = existing_project.get("external_files") or []
    existing_files = existing_project.get("files") or []

    tree_lines = [f"{slug}/", "├── modules/"]
    for idx, mod in enumerate(existing_modules, start=1):
        mname = str(mod.get("module") or f"m{idx:02d}")
        tid = str(mod.get("task_id") or "")
        branch = "└──" if idx == len(existing_modules) else "├──"
        tree_lines.append(f"│   {branch} {mname}.py   # task_id={tid}")
    for fitem in existing_files:
        fpath = str(fitem.get("path") or "").strip()
        if fpath:
            tree_lines.append(f"├── {fpath}")
    tree_lines.append("├── run.py / run.sh / run.cmd / check_env.py")
    tree_lines.append("├── outputs/   # 所有实验输出必须写入此处")
    if existing_ext:
        ext_names = [str(ef.get("dst") or ef.get("src") or "") for ef in existing_ext[:8] if isinstance(ef, dict)]
        suffix = f" (+{len(existing_ext) - 8} more)" if len(existing_ext) > 8 else ""
        tree_lines.append(f"└── (auto-copied external_files): {', '.join(ext_names)}{suffix}")
    else:
        tree_lines.append("└── data/")

    lines: list[str] = [
        "## 当前已有项目结构与接口上下文（轻量结构摘要，未贴全量题目实现；请增量迭代、勿丢失已有模块）",
        f"- **已有项目 ID**：`{existing_project.get('id', '')}`（名称：`{existing_project.get('title', '')}`，目录：`{slug}/`）",
        "",
        "### 当前项目目录结构",
        "```text",
        *tree_lines,
        "```",
    ]
    if existing_modules:
        lines.append("")
        lines.append("### 已有模块清单与对外可导入签名（除非用户明确要求删除，必须在返回 JSON 的 `modules` 中原样保留）")
        for idx, mod in enumerate(existing_modules, start=1):
            tid = str(mod.get("task_id") or "")
            mname = str(mod.get("module") or f"m{idx:02d}")
            role = str(mod.get("role") or mod.get("title") or tid)
            lines.append(f"- **`modules/{mname}.py`** (`task_id`: `{tid}`) — {role}")
            if include_module_interfaces and task_reader is not None and tid:
                try:
                    task = task_reader(tid)
                    code, _ = select_task_code(task, code_source)
                    iface = extract_module_interface(code, str(task.get("description") or task.get("description_en") or ""))
                    if iface:
                        lines.extend(["  ```python", *[f"  {ln}" for ln in iface.splitlines()], "  ```"])
                except Exception:
                    pass
    if existing_ext:
        ext_preview = ", ".join(f"`{ef.get('dst') or ef.get('src')}`" for ef in existing_ext[:16] if isinstance(ef, dict))
        if ext_preview:
            lines.append(f"- **已有 `external_files`（若仍需使用请保留）**：{ext_preview}")
    if existing_files:
        lines.append("")
        lines.append("### 当前项目已有脚本（请在其基础上增量修改，不要丢弃已跑通的逻辑）")
        budget = 24_000
        used = 0
        for fitem in existing_files[:6]:
            fpath = str(fitem.get("path") or "").strip()
            fcontent = str(fitem.get("content") or "").strip()
            if not fpath or not fcontent:
                continue
            rem = budget - used
            if rem <= 200:
                break
            if len(fcontent) > rem:
                fcontent = fcontent[:rem] + "\n# ... [truncated]"
            used += len(fcontent)
            lang = "python" if fpath.endswith(".py") else "text"
            lines.extend([
                f"#### `{fpath}`",
                f"```{lang}",
                fcontent,
                "```",
                "",
            ])
    lines.append("")
    return lines


def build_web_ai_prompt_bundle(
    request: ProjectExportRequest,
    *,
    task_reader: Callable[[str], dict[str, Any]],
    study_plan: dict[str, Any] | None = None,
    existing_project: dict[str, Any] | None = None,
    category_hints: list[str] | None = None,
) -> dict[str, Any]:
    explicit_ids = list(request.task_ids or [])
    existing_ids = [
        str(item.get("task_id") or "")
        for item in (existing_project.get("modules", []) if existing_project else [])
        if item.get("task_id")
    ]
    is_structure_only = request.module_context_mode == "structure"
    if is_structure_only and existing_project is not None:
        raw_ids = [*existing_ids, *explicit_ids]
    else:
        raw_ids = explicit_ids or existing_ids
    if not raw_ids and study_plan is not None:
        raw_ids = [item["task_id"] for item in study_plan.get("items", []) if item.get("task_id")]
    seen: set[str] = set()
    ordered_ids = [tid for tid in raw_ids if not (tid in seen or seen.add(tid))]
    if not ordered_ids:
        raise ValueError("请至少选择一道要组装的题目。")
    if len(ordered_ids) > MAX_PROJECT_TASKS:
        raise ValueError(f"单次最多组装 {MAX_PROJECT_TASKS} 道题目。")

    project_name = (
        request.project_name.strip()
        or (str(existing_project.get("title") or "") if existing_project else "")
        or (study_plan.get("title") if study_plan else "")
        or "TorchCode Local Project"
    )
    slug = slugify_name(
        (str(existing_project.get("slug") or "") if existing_project else "")
        or request.project_name.strip()
        or (study_plan.get("title_en") if study_plan else "")
        or (study_plan.get("title") if study_plan else "")
        or "torchcode-project"
    )
    goal = request.goal.strip() or (str(study_plan.get("description") or "").strip() if study_plan else "")
    resolved_goal = goal or f"将以下 {len(ordered_ids)} 个 TorchCode 模块组装成可本地运行的端到端实验项目。"

    existing_mod_map = {
        str(m.get("task_id") or ""): str(m.get("module") or "")
        for m in (existing_project.get("modules") or [] if existing_project else [])
    }
    full_code_id_set = set(explicit_ids) if (is_structure_only and existing_project is not None) else set(ordered_ids)
    module_blocks: list[str] = []
    module_entries: list[dict[str, Any]] = []
    draft_count = 0
    for idx, task_id in enumerate(ordered_ids, start=1):
        task = task_reader(task_id)
        code, source_label = select_task_code(task, request.code_source)
        if source_label == "draft":
            draft_count += 1
        mod_name = existing_mod_map.get(task_id) or module_slug(task, idx)
        title = str(task.get("title") or task_id)
        module_entries.append({"task_id": task_id, "module": mod_name, "title": title, "code_source": source_label})
        if is_structure_only and existing_project is not None:
            # In structure mode with an existing project, all existing module signatures are already listed in existing_section;
            # only emit full code blocks for any task the user explicitly checked to inspect!
            if task_id in full_code_id_set:
                module_blocks.append(
                    f"### `{mod_name}` — {title}\n"
                    f"- `task_id`: `{task_id}`\n"
                    f"- `import path`: `modules/{mod_name}.py`（可直接 `from modules.{mod_name} import ...`）\n"
                    f"- `code_source`: `{source_label}`\n\n"
                    f"```python\n{code.rstrip()}\n```"
                )
        elif is_structure_only:
            iface = extract_module_interface(code, str(task.get("description") or task.get("description_en") or ""))
            module_blocks.append(
                f"### `{mod_name}` — {title}（仅公开签名，省略实现）\n"
                f"- `task_id`: `{task_id}`\n"
                f"- `import path`: `modules/{mod_name}.py`（可直接 `from modules.{mod_name} import ...`）\n\n"
                f"```python\n{iface}\n```"
            )
        else:
            module_blocks.append(
                f"### `{mod_name}` — {title}\n"
                f"- `task_id`: `{task_id}`\n"
                f"- `import path`: `modules/{mod_name}.py`（可直接 `from modules.{mod_name} import ...`）\n"
                f"- `code_source`: `{source_label}`\n\n"
                f"```python\n{code.rstrip()}\n```"
            )

    env_note = _format_env_note(request)
    context_section = _render_context_repo_section(request)
    existing_section = _render_existing_project_context(
        existing_project,
        task_reader=task_reader,
        code_source=request.code_source,
        include_module_interfaces=is_structure_only,
    )
    next_mod_idx = len(module_entries) + 1
    canonical_new_problem = build_canonical_example_problem(slug)
    example_modules: list[dict[str, Any]] = [
        {"task_id": m["task_id"], "module": m["module"], "role": m["title"][:60]}
        for m in module_entries
    ]
    if existing_project is not None:
        example_modules.append({
            "problem_key": canonical_new_problem["key"],
            "module": f"m{next_mod_idx:02d}_new_problem_module",
            "role": "可选：若本次需求要新增练习题，用 problem_key 引用上方 problems 中的新题 key；仅改脚本时可删去本条并将 problems 设为 []",
        })
    existing_ext_example = (
        existing_project.get("external_files")
        if (existing_project and existing_project.get("external_files"))
        else [{"src": "pyproject.toml", "dst": "pyproject.toml", "reason": "Optional: files to auto-copy locally from starter repo (omit or [] if none)"}]
    )
    schema_payload: dict[str, Any] = {
        "schema_version": "torchcode-project-plan/v1",
        "title": project_name,
        "slug": slug,
        "description": resolved_goal,
        "study_plan_id": request.study_plan_id,
        "env_mode": request.env_mode,
        "code_source": request.code_source,
        **({"problems": [canonical_new_problem]} if existing_project is not None else {}),
        "modules": example_modules,
        "files": [
            {
                "path": "experiment.py",
                "content": "# CLI entry invoked by `python run.py smoke` / `python run.py full`\n# Always import from modules.<module> and write outputs under Path(__file__).resolve().parent / 'outputs'\n...",
            }
        ],
        "external_files": existing_ext_example,
        "commands": {
            "check": "python run.py check",
            "test": "python run.py test",
            "smoke": "python run.py smoke",
            "full": "python run.py full",
        },
    }
    schema_example = json.dumps(schema_payload, ensure_ascii=False, indent=2)

    category_line = (
        f"   - 现有推荐分类（新增题目时优先复用 `\"一级领域/二级子类\"`）：{', '.join(category_hints[:36])}"
        if category_hints
        else '   - 新增题目分类请使用 `"一级领域/二级子类"` 格式。'
    )
    iteration_problem_rules: list[str] = (
        [
            "5. **支持在本次迭代中直接新增练习题（极重要！）**：",
            "   - 如果上方「实验目标/迭代需求」要求**新增题目或新练习模块**（例如追加作业里的下一道 Problem），**绝不要把新题的核心代码直接硬编码塞进 `experiment.py` 了事**！",
            "   - 正确做法：① 在顶层 **`problems`** 数组中新增对应的完整 TorchCode 题目；② 在 **`modules`** 末尾追加 `{\"problem_key\": \"<新题key>\", \"module\": \"m03_...\", \"role\": \"...\"}`（同时**原样保留**旧模块的 `task_id` 项）；③ 在 `experiment.py` 中直接 `from modules.m03_... import ...` 调用新题导出的函数/类。",
            "   - 如果本次仅修改脚本、不需要新增题目，可将 `\"problems\": []` 并在 `modules` 中仅保留原有模块。",
            f"   - 新增题目必须严格遵守 TorchCode 金标准与 6 段深透题解规范：{PROBLEM_AUTHORING_SPEC_ZH}",
            category_line,
            "6. 所有 `.py` 文件、`solution` 与 `test_cases` 必须通过 Python 3.10+ 语法检查（无未闭合引号/转义错误）。",
        ]
        if existing_project is not None
        else [
            "5. 所有 `.py` 文件内容必须通过 Python 3.10+ 语法检查（无未闭合引号/转义错误）。",
        ]
    )

    all_clips: list[DataClipInput] = list(request.data_clips or [])
    if request.data_clip is not None:
        all_clips.insert(0, request.data_clip)
    all_clips = [c for c in all_clips if c.filename.strip() or c.preview_text.strip() or c.local_path.strip()][:8]
    data_section = _render_data_strategy_section(request, all_clips)

    heading = (
        f"# TorchCode Web AI 项目增量迭代任务（可同时更新脚本 + 新增配套题目）：{project_name}"
        if existing_project is not None
        else f"# TorchCode Web AI 项目组装任务：{project_name}"
    )

    bundle_md = "\n".join(
        [
            heading,
            "",
            f"> **迭代目标 / 实验目标**：{resolved_goal}",
            "",
            "请阅读下方所有 TorchCode 模块代码与当前项目上下文，**只输出一个合法 JSON 代码块**（不要输出多余解释），格式严格遵循 `torchcode-project-plan/v1`，我会直接粘贴回 TorchCode 一次性导入新题（如有）并更新项目。",
            "",
            "## 硬性要求",
            "1. **绝不重写 `modules/` 中的核心算法**：在 `experiment.py`（及可选 `adapters.py`）中直接 `from modules.<module> import ...` 导入下方模块（以及本次新增的题目模块）；若签名略有差异，只写薄适配层。",
            "2. **`experiment.py` 必须支持 `argparse` 参数 `--preset {smoke,full}`、`--device {auto,cpu,cuda,mps}` 与可选 `--data <path>`**：",
            "   - `--preset smoke`：纯 CPU **30 秒内**跑通完整流水线（迷你维度 + 迷你/合成数据），验证全部模块串联无误；",
            "   - `--preset full`：`auto` 自动选 `cuda`/`mps`/`cpu`，优先读 `--data` 跑完整实验规模。",
            f"3. **本地环境与项目内输出**：{env_note} **所有输出必须严格写在项目目录内部的 `outputs/` 下**（在 `experiment.py` 中使用 `OUTPUT_DIR = Path(__file__).resolve().parent / \"outputs\"` 或 `os.environ.get(\"TORCHCODE_OUTPUT_DIR\")`，绝不写到项目外目录）。",
            "4. **保留已有模块的原始 `task_id` 与 `module` 名称**，不要编造不存在的 `task_id`，也不要写入 `run.py` / `check_env.py` / `manifest.json` / `modules/*`（这些由 TorchCode 导出时实时自动生成并挂载用户最新草稿）。",
            *iteration_problem_rules,
            "",
            *existing_section,
            *data_section,
            *context_section,
            "## 输出 JSON 模板",
            "```json",
            schema_example,
            "```",
            "",
            *(
                ["## 额外附带的指定模块完整源码", "", *module_blocks, ""]
                if (is_structure_only and existing_project is not None and module_blocks)
                else (
                    []
                    if (is_structure_only and existing_project is not None)
                    else ["## 已有模块源码" if not is_structure_only else "## 已有模块公开接口摘要（省 Token 模式）", "", *module_blocks, ""]
                )
            ),
        ]
    )

    return {
        "filename": f"{slug}-web-ai-bundle.md",
        "project_name": project_name,
        "slug": slug,
        "module_count": len(module_entries),
        "draft_count": draft_count,
        "bundle_markdown": bundle_md,
    }


def build_content_project_prompt_bundle(
    request: ProjectExportRequest,
    *,
    source_text: str,
    source_name: str = "",
    category_hints: list[str] | None = None,
    existing_project: dict[str, Any] | None = None,
    task_reader: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    cleaned_source = (source_text or "").strip()
    if not cleaned_source:
        raise ValueError("请选择一份文档或输入项目内容描述。")

    stem_title = Path(source_name).stem if source_name else ""
    project_name = (
        request.project_name.strip()
        or (str(existing_project.get("title") or "") if existing_project else "")
        or stem_title
        or "TorchCode Content Lab"
    )
    slug = slugify_name(
        (str(existing_project.get("slug") or "") if existing_project else "") or project_name,
        fallback="torchcode-content-lab",
    )
    problem_count = max(1, min(100, request.problem_count)) if request.problem_count is not None else None
    count_phrase = f"{problem_count} 道" if problem_count is not None else "最合适数量（可 1–N 道，按资料自然拆解）的"
    resolved_goal = (
        request.goal.strip()
        or (
            f"在现有项目「{project_name}」基础上，基于《{source_name or project_name}》增量拆解{count_phrase}新练习题并更新实验脚本。"
            if existing_project is not None
            else f"基于《{source_name or project_name}》拆解{count_phrase}核心实战练习题，并组装成可本地运行的端到端项目。"
        )
    )
    max_source_chars = 48_000
    is_truncated = len(cleaned_source) > max_source_chars
    excerpt = cleaned_source[:max_source_chars]

    env_note = _format_env_note(request)
    context_section = _render_context_repo_section(request)
    existing_section = _render_existing_project_context(
        existing_project,
        task_reader=task_reader,
        code_source=request.code_source,
        include_module_interfaces=True,
    )

    all_clips: list[DataClipInput] = list(request.data_clips or [])
    if request.data_clip is not None:
        all_clips.insert(0, request.data_clip)
    all_clips = [c for c in all_clips if c.filename.strip() or c.preview_text.strip() or c.local_path.strip()][:8]
    data_lines = _render_data_strategy_section(request, all_clips)

    category_line = (
        f"- 现有推荐分类（优先复用 `\"一级领域/二级子类\"` 格式，勿填 `每日见闻`/`技术回顾`）：{', '.join(category_hints[:36])}"
        if category_hints
        else '- 分类请使用 `"一级领域/二级子类"` 格式（如 `["注意力与模型结构/注意力机制"]`、`["模型训练与优化/缩放定律"]`）。'
    )

    canonical_problem = build_canonical_example_problem(slug)
    existing_mod_entries: list[dict[str, Any]] = [
        {
            "task_id": str(m.get("task_id") or ""),
            "module": str(m.get("module") or f"m{idx:02d}"),
            "role": str(m.get("role") or m.get("title") or "")[:60],
        }
        for idx, m in enumerate(existing_project.get("modules", []) if existing_project else [], start=1)
        if m.get("task_id")
    ]
    next_idx = len(existing_mod_entries) + 1
    schema_modules = [
        *existing_mod_entries,
        {
            "problem_key": canonical_problem["key"],
            "module": f"m{next_idx:02d}_rmsnorm_block",
            "role": "New companion problem module appended to the project",
        },
    ]
    schema_example = json.dumps(
        {
            "schema_version": "torchcode-project-plan/v1",
            "title": project_name,
            "slug": slug,
            "description": resolved_goal,
            "env_mode": request.env_mode,
            "code_source": request.code_source,
            "problems": [canonical_problem],
            "modules": schema_modules,
            "files": [
                {
                    "path": "experiment.py",
                    "content": "# CLI entry invoked by `python run.py smoke` / `python run.py full`\n# Always import from modules.<module> and write outputs under Path(__file__).resolve().parent / 'outputs'\n",
                }
            ],
            "external_files": (
                existing_project.get("external_files")
                if (existing_project and existing_project.get("external_files"))
                else []
            ),
            "commands": {
                "check": "python run.py check",
                "test": "python run.py test",
                "smoke": "python run.py smoke",
                "full": "python run.py full",
            },
        },
        ensure_ascii=False,
        indent=2,
    )

    heading = (
        f"# TorchCode Web AI：为现有项目「{project_name}」增量追加新题目并更新实验脚本"
        if existing_project is not None
        else f"# TorchCode Web AI：基于文档/内容一键生成「题目 + 可运行项目」"
    )
    modules_rule = (
        "2. **`modules` 数组必须保留已有模块并追加本次新题**：\n"
        "   - 原样保留下方「当前已有项目上下文」中的所有旧模块（保留其 `task_id` 与 `module` 名）；\n"
        "   - 在 `modules` 末尾为上方 `problems` 中的每道新题追加一条 `{\"problem_key\": \"<新题key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`。"
        if existing_project is not None
        else "2. **`modules` 数组与 `problems` 一一对应**：\n"
        "   - 每条模块用 `problem_key` 精确引用上方 `problems` 中的 `key`，并指定清晰的 Python 模块名 `module`（如 `m01_...`）与 `role`。"
    )

    bundle_md = "\n".join(
        [
            heading,
            "",
            f"> **项目名称**：{project_name}",
            f"> **实验目标**：{resolved_goal}",
            *([f"> **参考文档**：`{source_name}`"] if source_name else []),
            "",
            f"请阅读下方资料，设计 **{count_phrase}循序渐进的 TorchCode 编程题**（每道题对应一个核心模块），并同时产出将这些模块串联起来的**可运行实验项目**。**只输出一个合法 JSON 代码块**（不要输出多余解释），我会直接粘贴回 TorchCode，系统将一次性自动导入新题目到题库并{'更新' if existing_project is not None else '创建'}关联项目。",
            "",
            "## 硬性要求",
            f"1. **`problems` 数组（{f'共 {problem_count} 题' if problem_count is not None else '数量按资料体量自行决定'}，统一采用 TorchCode 金标准出题与 6 段式深透题解规范）**：",
            f"   {PROBLEM_AUTHORING_SPEC_ZH}",
            category_line,
            modules_rule,
            "3. **`files` 数组（至少包含 `experiment.py`，不写 `run.py` / `check_env.py` / `manifest.json` / `modules/*`）**：",
            "   - `experiment.py` 必须直接 `from modules.<module> import ...` 调用上面题目导出的函数/类，绝不重写核心算法；",
            "   - 支持 `argparse` 参数 `--preset {smoke,full}`、`--device {auto,cpu,cuda,mps}` 与可选 `--data <path>`：",
            "     - `--preset smoke`：纯 CPU **30 秒内**跑通全流程并输出 `outputs/metrics.json`；",
            "     - `--preset full`：`auto` 选设备跑完整实验规模。",
            f"4. **本地环境与项目内输出**：{env_note} **`experiment.py` 所有输出必须严格写在项目目录内部的 `outputs/` 下**（使用 `OUTPUT_DIR = Path(__file__).resolve().parent / \"outputs\"` 并 `mkdir(parents=True, exist_ok=True)`）。所有 `.py` 文件与 `solution`/`test_cases` 必须通过 Python 3.10+ 语法检查。",
            "",
            *existing_section,
            *data_lines,
            *context_section,
            "## 输出 JSON 模板（严格参照下方完整示范的质量密度，单次返回 `problems` + `modules` + `files`）",
            "```json",
            schema_example,
            "```",
            "",
            f"## 参考资料内容" + ("（已截取前 48,000 字符）" if is_truncated else ""),
            "```text",
            excerpt,
            "```",
            "",
        ]
    )

    return {
        "filename": f"{slug}-from-content-web-ai.md",
        "project_name": project_name,
        "slug": slug,
        "module_count": problem_count or 0,
        "draft_count": 0,
        "mode": "from_content",
        "source_name": source_name,
        "bundle_markdown": bundle_md,
    }


def _format_env_note(request: ProjectExportRequest) -> str:
    base = (
        "Reuse the user's active Python/Conda/uv PyTorch environment (never reinstall torch)."
        if request.env_mode == "reuse"
        else "Assume an isolated `.venv` with minimal packages."
    )
    hint = (request.local_python or "").strip()
    if not hint:
        return (
            f"{base} Runtime environment is strictly separated from any external starter repo directory "
            "(never create `.venv` on Windows `/mnt/` drives)."
        )
    lower = hint.lower()
    if lower == "auto:wsl-uv":
        return (
            "User chose **Auto-Isolated WSL2 Native Linux Env**: exported `run.sh` automatically sets "
            "`UV_PROJECT_ENVIRONMENT=\"$HOME/.local/share/torchcode-venvs/<slug>\"` so `uv` creates and reuses a fast "
            "native ext4 `.venv` in WSL2 (reading `pyproject.toml` if copied via `external_files`, NEVER creating `.venv` on `/mnt/`). "
            "Write POSIX-safe code that auto-detects CUDA via `torch.cuda.is_available()`."
        )
    if "uv " in lower or lower.startswith("uv") or "wsl" in lower or hint.startswith("~/") or hint.startswith("/"):
        return (
            f"{base} User runs this project in their **existing local PC WSL2/Linux environment**: `{hint}` "
            "(exported `run.sh` invokes that native Linux `.venv` directly without reinstalling packages or creating `.venv` on `/mnt/`; "
            "`sync-external` runs via stdlib `python3`; prefer POSIX paths and auto-detect CUDA GPU via `torch.cuda.is_available()`)."
        )
    parsed_py = normalize_local_python(hint)
    if parsed_py:
        return f"{base} Detected local Windows Python interpreter: `{parsed_py}` (exported `run.cmd` invokes it directly without Activate.ps1)."
    return f"{base} User's local environment hint: `{hint}`."


def _render_context_repo_section(request: ProjectExportRequest) -> list[str]:
    tree = (request.context_tree or "").strip()
    files = [f for f in (request.context_files or []) if f.path.strip() and f.content.strip()][:16]
    ext_dir = (request.external_source_dir or "").strip()
    if not tree and not files and not ext_dir:
        return []
    wsl_ext = _to_wsl_posix_path(ext_dir) if ext_dir else ""
    path_line = (
        f"- **只读外部仓库本机路径**：`{ext_dir}`"
        + (f"（WSL2 自动映射：`{wsl_ext}`）" if wsl_ext and wsl_ext != ext_dir else "")
        if ext_dir
        else ""
    )
    lines: list[str] = [
        "## 外部参考仓库（只读拷贝源 — 与运行环境、输出目录完全分离）",
        *([path_line] if path_line else []),
        "- **严格边界（绝不混淆）**：",
        "  1. **外部仓库仅为只读文件来源**：绝不要修改外部仓库、绝不要把 `.venv` 或任何 `outputs/` 写入外部仓库目录；",
        "  2. **对齐依赖与包名**：阅读下方目录树与配置文件（如 `pyproject.toml`），复用外部仓库已定义的包/模块签名，不重复造轮子；",
        "  3. **零网页上传、声明式自动拷贝**：绝不要把外部仓库已有大文件源码粘贴进 `files`；只需在 JSON 的 **`external_files`** 数组中列出需要拷贝进本项目的相对路径（例如 `[{\"src\": \"cs336-basics/pyproject.toml\", \"dst\": \"cs336-basics/pyproject.toml\", \"reason\": \"依赖配置\"}]`），TorchCode 会用纯 `python3` 秒级同步所需文件到本项目内；",
        "  4. 全程保持 **简短清晰**，只输出合法 JSON。",
        "",
    ]
    if tree:
        lines.extend([
            "### 外部仓库目录结构",
            "```text",
            tree[:20_000],
            "```",
            "",
        ])
    budget = 48_000
    used = 0
    for idx, item in enumerate(files, start=1):
        snippet = item.content.strip()
        remaining = budget - used
        if remaining <= 200:
            break
        if len(snippet) > remaining:
            snippet = snippet[:remaining] + "\n# ... [truncated]"
        used += len(snippet)
        lines.extend([
            f"### 参考文件 {idx}：`{item.path.strip()}`",
            "```text",
            snippet,
            "```",
            "",
        ])
    return lines


def _render_data_strategy_section(request: ProjectExportRequest, all_clips: list[DataClipInput]) -> list[str]:
    if request.data_mode == "none":
        return [
            "## 数据策略：无外部数据集 (`none`)",
            "- 仅验证算法/模型前向与反向数值逻辑，不要求加载外部数据集文件。",
            "",
        ]
    if request.data_mode == "real" and (all_clips or request.data_dir.strip()):
        data_section = [
            f"## 数据策略：真实本地数据集（共 {len(all_clips)} 个文件，均仅由浏览器本地截取前 <=4 KB 切片）",
            *([f"- 本地数据目录提示：`{request.data_dir.strip()}`"] if request.data_dir.strip() else []),
            "- `experiment.py` 必须接受可选 `--data <dir_or_file>` 参数并自动扫描 `./data/`：只要 `--data` 或 `./data/` 下存在真实文件，**`smoke` 模式取真实文件前几批小切片验证（30 秒内），`full` 模式用 `memmap`/流式读取完整全量数据集训练评测**；仅在无任何本地文件时才回退迷你合成数据。",
        ]
        if all_clips:
            data_section.append("")
            data_section.append("| # | 文件名 | 原始大小 | 本地路径提示 |")
            data_section.append("| --- | --- | --- | --- |")
            for idx_c, clip in enumerate(all_clips, start=1):
                size_label = (
                    f"{round(clip.total_bytes / (1024 * 1024), 1)} MB"
                    if clip.total_bytes >= 1024 * 1024
                    else f"{round(clip.total_bytes / 1024.0, 1)} KB"
                    if clip.total_bytes
                    else "—"
                )
                clean_dir = request.data_dir.strip().rstrip("/\\")
                resolved_path = clip.local_path.strip() or (
                    f"{clean_dir}/{clip.filename}"
                    if clean_dir and clip.filename.strip()
                    else ""
                )
                data_section.append(
                    f"| {idx_c} | `{clip.filename or f'file_{idx_c}'}` | `{size_label}` | `{resolved_path or '—'}` |"
                )
            for idx_c, clip in enumerate(all_clips, start=1):
                if clip.preview_text.strip():
                    data_section.extend([
                        "",
                        f"### 样本切片 {idx_c}：`{clip.filename or f'file_{idx_c}'}`",
                        "```text",
                        clip.preview_text[:4096].rstrip(),
                        "```",
                    ])
        data_section.append("")
        return data_section
    return [
        "## 数据策略：模拟/合成数据 (`synthetic`)",
        "- 在 `experiment.py` 中内置可复现的合成数据生成（支持可选 `--data <path>` 覆盖为本地真实文件/目录），确保 `smoke` 30 秒内零外网依赖直接跑通。",
        "",
    ]


def validate_project_plan(
    plan: ProjectPlanInput,
    *,
    task_reader: Callable[[str], dict[str, Any]],
    pending_tasks: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    pending_lookup = pending_tasks or {}
    plan_modules = list(plan.modules)
    if not plan_modules and plan.problems:
        for idx, prob in enumerate(plan.problems, start=1):
            key = str(prob.get("key") or "").strip()
            if key:
                plan_modules.append(
                    ProjectPlanModule(
                        problem_key=key,
                        module="",
                        role=str(prob.get("title") or key)[:240],
                    )
                )
    if not plan_modules:
        raise ValueError("项目蓝图至少需要关联 1 个题目模块（modules 不能为空）。")
    if len(plan_modules) > MAX_PROJECT_TASKS:
        raise ValueError(f"单个项目最多关联 {MAX_PROJECT_TASKS} 个模块。")
    if not plan.files:
        raise ValueError("项目蓝图至少需要包含 1 个组装脚本文件（如 experiment.py）。")
    if len(plan.files) > MAX_PROJECT_FILES:
        raise ValueError(f"单个项目最多包含 {MAX_PROJECT_FILES} 个自定义脚本文件。")

    seen_tasks: set[str] = set()
    seen_stems: set[str] = set()
    normalized_modules: list[dict[str, Any]] = []
    solved_count = 0
    draft_count = 0
    for idx, mod in enumerate(plan_modules, start=1):
        raw_ref = (mod.task_id or "").strip() or (mod.problem_key or "").strip()
        if not raw_ref:
            raise ValueError(f"第 {idx} 个模块缺少 task_id 或 problem_key。")
        if raw_ref in pending_lookup:
            task = pending_lookup[raw_ref]
            resolved_task_id = str(task["id"])
        else:
            resolved_task_id = raw_ref
            task = task_reader(resolved_task_id)
        if resolved_task_id in seen_tasks:
            continue
        seen_tasks.add(resolved_task_id)
        default_stem = module_slug(task, idx)
        stem = _clean_module_stem(mod.module, default_stem)
        if stem in seen_stems:
            stem = f"{idx:02d}_{stem}"
        seen_stems.add(stem)
        progress = task.get("progress") or {}
        if progress.get("status") == "solved":
            solved_count += 1
        _, source_label = select_task_code(task, plan.code_source)
        if source_label == "draft":
            draft_count += 1
        normalized_modules.append(
            {
                "task_id": resolved_task_id,
                "module": stem,
                "role": mod.role.strip() or str(task.get("title") or resolved_task_id),
                "title": str(task.get("title") or resolved_task_id),
                "title_en": str(task.get("title_en") or ""),
                "status": str(progress.get("status") or "todo"),
                "code_source": source_label,
            }
        )

    seen_paths: set[str] = set()
    normalized_files: list[dict[str, str]] = []
    syntax_checked: list[str] = []
    has_python_entry = False
    for file_item in plan.files:
        clean_path = _validate_project_file_path(file_item.path)
        if clean_path in seen_paths:
            raise ValueError(f"重复的项目文件路径：{clean_path}")
        seen_paths.add(clean_path)
        content = file_item.content
        if clean_path.endswith(".py"):
            has_python_entry = True
            try:
                ast.parse(content, filename=clean_path)
            except SyntaxError as exc:
                raise ValueError(f"{clean_path} 第 {exc.lineno} 行存在 Python 语法错误：{exc.msg}") from exc
            syntax_checked.append(clean_path)
        normalized_files.append({"path": clean_path, "content": content})

    if not has_python_entry:
        raise ValueError("项目蓝图至少需要包含 1 个 .py 文件（建议为 experiment.py）。")

    slug = slugify_name(plan.slug or plan.title)
    normalized_external_files = _normalize_external_files(plan.external_files)
    commands = {
        "check": "python run.py check",
        "test": "python run.py test",
        "smoke": "python run.py smoke",
        "full": "python run.py full",
        **({"sync_external": "python run.py sync-external"} if normalized_external_files else {}),
        **{str(k).strip(): str(v).strip() for k, v in (plan.commands or {}).items() if str(k).strip() and str(v).strip()},
    }
    stored_values = {
        "slug": slug,
        "title": plan.title.strip(),
        "description": plan.description.strip(),
        "study_plan_id": plan.study_plan_id,
        "env_mode": plan.env_mode,
        "code_source": plan.code_source,
        "modules": [{"task_id": m["task_id"], "module": m["module"], "role": m["role"]} for m in normalized_modules],
        "files": normalized_files,
        "external_files": normalized_external_files,
        **({"external_source_dir": plan.external_source_dir.strip()} if plan.external_source_dir.strip() else {}),
        "commands": commands,
    }
    file_tree = (
        [f"modules/{m['module']}.py" for m in normalized_modules]
        + [f["path"] for f in normalized_files]
        + ["check_env.py", "run.py", "run.sh", "run.cmd", "manifest.json", "README.md", "outputs/"]
    )
    return {
        "values": stored_values,
        "preview": {
            "title": stored_values["title"],
            "slug": slug,
            "description": stored_values["description"],
            "env_mode": stored_values["env_mode"],
            "code_source": stored_values["code_source"],
            "modules": normalized_modules,
            "files": [{"path": f["path"], "lines": len(f["content"].splitlines()), "bytes": len(f["content"].encode("utf-8"))} for f in normalized_files],
            "external_files": normalized_external_files,
            "commands": commands,
            "file_tree": file_tree,
            "syntax_checked_files": syntax_checked,
            "module_count": len(normalized_modules),
            "solved_count": solved_count,
            "draft_count": draft_count,
            "has_experiment_entry": any(f["path"] == "experiment.py" for f in normalized_files),
        },
    }


def build_saved_project_zip(
    project: dict[str, Any],
    *,
    task_reader: Callable[[str], dict[str, Any]],
    code_source: str | None = None,
    env_mode: str | None = None,
    local_python: str = "",
    data_path: str = "",
) -> tuple[str, bytes]:
    resolved_code_source = code_source or project.get("code_source") or "draft_or_solution"
    resolved_env_mode = env_mode or project.get("env_mode") or "reuse"
    project_name = str(project.get("title") or "TorchCode Project")
    slug = slugify_name(str(project.get("slug") or project_name))
    goal = str(project.get("description") or "")

    custom_files: list[dict[str, str]] = project.get("files", [])
    local_top_names = {"modules", "run", "check_env"}
    for file_item in custom_files:
        clean_p = str(file_item.get("path") or "").strip().replace("\\", "/").lstrip("/")
        if clean_p:
            first_part = clean_p.split("/", 1)[0]
            local_top_names.add(first_part.removesuffix(".py"))

    module_rows: list[dict[str, Any]] = []
    module_files: list[tuple[str, str]] = []
    all_third_party: set[str] = set()
    for idx, entry in enumerate(project.get("modules", []), start=1):
        task_id = str(entry["task_id"])
        task = task_reader(task_id)
        code, source_label = select_task_code(task, resolved_code_source)
        mod_name = _clean_module_stem(str(entry.get("module") or ""), module_slug(task, idx))
        rel_path = f"modules/{mod_name}.py"
        imports = detect_top_level_imports(code)
        third_party = [pkg for pkg in imports if pkg not in STDLIB_HINT and pkg not in local_top_names and not pkg.startswith("_")]
        all_third_party.update(third_party)
        module_files.append((rel_path, _render_module_file(task, code, source_label)))
        module_rows.append(
            {
                "module": mod_name,
                "file": rel_path,
                "task_id": task_id,
                "title": str(task.get("title") or task_id),
                "role": str(entry.get("role") or ""),
                "status": str((task.get("progress") or {}).get("status") or "todo"),
                "code_source": source_label,
                "imports": third_party,
            }
        )

    for file_item in custom_files:
        if str(file_item.get("path", "")).endswith(".py"):
            imports = detect_top_level_imports(str(file_item.get("content") or ""))
            all_third_party.update(
                pkg for pkg in imports
                if pkg not in STDLIB_HINT and pkg not in local_top_names and not pkg.startswith("_")
            )

    manifest = {
        "schema": "torchcode-project-bundle/v1",
        "project_id": project.get("id"),
        "project_name": project_name,
        "slug": slug,
        "study_plan_id": project.get("study_plan_id"),
        "goal": goal,
        "code_source_mode": resolved_code_source,
        "env_mode": resolved_env_mode,
        "assembled": True,
        "modules": module_rows,
        "files": [f["path"] for f in custom_files],
        "commands": project.get("commands") or {},
    }

    effective_local_python = local_python.strip() or str(project.get("local_python") or "").strip()
    effective_data_path = data_path.strip() or str(project.get("data_dir") or "").strip()
    effective_external_dir = _infer_external_source_dir(
        effective_local_python,
        str(project.get("external_source_dir") or "").strip(),
    )
    effective_external_files = _normalize_external_files(project.get("external_files") or [])
    manifest["external_source_dir"] = effective_external_dir
    manifest["external_files"] = effective_external_files

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        def add_text(rel: str, content: str) -> None:
            archive.writestr(f"{slug}/{rel}", content.encode("utf-8"))

        add_text("modules/__init__.py", '"""Exported TorchCode modules (live synced from user drafts)."""\n')
        for rel_path, content in module_files:
            add_text(rel_path, content)
        for file_item in custom_files:
            add_text(_validate_project_file_path(file_item["path"]), str(file_item.get("content") or ""))
        add_text("check_env.py", _render_check_env_py(sorted(all_third_party)))
        add_text("requirements.txt", _render_requirements_txt(sorted(all_third_party)))
        add_text(
            "run.py",
            _render_run_py(
                project_name,
                [row["module"] for row in module_rows],
                effective_data_path,
                effective_external_dir,
                effective_external_files,
            ),
        )
        add_text("run.cmd", _render_run_cmd(effective_local_python))
        sh_info = zipfile.ZipInfo(f"{slug}/run.sh")
        sh_info.external_attr = 0o100755 << 16
        archive.writestr(sh_info, _render_run_sh(effective_local_python, effective_external_dir, slug=slug).encode("utf-8"))
        add_text("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        add_text("README.md", _render_readme(project_name, slug, goal, resolved_env_mode, len(module_rows)))
        add_text("data/.gitkeep", "")
        add_text("outputs/.gitkeep", "")

    return f"{slug}.zip", buffer.getvalue()
