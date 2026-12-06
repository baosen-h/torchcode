"""Require an explicit comparable before/after pair for the latest implementation release."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def validate_comparison(reports, release):
    current = next((report for report in reports if report["release"] == release), None)
    if current is None or not current.get("comparison_id"):
        raise ValueError("Latest release needs measured before/after evidence, not a self-baseline.")
    required = ("rubric", "profile", "chromium", "runs", "dataset_sha256", "environment", "workflow_dataset")
    if any(not current.get(key) for key in required):
        raise ValueError("Current comparison is missing required measurement conditions.")
    keys = ("rubric", "profile", "chromium", "runs", "dataset_sha256", "environment", "comparison_id", "workflow_dataset")
    previous = next((report for report in reports if report["release"] != release and
                     all(report.get(key) == current.get(key) for key in keys)), None)
    if previous is None:
        raise ValueError("No previous release has matching measurement conditions.")
    for report in (current, previous):
        for metric in ("library-desktop", "problem-desktop", "library-mobile", "problem-mobile"):
            observation = report["results"].get(metric)
            if not observation or observation["value"] <= 0 or observation.get("failed"):
                raise ValueError("Comparison has missing or failed load evidence: " + metric)
    return current, previous


def main():
    read = lambda path: json.loads((ROOT / path).read_text(encoding="utf-8"))
    release = read("web/src/lib/architecture-map.json")["changes"][0]["id"]
    current, previous = validate_comparison(read("web/src/lib/quality-reports.json"), release)
    print(json.dumps({"release": release, "previous": previous["release"], "comparison_id": current["comparison_id"]}))


if __name__ == "__main__":
    main()
