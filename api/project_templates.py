"""Standalone file and script template renderers for exported TorchCode local projects."""

from __future__ import annotations

import json
import re
from typing import Any

PIP_PACKAGE_ALIASES = {
    "PIL": "pillow",
    "yaml": "pyyaml",
    "sklearn": "scikit-learn",
    "cv2": "opencv-python",
    "bs4": "beautifulsoup4",
    "dotenv": "python-dotenv",
}


def slugify_name(text: str, fallback: str = "torchcode-project") -> str:
    ascii_part = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    if ascii_part:
        return ascii_part[:48].strip("-") or fallback
    return fallback


def extract_signature_summary(description: str) -> str:
    text = (description or "").strip()
    if not text:
        return ""
    sig_match = re.search(r"###\s*Signature\s*\n```python\s*\n(.*?)```", text, re.DOTALL | re.IGNORECASE)
    if sig_match:
        return sig_match.group(1).strip()
    first_para = text.split("\n\n", 1)[0].strip()
    return first_para[:240]


def normalize_local_python(raw: str) -> str:
    """Extract a clean python executable path from a direct path or pasted activation command."""
    text = (raw or "").strip().replace("\r", " ").replace("\n", " ")
    if not text:
        return ""
    win_act = re.search(
        r"([A-Za-z]:[\\/][^\"';)>\r\n]+?)[\\/]Scripts[\\/](?:Activate\.ps1|activate(?:\.bat)?)",
        text,
        re.IGNORECASE,
    )
    if win_act:
        root = win_act.group(1).strip().strip('"').strip("'").replace("/", "\\").rstrip("\\")
        return f"{root}\\Scripts\\python.exe"
    posix_act = re.search(r"(/[^\s\"';)>\r\n]+?)/bin/activate\b", text)
    if posix_act:
        return f"{posix_act.group(1).rstrip('/')}/bin/python"
    win_py = re.search(r"([A-Za-z]:[\\/][^\"';)>\r\n]+?python(?:\d+(?:\.\d+)?)?\.exe)", text, re.IGNORECASE)
    if win_py:
        return win_py.group(1).strip().strip('"').strip("'").replace("/", "\\")
    posix_py = re.search(r"(/[^\s\"';)>\r\n]+?/python(?:\d+(?:\.\d+)?)?)\b", text)
    if posix_py:
        return posix_py.group(1).strip()
    # Reject raw shell commands without a concrete interpreter path so run.cmd never executes garbage.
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


def _render_module_file(task: dict[str, Any], code: str, source_label: str) -> str:
    title = str(task.get("title") or task.get("id") or "")
    title_en = str(task.get("title_en") or "")
    status = str((task.get("progress") or {}).get("status") or "todo")
    sig = extract_signature_summary(str(task.get("description") or task.get("description_en") or ""))
    header_lines = [
        f"TorchCode module: {title}" + (f" ({title_en})" if title_en and title_en != title else ""),
        f"task_id: {task.get('id', '')} | status: {status} | code_source: {source_label}",
    ]
    if sig:
        header_lines.extend(["", "Reference signature / summary:", sig])
    # Use a raw docstring and neutralize triple double-quotes / trailing backslash so LaTeX like \cdot never emits SyntaxWarning
    doc_body = "\n".join(header_lines).replace('"""', "'''")
    if doc_body.endswith("\\"):
        doc_body += " "
    return f'r"""{doc_body}\n"""\n\n' + code.rstrip() + "\n"


def _render_requirements_txt(third_party: list[str]) -> str:
    lines = [
        "# Auto-generated external dependencies for TorchCode exported project.",
        "# Install lightweight packages without overwriting an existing GPU PyTorch:",
        "#   pip install -r requirements.txt",
        "",
    ]
    has_torch = "torch" in third_party
    if has_torch:
        lines.extend([
            "# torch is intentionally commented out so pip won't replace your CUDA/CPU build.",
            "# Install manually if missing: https://pytorch.org/get-started/locally/",
            "# torch",
        ])
    others = sorted({PIP_PACKAGE_ALIASES.get(pkg, pkg) for pkg in third_party if pkg != "torch"})
    lines.extend(others)
    if not others and not has_torch:
        lines.append("# No third-party packages required (Python standard library only).")
    return "\n".join(lines) + "\n"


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
    # Strict separation: UV_PROJECT_DIR comes only from local_python, never from external_source_dir.
    uv_dir = _extract_uv_project_dir(hint)
    ext_dir = (external_source_dir or "").strip()
    posix_py = hint.split()[0] if (hint.startswith("~/") or hint.startswith("/")) else ""
    lines = [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "# Ensure user tool bins (uv, cargo, conda) are on PATH even in non-login shells (e.g. `bash run.sh` from PowerShell)",
        'export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.rye/shims:$HOME/miniconda3/bin:$HOME/anaconda3/bin:/usr/local/bin:$PATH"',
        "export PYTHONUNBUFFERED=1",
        "export PYTHONUTF8=1",
        'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'cd "$SCRIPT_DIR"',
        f'FAST_VENV="$HOME/.local/share/torchcode-venvs/{safe_slug}"',
        "",
        "_run_auto_venv() {",
        '  for cand in "$HOME"/assignment*/.venv/bin/python "$HOME"/*/.venv/bin/python "$HOME"/.local/share/torchcode-venvs/*/bin/python; do',
        '    if [ -x "$cand" ] && "$cand" -c "import torch, numpy" >/dev/null 2>&1; then',
        '      echo "[torchcode] 自动复用本机 WSL2 GPU/PyTorch 环境: $cand"',
        '      exec "$cand" -u "$SCRIPT_DIR/run.py" "$@"',
        "    fi",
        "  done",
        '  for cand in "$HOME"/assignment*/.venv/bin/python "$HOME"/*/.venv/bin/python "$HOME"/.local/share/torchcode-venvs/*/bin/python; do',
        '    if [ -x "$cand" ] && "$cand" -c "import numpy" >/dev/null 2>&1; then',
        '      echo "[torchcode] 自动复用本机 WSL2 Python 环境: $cand"',
        '      exec "$cand" -u "$SCRIPT_DIR/run.py" "$@"',
        "    fi",
        "  done",
        '  exec python3 -u "$SCRIPT_DIR/run.py" "$@"',
        "}",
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
                'if command -v uv >/dev/null 2>&1 && [ -d "$UV_PROJECT_DIR" ]; then',
                '  exec uv run --project "$UV_PROJECT_DIR" python -u "$SCRIPT_DIR/run.py" "$@"',
                "fi",
                'echo "[torchcode] Configured uv env ($UV_PROJECT_DIR) not found; falling back to auto-discovery..." >&2',
                '_run_auto_venv "$@"',
            ])
        else:
            lines.extend([
                'case "$SCRIPT_DIR" in /mnt/*) export UV_PROJECT_ENVIRONMENT="$FAST_VENV" ;; esac',
                'if [ -x "$FAST_VENV/bin/python" ] && [ "${TORCHCODE_FORCE_SYNC:-0}" != "1" ]; then',
                '  exec "$FAST_VENV/bin/python" -u "$SCRIPT_DIR/run.py" "$@"',
                'elif command -v uv >/dev/null 2>&1; then',
                '  exec uv run python -u "$SCRIPT_DIR/run.py" "$@"',
                'elif [ -x "$SCRIPT_DIR/.venv/bin/python" ]; then',
                '  exec "$SCRIPT_DIR/.venv/bin/python" -u "$SCRIPT_DIR/run.py" "$@"',
                "else",
                '  _run_auto_venv "$@"',
                "fi",
            ])
    elif posix_py:
        lines.append(f"PY_BIN={_to_bash_path_expr(posix_py)}")
        lines.extend([
            'if [ -x "$PY_BIN" ]; then',
            '  exec "$PY_BIN" -u "$SCRIPT_DIR/run.py" "$@"',
            "fi",
            'echo "[torchcode] Configured interpreter ($PY_BIN) not found; falling back to auto-discovery..." >&2',
            '_run_auto_venv "$@"',
        ])
    else:
        lines.extend([
            'case "$SCRIPT_DIR" in /mnt/*) export UV_PROJECT_ENVIRONMENT="$FAST_VENV" ;; esac',
            'if [ -x "$FAST_VENV/bin/python" ]; then',
            '  exec "$FAST_VENV/bin/python" -u "$SCRIPT_DIR/run.py" "$@"',
            'elif [ -x "$SCRIPT_DIR/.venv/bin/python" ]; then',
            '  exec "$SCRIPT_DIR/.venv/bin/python" -u "$SCRIPT_DIR/run.py" "$@"',
            'elif command -v uv >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/pyproject.toml" ]; then',
            '  exec uv run python -u "$SCRIPT_DIR/run.py" "$@"',
            "else",
            '  _run_auto_venv "$@"',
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
import shutil
import sys
import sysconfig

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
        if cuda_ok and platform.system() == "Linux":
            inc_dir = sysconfig.get_path("include") or ""
            has_py_h = bool(inc_dir) and (Path(inc_dir) / "Python.h").is_file()
            has_cc = bool(shutil.which("gcc") or shutil.which("clang"))
            if has_py_h and has_cc:
                print(f"Triton : [OK] Python.h + C compiler ready for torch.compile ({{inc_dir}})")
            else:
                ver = f"{{sys.version_info.major}}.{{sys.version_info.minor}}"
                missing_tools = []
                if not has_py_h:
                    missing_tools.append(f"python{{ver}}-dev (missing {{inc_dir}}/Python.h)")
                if not has_cc:
                    missing_tools.append("build-essential (gcc)")
                print(f"Triton : [WARN] torch.compile / Inductor requires: {{', '.join(missing_tools)}}")
                print(f"         Fix in WSL2/Linux: sudo apt update && sudo apt install -y python{{ver}}-dev build-essential")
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


def _discover_pythonpath_entries() -> list[str]:
    entries: list[str] = [str(ROOT)]
    for child in sorted(ROOT.iterdir()):
        if not child.is_dir() or child.name.startswith(".") or child.name in ("modules", "outputs", "data", "__pycache__"):
            continue
        if (child / "pyproject.toml").is_file() or (child / "setup.py").is_file():
            entries.append(str(child))
            src_dir = child / "src"
            if src_dir.is_dir():
                entries.append(str(src_dir))
    return entries


def _child_env() -> dict[str, str]:
    env = dict(os.environ)
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONUTF8"] = "1"
    env["TORCHCODE_PROJECT_ROOT"] = str(ROOT)
    env["TORCHCODE_OUTPUT_DIR"] = str(OUTPUT_DIR)
    extra_paths = _discover_pythonpath_entries()
    existing_pp = env.get("PYTHONPATH", "")
    merged = [p for p in extra_paths if p] + ([existing_pp] if existing_pp else [])
    env["PYTHONPATH"] = os.pathsep.join(merged)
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
    for extra in _discover_pythonpath_entries():
        if extra not in sys.path:
            sys.path.insert(0, extra)
    failed = 0
    for name in MODULES:
        try:
            importlib.import_module(f"modules.{{name}}")
            print(f"[PASS] import modules.{{name}}")
        except Exception as exc:
            print(f"[FAIL] import modules.{{name}}: {{exc}}")
            failed += 1
    passed = len(MODULES) - failed
    print(f"Module imports: {{passed}}/{{len(MODULES)}} passed.")
    return 1 if failed else 0


def cmd_experiment(preset: str, device: str, data_path: str, from_dir: str) -> int:
    sync_external_files(from_dir, quiet_if_present=True)
    entry = ROOT / "experiment.py"
    if not entry.is_file():
        print("No experiment.py assembled yet.")
        print("Next step: hand this folder + COMPOSE_PROMPT.md to your AI to generate experiment.py.")
        return 0
    cmd = [sys.executable, "-u", str(entry), "--preset", preset, "--device", device]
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
    mode_note = (
        "Reuse your existing WSL2/Linux uv or local PyTorch environment (zero reinstall)."
        if env_mode == "reuse"
        else "Uses an isolated native Linux `.venv` under `~/.local/share/torchcode-venvs/<slug>`."
    )
    return "\n".join([
        f"# {project_name}",
        "",
        f"> Exported from TorchCode ({module_count} modules)." + (f" {goal.strip()}" if goal.strip() else ""),
        f"> Runtime strategy: {mode_note}",
        "",
        "## Quick Start",
        "",
        "### WSL2 / Linux / macOS (Recommended)",
        "```bash",
        "bash run.sh check          # Verify Python, PyTorch/CUDA, and Triton Python.h headers",
        "bash run.sh test           # Import-verify every module in modules/",
        "bash run.sh smoke          # Fast CPU end-to-end smoke check (<=30s)",
        "bash run.sh full           # Full-scale run (auto-selects CUDA/MPS/CPU)",
        "```",
        "",
        "### Windows PowerShell / CMD",
        "```powershell",
        ".\\run.cmd check",
        ".\\run.cmd smoke",
        ".\\run.cmd full",
        "```",
        "",
        "Or click **本机直跑 (Local Companion)** directly inside TorchCode Web for live streaming output.",
        "",
        "## Layout",
        "",
        "- `modules/`: Your live TorchCode implementations (exported with warning-free raw docstrings).",
        "- `experiment.py`: Unified CLI entry (`--preset smoke|full`, `--device auto|cpu|cuda|mps`, `--data <path>`).",
        "- `run.py` / `run.sh` / `run.cmd`: Cross-platform single-command runner (auto-adds project & synced subpackages to `PYTHONPATH`).",
        "- `check_env.py`: Pre-flight checker for packages, CUDA GPU, and `torch.compile` / Triton headers.",
        "- `outputs/`: All metrics, traces, and checkpoints written strictly inside this project directory.",
        "",
    ])
