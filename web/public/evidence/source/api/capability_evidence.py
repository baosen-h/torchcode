"""Build a traceable learning profile from records, not client-provided totals."""

from datetime import datetime, timezone
from hashlib import sha256
import json
import re

from api.library_view import library_summaries
from api.universe_coach import CATALOG_DATA, TOPICS

ASSESSMENT_KEY = "universe.assessment.v2"
MAX_MODEL_RECORDS = 64
STALE_DAYS = 30


def classify_problem(title, category_names):
    if re.search(r"树形\s*DP|换根|tree DP|reroot|tree matching", title, re.I):
        return "tree-dp"
    scores = []
    for identifier, _, _, _, _, pattern in CATALOG_DATA["regions"]:
        score = len(re.findall(pattern, title, re.I)) * 3 + len(re.findall(pattern, category_names, re.I)) if pattern else 0
        scores.append((identifier, score))
    return max(scores, key=lambda row: row[1])[0] if any(score for _, score in scores) else "unmapped"


def record_age(timestamp, now):
    if not timestamp:
        return None
    try:
        value = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
        if value.tzinfo is None:
            return None
        return max(0, (now - value).days)
    except ValueError:
        return None


def profile_status(records):
    difficulties = any(record["review_rating"] in {"guided", "again"} or record["status"] == "attempted" for record in records)
    if difficulties:
        return "needs_check"
    supported = [record for record in records if record["completion_source"] == "tests" or record["review_rating"] == "independent"]
    if len(supported) >= 2 and any(record["review_rating"] == "independent" for record in supported):
        return "supported"
    if supported:
        return "limited"
    return "unknown"


def build_profile(tasks, categories, reviews, now=None):
    now = now or datetime.now(timezone.utc)
    category_by_id = {row["id"]: row for row in categories}
    review_by_id = {row["task_id"]: row for row in reviews}
    records = []
    for task in tasks:
        names = " ".join(str(category_by_id.get(identifier, {}).get(field) or "")
                         for identifier in task["category_ids"] for field in ("name", "name_zh", "name_en"))
        titles = " ".join(str(task.get(field) or "") for field in ("title", "title_zh", "title_en"))
        review = review_by_id.get(task["id"], {})
        progress = task["progress"]
        timestamp = review.get("reviewed_at") or progress.get("solved_at") or progress.get("updated_at")
        age = record_age(timestamp, now)
        records.append({"id": task["id"], "title": task["title"], "title_en": task.get("title_en", ""),
            "region": classify_problem(titles, names), "difficulty": task["difficulty"],
            "status": progress["status"], "completion_source": progress.get("completion_source"),
            "solved_at": progress.get("solved_at"), "review_rating": review.get("rating"),
            "reviewed_at": review.get("reviewed_at"), "review_stage": review.get("stage"),
            "age_days": age, "is_stale": age is not None and age > STALE_DAYS})
    regions = []
    for region in TOPICS:
        selected = [record for record in records if record["region"] == region]
        regions.append({"region": region, "total": len(selected), "status": profile_status(selected),
            "tests": sum(record["completion_source"] == "tests" for record in selected),
            "recall": sum(record["review_rating"] == "independent" for record in selected),
            "guided": sum(record["review_rating"] == "guided" for record in selected),
            "again": sum(record["review_rating"] == "again" for record in selected),
            "attempted": sum(record["status"] == "attempted" for record in selected),
            "manual": sum(record["status"] == "solved" and record["completion_source"] != "tests" for record in selected),
            "stale": sum(record["is_stale"] and record["status"] != "todo" for record in selected),
            "evidence_ids": [record["id"] for record in selected if record["status"] != "todo"][:8]})
    priority = {"attempted": 0, "solved": 1, "todo": 2}
    ordered = sorted(records, key=lambda row: (priority[row["status"]], row["age_days"] if row["age_days"] is not None else 99999, row["id"]))
    # Keep a representative from every observed region before adding recent records.
    representatives = []
    for index in range(3):
        for region in TOPICS:
            representatives.extend([record for record in ordered if record["region"] == region][index:index + 1])
    selected = {record["id"]: record for record in [*representatives, *ordered]}
    envelope = {"protocol": 2, "regions": regions, "records": list(selected.values())[:MAX_MODEL_RECORDS],
        "coverage": {"total": len(records), "unmapped": sum(record["region"] == "unmapped" for record in records),
                     "included_records": min(len(records), MAX_MODEL_RECORDS), "stale_days": STALE_DAYS},
        "limitations": ["Title/category classification is heuristic.", "Editable tests and self-reported recall are not independent exams.",
                        "No first-attempt, timing or unseen transfer evidence is available."]}
    envelope["evidence_hash"] = sha256(json.dumps(envelope, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    return envelope


def current_profile(store):
    from api.parser import get_all_templates
    from torch_judge.tasks import TASKS
    snapshot = store.list_snapshot("compact")
    tasks = library_summaries(snapshot, TASKS, get_all_templates(), "compact")
    return build_profile(tasks, snapshot["categories"], snapshot["learning_reviews"])


def saved_assessment(store):
    with store.connection() as database:
        row = database.execute("SELECT value FROM metadata WHERE key=?", (ASSESSMENT_KEY,)).fetchone()
    return json.loads(row[0]) if row else None


def save_assessment(store, answer, body, envelope):
    report = {"protocol": 2, "created_at": datetime.now(timezone.utc).isoformat(), "locale": body.locale,
              "vibe": body.vibe, "goals": body.goals, "strategy": body.strategy, "focus_regions": body.focus_regions,
              "evidence_hash": envelope["evidence_hash"], "profile": envelope, "advice": answer.model_dump()}
    with store.connection() as database:
        database.execute("INSERT OR REPLACE INTO metadata VALUES (?,?)", (ASSESSMENT_KEY, json.dumps(report, ensure_ascii=False)))
    return report


def graph_with_explorations(graph, report):
    if not report:
        return {**graph, "proposed_regions": [], "proposed_edges": []}
    coordinates = {row[0]: (row[3], row[4]) for row in CATALOG_DATA["regions"]}
    region_meta = CATALOG_DATA.get("region_meta", {})
    track_y = {"algorithms": 21, "deep-learning": 51, "systems": 82}
    proposed = []
    edges = []
    used_tracks = {}
    for direction in report["advice"]["directions"]:
        identifier = direction["id"]
        anchors = direction["anchor_regions"]
        if identifier not in TOPICS:
            anchor = anchors[0]
            anchor_meta = region_meta.get(anchor, {})
            track = anchor_meta.get("track", "systems")
            slot = used_tracks.get(track, 0)
            used_tracks[track] = slot + 1
            base_y = track_y.get(track, coordinates[anchor][1])
            offset_y = (slot - 0.5) * 9 if slot > 0 else 0
            proposed.append({"id": identifier, "zh": direction["title_zh"], "en": direction["title_en"],
                             "track": track, "stage": 4, "reason": direction.get("reason", ""),
                             "x": 92, "y": max(10, min(92, round(base_y + offset_y)))})
        edges.extend([[anchor, identifier] for anchor in anchors if anchor != identifier])
    return {**graph, "recommended": [direction["id"] for direction in report["advice"]["directions"]],
            "proposed_regions": proposed, "proposed_edges": edges}
