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

from api.problem_content import PROBLEM_AUTHORING_SPEC, build_canonical_example_problem
from api.project_templates import (
    _infer_external_source_dir,
    _render_check_env_py,
    _render_compose_prompt,
    _render_module_file,
    _render_readme,
    _render_requirements_txt,
    _render_run_cmd,
    _render_run_py,
    _render_run_sh,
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
    role_en: str = Field(default="", max_length=240)


class ProjectPlanFile(BaseModel):
    path: str = Field(min_length=1, max_length=140)
    content: str = Field(default="", max_length=MAX_PROJECT_FILE_BYTES)


class ProjectFileEditOp(BaseModel):
    find: str = Field(default="", max_length=60_000)
    replace: str = Field(default="", max_length=60_000)
    append: str = Field(default="", max_length=60_000)


class ProjectPlanInput(BaseModel):
    schema_version: str = Field(default="torchcode-project-plan/v1", max_length=60)
    project_id: str | None = Field(default=None, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    title_en: str = Field(default="", max_length=120)
    slug: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=2000)
    description_en: str = Field(default="", max_length=2000)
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


_PATCH_ONLY_KEYS = frozenset(
    {"file_edits", "add_modules", "remove_modules", "add_external_files", "remove_external_files", "remove_files"}
)


def is_project_patch_payload(raw_obj: dict[str, Any], *, has_existing_project: bool = False) -> bool:
    schema = str(raw_obj.get("schema_version") or "").strip().lower()
    if schema.startswith("torchcode-project-patch"):
        return True
    if str(raw_obj.get("mode") or raw_obj.get("update_mode") or "").strip().lower() == "patch":
        return True
    if any(k in raw_obj for k in _PATCH_ONLY_KEYS):
        return True
    # Graceful fallback: when updating an existing project and AI only sent new problems or partial files without full modules/files
    if has_existing_project and ("files" not in raw_obj or "modules" not in raw_obj):
        return True
    return False


def apply_file_edits(original: str, edits: list[dict[str, Any]], path: str) -> tuple[str, int]:
    """Apply surgical find/replace (or append) hunks to an existing project script file."""
    text = (original or "").replace("\r\n", "\n")
    applied = 0
    for idx, raw_op in enumerate(edits or [], start=1):
        if not isinstance(raw_op, dict):
            raise ValueError(f"{path} 第 {idx} 条 file_edits 格式无效（应为对象）。")
        append_txt = raw_op.get("append")
        find_txt = raw_op.get("find")
        if find_txt is None:
            find_txt = raw_op.get("search") if raw_op.get("search") is not None else raw_op.get("old")
        replace_txt = raw_op.get("replace")
        if replace_txt is None:
            replace_txt = raw_op.get("new", "")

        if append_txt is not None and not find_txt:
            addition = str(append_txt).replace("\r\n", "\n")
            if addition:
                sep = "" if (not text or text.endswith("\n")) else "\n"
                text = f"{text}{sep}{addition}"
                applied += 1
            continue

        find_str = str(find_txt or "").replace("\r\n", "\n")
        replace_str = str(replace_txt if replace_txt is not None else "").replace("\r\n", "\n")
        if not find_str.strip():
            raise ValueError(f"{path} 第 {idx} 条 file_edits 缺少非空的 find 片段。")

        count = text.count(find_str)
        if count == 1:
            text = text.replace(find_str, replace_str, 1)
            applied += 1
            continue
        if count > 1:
            raise ValueError(
                f"{path} 第 {idx} 条 file_edits 的 find 片段在原文中出现 {count} 次，请补充 1-2 行上下文使其唯一。"
            )

        # Whitespace-tolerant fallback: match stripped line sequence uniquely
        src_lines = text.splitlines(keepends=True)
        find_lines = [ln.strip() for ln in find_str.splitlines()]
        # Trim leading/trailing blank lines from needle if needed
        while find_lines and not find_lines[0]:
            find_lines.pop(0)
        while find_lines and not find_lines[-1]:
            find_lines.pop()
        matched_spans: list[tuple[int, int]] = []
        if find_lines:
            src_stripped = [ln.strip() for ln in src_lines]
            win = len(find_lines)
            for start in range(0, len(src_stripped) - win + 1):
                if src_stripped[start : start + win] == find_lines:
                    matched_spans.append((start, start + win))
        if len(matched_spans) == 1:
            s_idx, e_idx = matched_spans[0]
            trailing_nl = "\n" if (src_lines[e_idx - 1].endswith("\n") and replace_str and not replace_str.endswith("\n")) else ""
            text = "".join(src_lines[:s_idx]) + replace_str + trailing_nl + "".join(src_lines[e_idx:])
            applied += 1
            continue
        if len(matched_spans) > 1:
            raise ValueError(
                f"{path} 第 {idx} 条 file_edits 的 find 片段（忽略缩进后）匹配到 {len(matched_spans)} 处，请补充上下文使其唯一。"
            )
        preview = find_str.strip().splitlines()[0][:80] if find_str.strip() else ""
        raise ValueError(
            f"{path} 第 {idx} 条 file_edits 未找到匹配的原文片段（开头：`{preview}`）。"
            "请确保 find 片段与当前脚本原文完全一致，或改用 files 字段提交完整文件。"
        )
    return text, applied


def merge_project_patch(
    raw_obj: dict[str, Any],
    existing_project: dict[str, Any] | None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Merge an incremental `torchcode-project-patch/v1` (or partial payload) into an existing project."""
    has_existing = existing_project is not None
    is_patch = is_project_patch_payload(raw_obj, has_existing_project=has_existing)

    if not is_patch:
        merged = dict(raw_obj)
        if existing_project is not None:
            for key in ("title", "title_en", "slug", "description", "description_en", "study_plan_id", "env_mode", "code_source", "external_source_dir"):
                if not merged.get(key) and existing_project.get(key):
                    merged[key] = existing_project[key]
            if "external_files" not in merged and existing_project.get("external_files"):
                merged["external_files"] = list(existing_project["external_files"])
        return merged, {"is_patch": False}

    if existing_project is None:
        raise ValueError(
            "增量补丁（torchcode-project-patch/v1）只能用于更新已有项目；请在项目库点击目标项目的「AI 迭代」再粘贴。"
        )

    # 1. Inherit unchanged metadata
    merged: dict[str, Any] = {
        "schema_version": "torchcode-project-plan/v1",
        "project_id": raw_obj.get("project_id") or existing_project.get("id"),
        "title": str(raw_obj.get("title") or "").strip() or str(existing_project.get("title") or "TorchCode Project"),
        "slug": str(raw_obj.get("slug") or "").strip() or str(existing_project.get("slug") or ""),
        "description": (
            str(raw_obj.get("description") or "").strip()
            if "description" in raw_obj and str(raw_obj.get("description") or "").strip()
            else str(existing_project.get("description") or "")
        ),
        "title_en": str(raw_obj.get("title_en") or "").strip() or str(existing_project.get("title_en") or ""),
        "description_en": str(raw_obj.get("description_en") or "").strip() or str(existing_project.get("description_en") or ""),
        "study_plan_id": (
            raw_obj.get("study_plan_id")
            if raw_obj.get("study_plan_id") is not None
            else existing_project.get("study_plan_id")
        ),
        "env_mode": raw_obj.get("env_mode") or existing_project.get("env_mode") or "reuse",
        "code_source": raw_obj.get("code_source") or existing_project.get("code_source") or "passed_draft_or_solution",
        "external_source_dir": (
            str(raw_obj.get("external_source_dir") or "").strip()
            or str(existing_project.get("external_source_dir") or "").strip()
        ),
        "commands": {
            **(existing_project.get("commands") or {}),
            **(raw_obj.get("commands") if isinstance(raw_obj.get("commands"), dict) else {}),
        },
    }
    if isinstance(raw_obj.get("problems"), list):
        merged["problems"] = raw_obj["problems"]
    else:
        merged["problems"] = []
    if raw_obj.get("study_plan") is not None:
        merged["study_plan"] = raw_obj["study_plan"]

    # 2. Merge modules (preserve existing unless removed; append add_modules + any unreferenced new problems)
    remove_mod_tokens = {
        str(tok).strip().removeprefix("modules/").removesuffix(".py")
        for tok in (raw_obj.get("remove_modules") or [])
        if str(tok).strip()
    }
    existing_mods = [
        {
            "task_id": str(m.get("task_id") or ""),
            "module": str(m.get("module") or ""),
            "role": str(m.get("role") or m.get("title") or ""),
            "role_en": str(m.get("role_en") or ""),
        }
        for m in (existing_project.get("modules") or [])
        if m.get("task_id")
    ]
    explicit_full_modules = raw_obj.get("modules")
    add_modules_raw = raw_obj.get("add_modules") or []
    removed_modules_count = 0
    added_modules_count = 0

    if isinstance(explicit_full_modules, list) and explicit_full_modules and not add_modules_raw and not remove_mod_tokens:
        merged_modules = list(explicit_full_modules)
        existing_tid_set = {m["task_id"] for m in existing_mods}
        preserved_modules_count = sum(
            1 for m in merged_modules if isinstance(m, dict) and str(m.get("task_id") or "") in existing_tid_set
        )
        added_modules_count = max(0, len(merged_modules) - preserved_modules_count)
    else:
        kept_mods: list[dict[str, Any]] = []
        for m in existing_mods:
            if m["task_id"] in remove_mod_tokens or m["module"] in remove_mod_tokens:
                removed_modules_count += 1
                continue
            kept_mods.append(m)
        preserved_modules_count = len(kept_mods)
        merged_modules = list(kept_mods)
        seen_keys = {m.get("task_id") for m in merged_modules if m.get("task_id")}
        for item in add_modules_raw:
            if not isinstance(item, dict):
                continue
            ref = str(item.get("task_id") or item.get("problem_key") or "").strip()
            if not ref or ref in seen_keys:
                continue
            seen_keys.add(ref)
            merged_modules.append(item)
            added_modules_count += 1

    # Auto-wire any new problems in `problems` not yet listed in modules / add_modules
    referenced_problem_keys = {
        str(m.get("problem_key") or m.get("task_id") or "").strip()
        for m in merged_modules
        if isinstance(m, dict)
    }
    for prob in merged["problems"]:
        if not isinstance(prob, dict):
            continue
        pkey = str(prob.get("key") or "").strip()
        if pkey and pkey not in referenced_problem_keys:
            next_idx = len(merged_modules) + 1
            merged_modules.append(
                {
                    "problem_key": pkey,
                    "module": module_slug(prob, next_idx),
                    "role": str(prob.get("title") or pkey)[:240],
                }
            )
            referenced_problem_keys.add(pkey)
            added_modules_count += 1

    merged["modules"] = merged_modules

    # 3. Merge files: preserve all existing files, apply remove_files, apply surgical file_edits, upsert files
    file_map: dict[str, str] = {}
    file_order: list[str] = []
    for fitem in existing_project.get("files") or []:
        fpath = str(fitem.get("path") or "").strip()
        if fpath:
            file_map[fpath] = str(fitem.get("content") or "")
            file_order.append(fpath)

    removed_files: list[str] = []
    for rpath in raw_obj.get("remove_files") or []:
        cleaned = str(rpath or "").strip().replace("\\", "/").lstrip("/")
        if cleaned and cleaned in file_map:
            del file_map[cleaned]
            file_order = [p for p in file_order if p != cleaned]
            removed_files.append(cleaned)

    edited_files: list[dict[str, Any]] = []
    touched_paths: set[str] = set()
    for fpatch in raw_obj.get("file_edits") or []:
        if not isinstance(fpatch, dict):
            raise ValueError("file_edits 中的每一项都必须是包含 path 和 edits 的对象。")
        clean_path = _validate_project_file_path(str(fpatch.get("path") or ""))
        if clean_path not in file_map:
            raise ValueError(
                f"file_edits 目标文件 `{clean_path}` 不在当前项目中；若要新建该文件，请放到 `files` 数组中。"
            )
        edits_list = fpatch.get("edits")
        if not isinstance(edits_list, list) or not edits_list:
            raise ValueError(f"file_edits 中 `{clean_path}` 的 edits 不能为空。")
        new_content, applied_count = apply_file_edits(file_map[clean_path], edits_list, clean_path)
        file_map[clean_path] = new_content
        touched_paths.add(clean_path)
        edited_files.append({"path": clean_path, "edits": applied_count})

    upserted_files: list[str] = []
    for fitem in raw_obj.get("files") or []:
        if not isinstance(fitem, dict):
            continue
        clean_path = _validate_project_file_path(str(fitem.get("path") or ""))
        content = str(fitem.get("content") or "")
        if clean_path not in file_map:
            file_order.append(clean_path)
        file_map[clean_path] = content
        touched_paths.add(clean_path)
        upserted_files.append(clean_path)

    merged["files"] = [{"path": p, "content": file_map[p]} for p in file_order if p in file_map]
    preserved_files_count = sum(1 for p in file_order if p in file_map and p not in touched_paths)

    # 4. Merge external_files
    if isinstance(raw_obj.get("external_files"), list):
        merged["external_files"] = raw_obj["external_files"]
    else:
        remove_ext = {
            str(x).strip().replace("\\", "/").strip("/")
            for x in (raw_obj.get("remove_external_files") or [])
            if str(x).strip()
        }
        base_ext = [
            ef for ef in (existing_project.get("external_files") or [])
            if isinstance(ef, dict)
            and str(ef.get("dst") or ef.get("src") or "").strip("/") not in remove_ext
        ]
        add_ext = raw_obj.get("add_external_files") or []
        merged["external_files"] = [*base_ext, *(add_ext if isinstance(add_ext, list) else [])]

    patch_summary = {
        "is_patch": True,
        "preserved_modules_count": preserved_modules_count,
        "added_modules_count": added_modules_count,
        "removed_modules_count": removed_modules_count,
        "edited_files": edited_files,
        "upserted_files": upserted_files,
        "removed_files": removed_files,
        "preserved_files_count": preserved_files_count,
    }
    return merged, patch_summary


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
        for m in (project.get("modules") or [])
        if isinstance(m, dict) and str(m.get("task_id") or "") not in missing
    }
    dangling: dict[str, list[str]] = {}
    for item in (project.get("files") or []):
        if not isinstance(item, dict):
            continue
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
    tree_lines.append("├── outputs/   # Write experiment outputs here")
    if existing_ext:
        ext_names = [str(ef.get("dst") or ef.get("src") or "") for ef in existing_ext[:8] if isinstance(ef, dict)]
        suffix = f" (+{len(existing_ext) - 8} more)" if len(existing_ext) > 8 else ""
        tree_lines.append(f"└── (auto-copied external_files): {', '.join(ext_names)}{suffix}")
    else:
        tree_lines.append("└── data/")

    lines: list[str] = [
        "## Existing Project Context",
        f"- **Project ID**: `{existing_project.get('id', '')}` (name: `{existing_project.get('title', '')}`, directory: `{slug}/`)",
        "",
        "### Project Directory Layout",
        "```text",
        *tree_lines,
        "```",
    ]
    if existing_modules:
        lines.append("")
        lines.append("### Existing Modules and Public Signatures")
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
            lines.append(f"- **Existing `external_files`**. Use `add_external_files` for additions: {ext_preview}")
    dangling = find_dangling_module_refs(existing_project, missing_task_ids=missing)
    if deleted_modules or dangling:
        lines.append("")
        lines.append("### Deleted Modules and Dangling References to Clean Up")
        for mod in deleted_modules:
            lines.append(
                f"- `modules/{mod.get('module')}.py` (`task_id`: `{mod.get('task_id')}`) points to a deleted problem. "
                f"Add `\"{mod.get('task_id')}\"` to `remove_modules`."
            )
        for path, names in dangling.items():
            refs = ", ".join(f"`modules.{n}`" for n in names)
            lines.append(
                f"- `{path}` still references missing modules {refs}. Remove their imports and calls with `file_edits`. "
                "Keep the remaining workflow runnable within 30 seconds with `--preset smoke`."
            )
    if existing_files:
        lines.append("")
        lines.append("### Existing Scripts (use targeted `find` and `replace` operations in `file_edits`)")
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
            resolved_goal = f"Update the experiment script and module wiring in {project_name} without adding exercises."
        elif problem_count is not None and problem_count > 0:
            resolved_goal = f"Create {problem_count} new exercises from the reference material and update the experiment script in {project_name}."
        elif cleaned_source:
            resolved_goal = f"Add exercises from {source_name or 'the reference material'} and update the experiment script in {project_name}."
        else:
            resolved_goal = f"Update the experiment script and module wiring in {project_name}."
    else:
        resolved_goal = goal or f"Assemble these {len(ordered_ids)} TorchCode modules into a runnable local experiment."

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
                    f"- `import path`: `modules/{mod_name}.py` (import with `from modules.{mod_name} import ...`)\n"
                    f"- `code_source`: `{source_label}`\n\n"
                    f"```python\n{code.rstrip()}\n```"
                )
        elif is_structure_only:
            iface = extract_module_interface(code, str(task.get("description") or task.get("description_en") or ""))
            module_blocks.append(
                f"### `{mod_name}` — {title} (public signatures)\n"
                f"- `task_id`: `{task_id}`\n"
                f"- `import path`: `modules/{mod_name}.py` (import with `from modules.{mod_name} import ...`)\n\n"
                f"```python\n{iface}\n```"
            )
        else:
            module_blocks.append(
                f"### `{mod_name}` — {title}\n"
                f"- `task_id`: `{task_id}`\n"
                f"- `import path`: `modules/{mod_name}.py` (import with `from modules.{mod_name} import ...`)\n"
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
    if existing_project is not None:
        # Compact incremental patch schema: omits all unchanged metadata, existing modules, external_files, and unchanged code lines!
        patch_payload: dict[str, Any] = {
            "schema_version": "torchcode-project-patch/v1",
        }
        if problem_count != 0:
            patch_payload["problems"] = [canonical_new_problem]
            patch_payload["add_modules"] = [
                {
                    "problem_key": canonical_new_problem["key"],
                    "module": f"m{next_mod_idx:02d}_new_problem_module",
                    "role": "Role of this new exercise module",
                    "role_en": "English role of this new exercise module",
                }
            ]
        patch_payload["file_edits"] = [
            {
                "path": "experiment.py",
                "edits": [
                    {
                        "find": "Paste two to four lines that occur exactly once in experiment.py",
                        "replace": "Replacement for the matched code fragment",
                    }
                ],
            }
        ]
        patch_payload["files"] = [
            {
                "path": f"stages/s{next_mod_idx:02d}_helper.py",
                "content": "# Optional helper for new logic over 60 lines. Import and call it from experiment.py with one file edit. Omit files or use [] when adding none.\n",
            }
        ]
        schema_example = json.dumps(patch_payload, ensure_ascii=False, indent=2)
    else:
        example_modules: list[dict[str, Any]] = [
            {"task_id": m["task_id"], "module": m["module"], "role": m["title"][:60], "role_en": (m.get("title_en") or "")[:60]}
            for m in module_entries
        ]
        existing_ext_example = [
            {"src": "pyproject.toml", "dst": "pyproject.toml", "reason": "Optional: files to auto-copy locally from starter repo (omit or [] if none)"}
        ]
        schema_payload: dict[str, Any] = {
            "schema_version": "torchcode-project-plan/v1",
            "title": project_name,
            "title_en": "English project title",
            "slug": slug,
            "description": resolved_goal,
            "description_en": "English project description",
            "study_plan_id": request.study_plan_id,
            "env_mode": request.env_mode,
            "code_source": request.code_source,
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
        f"   - Reuse existing `\"Domain/Topic\"` labels for new exercises: {', '.join(category_hints[:36])}"
        if category_hints
        else '   - Use `"Domain/Topic"` for new exercise categories.'
    )
    if existing_project is not None:
        if problem_count == 0:
            problem_count_rule = "   - **Script and module wiring only**. Omit `problems` and `add_modules` or set them to `[]`. Include `file_edits` and any new helper `files`."
        elif problem_count is not None and problem_count > 0:
            problem_count_rule = (
                f"   - **Add exactly {problem_count} exercises**. Include {problem_count} complete TorchCode problems in the top-level `problems` array "
                "and one `add_modules` entry for each new module, such as `{\"problem_key\": \"<new-problem-key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`. List only new modules."
            )
        else:
            problem_count_rule = (
                "   - When the goal or source material calls for a new exercise, put its core implementation in a problem module. "
                "List only new problems in `problems` and only new modules in `add_modules` using `{\"problem_key\": \"<new-problem-key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`. Import and call these modules from `experiment.py` with `file_edits`. Omit `problems` and `add_modules` for a script-only patch."
            )
        iteration_problem_rules: list[str] = [
            "5. **Incremental patch format `torchcode-project-patch/v1`**",
            "   - **Omit unchanged data**. Skip unchanged `title`, `slug`, `description`, `commands`, `modules`, `external_files`, and scripts.",
            "   - **Use targeted `file_edits`** for scripts such as `experiment.py`. Give each edit a unique two- to four-line `find` anchor and a `replace` fragment. For new logic over 60 lines, add a helper in `files` and wire it in with one small edit.",
            "   - Use `remove_modules` or `remove_files` for removals and `add_external_files` for new reference files.",
            "6. **Add Companion Exercises**",
            problem_count_rule,
            *(
                [
                    f"   - Follow these authoring rules for new exercises.\n{PROBLEM_AUTHORING_SPEC}",
                    category_line,
                ]
                if problem_count != 0
                else []
            ),
            f"7. {JSON_STRICT_RULE}",
        ]
    else:
        iteration_problem_rules = [
            f"6. {JSON_STRICT_RULE}",
        ]

    all_clips = _collect_data_clips(request)
    data_section = _render_data_strategy_section(request, all_clips)
    source_section: list[str] = (
        [
            "## Reference Material and Assignment Requirements" + (" (first 48,000 characters)" if is_source_truncated else ""),
            *([f"- **Linked document**: `{source_name}`"] if source_name else []),
            "```text",
            source_excerpt,
            "```",
            "",
        ]
        if cleaned_source
        else []
    )

    heading = (
        f"# Update a TorchCode Project: {project_name}"
        if existing_project is not None
        else f"# Assemble a TorchCode Project: {project_name}"
    )
    output_instruction = (
        "Use the project context and reference material below. Return one valid `torchcode-project-patch/v1` JSON code block containing only the requested edits. Paste it into TorchCode to apply the patch."
        if existing_project is not None
        else "Use the modules and reference material below. Return one valid `torchcode-project-plan/v1` JSON code block to create the project in TorchCode."
    )

    bundle_md = "\n".join(
        [
            heading,
            "",
            f"> **Goal**: {resolved_goal}",
            *([f"> **Reference document**: `{source_name}`"] if source_name else []),
            "",
            output_instruction,
            "",
            "## Engineering Requirements",
            *_render_project_engineering_rules(env_note, include_preserve_modules=(existing_project is None)),
            *iteration_problem_rules,
            "",
            *existing_section,
            *data_section,
            *context_section,
            "## JSON Output Template" + (" (patch fields only)" if existing_project is not None else ""),
            "```json",
            schema_example,
            "```",
            "",
            *source_section,
            *(
                ["## Source Code for Selected Modules", "", *module_blocks, ""]
                if (is_structure_only and existing_project is not None and module_blocks)
                else (
                    []
                    if (is_structure_only and existing_project is not None)
                    else ["## Existing Module Source Code" if not is_structure_only else "## Existing Module Public Interfaces", "", *module_blocks, ""]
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
    count_phrase = str(problem_count) if problem_count is not None else "a suitable number of"
    resolved_goal = (
        request.goal.strip()
        or (
            f"Create {count_phrase} new exercises from {source_name or project_name} and update the experiment script in {project_name}."
            if existing_project is not None
            else f"Create {count_phrase} exercises from {source_name or project_name} and assemble them into a runnable local project."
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
        f"- Reuse existing `\"Domain/Topic\"` category labels: {', '.join(category_hints[:36])}"
        if category_hints
        else '- Use `"Domain/Topic"` category labels, for example `["推理、解码与量化/KV Cache"]` or `["算法与数据结构/DFS / BFS 与回溯"]`.'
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
            "role_en": "English role of the new companion module",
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
            "title_en": "English project title",
            "slug": slug,
            "description": preserved_content_desc,
            "description_en": "English project description",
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
        f"# Add Exercises and Update the Experiment in {project_name}"
        if existing_project is not None
        else "# Create TorchCode Exercises and a Runnable Project from Source Material"
    )
    modules_rule = (
        "2. **Keep existing modules and append one module per new problem**.\n"
        "   - Use the original `task_id` and `module` values for every existing module.\n"
        "   - Append one entry to `modules` for every new problem, such as `{\"problem_key\": \"<new-problem-key>\", \"module\": \"m0X_...\", \"role\": \"...\"}`."
        if existing_project is not None
        else "2. **Provide one module per problem**.\n"
        "   - Set `problem_key` to the exact problem `key`. Include a Python module name such as `m01_...` and a `role`."
    )

    bundle_md = "\n".join(
        [
            heading,
            "",
            f"> **Project name**: {project_name}",
            f"> **Experiment goal**: {resolved_goal}",
            *([f"> **Reference document**: `{source_name}`"] if source_name else []),
            "",
            f"Use the source material to design {count_phrase} progressive TorchCode exercises, with one core module each. Assemble the modules into a runnable experiment. Return one valid `torchcode-project-plan/v1` JSON code block to import the exercises and {'update' if existing_project is not None else 'create'} the project.",
            "",
            "## Engineering Requirements",
            f"1. **`problems` ({f'exactly {problem_count} exercises' if problem_count is not None else 'choose the count based on the source material'})**",
            f"   {PROBLEM_AUTHORING_SPEC}",
            category_line,
            modules_rule,
            *_render_project_engineering_rules(env_note, include_preserve_modules=False, start_index=3),
            f"7. {JSON_STRICT_RULE}",
            "",
            *existing_section,
            *data_lines,
            *context_section,
            "## JSON Output Template (include `problems`, `modules`, and `files`)",
            "```json",
            schema_example,
            "```",
            "",
            "## Source Material" + (" (first 48,000 characters)" if is_truncated else ""),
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


JSON_STRICT_RULE = (
    "**RFC 8259 JSON Output**. "
    "Return one complete JSON object. Omit comments, trailing commas, and surrounding commentary. "
    "Double backslashes inside JSON strings, including `\\\\cdot`, `\\\\frac`, `\\\\sum`, `\\\\sqrt`. Use forward slashes in paths. "
    "Encode string newlines as `\\n`. Prefer single quotes inside Python code strings. "
    "Ensure Python files, solutions, and tests pass Python 3.10+ syntax checks. Use raw strings for regex and LaTeX literals to avoid `SyntaxWarning`."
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
        f"{n}. **Reuse exercise modules and portable paths**. Import with `from modules.<module> import ...` in `experiment.py` or `adapters.py`. The runner adds the project and copied packages to `PYTHONPATH`. Avoid absolute local paths. Leave `run.py`, `run.sh`, `run.cmd`, `check_env.py`, `manifest.json`, and `modules/*` to TorchCode.",
        f"{n + 1}. **CLI and presets**. Use `argparse` to accept `--preset {{smoke,full}}`, `--device {{auto,cpu,cuda,mps}}`, and optional `--data <path>` in `experiment.py`.\n"
        "   - `--preset smoke` runs the whole experiment on CPU within 30 seconds and writes `outputs/metrics.json`.\n"
        "   - `--preset full` runs at full scale, using `--data` when available. With `--device auto`, choose CUDA, MPS, or CPU in that order.",
        f"{n + 2}. **Bilingual project metadata**. Always include English `title_en` and `description_en` for the project and `role_en` for every module, even when `title`, `description`, and `role` are Chinese, so English mode never shows Chinese project text.",
        f"{n + 3}. **PyTorch 2.x, GPU behavior, and output files**. {env_note}\n"
        "   - Write outputs under the project's `outputs/`. Set `OUTPUT_DIR = Path(os.environ.get('TORCHCODE_OUTPUT_DIR') or (Path(__file__).resolve().parent / 'outputs'))` and call `OUTPUT_DIR.mkdir(parents=True, exist_ok=True)`.\n"
        "   - On CUDA, enable TF32 with `torch.set_float32_matmul_precision('high')`. When sweeping large batches or sequences, catch `torch.cuda.OutOfMemoryError`, call `torch.cuda.empty_cache()`, record `oom`, and continue.",
    ]
    if include_preserve_modules:
        rules.append(
            f"{n + 4}. **Retain the original `task_id` and `module` values**. Use task IDs from the supplied context."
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
        f"- **Local read-only repository path**: `{ext_dir}`"
        + (f" (WSL2 path: `{wsl_ext}`)" if wsl_ext and wsl_ext != ext_dir else "")
        if ext_dir
        else ""
    )
    lines: list[str] = [
        "## Read-Only Reference Repository",
        *([path_line] if path_line else []),
        "  1. Use the repository as a read-only copy source. Keep the environment and outputs inside their designated project paths.",
        "  2. Read the directory tree and configuration such as `pyproject.toml`. Reuse existing packages and module signatures.",
        "  3. Declare files to copy by relative path in `external_files`. For example, `[{\"src\": \"cs336-basics/pyproject.toml\", \"dst\": \"cs336-basics/pyproject.toml\", \"reason\": \"dependency configuration\"}]`. TorchCode copies those files locally with `python3`.",
        "  4. Keep the result concise and return only the JSON output.",
        "",
    ]
    if tree:
        lines.extend([
            "### Reference Repository Layout",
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
            f"### Reference File {idx}: `{item.path.strip()}`",
            "```text",
            snippet,
            "```",
            "",
        ])
    return lines


def _render_data_strategy_section(request: ProjectExportRequest, all_clips: list[DataClipInput]) -> list[str]:
    if request.data_mode == "none":
        return [
            "## Data Strategy: No External Dataset (`none`)",
            "- Verify numerical behavior of the algorithm or the model's forward and backward passes using local test inputs.",
            "",
        ]
    if request.data_mode == "real" and (all_clips or request.data_dir.strip()):
        data_section = [
            f"## Data Strategy: Local Dataset ({len(all_clips)} files, browser excerpts up to 4 KB each)",
            *([f"- Local data directory: `{request.data_dir.strip()}`"] if request.data_dir.strip() else []),
            "- Accept optional `--data <dir_or_file>` in `experiment.py` and scan `./data/`. If local files exist, use the first small batches for the 30-second smoke run and stream or memory-map the full dataset for training and evaluation. Fall back to a tiny synthetic dataset when no local files exist.",
        ]
        if all_clips:
            data_section.append("")
            data_section.append("| # | File | Original size | Local path |")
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
                        f"### Sample Excerpt {idx_c}: `{clip.filename or f'file_{idx_c}'}`",
                        "```text",
                        clip.preview_text[:4096].rstrip(),
                        "```",
                    ])
        data_section.append("")
        return data_section
    return [
        "## Data Strategy: Synthetic Data (`synthetic`)",
        "- Generate reproducible synthetic data in `experiment.py`. Accept optional `--data <path>` for a local file or directory. Complete smoke runs offline within 30 seconds.",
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
                        role_en=str(prob.get("title_en") or "")[:240],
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
                "role_en": mod.role_en.strip() or str(task.get("title_en") or ""),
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
        "title_en": plan.title_en.strip(),
        "description": plan.description.strip(),
        "description_en": plan.description_en.strip(),
        "study_plan_id": plan.study_plan_id,
        "env_mode": plan.env_mode,
        "code_source": plan.code_source,
        "modules": [{"task_id": m["task_id"], "module": m["module"], "role": m["role"], "role_en": m["role_en"]} for m in normalized_modules],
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
            "title_en": stored_values["title_en"],
            "slug": slug,
            "description": stored_values["description"],
            "description_en": stored_values["description_en"],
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

    custom_files: list[dict[str, str]] = [
        f for f in (project.get("files") or []) if isinstance(f, dict)
    ]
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
    for idx, entry in enumerate(project.get("modules") or [], start=1):
        if not isinstance(entry, dict) or not entry.get("task_id"):
            continue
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
            raw_file_path = str(file_item.get("path") or "").strip()
            if not raw_file_path:
                continue
            add_text(_validate_project_file_path(raw_file_path), str(file_item.get("content") or ""))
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
