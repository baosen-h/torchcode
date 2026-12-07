"""Remove data owned by retired features from existing workspaces."""

import json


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


def remove_retired_feature_data(connection, imported_task_id):
    _drop_retired_tables(connection)
    _remove_retired_exercises(connection, tuple(imported_task_id(key) for key in RETIRED_EXERCISE_KEYS))


def _drop_retired_tables(connection):
    connection.execute("DROP TABLE IF EXISTS card_draw_log")
    connection.execute("DROP TABLE IF EXISTS card_collection")
    connection.execute("DROP TABLE IF EXISTS card_profile")
    connection.execute("DROP TABLE IF EXISTS card_entities")


def _remove_retired_exercises(connection, task_ids):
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
