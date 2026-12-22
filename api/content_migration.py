"""Add missing study examples and daily illustrations without changing learning data."""

import json
from pathlib import Path

from api.problem_content import ProblemExample, append_examples, append_images, article_images, literal_examples


MIGRATION_KEY = "study-content-v2"
EXAMPLE_NOTES = Path(__file__).with_name("daily_example_notes.json")


def reviewed_examples(problem_key, tests, notes):
    extracted = literal_examples(tests)
    reviewed = notes.get(problem_key, [])
    if [(example.input, example.output) for example in extracted] == [(example["input"], example["output"]) for example in reviewed]:
        return [ProblemExample.model_validate(example) for example in reviewed]
    return extracted


def enriched_descriptions(problem, *, examples=(), images=()):
    return {field: append_images(append_examples(problem.get(field, ""), examples, language=language), images, language=language)
            for field, language in (("description", "zh"), ("description_en", "en")) if problem.get(field, "").strip()}


def upgrade_study_content(connection, task_identifier):
    if connection.execute("SELECT 1 FROM metadata WHERE key = ?", (MIGRATION_KEY,)).fetchone():
        return
    course_path = Path(__file__).resolve().parents[1] / "problem-packs/torchcode-from-zero.json"
    course = json.loads(course_path.read_text(encoding="utf-8")) if course_path.exists() else {"problems": []}
    notes = json.loads(EXAMPLE_NOTES.read_text(encoding="utf-8")) if EXAMPLE_NOTES.exists() else {}
    examples_by_id = {task_identifier(problem["key"]): [ProblemExample.model_validate(example) for example in problem.get("examples", [])]
                      for problem in course["problems"]}
    images_by_id = {}
    notes_keys = {task_identifier(key): key for key in notes}
    has_daily = connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='daily_issues'").fetchone() is not None
    if has_daily:
        for row in connection.execute("SELECT issue_date, articles_json, pack_json FROM daily_issues").fetchall():
            pack = json.loads(row["pack_json"])
            articles = {article["task_id"]: article for article in json.loads(row["articles_json"]) if article.get("task_id")}
            for problem in pack["problems"]:
                identifier = task_identifier(problem["key"])
                examples = reviewed_examples(problem["key"], problem.get("test_cases", []), notes)
                images = article_images(articles[identifier]) if identifier in articles else []
                examples_by_id[identifier] = examples
                images_by_id[identifier] = images
                problem.update(enriched_descriptions(problem, examples=examples, images=images))
                problem["images"] = [image.model_dump() for image in images]
            connection.execute("UPDATE daily_issues SET pack_json = ? WHERE issue_date = ?",
                               (json.dumps(pack, ensure_ascii=False), row["issue_date"]))
    identifiers = {item["task_id"] for row in connection.execute("SELECT items_json FROM study_plans") for item in json.loads(row[0])}
    for row in connection.execute("SELECT id, description, description_en, test_cases_json FROM custom_tasks").fetchall():
        identifier = row["id"]
        if identifier not in identifiers and identifier not in examples_by_id and identifier not in notes_keys:
            continue
        examples = examples_by_id.get(identifier) or reviewed_examples(notes_keys.get(identifier), json.loads(row["test_cases_json"]), notes)
        enriched = enriched_descriptions(dict(row), examples=examples, images=images_by_id.get(identifier, []))
        if not enriched or all(row[field] == value for field, value in enriched.items()):
            continue
        assignment = ", ".join(f"{field} = ?" for field in enriched)
        connection.execute("UPDATE custom_tasks SET " + assignment + " WHERE id = ?", [*enriched.values(), identifier])
    connection.execute("INSERT INTO metadata VALUES (?, '1')", (MIGRATION_KEY,))
