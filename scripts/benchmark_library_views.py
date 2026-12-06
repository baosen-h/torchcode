"""Compare full library snapshots with list views without modifying the database."""

import argparse
import json
from pathlib import Path
from statistics import median
import sys
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from api.library import LibraryStore
from api.library_view import library_summaries
from api.parser import get_all_templates
from torch_judge.tasks import TASKS


def measure(operation):
    times = []
    value = None
    for _ in range(15):
        started = perf_counter()
        value = operation()
        times.append((perf_counter() - started) * 1000)
    return {"median_ms": round(median(times), 3), "json_bytes": len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    args = parser.parse_args()
    if not args.database.is_file():
        parser.error("Use an existing TorchCode database")
    store = LibraryStore(args.database)
    templates = get_all_templates()

    def response(view):
        snapshot = store.list_snapshot(view)
        return {"database_id": snapshot["database_id"], "api_version": 3, "categories": snapshot["categories"],
                "tasks": library_summaries(snapshot, TASKS, templates, view), "study_plans": snapshot["study_plans"]}

    result = {"full_snapshot": measure(store.snapshot), "search_snapshot": measure(store.list_snapshot),
              "compact_snapshot": measure(lambda: store.list_snapshot("compact")),
              "search_response": measure(lambda: response("search")), "compact_response": measure(lambda: response("compact"))}
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
