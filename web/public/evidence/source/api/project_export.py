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
from api.project_templates import (
    PIP_PACKAGE_ALIASES,
    _extract_uv_project_dir,
    _infer_external_source_dir,
    _is_wsl_or_posix_hint,
    _render_check_env_py,
    _render_compose_prompt,
    _render_module_file,
    _render_readme,
    _render_requirements_txt,
    _render_run_cmd,
    _render_run_py,
    _render_run_sh,
    _to_bash_path_expr,
    _to_wsl_posix_path,
    extract_signature_summary,
    normalize_local_python,
    slugify_name,
)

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
    problem_count: int | None = Field(default=None, ge=0, le=100)
    goal: str = Field(default="", max_length=1000)
    code_source: Literal["passed_draft_or_solution", "draft_or_solution", "solution", "draft_only"] = "passed_draft_or_solution"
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
    code_source: Literal["passed_draft_or_solution", "draft_or_solution", "solution", "draft_only"] = "passed_draft_or_solution"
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
    code_source: Literal["passed_draft_or_solution", "draft_or_solution", "solution", "draft_only"] | None = None
    env_mode: Literal["reuse", "venv"] | None = None
    local_python: str = Field(default="", max_length=400)
    data_path: str = Field(default="", max_length=400)


def _dedupe_preserve_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    return [item for item in items if not (item in seen or seen.add(item))]


MODULE_REF_RE = re.compile(r"\bmodules\.(m\d+_[A-Za-z0-9_]+)")


def _safe_read_task(task_reader: Callable[[str], dict[str, Any]], task_id: str) -> dict[str, Any] | None:
    """Return the task, or None when it was deleted from the problem bank (404 / KeyError)."""
    try:
        return task_reader(task_id)
    except Exception as exc:  # noqa: BLE001 - HTTPException(404) lives in FastAPI, not imported here
        if isinstance(exc, KeyError) or getattr(exc, "status_code", None) == 404:
            return None
        raise


def find_dangling_module_refs(
    project: dict[str, Any],
    *,
    missing_task_ids: set[str] | None = None,
) -> dict[str, list[str]]:
    """Map script path -> `modules.mNN_*` names it still imports although the module no longer exists."""
    missing = missing_task_ids or set()
    live = {
        str(m.get("module") or "")
        for m in project.get("modules", [])
        if str(m.get("task_id") or "") not in missing
    }
    dangling: dict[str, list[str]] = {}
    for item in project.get("files", []):
        path = str(item.get("path") or "")
        if not path.endswith(".py"):
            continue
        names = sorted({n for n in MODULE_REF_RE.findall(str(item.get("content") or "")) if n not in live})
        if names:
            dangling[path] = names
    return dangling


def _collect_data_clips(request: ProjectExportRequest) -> list[DataClipInput]:
    clips: list[DataClipInput] = list(request.data_clips or [])
    if request.data_clip is not None:
        clips.insert(0, request.data_clip)
    return [c for c in clips if c.filename.strip() or c.preview_text.strip() or c.local_path.strip()][:8]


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
    is_passed_draft = has_meaningful_draft and str(progress.get("status") or "") == "solved"
    ref_code = extract_solution_python(str(task.get("solution") or task.get("solution_en") or ""))
    if not ref_code and task.get("source") == "builtin":
        ref_code = load_builtin_solution_python(str(task.get("id") or ""))

    if mode == "draft_only":
        return (draft if draft.strip() else starter), ("draft" if has_meaningful_draft else "starter")
    if mode == "solution":
        return (ref_code or starter), ("reference" if ref_code else "starter")
    if mode == "passed_draft_or_solution":
        if is_passed_draft:
            return draft, "draft"
        if ref_code:
            return ref_code, "reference"
        return starter, "starter"
    if has_meaningful_draft:
        return draft, "draft"
    if ref_code:
        return ref_code, "reference"
    return starter, "starter"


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


def build_project_zip(
    request: ProjectExportRequest,
    *,
    task_reader: Callable[[str], dict[str, Any]],
    study_plan: dict[str, Any] | None = None,
) -> tuple[str, bytes]:
    raw_ids = list(request.task_ids or [])
    if not raw_ids and study_plan is not None:
        raw_ids = [item["task_id"] for item in study_plan.get("items", []) if item.get("task_id")]
    ordered_ids = _dedupe_preserve_order(raw_ids)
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


_VALID_JSON_ESCAPES = frozenset('"\\/bfnrt')
_HEX_CHARS = frozenset("0123456789abcdefABCDEF")


# Common LaTeX commands whose first letter collides with a valid 1-letter JSON escape (\t, \f, \r, \b, \n).
_LATEX_COLLIDING_COMMANDS = (
    "text", "times", "theta", "tau", "tilde", "top", "to", "triangle", "tfrac",
    "frac", "forall", "flat",
    "right", "rho", "rceil", "rfloor", "rangle", "rightarrow", "Rightarrow",
    "begin", "beta", "bar", "big", "Big", "binom", "mathbf", "mathbb", "boldsymbol", "boxed",
    "neq", "nabla", "nu", "not", "natural", "newline",
)


def _matches_latex_colliding_command(text: str, backslash_pos: int) -> bool:
    """Return True if text[backslash_pos:] starts with an unescaped LaTeX command like \\frac or \\text."""
    rest = text[backslash_pos + 1 :]
    for cmd in _LATEX_COLLIDING_COMMANDS:
        if rest.startswith(cmd):
            after = rest[len(cmd) : len(cmd) + 1]
            # Must end command word cleanly (non-ASCII-letter follows, e.g. '{', ' ', '(', ')', '$', '_', '^', '\')
            if not after or not ("a" <= after.lower() <= "z"):
                return True
    return False


def _repair_llm_json_with_stats(candidate: str) -> tuple[str, dict[str, int]]:
    """Safely fix common LLM JSON quirks without altering valid JSON semantics:
    - Strip UTF-8 BOM and zero-width characters
    - Escape invalid backslash sequences inside strings (e.g. LaTeX \\vert, \\cdot, \\sum, Windows F:\\Desktop)
    - Escape colliding LaTeX commands like \\frac, \\text, \\right, \\begin, \\neq inside strings
    - Escape raw newlines/tabs inside strings
    - Strip // line comments and trailing commas before } or ] outside strings
    """
    cleaned = candidate.lstrip("\ufeff").replace("\u200b", "").replace("\u200c", "").replace("\u200d", "")
    out: list[str] = []
    stats = {"invalid_escapes": 0, "latex_escapes": 0, "raw_newlines": 0, "trailing_commas": 0, "comments": 0}
    n = len(cleaned)
    i = 0
    in_string = False

    while i < n:
        ch = cleaned[i]
        if in_string:
            if ch == "\\":
                if i + 1 >= n:
                    out.append("\\\\")
                    stats["invalid_escapes"] += 1
                    i += 1
                    continue
                nxt = cleaned[i + 1]
                # Check LaTeX command collision before treating \t/\f/\r/\b/\n as control escapes!
                if nxt in ("t", "f", "r", "b", "n") and _matches_latex_colliding_command(cleaned, i):
                    out.append("\\\\")
                    stats["latex_escapes"] += 1
                    i += 1
                    continue
                if nxt in _VALID_JSON_ESCAPES:
                    out.append("\\")
                    out.append(nxt)
                    i += 2
                    continue
                if nxt == "u" and i + 5 < n and all(c in _HEX_CHARS for c in cleaned[i + 2 : i + 6]):
                    out.append(cleaned[i : i + 6])
                    i += 6
                    continue
                # Invalid JSON escape (e.g. \vert, \cdot, \sum, \sqrt, \le, \d, F:\Desktop) -> escape the backslash
                out.append("\\\\")
                stats["invalid_escapes"] += 1
                i += 1
                continue
            if ch == '"':
                in_string = False
                out.append(ch)
                i += 1
                continue
            if ch == "\n":
                out.append("\\n")
                stats["raw_newlines"] += 1
                i += 1
                continue
            if ch == "\r":
                stats["raw_newlines"] += 1
                if i + 1 < n and cleaned[i + 1] == "\n":
                    out.append("\\n")
                    i += 2
                else:
                    out.append("\\r")
                    i += 1
                continue
            if ch == "\t":
                out.append("\\t")
                i += 1
                continue
            if ord(ch) < 0x20:
                out.append(f"\\u{ord(ch):04x}")
                i += 1
                continue
            out.append(ch)
            i += 1
            continue

        # Outside string
        if ch == '"':
            in_string = True
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and cleaned[i + 1] == "/":
            stats["comments"] += 1
            i += 2
            while i < n and cleaned[i] not in ("\n", "\r"):
                i += 1
            continue
        if ch == ",":
            j = i + 1
            while j < n and cleaned[j] in " \t\r\n":
                j += 1
            if j < n and cleaned[j] in "}]":
                stats["trailing_commas"] += 1
                i += 1
                continue
        out.append(ch)
        i += 1

    return "".join(out), stats


def _repair_llm_json(candidate: str) -> str:
    repaired, _ = _repair_llm_json_with_stats(candidate)
    return repaired


def _format_json_diagnostic(exc: json.JSONDecodeError, failed_text: str) -> str:
    """Produce a clear diagnostic with exact line, column, probable cause, and caret pointer."""
    lines = failed_text.splitlines()
    line_text = lines[exc.lineno - 1] if 1 <= exc.lineno <= len(lines) else ""
    col_idx = max(0, exc.colno - 1)
    win_start = max(0, col_idx - 36)
    win_end = min(len(line_text), col_idx + 44)
    excerpt = line_text[win_start:win_end]
    prefix = "…" if win_start > 0 else ""
    suffix = "…" if win_end < len(line_text) else ""
    caret_offset = len(prefix) + (col_idx - win_start)
    pointer_line = " " * caret_offset + "^"

    is_truncated = (
        exc.pos >= len(failed_text) - 2
        or "Unterminated string" in exc.msg
        or failed_text.count("{") > failed_text.count("}")
        or failed_text.count("[") > failed_text.count("]")
    )
    if is_truncated:
        hint = "JSON 输出疑似被截断（缺少闭合引号或大括号），请让 Web AI 重新输出完整 JSON 或分段导入。"
    elif "Invalid \\escape" in exc.msg:
        hint = "检测到非法反斜杠转义（常见于 LaTeX 公式单反斜杠），字符串内反斜杠需双写为 \\\\。"
    elif "Expecting ',' delimiter" in exc.msg:
        hint = "字符串内部可能混入了未转义的双引号 \"，或字段之间缺少逗号。"
    else:
        hint = "请核对下方箭头（^）指向位置附近的引号、逗号或括号。"

    return (
        f"JSON 语法错误（第 {exc.lineno} 行第 {exc.colno} 列：{exc.msg}）：{hint}\n"
        f"{prefix}{excerpt}{suffix}\n"
        f"{pointer_line}"
    )


def parse_llm_json_with_diagnostics(raw_text: str) -> tuple[dict[str, Any], list[str]]:
    """Parse Web AI JSON with automatic LaTeX/escape/comma repair and clear caret diagnostics on failure."""
    text = (raw_text or "").strip().lstrip("\ufeff")
    if not text:
        raise ValueError("请先粘贴 Web AI 返回的 JSON 内容。")

    candidates: list[str] = []
    outer_unwrapped = _strip_outer_code_fence(text)
    if outer_unwrapped:
        candidates.append(outer_unwrapped)
    first_brace = outer_unwrapped.find("{")
    last_brace = outer_unwrapped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        braced = outer_unwrapped[first_brace : last_brace + 1]
        if braced not in candidates:
            candidates.append(braced)
    for match in FENCED_JSON_RE.findall(text):
        cleaned = match.strip()
        if cleaned and cleaned not in candidates:
            candidates.append(cleaned)
    if text not in candidates:
        candidates.append(text)

    primary_error: tuple[json.JSONDecodeError, str] | None = None
    for candidate in candidates:
        repaired, stats = _repair_llm_json_with_stats(candidate)
        had_latex_fix = stats["latex_escapes"] > 0
        # If colliding LaTeX escapes (\frac/\text/\right/\begin/\neq) were detected, prefer repaired version first
        # so json.loads never silently turns \frac into form-feed or \text into tab!
        attempts: list[tuple[str, bool]] = (
            [(repaired, True), (candidate, False)] if had_latex_fix else [(candidate, False), (repaired, True)]
        )
        for attempt_text, used_repair in attempts:
            try:
                parsed = json.loads(attempt_text)
                if isinstance(parsed, dict):
                    notes: list[str] = []
                    if used_repair:
                        esc_total = stats["invalid_escapes"] + stats["latex_escapes"]
                        if esc_total:
                            notes.append(f"自动修复 {esc_total} 处 LaTeX / 反斜杠转义")
                        if stats["raw_newlines"]:
                            notes.append(f"自动转义 {stats['raw_newlines']} 处字符串内换行")
                        if stats["trailing_commas"]:
                            notes.append(f"自动清理 {stats['trailing_commas']} 处尾随逗号")
                        if stats["comments"]:
                            notes.append(f"自动清理 {stats['comments']} 处 // 注释")
                    return parsed, notes
            except json.JSONDecodeError as exc:
                if primary_error is None:
                    primary_error = (exc, attempt_text)
                continue

    if primary_error is not None:
        exc, failed_text = primary_error
        raise ValueError(_format_json_diagnostic(exc, failed_text)) from exc
    raise ValueError("无法解析 JSON：请确认粘贴的是完整的 JSON 对象（以 { 开头、} 结尾）。")


def _strip_outer_code_fence(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        first_nl = stripped.find("\n")
        if first_nl != -1:
            body = stripped[first_nl + 1 :]
            if body.rstrip().endswith("```"):
                body = body.rstrip()[:-3]
            return body.strip()
    return stripped


def extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip().lstrip("\ufeff")
    if not text:
        raise ValueError("请粘贴 Web AI 返回的 JSON 内容。")

    candidates: list[str] = []
    outer_unwrapped = _strip_outer_code_fence(text)
    if outer_unwrapped:
        candidates.append(outer_unwrapped)
    first_brace = outer_unwrapped.find("{")
    last_brace = outer_unwrapped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        braced = outer_unwrapped[first_brace : last_brace + 1]
        if braced not in candidates:
            candidates.append(braced)
    for match in FENCED_JSON_RE.findall(text):
        cleaned = match.strip()
        if cleaned and cleaned not in candidates:
            candidates.append(cleaned)
    if text not in candidates:
        candidates.append(text)

    primary_error: tuple[json.JSONDecodeError, str] | None = None
    for candidate in candidates:
        for attempt in (candidate, _repair_llm_json(candidate)):
            try:
                parsed = json.loads(attempt)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError as exc:
                if primary_error is None:
                    primary_error = (exc, attempt)
                continue

    if primary_error is not None:
        exc, failed_text = primary_error
        start = max(0, exc.pos - 30)
        end = min(len(failed_text), exc.pos + 30)
        snippet = failed_text[start:end].replace("\n", "\\n").strip()
        is_truncated = (
            exc.pos >= len(failed_text) - 2
            or "Unterminated string" in exc.msg
            or failed_text.count("{") > failed_text.count("}")
        )
        if is_truncated:
            raise ValueError(
                f"无法解析 JSON（第 {exc.lineno} 行第 {exc.colno} 列：{exc.msg}）：内容疑似被截断或缺少闭合引号/花括号，请让 Web AI 输出完整 JSON 后重试。"
            )
        raise ValueError(
            f"无法解析 JSON（第 {exc.lineno} 行第 {exc.colno} 列：{exc.msg}），出错附近：`{snippet}`。"
        )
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
    missing_task_ids: set[str] | None = None,
) -> list[str]:
    if not existing_project:
        return []
    missing = missing_task_ids or set()
    slug = str(existing_project.get("slug") or "torchcode-project")
    all_modules = existing_project.get("modules") or []
    existing_modules = [m for m in all_modules if str(m.get("task_id") or "") not in missing]
    deleted_modules = [m for m in all_modules if str(m.get("task_id") or "") in missing]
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
        "## 当前已有项目上下文（项目结构与接口摘要；请增量迭代、勿丢失已有模块）",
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
    dangling = find_dangling_module_refs(existing_project, missing_task_ids=missing)
    if deleted_modules or dangling:
        lines.append("")
        lines.append("### ⚠ 已删除模块与悬空引用（必须在本次返回的 JSON 中清理）")
        for mod in deleted_modules:
            lines.append(
                f"- `modules/{mod.get('module')}.py`（`task_id`: `{mod.get('task_id')}`）对应题目已从题库删除："
                "**不要**把它放进返回 JSON 的 `modules`。"
            )
        for path, names in dangling.items():
            refs = "、".join(f"`modules.{n}`" for n in names)
            lines.append(
                f"- `{path}` 仍引用已不存在的 {refs}：请在返回的 `files` 中删除对应 `import` 与调用，"
                "并保持其余流程可运行（`--preset smoke` 30 秒内通过）。"
            )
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
    source_text: str = "",
    source_name: str = "",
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
    ordered_ids = _dedupe_preserve_order(raw_ids)
    if not ordered_ids and existing_project is None:
        raise ValueError("请至少选择一道要组装的题目。")
    if len(ordered_ids) > MAX_PROJECT_TASKS:
        raise ValueError(f"单次最多组装 {MAX_PROJECT_TASKS} 道题目。")

    cleaned_source = (source_text or "").strip()
    max_source_chars = 48_000
    is_source_truncated = len(cleaned_source) > max_source_chars
    source_excerpt = cleaned_source[:max_source_chars]
    problem_count = max(0, min(100, request.problem_count)) if request.problem_count is not None else None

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
    if existing_project is not None and not goal:
        if problem_count == 0:
            resolved_goal = f"基于现有项目「{project_name}」优化实验脚本与模块串联（不新增练习题）。"
        elif problem_count is not None and problem_count > 0:
            resolved_goal = f"在现有项目「{project_name}」基础上，结合参考资料增量拆解 {problem_count} 道新练习题并更新实验脚本。"
        elif cleaned_source:
            resolved_goal = f"在现有项目「{project_name}」基础上，结合《{source_name or '补充资料'}》增量追加配套新题并更新实验脚本。"
        else:
            resolved_goal = f"基于现有项目「{project_name}」迭代优化脚本与模块组装。"
    else:
        resolved_goal = goal or f"将以下 {len(ordered_ids)} 个 TorchCode 模块组装成可本地运行的端到端实验项目。"

    existing_mod_map = {
        str(m.get("task_id") or ""): str(m.get("module") or "")
        for m in (existing_project.get("modules") or [] if existing_project else [])
    }
    full_code_id_set = set(explicit_ids) if (is_structure_only and existing_project is not None) else set(ordered_ids)
    module_blocks: list[str] = []
    module_entries: list[dict[str, Any]] = []
    draft_count = 0
    missing_task_ids: set[str] = set()
    for idx, task_id in enumerate(ordered_ids, start=1):
        task = _safe_read_task(task_reader, task_id)
        if task is None:
            missing_task_ids.add(task_id)
            continue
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
        missing_task_ids=missing_task_ids,
    )
    next_mod_idx = len(module_entries) + 1
    canonical_new_problem = build_canonical_example_problem(slug)
    example_modules: list[dict[str, Any]] = [
        {"task_id": m["task_id"], "module": m["module"], "role": m["title"][:60]}
        for m in module_entries
    ]
    if existing_project is not None and problem_count != 0:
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
    preserved_description = (
        str(existing_project.get("description") or "").strip()
        if existing_project is not None
        else ""
    ) or resolved_goal
    schema_payload: dict[str, Any] = {
        "schema_version": "torchcode-project-plan/v1",
        "title": project_name,
        "slug": slug,
        "description": preserved_description,
        "study_plan_id": request.study_plan_id,
        "env_mode": request.env_mode,
        "code_source": request.code_source,
        **(
            {"problems": [] if problem_count == 0 else [canonical_new_problem]}
            if existing_project is not None
            else {}
        ),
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
    if existing_project is not None:
        if problem_count == 0:
            problem_count_rule = "   - **本次仅改脚本 / 调整现有模块组装**：将顶层 `\"problems\": []`，不要新增题目。"
        elif problem_count is not None and problem_count > 0:
            problem_count_rule = (
                f"   - **本次需严格新增 {problem_count} 道配套新练习题**：在顶层 `problems` 数组中生成 {problem_count} 道完整 TorchCode 题目，"
                "并在 `modules` 末尾逐一追加 `{\"problem_key\": \"<新题key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`（同时**原样保留**旧模块的 `task_id` 项）。"
            )
        else:
            problem_count_rule = (
                "   - 如果上方「迭代需求」或下方「参考资料」要求**新增题目或新练习模块**（例如追加作业里的下一道 Problem），**绝不要把新题的核心代码直接硬编码塞进 `experiment.py` 了事**！"
                "请：① 在顶层 **`problems`** 数组中新增对应的完整 TorchCode 题目；② 在 **`modules`** 末尾追加 `{\"problem_key\": \"<新题key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`（同时**原样保留**旧模块的 `task_id` 项）；③ 在 `experiment.py` 中直接 `from modules.m0X_... import ...` 调用新题导出的函数/类。若仅修改脚本，可将 `\"problems\": []`。"
            )
        iteration_problem_rules: list[str] = [
            "5. **支持在本次迭代中直接新增练习题（极重要！）**：",
            problem_count_rule,
            f"   - 新增题目必须严格遵守 TorchCode 金标准与 6 段深透题解规范：{PROBLEM_AUTHORING_SPEC_ZH}",
            category_line,
            f"6. {JSON_STRICT_RULE_ZH}",
        ]
    else:
        iteration_problem_rules = [
            f"5. {JSON_STRICT_RULE_ZH}",
        ]

    all_clips = _collect_data_clips(request)
    data_section = _render_data_strategy_section(request, all_clips)
    source_section: list[str] = (
        [
            f"## 参考资料 / 新增作业要求" + ("（已截取前 48,000 字符）" if is_source_truncated else ""),
            *([f"- **关联文档**：`{source_name}`"] if source_name else []),
            "```text",
            source_excerpt,
            "```",
            "",
        ]
        if cleaned_source
        else []
    )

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
            *([f"> **参考文档**：`{source_name}`"] if source_name else []),
            "",
            "请阅读下方 TorchCode 模块、项目上下文与参考资料（如有），**仅输出一个合法 `torchcode-project-plan/v1` JSON 代码块**（禁止多余寒暄），粘贴回 TorchCode 即可一次性导入新题（如有）并更新项目。",
            "",
            "## 硬性工程标准",
            *_render_project_engineering_rules(env_note, include_preserve_modules=True),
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
            *source_section,
            *(
                ["## 额外附带的指定模块完整源码", "", *module_blocks, ""]
                if (is_structure_only and existing_project is not None and module_blocks)
                else (
                    []
                    if (is_structure_only and existing_project is not None)
                    else ["## 已有模块完整源码" if not is_structure_only else "## 已有模块公开接口摘要（省 Token 模式）", "", *module_blocks, ""]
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
        "has_source_content": bool(cleaned_source),
        "module_context_mode": request.module_context_mode,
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

    all_clips = _collect_data_clips(request)
    data_lines = _render_data_strategy_section(request, all_clips)

    category_line = (
        f"- 现有推荐分类（优先复用 `\"一级领域/二级子类\"` 格式，勿填 `每日见闻`/`技术回顾`）：{', '.join(category_hints[:36])}"
        if category_hints
        else '- 分类请使用 `"一级领域/二级子类"` 格式（如 `["推理、解码与量化/KV Cache"]`、`["算法与数据结构/DFS / BFS 与回溯"]`）。'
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
    preserved_content_desc = (
        str(existing_project.get("description") or "").strip()
        if existing_project is not None
        else ""
    ) or resolved_goal
    schema_example = json.dumps(
        {
            "schema_version": "torchcode-project-plan/v1",
            "title": project_name,
            "slug": slug,
            "description": preserved_content_desc,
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
            f"请阅读下方资料，设计 **{count_phrase}循序渐进的 TorchCode 编程题**（每道题对应一个核心模块），并同时产出将这些模块串联起来的**可运行实验项目**。**仅输出一个合法 `torchcode-project-plan/v1` JSON 代码块**（禁止多余寒暄），粘贴回 TorchCode 即可一次性自动导入新题目并{'更新' if existing_project is not None else '创建'}关联项目。",
            "",
            "## 硬性工程标准",
            f"1. **`problems` 数组（{f'共 {problem_count} 题' if problem_count is not None else '数量按资料体量自主决定'}，统一采用 TorchCode 金标准出题与 6 段式深透题解规范）**：",
            f"   {PROBLEM_AUTHORING_SPEC_ZH}",
            category_line,
            modules_rule,
            *_render_project_engineering_rules(env_note, include_preserve_modules=False, start_index=3),
            f"6. {JSON_STRICT_RULE_ZH}",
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


JSON_STRICT_RULE_ZH = (
    "**严格合法 RFC 8259 JSON 输出规范（防解析失败）**："
    "① 只输出**一个**完整 JSON 对象（不要在 JSON 外写多余说明，不要写 `//` 注释或尾随逗号）；"
    "② 字符串内所有 LaTeX 公式与反斜杠必须**双写**（如 `\\\\cdot`、`\\\\frac`、`\\\\sum`、`\\\\sqrt`），路径一律用正斜杠 `/`；"
    "③ 字符串内换行必须写成 `\\n`（不可出现未转义真实换行），Python 代码字符串内优先用单引号 `'...'` 避免与 JSON 双引号冲突；"
    "④ 所有 `.py` 文件、`solution` 与 `test_cases` 必须通过 Python 3.10+ 语法检查（正则/LaTeX 字面量一律用原始字符串 `r'...'`，禁止产生 `SyntaxWarning`）。"
)


def _render_project_engineering_rules(
    env_note: str,
    *,
    include_preserve_modules: bool,
    start_index: int = 1,
) -> list[str]:
    """Single canonical engineering rules block shared by project assembly, content-gen, and iteration prompts."""
    n = start_index
    rules = [
        f"{n}. **绝不重写 `modules/` 核心算法，禁止硬编码本机路径**：`experiment.py`（及可选 `adapters.py`）直接 `from modules.<module> import ...` 导入题目模块；`run.py` 已自动把项目根目录与同步进来的外部子包目录加入 `PYTHONPATH`，不要在代码里写死 `/mnt/f/...` 等脆弱路径；也不要生成 `run.py` / `run.sh` / `run.cmd` / `check_env.py` / `manifest.json` / `modules/*`。",
        f"{n + 1}. **统一 CLI 与两档预设**：`experiment.py` 必须支持 `argparse` 参数 `--preset {{smoke,full}}`、`--device {{auto,cpu,cuda,mps}}` 与可选 `--data <path>`：\n"
        "   - `--preset smoke`：纯 CPU **30 秒内**跑通全流程并产出 `outputs/metrics.json`；\n"
        "   - `--preset full`：`auto` 自动选用 `cuda`/`mps`/`cpu`，优先读取 `--data` 跑完整实验规模。",
        f"{n + 2}. **PyTorch 2.x / GPU 稳健性与项目内输出**：{env_note}\n"
        "   - **所有产物严格写入项目内 `outputs/`**：统一使用 `OUTPUT_DIR = Path(os.environ.get('TORCHCODE_OUTPUT_DIR') or (Path(__file__).resolve().parent / 'outputs'))` 并 `OUTPUT_DIR.mkdir(parents=True, exist_ok=True)`；\n"
        "   - **CUDA 最佳实践**：当 `device == 'cuda'` 时调用 `torch.set_float32_matmul_precision('high')` 启用 TF32 Tensor Cores，大批量/长序列 sweep 捕获 `torch.cuda.OutOfMemoryError` 并执行 `torch.cuda.empty_cache()` 记为 `oom` 继续后续项，避免单次 OOM 拖垮整组实验。",
    ]
    if include_preserve_modules:
        rules.append(
            f"{n + 3}. **保留已有模块的原始 `task_id` 与 `module` 名称**：不要编造不存在的 `task_id`，已有模块原样保留。"
        )
    return rules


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
    skipped_missing_modules: list[dict[str, str]] = []
    all_third_party: set[str] = set()
    for idx, entry in enumerate(project.get("modules", []), start=1):
        task_id = str(entry["task_id"])
        task = _safe_read_task(task_reader, task_id)
        if task is None:
            skipped_missing_modules.append({"task_id": task_id, "module": str(entry.get("module") or "")})
            continue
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
        "skipped_missing_modules": skipped_missing_modules,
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
