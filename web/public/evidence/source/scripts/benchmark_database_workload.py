"""A deterministic mixed SQL workload on a disposable TorchCode-shaped database."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import platform
import random
import sqlite3
import tempfile
from time import perf_counter


def quantiles(samples):
    import math
    ordered = sorted(samples)
    return {"p50_ms": ordered[math.ceil(len(ordered)*.5)-1], "p95_ms": ordered[math.ceil(len(ordered)*.95)-1],
            "p99_ms": ordered[math.ceil(len(ordered)*.99)-1]} if ordered else {}


def prepare(path, rows):
    with sqlite3.connect(path) as database:
        database.execute('PRAGMA journal_mode=WAL')
        database.executescript('''CREATE TABLE custom_tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL);
            CREATE TABLE categories(id TEXT PRIMARY KEY);
            CREATE TABLE task_categories(task_id TEXT NOT NULL REFERENCES custom_tasks(id),category_id TEXT NOT NULL REFERENCES categories(id),PRIMARY KEY(task_id,category_id));
            CREATE INDEX task_categories_by_category ON task_categories(category_id,task_id);
            CREATE TABLE progress(task_id TEXT PRIMARY KEY REFERENCES custom_tasks(id),status TEXT NOT NULL,notes TEXT NOT NULL);
            CREATE TABLE atomic_counter(id INTEGER PRIMARY KEY,value INTEGER NOT NULL); INSERT INTO atomic_counter VALUES(1,0);''')
        database.executemany('INSERT INTO custom_tasks VALUES(?,?)', [(str(index), 'Fixture '+str(index)) for index in range(rows)])
        database.executemany('INSERT INTO categories VALUES(?)', [(str(index),) for index in range(100)])
        database.executemany('INSERT INTO task_categories VALUES(?,?)', [(str(index), str(index%100)) for index in range(rows)])


def worker(path, identifier, rows, seconds, workers):
    generator = random.Random(20261128+identifier)
    read_samples, write_samples, failures = [], [], {}
    writes = 0
    started = perf_counter()
    with sqlite3.connect(path, timeout=5) as database:
        database.execute('PRAGMA foreign_keys=ON')
        database.execute('PRAGMA synchronous=FULL')
        deadline = started + seconds
        while perf_counter() < deadline:
            item = str(generator.randrange(rows))
            operation = 'write' if generator.randrange(100) < 5 else 'read'
            before = perf_counter()
            try:
                if operation == 'read':
                    actual = database.execute('SELECT title FROM custom_tasks WHERE id=?', (item,)).fetchone()
                    if actual != ('Fixture '+item,):
                        raise AssertionError('Point lookup mismatch')
                    category = str(int(item)%100)
                    matches = database.execute('SELECT task_id FROM task_categories WHERE category_id=? LIMIT 100', (category,)).fetchall()
                    if any(int(row[0])%100 != int(category) for row in matches):
                        raise AssertionError('Category lookup mismatch')
                    read_samples.append((perf_counter()-before)*1000)
                    continue
                with database:
                    database.execute('BEGIN IMMEDIATE')
                    database.execute("INSERT INTO progress VALUES(?,'attempted',?) ON CONFLICT(task_id) DO UPDATE SET notes=excluded.notes", (item, str(identifier)))
                    database.execute('UPDATE atomic_counter SET value=value+1 WHERE id=1')
                writes += 1
                write_samples.append((perf_counter()-before)*1000)
            except (sqlite3.Error, AssertionError) as error:
                database.rollback()
                kind = type(error).__name__
                failures[kind] = failures.get(kind,0)+1
    return {"reads": read_samples, "writes": write_samples, "commits": writes, "failures": failures,
            "elapsed_seconds": perf_counter()-started}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rows', type=int, default=10000)
    parser.add_argument('--workers', type=int, default=5)
    parser.add_argument('--seconds', type=int, default=60)
    parser.add_argument('--output', type=Path, required=True)
    options = parser.parse_args()
    if options.rows < 1000 or not 1 <= options.workers <= 20 or options.seconds < 60:
        parser.error('Use >=1000 rows, 1-20 workers and >=60 seconds')
    with tempfile.TemporaryDirectory() as temporary:
        path = Path(temporary)/'workload.db'
        prepare(path, options.rows)
        started = perf_counter()
        with ThreadPoolExecutor(max_workers=options.workers) as pool:
            results = list(pool.map(lambda identifier: worker(path,identifier,options.rows,options.seconds,options.workers), range(options.workers)))
        elapsed = perf_counter()-started
        with sqlite3.connect(path) as database:
            committed = database.execute('SELECT value FROM atomic_counter WHERE id=1').fetchone()[0]
            assert committed == sum(result['commits'] for result in results)
            database.execute('BEGIN IMMEDIATE')
            database.execute('UPDATE atomic_counter SET value=value+100 WHERE id=1')
            database.rollback()
            assert database.execute('SELECT value FROM atomic_counter WHERE id=1').fetchone()[0] == committed
            integrity = database.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            foreign_errors = len(database.execute('PRAGMA foreign_key_check').fetchall())
            plan = database.execute('EXPLAIN QUERY PLAN SELECT task_id FROM task_categories WHERE category_id=? LIMIT 100',('1',)).fetchall()
        reads = [sample for result in results for sample in result['reads']]
        writes = [sample for result in results for sample in result['writes']]
        failures = sum(sum(result['failures'].values()) for result in results)
        report = {"protocol": "torchcode-mixed-sql-v1", "scope": "synthetic SQL pattern, not end-to-end API or official YCSB",
            "rows": options.rows, "workers": options.workers, "seed": 20261128, "duration_seconds": elapsed,
            "mix": "95% point+category reads; 5% progress writes with atomic counter", "journal_mode": "wal", "synchronous": "FULL",
            "environment": {"platform": platform.platform(),"python":platform.python_version(),"sqlite":sqlite3.sqlite_version,"cpus":os.cpu_count()},
            "reads": {**quantiles(reads),"count":len(reads),"samples_ms":reads},
            "writes": {**quantiles(writes),"count":len(writes),"samples_ms":writes},
            "failures": failures, "error_rate":failures/(len(reads)+len(writes)+failures),
            "throughput_per_second":(len(reads)+len(writes))/elapsed,
            "checks":{"commits_match_counter":True,"rollback_preserves_counter":True,"integrity":integrity,"foreign_key_errors":foreign_errors},
            "category_query_plan":[row[3] for row in plan]}
    options.output.parent.mkdir(parents=True,exist_ok=True)
    options.output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({key:value for key,value in report.items() if key not in {'reads','writes'}}))
    print(json.dumps({name:{key:value for key,value in report[name].items() if key!='samples_ms'} for name in ('reads','writes')}))
    return int(failures>0 or not integrity or foreign_errors>0)


if __name__ == '__main__':
    raise SystemExit(main())
