"""Validate the public standards registry and write a deterministic audit summary."""

import json
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "web/src/lib/standards-registry.json"


def main():
    registry = json.loads(REGISTRY.read_text(encoding="utf-8"))
    items = registry["items"]
    archived_items = [item for item in items if item["status"] == "archived"]
    saturated_report = ROOT / "docs/reports/saturated-checks-20261128.json"
    saturated = json.loads(saturated_report.read_text(encoding="utf-8")) if saturated_report.is_file() else {}
    superseded_ids = set()
    for report_path in (ROOT / "docs/reports").glob("*.json"):
        payload = json.loads(report_path.read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            superseded_ids.update(payload.get("superseded_metrics", []))
    allowed_archived = set(saturated.get("archived_metrics", [])) | superseded_ids
    if any(item["id"] not in allowed_archived for item in archived_items):
        raise SystemExit("archived standard lacks a same-fixture, same-checker full-score audit or dated supersession report")
    identifiers = [item["id"] for item in items]
    if len(identifiers) != len(set(identifiers)):
        raise SystemExit("standards IDs must be unique")
    required = {"id", "domain", "title", "target", "method", "source", "status", "introduced", "evidence", "replacement"}
    for item in items:
        if not required <= item.keys() or item["status"] not in {"active", "archived"}:
            raise SystemExit("incomplete standards registry item: " + item.get("id", "unknown"))
        if item["status"] == "archived" and not item["replacement"]:
            raise SystemExit("archived standard needs a successor: " + item["id"])
        if item["status"] == "archived" and not item["evidence"].startswith("/evidence/reports/"):
            raise SystemExit("archived standard needs dated evidence: " + item["id"])
        if item["replacement"] and item["replacement"] not in identifiers:
            raise SystemExit("unknown successor: " + item["id"])
        if not (ROOT / item["source"]).is_file():
            raise SystemExit("missing standard source: " + item["source"])
    sources = sorted({item["source"] for item in items} | {"docs/database-design.md", "docs/topic-graph-design.md", "docs/problem-authoring.md"})
    documents = [{"path": path, "sha256": hashlib.sha256((ROOT / path).read_bytes()).hexdigest(),
                  "content": (ROOT / path).read_text(encoding="utf-8")} for path in sources]
    public_root = ROOT / "web/public/evidence"
    public_root.mkdir(parents=True, exist_ok=True)
    (public_root / "documents.json").write_text(json.dumps(documents, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    for path in ("web/src/lib/standards-registry.json", "web/src/lib/architecture-map.json", "scripts/fixtures/quality-course-v2.json"):
        (public_root / Path(path).name).write_bytes((ROOT / path).read_bytes())
    report_root = public_root / "reports"
    report_root.mkdir(exist_ok=True)
    for path in (ROOT / "docs/reports").glob("*.json"):
        def redact_paths(value):
            if isinstance(value, dict):
                return {key: redact_paths(item) for key, item in value.items() if key not in {"path", "database", "databases_paths"}}
            if isinstance(value, list):
                return [redact_paths(item) for item in value]
            return value
        report = redact_paths(json.loads(path.read_text(encoding="utf-8")))
        (report_root / path.name).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    source_root = public_root / "source"
    for relative in ("api/universe_coach.py", "api/capability_evidence.py", "api/daily.py", "api/daily_lessons.py", "api/daily_pipeline.py",
                     "api/daily_classic_topics.py", "api/daily_revision.py", "api/model_usage.py", "api/model_generation.py", "api/problem_agent.py", "scripts/measure_quality.py",
                     "scripts/check_release_evidence.py", "scripts/audit_saturated_standards.py", "scripts/audit_live_standards.py", "scripts/audit_ui_and_ux.py", "scripts/backup_database.py", "scripts/verify_backup_rto.py", "scripts/check_accessibility.py", "scripts/publish_transparency.py",
                     "scripts/benchmark_database_workload.py", "deploy/torchcode-daily-supplement.timer"):
        destination = source_root / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes((ROOT / relative).read_bytes())
    domains = sorted({item["domain"] for item in items})
    output = {"version": registry["version"], "updated": registry["updated"], "active": sum(item["status"] == "active" for item in items),
              "archived": sum(item["status"] == "archived" for item in items), "domains": domains,
              "process_steps": len(registry["process"]), "note": "This is a registry audit, not a quality score."}
    destination = ROOT / "docs/reports/standards-registry-20261128.json"
    destination.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    current_release = json.loads((ROOT / "web/src/lib/architecture-map.json").read_text(encoding="utf-8"))["changes"][0]["id"]
    matching_reports = [path for path in (ROOT / "docs/reports").glob("*.json")
                        if isinstance(report := json.loads(path.read_text(encoding="utf-8")), dict)
                        and report.get("current_release") == current_release]
    if len(matching_reports) != 1:
        raise SystemExit("latest release needs exactly one matching public comparison report")
    release_report = matching_reports[0]
    if release_report:
        (public_root / "release-comparison.json").write_bytes(release_report.read_bytes())
    if saturated_report.exists():
        (report_root / saturated_report.name).write_bytes(saturated_report.read_bytes())
    registry_copy = public_root / "standards-registry.json"
    registry_copy.write_bytes(REGISTRY.read_bytes())
    (report_root / destination.name).write_bytes(destination.read_bytes())
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()
