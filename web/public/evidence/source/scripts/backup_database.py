"""Create an atomic rolling SQLite backup and prune obsolete snapshots."""

from __future__ import annotations

import argparse
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_KEEP = 48


def backup_database(source: Path, destination_dir: Path, keep: int = DEFAULT_KEEP) -> dict:
    destination_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    temp_target = destination_dir / f".library-{stamp}.db.tmp"
    final_target = destination_dir / f"library-{stamp}.db"
    src = sqlite3.connect(str(source), timeout=20)
    dst = sqlite3.connect(str(temp_target))
    try:
        src.backup(dst)
        integrity = dst.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        dst.close()
        src.close()
    if integrity != "ok":
        temp_target.unlink(missing_ok=True)
        raise RuntimeError(f"Backup integrity check failed: {integrity}")
    temp_target.replace(final_target)
    snapshots = sorted(destination_dir.glob("library-*.db"), key=lambda path: path.stat().st_mtime, reverse=True)
    removed = 0
    for stale in snapshots[keep:]:
        stale.unlink(missing_ok=True)
        removed += 1
    return {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "snapshot": final_target.name,
        "bytes": final_target.stat().st_size,
        "integrity_check": integrity,
        "kept_snapshots": min(len(snapshots), keep),
        "pruned_snapshots": removed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Create an atomic SQLite rolling backup.")
    parser.add_argument("--source", type=Path, default=Path("/var/lib/torchcode/library.db"))
    parser.add_argument("--dest", type=Path, default=Path("/var/backups/torchcode-rolling"))
    parser.add_argument("--keep", type=int, default=DEFAULT_KEEP)
    args = parser.parse_args()
    result = backup_database(args.source, args.dest, keep=args.keep)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
