"""TorchCode Local Companion Runner (`torchcode-local`).

Zero-dependency localhost HTTP bridge that connects TorchCode Web (Projects page)
directly to your local Windows / WSL2 + RTX GPU environment so you can run
`smoke` / `test` / `full` commands and stream logs in the browser without
manually exporting and unzipping `.zip` files.

Usage:
    python scripts/torchcode_local.py [--host 127.0.0.1] [--port 4190]
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import shutil
import subprocess
import threading
import time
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
        "version": "1.0",
        "platform": platform.system(),
        "wsl_available": bool(wsl_bin),
        "uv_available": bool(uv_bin),
        "gpu_name": gpu_name or None,
        "workspace_root": str(RUNS_ROOT),
    }


def safe_relpath(raw: str) -> Path:
    cleaned = raw.replace("\\", "/").lstrip("/")
    rel = Path(cleaned)
    if rel.is_absolute() or ".." in rel.parts:
        raise ValueError(f"unsafe relative path: {raw}")
    return rel


def start_project_job(payload: dict[str, Any]) -> dict[str, Any]:
    slug = SAFE_SLUG_RE.sub("-", str(payload.get("slug") or "project").strip()).strip("-.") or "project"
    mode = str(payload.get("mode") or "smoke").strip()
    if mode not in {"smoke", "test", "full", "check"}:
        raise ValueError(f"unsupported run mode: {mode}")
    files = payload.get("files") or []
    if not isinstance(files, list):
        raise ValueError("files must be a list")

    project_dir = RUNS_ROOT / slug
    project_dir.mkdir(parents=True, exist_ok=True)
    for item in files:
        if not isinstance(item, dict) or not item.get("path"):
            continue
        rel = safe_relpath(str(item["path"]))
        dest = (project_dir / rel).resolve()
        if not str(dest).startswith(str(project_dir.resolve())):
            raise ValueError(f"path escapes project dir: {item['path']}")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(str(item.get("content") or ""), encoding="utf-8", newline="\n")

    job_id = uuid4().hex[:12]
    command = (
        ["bash", "run.sh", mode]
        if (project_dir / "run.sh").is_file() and shutil.which("bash")
        else [shutil.which("python") or "python", "run.py", mode]
    )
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
            raw = self.rfile.read(min(length, 8 * 1024 * 1024))
            payload = json.loads(raw.decode("utf-8"))
            job = start_project_job(payload)
            self._send_json(202, job)
        except (ValueError, json.JSONDecodeError) as exc:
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
