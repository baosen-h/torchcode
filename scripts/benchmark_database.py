"""Measure isolated SQLite backup copies; never initialize or mutate the source."""

import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import math
import os
import platform
from pathlib import Path
import sqlite3
import tempfile
from time import perf_counter

PROTOCOL = "torchcode-sqlite-snapshot-v1"
WARMUP_RUNS = 20


def quote_identifier(value):
    return '"' + value.replace('"', '""') + '"'


def table_names(database):
    return [row[0] for row in database.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]


def logical_digest(database):
    digest = hashlib.sha256()
    for table in table_names(database):
        digest.update(table.encode())
        rows = []
        for row in database.execute("SELECT * FROM " + quote_identifier(table)):
            record = [[type(value).__name__, value.hex() if isinstance(value, bytes) else value] for value in row]
            rows.append(hashlib.sha256(json.dumps(record, ensure_ascii=False).encode()).digest())
        for row in sorted(rows):
            digest.update(row)
    return digest.hexdigest()


def percentile(samples, fraction):
    return sorted(samples)[math.ceil(len(samples) * fraction) - 1]


def measure(operation, runs):
    for _ in range(WARMUP_RUNS):
        operation()
    samples = []
    for _ in range(runs):
        started = perf_counter()
        operation()
        samples.append((perf_counter() - started) * 1000)
    return {"p50_ms": percentile(samples, .5), "p95_ms": percentile(samples, .95),
            "p99_ms": percentile(samples, .99), "samples_ms": samples,
            "completed": len(samples), "failures": 0, "sequential_ops_per_second": 1000 * len(samples) / sum(samples)}


def query_workloads(database, runs):
    tables = set(table_names(database))
    definitions = [
        ("custom_tasks", "problem-point", "SELECT id,title,difficulty FROM custom_tasks WHERE id=?", "SELECT id FROM custom_tasks LIMIT 1", 20),
        ("sessions", "session-point", "SELECT * FROM sessions WHERE digest=?", "SELECT digest FROM sessions LIMIT 1", 20),
        ("task_categories", "category-list", "SELECT task_id FROM task_categories WHERE category_id=? LIMIT 100", "SELECT category_id FROM task_categories LIMIT 1", 100),
        ("documents", "document-list", "SELECT id,name FROM documents ORDER BY created_at DESC LIMIT 100", None, 100),
    ]
    results = {}
    for table, name, query, parameter_query, target in definitions:
        if table not in tables:
            continue
        parameter = database.execute(parameter_query).fetchone() if parameter_query else ()
        if parameter is None:
            results[name] = {"status": "unmeasured", "reason": "No matching rows"}
            continue
        observation = measure(lambda: database.execute(query, parameter).fetchall(), runs)
        results[name] = {**observation, "target_p95_ms": target, "target_met": observation["p95_ms"] <= target,
                         "query_plan": [row[3] for row in database.execute("EXPLAIN QUERY PLAN " + query, parameter)]}
    if "documents" in tables:
        row = database.execute("SELECT rowid,length(content) FROM documents WHERE length(content)>=65536 LIMIT 1").fetchone()
        if row and hasattr(database, "blobopen"):
            def read_range():
                with database.blobopen("documents", "content", row[0], readonly=True) as blob:
                    return blob.read(65536)
            expected = database.execute("SELECT substr(content,1,65536) FROM documents WHERE rowid=?", (row[0],)).fetchone()[0]
            assert read_range() == expected
            observation = measure(read_range, runs)
            results["blob-64k"] = {**observation, "byte_identity": True, "target_p95_ms": 20,
                                   "target_met": observation["p95_ms"] <= 20}
    return results


def inspect_copy(path, directory, runs, index):
    snapshot_path = directory / f"snapshot-{index}.db"
    started = perf_counter()
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as source:
        source_settings = {name: source.execute("PRAGMA " + name).fetchone()[0]
                           for name in ("journal_mode", "synchronous", "page_size")}
        with closing(sqlite3.connect(snapshot_path)) as snapshot:
            source.backup(snapshot)
    backup_ms = (perf_counter() - started) * 1000
    with closing(sqlite3.connect(snapshot_path)) as database:
        database.execute("PRAGMA foreign_keys=ON")
        integrity = database.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        foreign_errors = len(database.execute("PRAGMA foreign_key_check").fetchall())
        counts = {table: database.execute("SELECT count(*) FROM " + quote_identifier(table)).fetchone()[0] for table in table_names(database)}
        before_digest = logical_digest(database)
        restored_path = directory / f"restored-{index}.db"
        started = perf_counter()
        with closing(sqlite3.connect(restored_path)) as restored:
            database.backup(restored)
            restore_matches = before_digest == logical_digest(restored)
        restore_ms = (perf_counter() - started) * 1000
        results = query_workloads(database, runs)
    return {"database": path.name, "input_bytes": path.stat().st_size, "table_counts": counts,
            "source_settings": source_settings, "source_connection_settings_note": "synchronous is per connection; this does not inspect an application connection",
            "checks": {"sqlite_integrity": integrity, "foreign_key_errors": foreign_errors,
                       "backup_restore_digest_matches": restore_matches},
            "backup_ms": backup_ms, "restore_and_verify_ms": restore_ms, "results": results,
            "unmeasured": ["application-references", "account-isolation", "crash-durability", "schema-upgrade-matrix",
                           "mixed-concurrent-writes", "scale-matrix", "graph-queries", "offsite-rpo-rto"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, action="append", required=True)
    parser.add_argument("--runs", type=int, default=200)
    parser.add_argument("--output", type=Path, required=True)
    arguments = parser.parse_args()
    if arguments.runs < 200:
        parser.error("At least 200 samples are required")
    if any(not path.is_file() for path in arguments.database):
        parser.error("Every database must exist")
    if arguments.output.resolve() in {path.resolve() for path in arguments.database}:
        parser.error("The report must not overwrite a source database")
    with tempfile.TemporaryDirectory() as temporary:
        reports = [inspect_copy(path, Path(temporary), arguments.runs, index) for index, path in enumerate(arguments.database)]
    report = {"protocol": PROTOCOL, "date": datetime.now(timezone.utc).isoformat(), "cache": "warm-process-cache",
              "concurrency": 1, "runs": arguments.runs, "warmup_runs": WARMUP_RUNS,
              "environment": {"platform": platform.platform(), "cpu": platform.processor(), "python": platform.python_version(),
                              "sqlite": sqlite3.sqlite_version, "logical_cpus": os.cpu_count(),
                              "script_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}, "databases": reports}
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"protocol": PROTOCOL, "databases": [{"database": item["database"], "checks": item["checks"],
        "p95_ms": {name: value.get("p95_ms") for name, value in item["results"].items()}} for item in reports]}))
    return int(any(not item["checks"]["sqlite_integrity"] or item["checks"]["foreign_key_errors"]
                   or not item["checks"]["backup_restore_digest_matches"] for item in reports))


if __name__ == "__main__":
    raise SystemExit(main())
