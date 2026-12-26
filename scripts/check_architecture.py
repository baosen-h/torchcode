"""Verify that website implementation changes have a bilingual course entry."""

import argparse
import json
from pathlib import Path
import subprocess
from uuid import NAMESPACE_URL, uuid5

from apply_change_drops import fold_change_drops, load_change_drops

ROOT = Path(__file__).resolve().parents[1]
ARCHITECTURE = "web/src/lib/architecture-map.json"
COURSE = "problem-packs/torchcode-from-zero.json"
SOURCE_DIRECTORIES = ("api/", "web/src/", "web/public/", "deploy/", "scripts/", "torch_judge/", "templates/", "solutions/")
SOURCE_FILES = {"docker-compose.yml", "Dockerfile", "docker/entrypoint.sh", "pyproject.toml",
                "web/package.json", "web/package-lock.json", "web/next.config.ts"}


def git(*arguments):
    return subprocess.check_output(["git", *arguments], cwd=ROOT).decode("utf-8")


def is_site_source(path):
    return (path != ARCHITECTURE and not path.startswith("api/tests/")
            and (path in SOURCE_FILES or path.startswith(SOURCE_DIRECTORIES)))


def check_map(architecture, course):
    course_id = "plan_" + uuid5(NAMESPACE_URL, "urn:torchcode:study-plan:" + course["study_plan"]["key"]).hex
    if architecture["coursePlanId"] != course_id:
        raise SystemExit("The architecture map must link to the published TorchCode course key.")
    entries = architecture["changes"]
    if not entries or len({entry["id"] for entry in entries}) != len(entries):
        raise SystemExit("Architecture changes must have unique IDs.")
    problems = {problem["key"]: problem for problem in course["problems"]}
    section_keys = {key for section in course["study_plan"]["sections"] for key in section["keys"]}
    used_keys = set()
    for entry in entries:
        key = entry.get("problemKey")
        if key not in problems or key not in section_keys or key in used_keys:
            raise SystemExit(f"Add a distinct course exercise for {entry['id']}.")
        used_keys.add(key)
        problem = problems[key]
        if not all(problem.get(field) for field in ("title", "title_en", "description", "description_en", "solution", "solution_en", "test_cases")):
            raise SystemExit(f"Add bilingual content and tests for {key}.")
        if entry.get("problemId") != "custom_" + uuid5(NAMESPACE_URL, "urn:torchcode:problem-import:" + key).hex:
            raise SystemExit(f"Use the stable imported problem ID for {key}.")
        for field in ("title", "summary"):
            if any(not entry[field].get(locale, "").strip() for locale in ("zh-CN", "en")):
                raise SystemExit(f"Add Chinese and English {field} text for {entry['id']}.")
    for node in architecture["requestPath"] + architecture["services"]:
        for path in node["paths"]:
            if not (ROOT / path).exists():
                raise SystemExit(f"Update the architecture source path: {path}")


def check_revision(base, head, architecture):
    changed = git("diff", "--name-only", base, head).splitlines()
    if COURSE not in changed and not any(is_site_source(path) for path in changed):
        return
    try:
        before = json.loads(git("show", f"{base}:{ARCHITECTURE}"))
    except subprocess.CalledProcessError:
        before = {"changes": []}
    previous_entries = {item["id"]: item for item in before["changes"]}
    if not any(previous_entries.get(item["id"]) != item for item in architecture["changes"]):
        raise SystemExit(f"Update a bilingual change entry in {ARCHITECTURE}. Link the entry to a course exercise.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="")
    parser.add_argument("--head", default="HEAD")
    arguments = parser.parse_args()
    architecture = json.loads((ROOT / ARCHITECTURE).read_text(encoding="utf-8"))
    course = json.loads((ROOT / COURSE).read_text(encoding="utf-8"))
    fold_change_drops(architecture, course, load_change_drops())
    check_map(architecture, course)
    if arguments.base and set(arguments.base) != {"0"}:
        check_revision(arguments.base, arguments.head, architecture)


if __name__ == "__main__":
    main()

