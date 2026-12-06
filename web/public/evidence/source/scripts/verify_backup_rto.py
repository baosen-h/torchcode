"""Run a timed SQLite backup restore + API startup drill to verify db-rpo and db-rto."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def run_restore_drill(backup_dir: Path, output_path: Path | None = None) -> dict:
    snapshots = sorted(backup_dir.glob("library-*.db"), key=lambda path: path.stat().st_mtime, reverse=True)
    if not snapshots:
        raise SystemExit(f"No library-*.db snapshots found in {backup_dir}")
    latest = snapshots[0]
    rpo_minutes = round((datetime.now(timezone.utc).timestamp() - latest.stat().st_mtime) / 60.0, 2)
    started = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="torchcode-rto-") as temp_dir:
        restored = Path(temp_dir) / "library.db"
        shutil.copy2(latest, restored)
        connection = sqlite3.connect(str(restored))
        try:
            integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
        finally:
            connection.close()
        port = pick_free_port()
        env = {
            **os.environ,
            "PYTHONUTF8": "1",
            "TORCHCODE_DB_PATH": str(restored),
            "TORCHCODE_SYNC_COURSE": "0",
        }
        env.pop("TORCHCODE_AUTH_ORIGIN", None)
        env.pop("TORCHCODE_GUEST_ORIGIN", None)
        process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        health_ok = False
        library_ok = False
        try:
            deadline = time.perf_counter() + 45.0
            while time.perf_counter() < deadline:
                if process.poll() is not None:
                    break
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as response:
                        if response.status == 200:
                            health_ok = True
                            break
                except Exception:
                    time.sleep(0.25)
            if health_ok:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/library?view=compact", timeout=5) as response:
                    payload = json.loads(response.read().decode("utf-8"))
                    library_ok = response.status == 200 and isinstance(payload.get("tasks"), list)
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
    rto_seconds = round(time.perf_counter() - started, 2)
    report = {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "snapshot": latest.name,
        "snapshot_count": len(snapshots),
        "rpo_minutes": rpo_minutes,
        "rto_seconds": rto_seconds,
        "integrity_check": integrity,
        "api_health_ok": health_ok,
        "library_read_ok": library_ok,
        "ok": integrity == "ok" and health_ok and library_ok and rto_seconds <= 300.0,
    }
    target = output_path or (backup_dir / "latest-rto-audit.json")
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify SQLite backup RPO and timed API restore RTO.")
    parser.add_argument("--backup-dir", type=Path, default=Path("/var/backups/torchcode-rolling"))
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    report = run_restore_drill(args.backup_dir, args.output)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not report["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
