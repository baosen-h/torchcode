"""Add English content to the existing TorchCode course without replacing exercises."""

import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from api.library import LibraryStore, imported_plan_id, imported_task_id
from api.main import ProblemPack


def backfill(store, pack):
    plan = pack.study_plan
    plan_id = imported_plan_id(plan.key)
    translated_sections = {section.title: section.title_en for section in plan.sections}
    with store.connection() as database:
        database.execute("BEGIN IMMEDIATE")
        row = database.execute("SELECT items_json FROM study_plans WHERE id = ?", (plan_id,)).fetchone()
        if row is None:
            raise ValueError("The TorchCode course has not been imported in this database.")
        items = json.loads(row["items_json"])
        for item in items:
            if not item.get("section_en") and item["section"] in translated_sections:
                item["section_en"] = translated_sections[item["section"]]
        database.execute("""UPDATE study_plans SET title_en = COALESCE(NULLIF(title_en, ''), ?),
            description_en = COALESCE(NULLIF(description_en, ''), ?), items_json = ? WHERE id = ?""",
                         (plan.title_en, plan.description_en, json.dumps(items, ensure_ascii=False), plan_id))
        updated = 0
        for problem in pack.problems:
            result = database.execute("""UPDATE custom_tasks SET title_en = COALESCE(NULLIF(title_en, ''), ?),
                description_en = COALESCE(NULLIF(description_en, ''), ?), solution_en = COALESCE(NULLIF(solution_en, ''), ?)
                WHERE id = ? AND (title_en = '' OR description_en = '' OR solution_en = '')""",
                                      (problem.title_en, problem.description_en, problem.solution_en,
                                       imported_task_id(problem.key)))
            updated += result.rowcount
    return updated


if __name__ == "__main__":
    problem_pack = ProblemPack.model_validate_json((ROOT / "problem-packs/torchcode-from-zero.json").read_bytes())
    library = LibraryStore(os.environ.get("TORCHCODE_DB_PATH", ROOT / "data/library.db"))
    print(f"Updated {backfill(library, problem_pack)} existing problems.")
