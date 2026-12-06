"""Archive only deterministic full-score checks verified on the same frozen fixture and checker."""

import argparse
import hashlib
import importlib.util
import inspect
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = Path("scripts/fixtures/quality-course-v2.json")
CHECKER = Path("scripts/measure_quality.py")
METRICS = ("statement", "examples", "assertions", "reference")
WORKFLOW_METRICS = ("random-draw", "database-link", "course-link", "universe-return", "mobile-width", "library-search",
                    "topic-focus", "auto-preview", "auto-apply", "auto-retry", "auto-reject", "auto-end-to-end",
                    "draft-save", "run-tests", "read-document")


def load_module(path, name):
    specification = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


def audit(previous, current):
    previous_fixture = previous / FIXTURE
    current_fixture = current / FIXTURE
    fixture_digest = hashlib.sha256(current_fixture.read_bytes()).hexdigest()
    previous_digest = hashlib.sha256(previous_fixture.read_bytes()).hexdigest()
    previous_checker = load_module(previous / CHECKER, "previous_quality_checker")
    current_checker = load_module(current / CHECKER, "current_quality_checker")
    functions = ("exercise_checks", "reference_passes")
    previous_source = "\n".join(inspect.getsource(getattr(previous_checker, name)) for name in functions)
    current_source = "\n".join(inspect.getsource(getattr(current_checker, name)) for name in functions)
    previous_checker_hash = hashlib.sha256(previous_source.encode()).hexdigest()
    current_checker_hash = hashlib.sha256(current_source.encode()).hexdigest()
    if previous_digest != fixture_digest or previous_checker_hash != current_checker_hash:
        raise ValueError("saturation audit requires the identical fixture and checker in both revisions")
    previous_module = previous_checker
    current_module = current_checker
    fixture = json.loads(current_fixture.read_text(encoding="utf-8"))
    results = {}
    for name, module in (("previous", previous_module), ("current", current_module)):
        per_problem = {problem["key"]: module.exercise_checks(problem) for problem in fixture["problems"]}
        results[name] = {metric: {"passed": sum(item[metric] for item in per_problem.values()),
                                  "total": len(per_problem), "failed": [key for key, item in per_problem.items() if not item[metric]]}
                         for metric in METRICS}
    archived = {metric for metric in METRICS
                if results["previous"][metric]["passed"] == results["previous"][metric]["total"]
                and results["current"][metric]["passed"] == results["current"][metric]["total"]}
    return {"protocol": 1, "previous_release": str(previous), "current_release": str(current),
            "fixture_sha256": fixture_digest, "checker_sha256": current_checker_hash,
            "sample_count": len(fixture["problems"]), "results": results,
            "archived_metrics": sorted(archived),
            "successor": {"statement": "q-transfer-qc", "examples": "q-transfer-qc",
                          "assertions": "q-transfer-qc", "reference": "q-transfer-qc"},
            "scope": "Same frozen course fixture and exact checker code. Does not establish live model quality or learner transfer mastery."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path, required=True)
    parser.add_argument("--previous-label", default="previous-release")
    parser.add_argument("--current-label", default="current-release")
    parser.add_argument("--previous-workflows", type=Path)
    parser.add_argument("--current-workflows", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/reports/saturated-checks-20261128.json")
    arguments = parser.parse_args()
    result = audit(arguments.previous.resolve(), ROOT)
    result["previous_release"] = arguments.previous_label
    result["current_release"] = arguments.current_label
    if arguments.previous_workflows and arguments.current_workflows:
        before = json.loads(arguments.previous_workflows.read_text(encoding="utf-8"))
        after = json.loads(arguments.current_workflows.read_text(encoding="utf-8"))
        for field in ("comparison_id", "dataset_sha256", "workflow_dataset", "profile", "chromium", "environment", "runs", "rubric"):
            if not before.get(field) or before[field] != after.get(field):
                raise ValueError("workflow comparisons differ: " + field)
        if before["workflow_dataset"] != "quality-course-v2":
            raise ValueError("workflow audit requires the frozen dataset")
        result["workflow_comparison"] = {"comparison_id": before["comparison_id"], "previous": {}, "current": {}}
        for metric in WORKFLOW_METRICS:
            previous = before["results"].get(metric)
            current = after["results"].get(metric)
            for label, observation in (("previous", previous), ("current", current)):
                result["workflow_comparison"][label][metric] = observation
            if all(item and item["value"] == 1 and item.get("successes") == item.get("count") and not item.get("detail")
                   for item in (previous, current)):
                result["archived_metrics"].append(metric)
                result["successor"][metric] = "q-real-workflow"
        result["archived_metrics"].sort()
    arguments.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result["results"], ensure_ascii=False))


if __name__ == "__main__":
    main()
