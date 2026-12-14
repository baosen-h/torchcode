"""Remove data owned by retired features from existing workspaces."""

from contextlib import closing
import json
from pathlib import Path
import sqlite3


RETIRED_EXERCISE_KEYS = (
    "torchcode-build.strict-half-percent-cap-and-nextday-ac-gate",
    "torchcode-build.isometric-projection-and-culture-resolver",
    "torchcode-build.gacha-timer-ac-speedup-and-luck-bonus",
    "torchcode-build.spire-dynamic-damage-and-endless-scaling",
    "torchcode-build.skill-effect-sanitizer-and-star-scaler",
    "torchcode-build.voice-budget-and-rarity-ceremony-tier",
    "torchcode-build.gacha-soft-hard-pity-and-star-overflow",
    "torchcode-build.section-sfx-dedup-and-reveal-layout",
    "torchcode-build.spire-non-crossing-edges",
    "torchcode-build.spire-champion-rarity-rules",
    "torchcode-build.cards-pagination-window-and-sprite-crop",
    "torchcode-build.spire-map-reachability-and-bezier-arrow",
    "torchcode-build.cards-collection-buffs-and-weekly-ur-track",
    "torchcode-build.spire-card-fan-and-sts2-glow",
    "torchcode-build.hero-poster-pixel-grid",
)

RETIRED_DAILY_CATEGORY_NAMES = ("每日见闻", "daily brief", "技术回顾", "technology revisited")


def remove_retired_feature_data(connection, imported_task_id):
    _drop_retired_tables(connection)
    _remove_retired_exercises(connection, tuple(imported_task_id(key) for key in RETIRED_EXERCISE_KEYS))
    _remove_retired_daily_news_data(connection, imported_task_id)


def _drop_retired_tables(connection):
    connection.execute("DROP TABLE IF EXISTS card_draw_log")
    connection.execute("DROP TABLE IF EXISTS card_collection")
    connection.execute("DROP TABLE IF EXISTS card_profile")
    connection.execute("DROP TABLE IF EXISTS card_entities")


def _table_exists(connection, table_name):
    return connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone() is not None


def collect_daily_news_task_ids(connection, imported_task_id):
    """Collect custom task IDs originating from the retired Daily News feature."""
    task_ids = set()
    if _table_exists(connection, "daily_issues"):
        for (issue_date, articles_json) in connection.execute(
            "SELECT issue_date, articles_json FROM daily_issues"
        ).fetchall():
            try:
                articles = json.loads(articles_json or "[]")
            except json.JSONDecodeError:
                continue
            for article in articles:
                if not isinstance(article, dict):
                    continue
                if article.get("task_id"):
                    task_ids.add(str(article["task_id"]))
                key = article.get("exercise_key") or (
                    f"daily-{issue_date}-{article.get('section', 'news')}-{article.get('source_id', '')}"
                    if article.get("source_id")
                    else ""
                )
                if key:
                    task_ids.add(imported_task_id(key))
    if _table_exists(connection, "study_plans"):
        for (items_json,) in connection.execute(
            "SELECT items_json FROM study_plans WHERE category = 'daily'"
        ).fetchall():
            try:
                items = json.loads(items_json or "[]")
            except json.JSONDecodeError:
                continue
            for item in items:
                if isinstance(item, dict) and item.get("task_id"):
                    task_ids.add(str(item["task_id"]))
    if _table_exists(connection, "categories") and _table_exists(connection, "task_categories"):
        category_columns = {row[1] for row in connection.execute("PRAGMA table_info(categories)").fetchall()}
        if "kind" in category_columns and "name_zh" in category_columns:
            rows = connection.execute(
                """
                SELECT DISTINCT tc.task_id
                FROM task_categories tc
                JOIN categories c ON c.id = tc.category_id
                WHERE c.kind = 'track'
                   OR lower(c.name) IN ('每日见闻', 'daily brief', '技术回顾', 'technology revisited')
                   OR lower(c.name_zh) IN ('每日见闻', '技术回顾')
                """
            ).fetchall()
        else:
            rows = connection.execute(
                """
                SELECT DISTINCT tc.task_id
                FROM task_categories tc
                JOIN categories c ON c.id = tc.category_id
                WHERE lower(c.name) IN ('每日见闻', 'daily brief', '技术回顾', 'technology revisited')
                """
            ).fetchall()
        for (tid,) in rows:
            if tid:
                task_ids.add(str(tid))
    return {tid for tid in task_ids if tid.startswith("custom_")}


def _remove_retired_daily_news_data(connection, imported_task_id):
    """Remove retired Daily News problems, study plans, and track categories while keeping personal problems."""
    daily_task_ids = collect_daily_news_task_ids(connection, imported_task_id)
    if daily_task_ids:
        _remove_retired_exercises(connection, tuple(sorted(daily_task_ids)))
    connection.execute("DELETE FROM study_plans WHERE category = 'daily'")
    category_columns = {row[1] for row in connection.execute("PRAGMA table_info(categories)").fetchall()}
    if "kind" in category_columns and "name_zh" in category_columns:
        connection.execute(
            """
            DELETE FROM categories
            WHERE kind = 'track'
               OR lower(name) IN ('每日见闻', 'daily brief', '技术回顾', 'technology revisited')
               OR lower(name_zh) IN ('每日见闻', '技术回顾')
            """
        )
    else:
        connection.execute(
            """
            DELETE FROM categories
            WHERE lower(name) IN ('每日见闻', 'daily brief', '技术回顾', 'technology revisited')
            """
        )


def purge_daily_news_problems_from_backups(live_db_path, backup_dirs, imported_task_id, protected_task_ids=()):
    """Scan pre-purge SQLite backups to delete historical Daily News problems from an already-migrated DB."""
    protected = set(protected_task_ids)
    historical_daily_ids = set()
    for folder in backup_dirs:
        directory = Path(folder)
        if not directory.is_dir():
            continue
        for candidate in sorted(directory.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                with closing(sqlite3.connect(f"file:{candidate}?mode=ro", uri=True)) as backup_conn:
                    historical_daily_ids |= collect_daily_news_task_ids(backup_conn, imported_task_id)
            except sqlite3.Error:
                continue
    target_ids = tuple(sorted(historical_daily_ids - protected))
    if not target_ids:
        return {"removed_problems": 0, "removed_empty_categories": 0}
    with closing(sqlite3.connect(str(live_db_path), timeout=20)) as live_conn:
        live_conn.row_factory = sqlite3.Row
        live_conn.execute("PRAGMA foreign_keys = ON")
        with live_conn:
            placeholders = ",".join("?" for _ in target_ids)
            existing_count = live_conn.execute(
                f"SELECT COUNT(*) FROM custom_tasks WHERE id IN ({placeholders})",
                target_ids,
            ).fetchone()[0]
            if existing_count:
                _remove_retired_exercises(live_conn, target_ids)
            # Clean up leaf categories that became empty after removing daily problems
            removed_empty = 0
            if _table_exists(live_conn, "categories") and _table_exists(live_conn, "task_categories"):
                cols = {row[1] for row in live_conn.execute("PRAGMA table_info(categories)").fetchall()}
                if "parent_id" in cols:
                    cur = live_conn.execute(
                        """
                        DELETE FROM categories
                        WHERE id NOT IN (SELECT DISTINCT category_id FROM task_categories)
                          AND id NOT IN (SELECT DISTINCT parent_id FROM categories WHERE parent_id IS NOT NULL)
                        """
                    )
                else:
                    cur = live_conn.execute(
                        "DELETE FROM categories WHERE id NOT IN (SELECT DISTINCT category_id FROM task_categories)"
                    )
                removed_empty = cur.rowcount
    return {"removed_problems": int(existing_count), "removed_empty_categories": int(removed_empty)}


def _remove_retired_exercises(connection, task_ids):
    if not task_ids:
        return
    placeholders = ",".join("?" for _ in task_ids)
    if not connection.execute(f"SELECT 1 FROM custom_tasks WHERE id IN ({placeholders}) LIMIT 1", task_ids).fetchone():
        return
    for table in ("task_categories", "progress", "learning_reviews", "task_titles"):
        connection.execute(f"DELETE FROM {table} WHERE task_id IN ({placeholders})", task_ids)
    connection.execute(f"DELETE FROM custom_tasks WHERE id IN ({placeholders})", task_ids)
    _remove_retired_plan_items(connection, set(task_ids))


def _remove_retired_plan_items(connection, task_ids):
    for plan in connection.execute("SELECT id, items_json FROM study_plans").fetchall():
        items = json.loads(plan["items_json"])
        retained = [item for item in items if item.get("task_id") not in task_ids]
        if retained == items:
            continue
        connection.execute("UPDATE study_plans SET items_json = ? WHERE id = ?",
                           (json.dumps(retained, ensure_ascii=False), plan["id"]))
