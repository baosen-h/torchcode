"""TorchCode Local Companion Runner (`torchcode-local` v1.5).

Zero-dependency localhost HTTP bridge connecting TorchCode Web to your local
multi-language runtime (Python / PyTorch / WSL2 + RTX GPU / Rust / C++ / Node.js / CUDA):
  - GET  /health         — detect OS, WSL2, GPU, uv, and installed language toolchains
  - GET  /discover-envs  — auto-scan verified WSL2/uv and local Python environments
  - POST /run            — unpack full exported zip (or files) and run via WSL2/Python/Cargo/Node/Make with unbuffered live logs
  - GET  /jobs/<id>      — poll live stdout/stderr stream and exit status

Usage:
    python scripts/torchcode_local.py [--host 127.0.0.1] [--port 4190]
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import platform
import re
import shutil
import subprocess
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from uuid import uuid4

RUNS_ROOT = Path.home() / ".torchcode" / "runs"
ALLOWED_ORIGIN_RE = re.compile(
    r"^(https://torchcode\.duckdns\.org|http://127\.0\.0\.1(:\d+)?|http://localhost(:\d+)?)$"
)
SAFE_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")
MAX_LOG_CHARS = 128_000

_JOBS_LOCK = threading.Lock()
_JOBS: dict[str, dict[str, Any]] = {}
_JOB_PROCS: dict[str, subprocess.Popen[bytes]] = {}
_RUNTIME_CACHE_LOCK = threading.Lock()
_RUNTIME_CACHE: tuple[float, dict[str, Any]] | None = None
_RUNTIME_CACHE_TTL_SECONDS = 30.0


def decode_mixed_output(raw: bytes) -> str:
    """Decode mixed Windows wsl.exe UTF-16LE warnings and Linux UTF-8 subprocess lines cleanly."""
    if not raw:
        return ""
    # Windows wsl.exe prints system notices (e.g. localhost proxy warning) in UTF-16LE with NUL bytes.
    if b"\x00" in raw:
        # Handle UTF-16LE BOM or dominant null-byte interleaving
        if raw.startswith(b"\xff\xfe") or raw.count(b"\x00") >= max(2, len(raw) // 5):
            # Pad odd byte length safely before UTF-16LE decoding
            buf = raw + (b"\x00" if len(raw) % 2 == 1 else b"")
            text = buf.decode("utf-16-le", errors="replace").lstrip("\ufeff")
            return text.replace("\x00", "")
        raw = raw.replace(b"\x00", b"")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        try:
            return raw.decode("gbk")
        except UnicodeDecodeError:
            return raw.decode("utf-8", errors="replace")


def detect_runtime_info(force_refresh: bool = False) -> dict[str, Any]:
    global _RUNTIME_CACHE
    now = time.monotonic()
    with _RUNTIME_CACHE_LOCK:
        if not force_refresh and _RUNTIME_CACHE is not None and (now - _RUNTIME_CACHE[0]) < _RUNTIME_CACHE_TTL_SECONDS:
            return dict(_RUNTIME_CACHE[1])

    wsl_bin = shutil.which("wsl")
    uv_bin = shutil.which("uv")
    gpu_name = ""
    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi:
        try:
            proc = subprocess.run(
                [nvidia_smi, "--query-gpu=name", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3,
            )
            if proc.returncode == 0:
                gpu_name = (proc.stdout.strip().splitlines() or [""])[0].strip()
        except (OSError, subprocess.SubprocessError):
            gpu_name = ""

    toolchains: list[str] = []
    if shutil.which("python") or shutil.which("python3"):
        toolchains.append("Python")
    if uv_bin:
        toolchains.append("uv")
    if wsl_bin:
        toolchains.append("WSL2")
    if gpu_name:
        toolchains.append("CUDA GPU")
    if shutil.which("node"):
        toolchains.append("Node.js")
    if shutil.which("cargo") or shutil.which("rustc"):
        toolchains.append("Rust")
    if shutil.which("g++") or shutil.which("clang++") or shutil.which("cl"):
        toolchains.append("C/C++")
    if shutil.which("go"):
        toolchains.append("Go")
    if shutil.which("nvcc"):
        toolchains.append("NVCC")

    info = {
        "ok": True,
        "service": "torchcode-local",
        "version": "1.5",
        "platform": platform.system(),
        "wsl_available": bool(wsl_bin),
        "uv_available": bool(uv_bin),
        "gpu_name": gpu_name or None,
        "toolchains": toolchains,
        "workspace_root": str(RUNS_ROOT),
    }
    with _RUNTIME_CACHE_LOCK:
        _RUNTIME_CACHE = (time.monotonic(), info)
    return dict(info)


def _short_gpu_label(gpu_name: str | None) -> str:
    raw = (gpu_name or "").strip()
    if not raw:
        return "CPU"
    short = raw.replace("NVIDIA GeForce ", "").replace("NVIDIA ", "").replace(" Laptop GPU", "").strip()
    return short or raw


def discover_local_environments() -> list[dict[str, Any]]:
    """Auto-scan verified WSL2/uv and local Python environments without redundant noise."""
    discovered: list[dict[str, Any]] = []
    seen_commands: set[str] = set()
    info = detect_runtime_info()
    gpu_short = _short_gpu_label(info.get("gpu_name"))

    if info["wsl_available"]:
        scan_script = (
            'printf "HOME|%s\\n" "$HOME"\n'
            '_probe_py() {\n'
            '  "$1" -c "import importlib.util, sysconfig, os; '
            't=bool(importlib.util.find_spec(\'torch\')); '
            'inc=sysconfig.get_path(\'include\') or \'\'; '
            'h=os.path.isfile(os.path.join(inc, \'Python.h\')); '
            'print(f\'{int(t)}{int(h)}\')" 2>/dev/null || echo "00"\n'
            '}\n'
            'for d in "$HOME"/*; do\n'
            '  if [ -x "$d/.venv/bin/python" ] && [ -f "$d/pyproject.toml" ]; then\n'
            '    printf "UV_DIR|%s|%s\\n" "$d" "$(_probe_py "$d/.venv/bin/python")"\n'
            '  elif [ -x "$d/.venv/bin/python" ]; then\n'
            '    printf "VENV_PY|%s/.venv/bin/python|%s\\n" "$d" "$(_probe_py "$d/.venv/bin/python")"\n'
            '  fi\n'
            'done\n'
            'for d in "$HOME"/.local/share/torchcode-venvs/*; do\n'
            '  if [ -x "$d/bin/python" ]; then\n'
            '    printf "ISOLATED_PY|%s/bin/python|%s\\n" "$d" "$(_probe_py "$d/bin/python")"\n'
            '  fi\n'
            'done\n'
        )
        try:
            scan_env = os.environ.copy()
            scan_env["WSL_UTF8"] = "1"
            proc = subprocess.run(
                ["wsl", "bash", "-s"],
                input=scan_script.encode("utf-8"),
                env=scan_env,
                capture_output=True,
                timeout=12,
            )
            if proc.returncode == 0:
                stdout_text = decode_mixed_output(proc.stdout)
                wsl_home = ""
                uv_dirs: list[tuple[str, str]] = []
                venv_pys: list[tuple[str, str]] = []
                isolated_pys: list[tuple[str, str]] = []
                for line in stdout_text.splitlines():
                    if "|" not in line:
                        continue
                    parts = [part.strip() for part in line.split("|")]
                    kind = parts[0]
                    raw_path = parts[1] if len(parts) > 1 else ""
                    flags = parts[2] if len(parts) > 2 else "00"
                    if kind == "HOME":
                        wsl_home = raw_path
                    elif kind == "UV_DIR" and raw_path:
                        uv_dirs.append((raw_path, flags))
                    elif kind == "VENV_PY" and raw_path:
                        venv_pys.append((raw_path, flags))
                    elif kind == "ISOLATED_PY" and raw_path:
                        isolated_pys.append((raw_path, flags))

                def _tilde(p: str) -> str:
                    return p.replace(wsl_home, "~", 1) if wsl_home and p.startswith(wsl_home) else p

                def _cap_suffix(flags: str) -> str:
                    has_torch = len(flags) >= 1 and flags[0] == "1"
                    has_py_h = len(flags) >= 2 and flags[1] == "1"
                    if has_torch and has_py_h:
                        return "PyTorch + Triton 就绪"
                    if has_torch:
                        return "PyTorch 就绪（缺 Python.h）"
                    return "Python"

                for raw_path, flags in uv_dirs:
                    display_path = _tilde(raw_path)
                    cmd = f"cd {display_path} && uv run"
                    if cmd not in seen_commands:
                        seen_commands.add(cmd)
                        discovered.append({
                            "name": f"WSL2 · {Path(raw_path).name}",
                            "kind": "wsl-uv",
                            "command": cmd,
                            "note": f"{gpu_short} · {_cap_suffix(flags)}",
                            "isDefault": len(discovered) == 0,
                        })
                for raw_path, flags in venv_pys:
                    display_path = _tilde(raw_path)
                    if display_path not in seen_commands:
                        seen_commands.add(display_path)
                        discovered.append({
                            "name": f"WSL2 · {Path(raw_path).parent.parent.parent.name}",
                            "kind": "wsl-venv",
                            "command": display_path,
                            "note": f"{gpu_short} · {_cap_suffix(flags)}",
                            "isDefault": len(discovered) == 0,
                        })
                # Only surface auto-created torchcode-venvs when no primary WSL2 uv/venv exists
                if not uv_dirs and not venv_pys:
                    for raw_path, flags in isolated_pys:
                        display_path = _tilde(raw_path)
                        if display_path not in seen_commands:
                            seen_commands.add(display_path)
                            discovered.append({
                                "name": f"WSL2 · {Path(raw_path).parent.parent.name}",
                                "kind": "wsl-venv",
                                "command": display_path,
                                "note": f"{gpu_short} · {_cap_suffix(flags)}",
                                "isDefault": len(discovered) == 0,
                            })
        except (OSError, subprocess.SubprocessError):
            pass

    py_bin = shutil.which("python") or shutil.which("python3")
    if py_bin and "windowsapps" not in py_bin.lower() and py_bin not in seen_commands:
        seen_commands.add(py_bin)
        parent_name = Path(py_bin).parent.name
        label = f"Windows · {parent_name}" if platform.system() == "Windows" and parent_name else f"{platform.system()} · 默认 Python"
        discovered.append({
            "name": label,
            "kind": "windows" if platform.system() == "Windows" else "wsl-venv",
            "command": py_bin,
            "note": "系统 Python 解释器",
            "isDefault": len(discovered) == 0,
        })

    return discovered


def safe_relpath(raw: str) -> Path:
    cleaned = raw.replace("\\", "/").lstrip("/")
    rel = Path(cleaned)
    if rel.is_absolute() or ".." in rel.parts:
        raise ValueError(f"unsafe relative path: {raw}")
    return rel


def to_wsl_path(path: Path) -> str:
    resolved = str(path.resolve())
    if len(resolved) >= 2 and resolved[1] == ":":
        drive = resolved[0].lower()
        rest = resolved[2:].replace("\\", "/")
        return f"/mnt/{drive}{rest}"
    return resolved.replace("\\", "/")


def unpack_project_workspace(project_dir: Path, payload: dict[str, Any]) -> None:
    project_dir.mkdir(parents=True, exist_ok=True)
    zip_b64 = payload.get("zip_base64")
    if isinstance(zip_b64, str) and zip_b64.strip():
        raw_zip = base64.b64decode(zip_b64)
        with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
            names = [n for n in zf.namelist() if not n.endswith("/")]
            roots = {Path(n).parts[0] for n in names if len(Path(n).parts) > 1}
            strip_prefix = f"{next(iter(roots))}/" if len(roots) == 1 and all(n.startswith(f"{next(iter(roots))}/") for n in names) else ""
            for info in zf.infolist():
                if info.is_dir():
                    continue
                member = info.filename[len(strip_prefix):] if strip_prefix and info.filename.startswith(strip_prefix) else info.filename
                if not member:
                    continue
                rel = safe_relpath(member)
                dest = (project_dir / rel).resolve()
                if not str(dest).startswith(str(project_dir.resolve())):
                    raise ValueError(f"zip member escapes project dir: {info.filename}")
                dest.parent.mkdir(parents=True, exist_ok=True)
                content = zf.read(info)
                if dest.suffix == ".sh":
                    content = content.replace(b"\r\n", b"\n")
                dest.write_bytes(content)
        return

    files = payload.get("files") or []
    if not isinstance(files, list):
        raise ValueError("files must be a list")
    for item in files:
        if not isinstance(item, dict) or not item.get("path"):
            continue
        rel = safe_relpath(str(item["path"]))
        dest = (project_dir / rel).resolve()
        if not str(dest).startswith(str(project_dir.resolve())):
            raise ValueError(f"path escapes project dir: {item['path']}")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(str(item.get("content") or ""), encoding="utf-8", newline="\n")


def _probe_windows_python(py_path: str) -> bool:
    """Verify a Windows python.exe actually exists and executes cleanly (guards against broken uv venvs and WindowsApps stubs)."""
    cleaned = (py_path or "").strip().strip('"').strip("'")
    if not cleaned or "windowsapps" in cleaned.lower() or not re.match(r"^[A-Za-z]:[\\/].*\.exe$", cleaned, re.IGNORECASE):
        return False
    if not Path(cleaned).is_file():
        return False
    try:
        proc = subprocess.run([cleaned, "--version"], capture_output=True, timeout=4)
        return proc.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def resolve_project_command(project_dir: Path, mode: str, local_python: str = "") -> tuple[list[str], str]:
    """Select the right multi-language runner command for the unpacked workspace."""
    has_run_sh = (project_dir / "run.sh").is_file()
    has_run_py = (project_dir / "run.py").is_file()
    has_cargo = (project_dir / "Cargo.toml").is_file()
    has_pkg_json = (project_dir / "package.json").is_file()
    has_makefile = (project_dir / "Makefile").is_file()
    wsl_bin = shutil.which("wsl")

    if platform.system() == "Windows" and has_run_py and _probe_windows_python(local_python):
        win_py = local_python.strip().strip('"').strip("'")
        return [win_py, "-u", "run.py", mode], f"Windows · {Path(win_py).parent.parent.name} · run.py {mode}"
    if platform.system() == "Windows" and wsl_bin and has_run_sh:
        wsl_dir = to_wsl_path(project_dir)
        return [wsl_bin, "bash", "-lc", f"cd '{wsl_dir}' && PYTHONUNBUFFERED=1 bash run.sh {mode}"], f"WSL2 · bash run.sh {mode}"
    if has_run_sh and shutil.which("bash"):
        return ["bash", "run.sh", mode], f"bash run.sh {mode}"
    if has_run_py:
        return [shutil.which("python") or "python", "-u", "run.py", mode], f"python -u run.py {mode}"
    if has_cargo and shutil.which("cargo"):
        sub = ["test"] if mode == "test" else (["run"] if mode == "smoke" else ["run", "--release"])
        return ["cargo", *sub], f"cargo {' '.join(sub)}"
    if has_pkg_json and shutil.which("npm"):
        sub = ["test"] if mode == "test" else ["run", mode]
        return ["npm", *sub], f"npm {' '.join(sub)}"
    if has_makefile and shutil.which("make"):
        return ["make", mode], f"make {mode}"
    raise ValueError("项目包中未找到可识别的入口（run.sh / run.py / Cargo.toml / package.json / Makefile）。")


def start_project_job(payload: dict[str, Any]) -> dict[str, Any]:
    slug = SAFE_SLUG_RE.sub("-", str(payload.get("slug") or "project").strip()).strip("-.") or "project"
    mode = str(payload.get("mode") or "smoke").strip()
    if mode not in {"smoke", "test", "full", "check"}:
        raise ValueError(f"unsupported run mode: {mode}")

    project_dir = RUNS_ROOT / slug
    unpack_project_workspace(project_dir, payload)
    local_python = str(payload.get("local_python") or "").strip()
    command, display_cmd = resolve_project_command(project_dir, mode, local_python=local_python)

    job_id = uuid4().hex[:12]
    job = {
        "id": job_id,
        "slug": slug,
        "mode": mode,
        "status": "running",
        "command": display_cmd,
        "cwd": str(project_dir),
        "started_at": time.time(),
        "finished_at": None,
        "returncode": None,
        "log": "",
    }
    with _JOBS_LOCK:
        _JOBS[job_id] = job

    def _runner() -> None:
        try:
            env = os.environ.copy()
            env["PYTHONUNBUFFERED"] = "1"
            env["PYTHONIOENCODING"] = "utf-8"
            env["WSL_UTF8"] = "1"
            popen_kwargs: dict[str, Any] = {}
            if platform.system() != "Windows":
                popen_kwargs["start_new_session"] = True
            proc = subprocess.Popen(
                command,
                cwd=str(project_dir),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                **popen_kwargs,
            )
            with _JOBS_LOCK:
                _JOB_PROCS[job_id] = proc
            assert proc.stdout is not None
            for raw_line in iter(proc.stdout.readline, b""):
                line = decode_mixed_output(raw_line).replace("\r\n", "\n")
                stripped = line.strip()
                if stripped.startswith("wsl:") and ("localhost 代理" in stripped or "localhost proxy" in stripped.lower()):
                    continue
                with _JOBS_LOCK:
                    cur = _JOBS[job_id]["log"] + line
                    _JOBS[job_id]["log"] = cur[-MAX_LOG_CHARS:]
            rc = proc.wait()
            with _JOBS_LOCK:
                _JOB_PROCS.pop(job_id, None)
                _JOBS[job_id]["returncode"] = rc
                if _JOBS[job_id]["status"] != "stopped":
                    _JOBS[job_id]["status"] = "done" if rc == 0 else "failed"
                _JOBS[job_id]["finished_at"] = time.time()
        except Exception as exc:
            with _JOBS_LOCK:
                _JOB_PROCS.pop(job_id, None)
                _JOBS[job_id]["log"] = (_JOBS[job_id]["log"] + f"\n[torchcode-local error] {exc}\n")[-MAX_LOG_CHARS:]
                _JOBS[job_id]["returncode"] = -1
                if _JOBS[job_id]["status"] != "stopped":
                    _JOBS[job_id]["status"] = "failed"
                _JOBS[job_id]["finished_at"] = time.time()

    threading.Thread(target=_runner, daemon=True).start()
    return job


def pick_local_folder(initial_dir: str = "") -> dict[str, Any]:
    """Open the native OS folder picker dialog and return the chosen full filesystem path."""
    cleaned = (initial_dir or "").strip().strip('"').strip("'")
    sys_name = platform.system()
    if sys_name == "Windows":
        ps_init = cleaned.replace("'", "''") if (cleaned and Path(cleaned).is_dir()) else ""
        ps_script = (
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n"
            "Add-Type -AssemblyName System.Windows.Forms\n"
            "$owner = New-Object System.Windows.Forms.Form\n"
            "$owner.TopMost = $true\n"
            "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog\n"
            "$dlg.Description = '选择 TorchCode 本地外部仓库或项目目录'\n"
            "$dlg.UseDescriptionForTitle = $true\n"
            "$dlg.ShowNewFolderButton = $false\n"
            + (f"$dlg.SelectedPath = '{ps_init}'\n" if ps_init else "")
            + "if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n"
            "  Write-Output $dlg.SelectedPath\n"
            "}\n"
            "$owner.Dispose()\n"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            timeout=120,
        )
        if proc.returncode != 0:
            err = decode_mixed_output(proc.stderr).strip() or "Folder picker failed"
            raise RuntimeError(err)
        selected = decode_mixed_output(proc.stdout).strip().splitlines()
        chosen = selected[-1].strip() if selected else ""
        return {"ok": True, "path": chosen, "cancelled": not bool(chosen)}
    if sys_name == "Darwin":
        proc = subprocess.run(
            ["osascript", "-e", 'POSIX path of (choose folder with prompt "Select Local Repository Folder")'],
            capture_output=True,
            timeout=120,
        )
        chosen = decode_mixed_output(proc.stdout).strip().rstrip("/")
        return {"ok": True, "path": chosen, "cancelled": proc.returncode != 0 or not bool(chosen)}
    for cmd in (
        ["zenity", "--file-selection", "--directory", "--title=Select Local Folder"],
        ["kdialog", "--getexistingdirectory", cleaned or str(Path.home())],
    ):
        if shutil.which(cmd[0]):
            proc = subprocess.run(cmd, capture_output=True, timeout=120)
            chosen = decode_mixed_output(proc.stdout).strip()
            return {"ok": True, "path": chosen, "cancelled": proc.returncode != 0 or not bool(chosen)}
    raise RuntimeError("No native folder dialog available on this OS.")


def stop_project_job(job_id: str) -> dict[str, Any]:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is None:
            raise KeyError("job not found")
        proc = _JOB_PROCS.get(job_id)
        if job["status"] == "running":
            job["status"] = "stopped"
            job["finished_at"] = time.time()
            job["log"] = (job["log"] + "\n[torchcode-local] 已由用户手动停止进程。\n")[-MAX_LOG_CHARS:]
        snapshot = dict(job)
    if proc is not None and proc.poll() is None:
        try:
            if platform.system() == "Windows":
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    capture_output=True,
                    timeout=5,
                )
            else:
                import signal
                os.killpg(proc.pid, signal.SIGTERM)
        except Exception:
            try:
                proc.terminate()
            except Exception:
                pass
    return snapshot


class CompanionHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and ALLOWED_ORIGIN_RE.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, detect_runtime_info())
            return
        if self.path == "/discover-envs":
            self._send_json(200, {"ok": True, "envs": discover_local_environments(), "runtime": detect_runtime_info()})
            return
        if self.path.startswith("/jobs/"):
            job_id = self.path.split("/jobs/", 1)[1].strip("/")
            with _JOBS_LOCK:
                job = _JOBS.get(job_id)
                snapshot = dict(job) if job else None
            if snapshot is None:
                self._send_json(404, {"detail": "job not found"})
                return
            self._send_json(200, snapshot)
            return
        self._send_json(404, {"detail": "not found"})

    def do_POST(self) -> None:
        if self.path == "/pick-folder":
            try:
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(min(length, 64 * 1024)) if length > 0 else b"{}"
                payload = json.loads(raw.decode("utf-8") or "{}")
                result = pick_local_folder(str(payload.get("initial_dir") or ""))
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"ok": False, "detail": str(exc)})
            return
        if self.path.startswith("/jobs/") and self.path.endswith("/stop"):
            job_id = self.path.split("/jobs/", 1)[1].removesuffix("/stop").strip("/")
            try:
                snapshot = stop_project_job(job_id)
                self._send_json(200, snapshot)
            except KeyError:
                self._send_json(404, {"detail": "job not found"})
            return
        if self.path != "/run":
            self._send_json(404, {"detail": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(min(length, 24 * 1024 * 1024))
            payload = json.loads(raw.decode("utf-8"))
            job = start_project_job(payload)
            self._send_json(202, job)
        except (ValueError, json.JSONDecodeError, zipfile.BadZipFile) as exc:
            self._send_json(400, {"detail": str(exc)})


def _is_companion_already_running(host: str, port: int) -> bool:
    import urllib.request

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(f"http://{host}:{port}/health", timeout=1.2) as resp:
            if resp.status == 200:
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
                return payload.get("service") == "torchcode-local"
    except Exception:
        return False
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description="TorchCode local companion runner (127.0.0.1 only)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4190)
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost"}:
        raise SystemExit("Refusing to bind non-loopback address for security.")
    if _is_companion_already_running(args.host, args.port):
        print(f"[torchcode-local] Already running on http://{args.host}:{args.port} - reusing existing instance.", flush=True)
        return
    try:
        server = ThreadingHTTPServer((args.host, args.port), CompanionHandler)
    except OSError as exc:
        raise SystemExit(f"[torchcode-local] Cannot bind http://{args.host}:{args.port}: {exc}") from exc
    info = detect_runtime_info()
    print(f"[torchcode-local] v{info['version']} listening on http://{args.host}:{args.port} | gpu={info['gpu_name']} | toolchains={info['toolchains']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
