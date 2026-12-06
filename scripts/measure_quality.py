"""Measure the local production build with a temporary, seeded TorchCode database."""

import argparse
import ast
from datetime import datetime, timezone
from copy import deepcopy
import hashlib
import json
import math
import os
import platform
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid4, uuid5

from playwright.sync_api import Error as BrowserError, TimeoutError as BrowserTimeout, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
LIBRARY = ROOT / "web/src/lib"
HISTORY = LIBRARY / "quality-reports.json"
COURSE = ROOT / "problem-packs/torchcode-from-zero.json"
FIXTURE = ROOT / "scripts/fixtures/quality-course-v2.json"
PROFILES = {
    "desktop": {"width": 1360, "height": 900, "cpu": 1, "latency": 0, "throughput": -1},
    "mobile": {"width": 390, "height": 844, "cpu": 4, "latency": 100, "throughput": 200_000},
}
RUNS = 9
WORKFLOW_RUNS = 5
REFERENCE_TIMEOUT = 4
API_PORT = 3197


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for_service(url, process):
    for _ in range(120):
        if process.poll() is not None:
            raise RuntimeError("A quality-check service stopped. See its output above.")
        try:
            with urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            time.sleep(0.25)
    raise RuntimeError("Quality-check service did not start: " + url)


def reference_passes(problem, tests):
    if not tests:
        return False
    solutions = set(re.findall(r"```python\s*\n(.*?)```", problem.get("solution", ""), re.S)
                    + re.findall(r"```python\s*\n(.*?)```", problem.get("solution_en", ""), re.S))
    if not solutions:
        return False
    with tempfile.TemporaryDirectory() as directory:
        script = Path(directory) / "reference.py"
        for solution in solutions:
            for test in tests:
                script.write_text(solution + "\n\n" + test, encoding="utf-8")
                try:
                    completed = subprocess.run([sys.executable, "-I", str(script)], cwd=directory,
                                               capture_output=True, timeout=REFERENCE_TIMEOUT, check=False)
                except subprocess.TimeoutExpired:
                    return False
                if completed.returncode:
                    return False
    return True


def exercise_checks(problem):
    tests = [case["code"] for case in problem.get("test_cases", []) if case.get("enabled", True)]
    try:
        assertions = sum(isinstance(node, ast.Assert) for test in tests for node in ast.walk(ast.parse(test)))
    except SyntaxError:
        assertions = 0
    return {
        "statement": all(problem.get(field, "").strip() for field in
                         ("title", "title_en", "description", "description_en", "solution", "solution_en")),
        "examples": sum(all(example.get(field, "").strip() for field in ("input", "output", "explanation", "explanation_en"))
                        for example in problem.get("examples", [])) >= 2,
        "assertions": assertions >= 3,
        "reference": reference_passes(problem, tests),
    }


def open_page(page, base, path, selector):
    page.goto(base + path, wait_until="domcontentloaded", timeout=20_000)
    page.locator(selector).first.wait_for(state="visible", timeout=12_000)


def measure_page(browser, base, path, selector, device):
    context = browser.new_context(locale="zh-CN", viewport={"width": device["width"], "height": device["height"]},
                                  is_mobile=device is PROFILES["mobile"], has_touch=device is PROFILES["mobile"],
                                  service_workers="block")
    try:
        page = context.new_page()
        session = context.new_cdp_session(page)
        session.send("Network.enable")
        session.send("Network.setCacheDisabled", {"cacheDisabled": True})
        session.send("Network.emulateNetworkConditions", {"offline": False, "latency": device["latency"],
            "downloadThroughput": device["throughput"], "uploadThroughput": device["throughput"]})
        session.send("Emulation.setCPUThrottlingRate", {"rate": device["cpu"]})
        page.add_init_script("""(() => {
          const selector = """ + json.dumps(selector) + """;
          function check() {
            const element = document.querySelector(selector);
            if (element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden') {
              window.__qualityReadyAt = performance.now(); return;
            }
            requestAnimationFrame(check);
          }
          requestAnimationFrame(check);
        })();""")
        open_page(page, base, path, selector)
        page.wait_for_function("window.__qualityReadyAt !== undefined", timeout=20_000)
        return {"duration_ms": round(page.evaluate("window.__qualityReadyAt"))}
    except BrowserTimeout:
        return {"error": "Timed out before visible content", "timeout_ms": 20_000}
    finally:
        context.close()


def random_draw(page, base):
    open_page(page, base, "/problems", ".random-problem h2")
    choice = page.locator(".random-problem a")
    before = choice.get_attribute("href")
    started = time.perf_counter()
    page.locator(".random-problem button").click()
    page.wait_for_function("(before) => document.querySelector('.random-problem a')?.getAttribute('href') !== before", arg=before)
    return elapsed_ms(started)


def architecture_link(page, base, source, destination, expected):
    open_page(page, base, "/architecture", source)
    started = time.perf_counter()
    page.locator(source).first.click()
    page.wait_for_url(re.compile(destination))
    page.locator(expected).first.wait_for(state="visible")
    return elapsed_ms(started)


def universe_return(page, base, problem):
    open_page(page, base, "/universe?star=" + problem, ".universe-sidebar a.button-primary")
    started = time.perf_counter()
    page.locator(".universe-sidebar a.button-primary").click()
    page.wait_for_url(re.compile("/problems/"))
    page.get_by_role("button", name="返回宇宙").click()
    page.wait_for_url(re.compile("/universe\\?star="))
    page.locator(".universe-sidebar a.button-primary").wait_for(state="visible")
    return elapsed_ms(started)


def search_library(page, base):
    open_page(page, base, "/problems", ".problem-title")
    phrase = page.locator(".problem-title").first.inner_text()
    started = time.perf_counter()
    page.locator(".filter-bar input").first.fill(phrase)
    page.wait_for_function(
        "(title) => [...document.querySelectorAll('.problem-title')].length > 0 && "
        "[...document.querySelectorAll('.problem-title')].every(node => node.textContent.includes(title))", arg=phrase)
    return elapsed_ms(started)


def topic_focus(page, base):
    open_page(page, base, "/universe", ".universe-region")
    started = time.perf_counter()
    page.get_by_role("button", name="张量与数值", exact=True).first.click()
    page.locator(".universe-star").first.wait_for(state="visible")
    return elapsed_ms(started)


def elapsed_ms(started):
    return round((time.perf_counter() - started) * 1000)


def draft_save(page, base, problem):
    open_page(page, base, "/problems/" + problem, ".task-title-row h1")
    page.get_by_role("button", name="我的解法", exact=True).click()
    notes = "Quality measurement draft " + uuid4().hex
    started = time.perf_counter()
    with page.expect_response(lambda response: response.request.method == "PATCH"
                              and response.url.endswith("/tasks/" + problem + "/progress")) as saved:
        page.get_by_role("textbox", name="我的解法", exact=True).fill(notes)
    duration = elapsed_ms(started)
    assert saved.value.ok, "Draft write failed"
    result = page.request.get(base + "/api/tasks/" + problem)
    assert result.ok and result.json()["progress"]["notes"] == notes, "Draft differs from the saved version"
    return duration


def run_tests(page, base, problem):
    response = page.request.patch(base + "/api/tasks/" + problem + "/progress", data={
        "code": 'def route(path):\n    path = path.partition("?")[0]\n    return "api" if path == "/api" or path.startswith("/api/") else "web"\n',
    })
    assert response.ok, "Could not seed reference code"
    open_page(page, base, "/problems/" + problem, ".task-title-row h1")
    started = time.perf_counter()
    page.locator(".button-run").click()
    page.locator(".test-verdict.text-success").wait_for(state="visible")
    return elapsed_ms(started)


def open_document(page, base):
    uploaded = page.request.post(base + "/api/documents?name=quality-fixture.md", data=b"Quality document proof",
                                 headers={"Content-Type": "application/octet-stream"})
    assert uploaded.ok, "Could not seed a document"
    try:
        open_page(page, base, "/documents", ".document-open")
        started = time.perf_counter()
        page.locator(".document-open").filter(has_text="quality-fixture.md").click()
        page.locator(".document-paper").get_by_text("Quality document proof", exact=True).wait_for(state="visible")
        return elapsed_ms(started)
    finally:
        page.request.delete(base + "/api/documents/" + uploaded.json()["id"])


def mobile_width(page, base):
    for path, selector in [("/problems", ".problem-title"), ("/architecture", ".architecture-board"),
                           ("/universe", ".universe-star-list")]:
        open_page(page, base, path, selector)
        if not page.locator("main").first.evaluate("(main) => main.scrollWidth <= main.clientWidth + 1"):
            return False
    return True


def workflow_results(browser, base, problem):
    checks = {
        "random-draw": lambda page: random_draw(page, base),
        "database-link": lambda page: architecture_link(page, base, 'a[href="/architecture/database"]', "/architecture/database", ".database-domains"),
        "course-link": lambda page: architecture_link(page, base, '.architecture-change-link[href*="custom_fd69389368ad550182b6eb86bcc9a8bd"]', "/problems/", ".task-title-row h1"),
        "universe-return": lambda page: universe_return(page, base, problem),
        "library-search": lambda page: search_library(page, base),
        "topic-focus": lambda page: topic_focus(page, base),
        "mobile-width": lambda page: mobile_width(page, base),
        "draft-save": lambda page: draft_save(page, base, problem),
        "run-tests": lambda page: run_tests(page, base, problem),
        "read-document": lambda page: open_document(page, base),
    }
    results = {}
    for name, check in checks.items():
        timings, failures = [], []
        attempts = 1 if name == "mobile-width" else WORKFLOW_RUNS
        for _ in range(attempts):
            with browser.new_context(locale="zh-CN", viewport={"width": 390, "height": 844}, reduced_motion="reduce") as context:
                page = context.new_page()
                page.set_default_timeout(5_000)
                try:
                    result = check(page)
                    if result is False:
                        failures.append("Viewport overflow")
                    elif name != "mobile-width":
                        timings.append(result)
                except (BrowserError, AssertionError) as failure:
                    failures.append(str(failure).splitlines()[0])
        results[name] = {"value": int(not failures), "count": attempts, "successes": attempts - len(failures)}
        if failures:
            results[name]["detail"] = failures[0]
        if timings:
            timings.sort()
            results[name + "-time"] = {"value": timings[math.ceil(0.75 * len(timings)) - 1],
                                       "samples": timings, "count": attempts}
    return results


def automation_results(browser, base, exercise):
    results = {}
    timings = []
    with browser.new_context() as context:
        api = context.request
        for attempt in range(WORKFLOW_RUNS):
            problem = {**exercise, "key": f"quality-automation.fixture-{attempt}"}
            pack = {"format": "torchcode-problems", "version": 1, "problems": [problem]}
            endpoint = base + "/api/problem-import"
            started = time.perf_counter()
            preview = api.post(endpoint, data=pack)
            applied = api.post(endpoint + "?apply=true", data=pack)
            repeated = api.post(endpoint + "?apply=true", data=pack)
            invalid = deepcopy(pack)
            invalid["problems"][0]["key"] = f"quality-automation.rejected-{attempt}"
            del invalid["problems"][0]["title"]
            rejection = api.post(endpoint + "?apply=true", data=invalid)
            duration = elapsed_ms(started)
            imported_id = "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + problem["key"]).hex
            rejected_id = "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + invalid["problems"][0]["key"]).hex
            stored = api.get(base + "/api/tasks/" + imported_id)
            absent = api.get(base + "/api/tasks/" + rejected_id)
            passed = {
                "auto-preview": preview.ok and preview.json().get("ready") == 1,
                "auto-apply": applied.ok and applied.json().get("added") == 1 and stored.ok
                              and stored.json().get("title") == problem["title"],
                "auto-retry": repeated.ok and repeated.json().get("skipped") == 1 and repeated.json().get("added") == 0,
                "auto-reject": rejection.status == 422 and absent.status == 404,
            }
            for name, success in passed.items():
                result = results.setdefault(name, {"value": 0, "count": WORKFLOW_RUNS, "successes": 0})
                result["successes"] += int(success)
                result["value"] = result["successes"] / WORKFLOW_RUNS
            full = results.setdefault("auto-end-to-end", {"value": 0, "count": WORKFLOW_RUNS, "successes": 0})
            if all(passed.values()):
                full["successes"] += 1
                timings.append(duration)
            full["value"] = full["successes"] / WORKFLOW_RUNS
    if timings:
        timings.sort()
        results["auto-time"] = {"value": timings[math.ceil(0.75 * len(timings)) - 1], "samples": timings}
    return results


def obtain_observations(base, browser_path, course, load_only=False, frozen_workflows=False, workflow_only=False):
    problem = "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + course["problems"][0]["key"]).hex
    results = {}
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path=browser_path) as browser:
            for device_name, device in ([] if workflow_only else PROFILES.items()):
                for page_name, path, selector in [("library", "/problems", ".problem-title"),
                                                   ("problem", "/problems/" + problem, ".workspace-description .markdown-body p")]:
                    measure_page(browser, base, path, selector, device)
                    trials = [measure_page(browser, base, path, selector, device) for _ in range(RUNS)]
                    timings = sorted(trial["duration_ms"] for trial in trials if "duration_ms" in trial)
                    print(device_name, page_name, timings, flush=True)
                    results[page_name + "-" + device_name] = {"value": timings[math.ceil(0.75 * len(timings)) - 1] if timings else 0,
                        "samples": timings, "trials": trials, "count": RUNS, "successes": len(timings),
                        "failed": [trial["error"] for trial in trials if "error" in trial]}
            if not load_only:
                if not frozen_workflows:
                    with urlopen(Request(base + "/api/problem-import?apply=true", data=json.dumps(read_json(COURSE)).encode(),
                                         headers={"Content-Type": "application/json"}), timeout=30) as response:
                        assert response.status == 200
                results.update(workflow_results(browser, base, problem))
                results.update(automation_results(browser, base, course["problems"][0]))
            browser_version = browser.version
    audits = {} if load_only else {problem["key"]: exercise_checks(problem) for problem in read_json(COURSE)["problems"]}
    if load_only:
        return results, browser_version
    for name in ("statement", "examples", "assertions", "reference"):
        failed = [key for key, result in audits.items() if not result[name]]
        results[name] = {"value": (len(audits) - len(failed)) / len(audits), "count": len(audits), "failed": failed}
    return results, browser_version


def run_local(program, browser_path, course):
    frontend = port()
    api = f"http://127.0.0.1:{API_PORT}"
    web = f"http://127.0.0.1:{frontend}"
    env = {key: value for key, value in os.environ.items() if not key.startswith(("TORCHCODE_", "NEXT_PUBLIC_API_BASE"))}
    with tempfile.TemporaryDirectory() as directory:
        env.update(TORCHCODE_DB_PATH=str(Path(directory) / "quality.db"), TORCHCODE_SYNC_COURSE="0",
                   TORCHCODE_API_URL=api, NEXT_TELEMETRY_DISABLED="1")
        from api.library import LibraryStore
        from api.main import ProblemPack
        from torch_judge.tasks import TASKS
        store = LibraryStore(env["TORCHCODE_DB_PATH"])
        store.initialize(set(TASKS))
        store.import_problem_pack(ProblemPack.model_validate(course).model_dump(), True)
        # A production build embeds its API rewrite.
        with subprocess.Popen([sys.executable, "-B", "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(API_PORT),
                               "--no-access-log"], cwd=ROOT, env=env) as backend_process:
            try:
                wait_for_service(api + "/api/health", backend_process)
                with subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1",
                                       "--port", str(frontend)], cwd=ROOT / "web", env=env) as frontend_process:
                    try:
                        wait_for_service(web + "/api/health", frontend_process)
                        program(web, browser_path, course)
                    finally:
                        frontend_process.terminate()
            finally:
                backend_process.terminate()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser")
    parser.add_argument("--output", type=Path, default=Path("quality-report.json"))
    parser.add_argument("--record", action="store_true")
    parser.add_argument("--load-only", action="store_true")
    parser.add_argument("--release", help="Explicit revision label for comparison runs")
    parser.add_argument("--comparison-id", default="", help="Common ID of an actual frozen before/after experiment")
    parser.add_argument("--frozen-workflows", action="store_true", help="Run interaction checks on the same frozen dataset as loading")
    parser.add_argument("--workflow-only", action="store_true", help="Measure workflows and course correctness, without remeasuring loading")
    parser.add_argument("--profile", required=True, help="Label the runner for like-for-like comparisons.")
    args = parser.parse_args()
    changes = read_json(LIBRARY / "architecture-map.json")["changes"]
    version = args.release or changes[0]["id"]
    rubric = read_json(LIBRARY / "quality-rubric.json")
    course = read_json(FIXTURE)

    def collect(web, browser_path, course):
        results, browser_version = obtain_observations(web, browser_path, course, args.load_only, args.frozen_workflows, args.workflow_only)
        report = {
            "release": version, "rubric": rubric["version"], "profile": args.profile,
            "date": datetime.now(timezone.utc).isoformat(timespec="seconds"), "chromium": browser_version,
            "course_sha256": hashlib.sha256(COURSE.read_bytes()).hexdigest(), "runs": RUNS,
            "dataset_sha256": hashlib.sha256(FIXTURE.read_bytes()).hexdigest(),
            "environment": {"platform": platform.platform(), "machine": platform.machine(), "cpu": platform.processor(),
                            "logical_cpus": os.cpu_count(), "python": platform.python_version(),
                            "node": subprocess.check_output(["node", "--version"], text=True).strip()},
            "cache": "cold browser; warmed server routes", "load_only": args.load_only,
            "comparison_id": args.comparison_id or None,
            "workflow_dataset": "quality-course-v2" if args.frozen_workflows else "release-course",
            "results": results,
        }
        write_json(args.output, report)
        if args.record:
            history = [entry for entry in read_json(HISTORY) if entry["release"] != version]
            write_json(HISTORY, [report, *history])
        print(json.dumps({"release": version, "failures": {name: value.get("detail", value["value"])
                         for name, value in results.items() if "samples" not in value and value["value"] < 1}},
                         ensure_ascii=True), flush=True)

    run_local(collect, args.browser, course)


if __name__ == "__main__":
    main()

