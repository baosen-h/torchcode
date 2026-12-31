# Database Evaluation Standard v1 · 2026-11-28

These are TorchCode engineering targets for protecting data and measuring latency, capacity, and recovery. Results apply to the stated workload and environment.

| Reference | Application |
| --- | --- |
| [SQLite isolation](https://sqlite.org/isolation.html), [WAL](https://sqlite.org/wal.html) | One writer, concurrent readers, checkpoint constraints, same-host storage, and separate commit boundaries across database files. |
| [SQLite PRAGMA](https://sqlite.org/pragma.html#pragma_integrity_check) | Run integrity and foreign-key checks independently. Validate application and JSON references separately. |
| [SQLite Online Backup](https://sqlite.org/backup.html) | Make a consistent live snapshot and prove it can restore. |
| [EXPLAIN QUERY PLAN](https://sqlite.org/eqp.html) | Save index and scan evidence for key queries. Judge small scans using timings and data distribution. |
| [YCSB](https://github.com/brianfrankcooper/YCSB/wiki/Core-Workloads), [TPC](https://www.tpc.org/tpc_documents_current_versions/current_specifications5.asp), [LDBC SNB](https://ldbcouncil.org/benchmarks/snb/) | Use their workload and reporting principles. Reserve official scores for complete, audited suite runs. Report SQL, API, and graph workloads separately. |

## Correctness and recovery

Record pass, fail, or unmeasured with a source for each gate. Record live workflows and fixture replays separately.

| Gate | Evidence |
| --- | --- |
| Integrity | Check each account and workspace store with `integrity_check` and `foreign_key_check`. Check study-plan, project, and progress references, including built-in task IDs. |
| Isolation | Two members and a guest exercise tasks, files, and reading progress. Cross-account IDs must yield neither access nor leaked details. |
| Transactions | Inject failures during writes, verify rollback, and replay without duplicates or overwriting existing progress. |
| Recovery | Kill the writer in an isolated copy. Verify committed data, rollback of pending writes, a matching restored digest, and API startup. Use a separate test for power failure. |
| Migration | Upgrade each old snapshot twice. The second upgrade is a no-op. Verify bytes, content, accounts, and progress and commit version metadata atomically. |
| Operations | RPO ≤15 minutes and RTO ≤5 minutes. Verify scheduled backups, an off-host copy, and a timed restore to a healthy API. |

## Performance and capacity

| Workload | Server P95 goal | Extra evidence |
| --- | --- | --- |
| Primary-key task or session reads | ≤20 ms | Fields and IDs checked against an independent oracle |
| Category or library list | ≤100 ms | Reference filtering, row count, and response bytes |
| Progress read-modify-write | ≤100 ms | Atomic counter, lock waits, busy counts, zero lost updates |
| 64 KiB PDF range | ≤20 ms | Byte equality, bytes read, and peak memory |
| One-hop, two-hop, and recommendation queries | ≤100 ms | Expected results, node/edge counts, memory, and query plan |
| Backup and recovery | ≤5 minutes RTO | Database and WAL sizes, recovered digest, and concurrent write effects |

Measure 1k, 10k, and 100k synthetic problems at concurrency 1, 5, and 20, and check a real snapshot separately. Freeze the seed, text sizes, distribution, read/write mix, attachments, result count, versions, PRAGMAs, hardware, warm-up, and cache state. Run 20 warm-ups, at least 200 samples, and at least 60 seconds per capacity group. Alternate versions ABBA and repeat at least three times on shared hosts. State whether cold means a fresh process or an empty OS cache.

Report P50/P95/P99, raw samples, counts, errors, throughput, and query plans. Exclude failures from the latency distribution and record them separately. Label insufficient tail samples. Compare each metric separately using `100 * baseline_P95 / candidate_P95`. Confirm and explain P95 regressions over 10%. Record read gains, write costs, and storage costs for indexes and schema changes.

## First measurements and next steps

`python scripts/benchmark_database.py --database /path/to/library.db --output report.json` reads the input and tests an isolated backup copy. It measures hot-cache, single-connection integrity, lookup, document-list, range-read, and backup behavior. Capacity, authorization, migration, power-loss, and mixed workloads need separate tests.

The [2026-11-28 baseline](reports/database-baseline-20261128.json) covered 110 custom problems, 76 categories, one document, and one account. Both copies passed integrity, foreign-key, and restored-digest checks. P95 was 0.011 ms for task reads, 0.017 ms for category reads, 0.007 ms for document lists, 0.028 ms for ranges, and 0.012 ms for sessions.

The [mixed SQL baseline](reports/database-mixed-20261128.json) used 10k problems, five connections, 60 seconds, 95% reads, 5% atomic writes, WAL, and synchronous=FULL. It completed 281,411 operations at 4,689/s with no errors. Read P50/P95/P99 were 0.486/3.445/5.435 ms and write values were 0.872/5.790/22.968 ms. This synthetic run establishes one baseline for those settings.

Prioritize correctness, reporting, and slow query plans. Evaluate FTS5, attachment storage, study-plan normalization, or another database when measured needs justify them.
