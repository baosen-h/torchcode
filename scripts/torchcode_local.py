"""TorchCode Local Companion Runner (`torchcode-local`).

Zero-dependency localhost HTTP bridge that connects TorchCode Web directly to
your local Windows / WSL2 + RTX GPU environment:
  - GET  /health         — detect OS, WSL2, GPU, uv
  - GET  /discover-envs  — auto-scan verified WSL2/uv/Python environments (zero human path typing)
  - POST /run            — unpack full exported project zip (or files) and run smoke/test/full via WSL2 or Python
  - GET  /jobs/<id>      — poll live stdout/stderr stream and exit status

Usage:
    python scripts/torchcode_local.py [--host 127.0.0.1] [--port 4190]
"""

from __future__ import annotations

import argparse
import base64
import io
import json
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
MAX_LOG_CHARS = 64_000

_JOBS_LOCK = threading.Lock()
_JOBS: dict[str, dict[str, Any]] = {}


def detect_runtime_info() -> dict[str, Any]:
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
                timeout=3,
            )
            if proc.returncode == 0:
                gpu_name = (proc.stdout.strip().splitlines() or [""])[0].strip()
        except (OSError, subprocess.SubprocessError):
            gpu_name = ""
    return {
        "ok": True,
        "service": "torchcode-local",
        "version": "1.1",
        "platform": platform.system(),
        "wsl_available": bool(wsl_bin),
        "uv_available": bool(uv_bin),
        "gpu_name": gpu_name or None,
        "workspace_root": str(RUNS_ROOT),
    }


def discover_local_environments() -> list[dict[str, Any]]:
    """Auto-scan verified WSL2/uv and local Python environments without human path typing."""
    discovered: list[dict[str, Any]] = []
    seen_commands: set[str] = set()
    info = detect_runtime_info()
    gpu_label = info.get("gpu_name") or "CPU"

    if info["wsl_available"]:
        scan_script = (
            "for d in ~/* ~/.local/share/torchcode-venvs/*; do "
            "  if [ -d \"$d/.venv\" ] && [ -f \"$d/pyproject.toml\" ]; then "
            "    printf 'UV_DIR|%s\\n' \"$d\"; "
            "  elif [ -x \"$d/bin/python\" ]; then "
            "    printf 'VENV_PY|%s/bin/python\\n' \"$d\"; "
            "  fi; "
            "done"
        )
        try:
            proc = subprocess.run(
                ["wsl", "bash", "-lc", scan_script],
                capture_output=True,
                text=True,
                timeout=6,
            )
            if proc.returncode == 0:
                home_proc = subprocess.run(
                    ["wsl", "bash", "-lc", "printf '%s' \"$HOME\""],
                    capture_output=True,
                    text=True,
                    timeout=4,
                )
                wsl_home = (home_proc.stdout or "").strip()
                for line in proc.stdout.splitlines():
                    if "|" not in line:
                        continue
                    kind, raw_path = line.split("|", 1)
                    display_path = raw_path.replace(wsl_home, "~", 1) if wsl_home and raw_path.startswith(wsl_home) else raw_path
                    if kind == "UV_DIR":
                        cmd = f"cd {display_path} && uv run"
                        if cmd not in seen_commands:
                            seen_commands.add(cmd)
                            discovered.append({
                                "name": f"WSL2 · {Path(raw_path).name} (uv · {gpu_label})",
                                "kind": "wsl-uv",
                                "command": cmd,
                                "note": f"自动发现的 WSL2 原生盘 uv 环境（{gpu_label}）",
                                "isDefault": len(discovered) == 0,
                            })
                    elif kind == "VENV_PY":
                        if display_path not in seen_commands:
                            seen_commands.add(display_path)
                            discovered.append({
                                "name": f"WSL2 · {Path(raw_path).parent.parent.name} (.venv)",
                                "kind": "wsl-venv",
                                "command": display_path,
                                "note": "自动发现的 WSL2 虚拟环境",
                                "isDefault": False,
                            })
        except (OSError, subprocess.SubprocessError):
            pass

        auto_cmd = "auto:wsl-uv"
        if auto_cmd not in seen_commands:
            seen_commands.add(auto_cmd)
            discovered.append({
                "name": f"WSL2 自动独立环境 ({gpu_label})",
                "kind": "wsl-auto",
                "command": auto_cmd,
                "note": "自动在 WSL2 原生 Linux 盘创建隔离环境，无需手动填路径",
                "isDefault": len(discovered) == 0,
            })

    py_bin = shutil.which("python") or shutil.which("python3")
    if py_bin and py_bin not in seen_commands:
        seen_commands.add(py_bin)
        discovered.append({
            "name": f"{platform.system()} · 默认 Python",
            "kind": "windows-venv" if platform.system() == "Windows" else "custom",
            "command": py_bin,
            "note": "自动发现的系统 Python 解释器",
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
            # Strip single common top-level folder (e.g. "cs336-2/run.py" -> "run.py")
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
                dest.write_bytes(zf.read(info))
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


def start_project_job(payload: dict[str, Any]) -> dict[str, Any]:
    slug = SAFE_SLUG_RE.sub("-", str(payload.get("slug") or "project").strip()).strip("-.") or "project"
    mode = str(payload.get("mode") or "smoke").strip()
    if mode not in {"smoke", "test", "full", "check"}:
        raise ValueError(f"unsupported run mode: {mode}")

    project_dir = RUNS_ROOT / slug
    unpack_project_workspace(project_dir, payload)

    job_id = uuid4().hex[:12]
    has_run_sh = (project_dir / "run.sh").is_file()
    has_run_py = (project_dir / "run.py").is_file()
    wsl_bin = shutil.which("wsl")

    if platform.system() == "Windows" and wsl_bin and has_run_sh:
        wsl_dir = to_wsl_path(project_dir)
        command = [wsl_bin, "bash", "-lc", f"cd '{wsl_dir}' && bash run.sh {mode}"]
    elif has_run_sh and shutil.which("bash"):
        command = ["bash", "run.sh", mode]
    elif has_run_py:
        command = [shutil.which("python") or "python", "run.py", mode]
    else:
        raise ValueError("项目压缩包中未找到 run.sh 或 run.py，请先在网页中重新生成完整项目包。")

    job = {
        "id": job_id,
        "slug": slug,
        "mode": mode,
        "status": "running",
        "command": " ".join(command),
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
            proc = subprocess.Popen(
                command,
                cwd=str(project_dir),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            assert proc.stdout is not None
            for line in proc.stdout:
                with _JOBS_LOCK:
                    cur = _JOBS[job_id]["log"] + line
                    _JOBS[job_id]["log"] = cur[-MAX_LOG_CHARS:]
            rc = proc.wait()
            with _JOBS_LOCK:
                _JOBS[job_id]["returncode"] = rc
                _JOBS[job_id]["status"] = "done" if rc == 0 else "failed"
                _JOBS[job_id]["finished_at"] = time.time()
        except Exception as exc:
            with _JOBS_LOCK:
                _JOBS[job_id]["log"] = (_JOBS[job_id]["log"] + f"\n[torchcode-local error] {exc}\n")[-MAX_LOG_CHARS:]
                _JOBS[job_id]["returncode"] = -1
                _JOBS[job_id]["status"] = "failed"
                _JOBS[job_id]["finished_at"] = time.time()

    threading.Thread(target=_runner, daemon=True).start()
    return job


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


def main() -> None:
    parser = argparse.ArgumentParser(description="TorchCode local companion runner (127.0.0.1 only)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4190)
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost"}:
        raise SystemExit("Refusing to bind non-loopback address for security.")
    server = ThreadingHTTPServer((args.host, args.port), CompanionHandler)
    info = detect_runtime_info()
    print(f"[torchcode-local] listening on http://{args.host}:{args.port} | gpu={info['gpu_name']} | wsl={info['wsl_available']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
