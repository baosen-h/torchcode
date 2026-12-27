"""Parallel backend test runner for TorchCode (`api/tests/test_*.py`).

Runs each independent unittest module in its own worker process (every suite
uses isolated TemporaryDirectory SQLite files) for ~2.5-3.5x faster local and
CI execution while preserving complete failure tracebacks and exit status.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]


def _run_module(module_name: str) -> tuple[str, int, float, str, str]:
    t0 = time.perf_counter()
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    proc = subprocess.run(
        [sys.executable, "-B", "-m", "unittest", module_name],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    return module_name, proc.returncode, time.perf_counter() - t0, proc.stdout, proc.stderr


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--workers",
        type=int,
        default=min(4, max(1, os.cpu_count() or 2)),
        help="Maximum parallel worker processes",
    )
    args = parser.parse_args()

    # Schedule largest (typically slowest) test modules first (LPT scheduling) to minimize tail latency.
    module_files = sorted(
        (p for p in (ROOT / "api" / "tests").glob("test_*.py") if p.is_file()),
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    modules = [f"api.tests.{p.stem}" for p in module_files]
    if not modules:
        print("No backend test modules found.", file=sys.stderr)
        return 1

    started = time.perf_counter()
    failures: list[tuple[str, int, str, str]] = []
    results: list[tuple[str, int, float]] = []

    with ProcessPoolExecutor(max_workers=max(1, args.workers)) as pool:
        future_map = {pool.submit(_run_module, mod): mod for mod in modules}
        for future in as_completed(future_map):
            mod, code, dt, out, err = future.result()
            results.append((mod, code, dt))
            status = "PASS" if code == 0 else "FAIL"
            print(f"  {status}  {mod:<48s} ({dt:.2f}s)", flush=True)
            if code != 0:
                failures.append((mod, code, out, err))

    elapsed = time.perf_counter() - started
    passed = len(modules) - len(failures)
    print(f"\nBackend summary: {passed}/{len(modules)} modules passed in {elapsed:.2f}s (workers={max(1, args.workers)})")

    if failures:
        for mod, code, out, err in failures:
            print(f"\n=== FAILURE: {mod} (exit {code}) ===", file=sys.stderr)
            if out.strip():
                print(out.strip(), file=sys.stderr)
            if err.strip():
                print(err.strip(), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
