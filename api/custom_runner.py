"""Run custom code using the backend's Python environment, with a wall-clock timeout."""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time

OUTPUT_LIMIT = 64_000
DEFAULT_TIMEOUT_SECONDS = 30


def stop_worker(process):
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           creationflags=subprocess.CREATE_NO_WINDOW, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            pass
        if process.poll() is None:
            process.kill()
        return
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def failure_result(message, mode, total, elapsed, stdout="", stderr=""):
    return {"success": False, "mode": mode, "error": message, "passed": 0, "total": total,
            "tests": [], "stdout": stdout, "stderr": stderr, "total_time_ms": elapsed}


def run_custom_code(code, test_cases, timeout_seconds=None, command_prefix=None):
    enabled_count = sum(bool(test.get("enabled", True)) for test in test_cases)
    mode = "tests" if enabled_count else "run"
    return run_payload({"code": code, "test_cases": test_cases}, mode, enabled_count, timeout_seconds, command_prefix)


def run_builtin_code(task_id, code, command_prefix=None, timeout_seconds=None):
    from torch_judge.tasks import TASKS
    total = len(TASKS.get(task_id, {}).get("tests", []))
    return run_payload({"code": code, "builtin_task_id": task_id}, "tests", total, timeout_seconds, command_prefix)


def run_c_or_cpp_code(code, language="c", timeout_seconds=None):
    """Compile and run standalone C or C++ code on the VPS CPU sandbox."""
    if timeout_seconds is None:
        try:
            timeout_seconds = max(1, min(60, int(os.environ.get("TORCHCODE_RUN_TIMEOUT", DEFAULT_TIMEOUT_SECONDS))))
        except ValueError:
            timeout_seconds = DEFAULT_TIMEOUT_SECONDS
    is_cpp = language == "cpp"
    compiler = shutil.which("g++" if is_cpp else "gcc") or shutil.which("clang++" if is_cpp else "clang")
    lang_label = "C++" if is_cpp else "C"
    if not compiler:
        return failure_result(
            f"VPS 尚未安装 {lang_label} 编译器（{'g++' if is_cpp else 'gcc'}）。点击下方「复制 Agent 修环境提示词」可让 Agent 直接在 VPS 安装。",
            "run",
            0,
            0.0,
        )
    started = time.perf_counter()
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
    with tempfile.TemporaryDirectory(prefix=f"torchcode-{language}-") as directory:
        src = Path(directory) / ("main.cpp" if is_cpp else "main.c")
        exe = Path(directory) / ("main.exe" if os.name == "nt" else "main")
        src.write_text(code or "", encoding="utf-8")
        compile_cmd = [compiler, "-O2", "-std=c++17" if is_cpp else "-std=c11", str(src), "-o", str(exe)]
        if not is_cpp and os.name != "nt":
            compile_cmd.append("-lm")
        try:
            comp = subprocess.run(
                compile_cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=min(20, timeout_seconds),
                **flags,
            )
        except subprocess.TimeoutExpired:
            elapsed = (time.perf_counter() - started) * 1000
            return failure_result(f"{lang_label} 编译超时。", "run", 0, elapsed)
        if comp.returncode != 0:
            elapsed = (time.perf_counter() - started) * 1000
            return failure_result(
                f"{lang_label} 编译失败（退出码 {comp.returncode}）。",
                "run",
                0,
                elapsed,
                stdout=(comp.stdout or "")[:OUTPUT_LIMIT],
                stderr=(comp.stderr or "")[:OUTPUT_LIMIT],
            )
        try:
            proc = subprocess.Popen(
                [str(exe)],
                cwd=directory,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                **flags,
            )
            try:
                out, err = proc.communicate(timeout=timeout_seconds)
            except subprocess.TimeoutExpired:
                stop_worker(proc)
                out, err = proc.communicate(timeout=5)
                elapsed = (time.perf_counter() - started) * 1000
                return failure_result(
                    f"运行超时（{timeout_seconds} 秒），请检查是否存在死循环。",
                    "run",
                    0,
                    elapsed,
                    stdout=(out or "")[:OUTPUT_LIMIT],
                    stderr=(err or "")[:OUTPUT_LIMIT],
                )
        except OSError as exc:
            elapsed = (time.perf_counter() - started) * 1000
            return failure_result(f"无法启动 {lang_label} 程序：{exc}", "run", 0, elapsed)
        elapsed = (time.perf_counter() - started) * 1000
        if proc.returncode != 0:
            return failure_result(
                f"{lang_label} 程序异常退出（退出码 {proc.returncode}）。",
                "run",
                0,
                elapsed,
                stdout=(out or "")[:OUTPUT_LIMIT],
                stderr=(err or "")[:OUTPUT_LIMIT],
            )
        return {
            "success": True,
            "mode": "run",
            "passed": 0,
            "total": 0,
            "tests": [],
            "stdout": (out or "")[:OUTPUT_LIMIT],
            "stderr": (err or "")[:OUTPUT_LIMIT],
            "total_time_ms": elapsed,
            "environment": {"id": f"vps-{language}", "name": f"VPS {lang_label} ({Path(compiler).name})"},
        }


def run_payload(request, mode, enabled_count, timeout_seconds, command_prefix):
    if timeout_seconds is None:
        try:
            timeout_seconds = max(1, min(120, int(os.environ.get("TORCHCODE_RUN_TIMEOUT", DEFAULT_TIMEOUT_SECONDS))))
        except ValueError:
            timeout_seconds = DEFAULT_TIMEOUT_SECONDS
    started = time.perf_counter()
    worker = Path(__file__).with_name("execution_worker.py")
    environment = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONIOENCODING": "utf-8", "PYTHONOPTIMIZE": "0"}
    if command_prefix:
        environment["PYTHONNOUSERSITE"] = "1"
        environment.pop("PYTHONPATH", None)
        environment.pop("PYTHONHOME", None)
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
    payload = json.dumps(request, ensure_ascii=False)
    with tempfile.TemporaryDirectory(prefix="torchcode-run-") as directory:
        output_path = Path(directory) / "result.json"
        log_path = Path(directory) / "worker.log"
        timed_out = False
        with log_path.open("wb") as log:
            command = [*(command_prefix or [sys.executable]), "-B", str(worker), str(output_path)]
            try:
                process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=log, stderr=log,
                                           text=True, encoding="utf-8", cwd=worker.parent.parent, env=environment, **flags)
            except OSError as error:
                return failure_result(f"无法启动所选 Python 环境：{error}", mode, enabled_count, 0)
            try:
                process.communicate(payload, timeout=timeout_seconds)
            except subprocess.TimeoutExpired:
                timed_out = True
                stop_worker(process)
                process.communicate(timeout=5)
        elapsed = (time.perf_counter() - started) * 1000
        with log_path.open("rb") as worker_log:
            log_content = worker_log.read(OUTPUT_LIMIT).decode("utf-8", errors="replace")
        if timed_out:
            return failure_result(f"运行超时（{timeout_seconds} 秒），请检查是否存在死循环或减少计算量。", mode, enabled_count, elapsed, stderr=log_content)
        if process.returncode != 0 or not output_path.exists():
            return failure_result(f"Python 进程意外退出（退出码 {process.returncode}）。", mode, enabled_count, elapsed, stderr=log_content)
        try:
            result = json.loads(output_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return failure_result("无法读取运行结果，请重试。", mode, enabled_count, elapsed, stderr=log_content)
        result["mode"] = mode
        if log_content:
            result["stderr"] = (result.get("stderr", "") + log_content)[:OUTPUT_LIMIT]
        return result
