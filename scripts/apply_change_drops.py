"""Fold lightweight docs/changes/*.json drop-in release entries into architecture-map.json and torchcode-from-zero.json.

This lets cloud agents (e.g. Web Gemini) publish a complete architecture changelog entry and linked
bilingual course exercise by creating a single ~2 KB JSON file under docs/changes/<release-id>.json
without rewriting the 42 KB architecture-map.json or 100 KB torchcode-from-zero.json files.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

ROOT = Path(__file__).resolve().parents[1]
ARCHITECTURE_PATH = ROOT / "web" / "src" / "lib" / "architecture-map.json"
COURSE_PATH = ROOT / "problem-packs" / "torchcode-from-zero.json"
DROPS_DIR = ROOT / "docs" / "changes"
DEFAULT_SECTION = "六、实现练习"


def stable_problem_id(problem_key: str) -> str:
    return "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + problem_key).hex


def load_change_drops(drops_dir: Path = DROPS_DIR) -> list[tuple[Path, dict]]:
    if not drops_dir.exists():
        return []
    drops = []
    for path in sorted(drops_dir.glob("*.json")):
        drops.append((path, json.loads(path.read_text(encoding="utf-8"))))
    return drops


def fold_change_drops(architecture: dict, course: dict, drops: list[tuple[Path, dict]]) -> bool:
    """Apply all drop-in change files idempotently into architecture and course dicts. Returns True if modified."""
    changed = False
    existing_changes = {entry["id"]: idx for idx, entry in enumerate(architecture["changes"])}
    existing_problems = {prob["key"]: idx for idx, prob in enumerate(course["problems"])}
    retired_paths = {relative for _, drop in drops for relative in drop.get("retired_paths", [])}
    for node in architecture["requestPath"] + architecture["services"]:
        retained = [relative for relative in node["paths"] if relative not in retired_paths]
        if retained != node["paths"]:
            node["paths"] = retained
            changed = True

    # Sort drops by change.date ascending then filename so newest ends up at top of architecture["changes"].
    ordered = sorted(drops, key=lambda pair: (pair[1].get("change", {}).get("date", ""), pair[0].name))
    for path, drop in ordered:
        change = dict(drop.get("change") or {})
        problem = drop.get("problem")
        if not change.get("id"):
            raise SystemExit(f"Drop file {path.name} is missing change.id.")
        if problem is not None:
            key = problem.get("key") or change.get("problemKey")
            if not key:
                raise SystemExit(f"Drop file {path.name} is missing problem.key.")
            problem = {**problem, "key": key}
            change["problemKey"] = key
            change["problemId"] = stable_problem_id(key)
            if key in existing_problems:
                idx = existing_problems[key]
                if course["problems"][idx] != problem:
                    course["problems"][idx] = problem
                    changed = True
            else:
                existing_problems[key] = len(course["problems"])
                course["problems"].append(problem)
                changed = True
            target_section = drop.get("section") or DEFAULT_SECTION
            section_obj = next((s for s in course["study_plan"]["sections"] if s["title"] == target_section), None)
            if section_obj is None:
                section_obj = course["study_plan"]["sections"][-1]
            if key not in section_obj["keys"]:
                section_obj["keys"].append(key)
                changed = True
        elif change.get("problemKey") and not change.get("problemId"):
            change["problemId"] = stable_problem_id(change["problemKey"])

        cid = change["id"]
        if cid in existing_changes:
            idx = existing_changes[cid]
            if architecture["changes"][idx] != change:
                architecture["changes"][idx] = change
                changed = True
        else:
            architecture["changes"].insert(0, change)
            existing_changes = {entry["id"]: idx for idx, entry in enumerate(architecture["changes"])}
            changed = True

        for node_id, extra_paths in (drop.get("paths") or {}).items():
            for node in architecture["requestPath"] + architecture["services"]:
                if node["id"] == node_id:
                    for rel in extra_paths:
                        if rel not in retired_paths and rel not in node["paths"]:
                            node["paths"].append(rel)
                            changed = True
    return changed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Write folded JSON back to disk.")
    args = parser.parse_args()

    architecture = json.loads(ARCHITECTURE_PATH.read_text(encoding="utf-8"))
    course = json.loads(COURSE_PATH.read_text(encoding="utf-8"))
    drops = load_change_drops()
    modified = fold_change_drops(architecture, course, drops)
    if args.write and modified:
        ARCHITECTURE_PATH.write_text(json.dumps(architecture, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        COURSE_PATH.write_text(json.dumps(course, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"drops": len(drops), "modified": modified, "written": bool(args.write and modified)}))


if __name__ == "__main__":
    main()
