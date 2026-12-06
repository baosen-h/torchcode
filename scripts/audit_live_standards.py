"""Calculate live operational, Daily Brief, AI, backup, and discovery standards from SQLite."""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.daily_classic_topics import DAILY_CLASSIC_QUOTA, classic_runway_summary

RUNWAY_TARGET_DAYS = 30.0
RUNWAY_CRITICAL_DAYS = 7.0
REVIEW_REJECT_TARGET = 0.25
CALLS_PER_ACCEPTED_TARGET = 3.0
INTERACTIVE_SUCCESS_TARGET = 0.95
CATEGORY_COVERAGE_TARGET = 0.95
DISK_FREE_TARGET_PCT = 25.0
DISK_CRITICAL_PCT = 15.0
DISCOVERY_FRONTIER_TARGET = 30
TAXONOMY_MIN_DOMAINS = 8
TAXONOMY_MAX_DOMAINS = 14
TAXONOMY_MAX_SINGLETON_RATIO = 0.15
LEARNABILITY_MAX_PARAGRAPH_CHARS = 260
LEARNABILITY_WALL_TARGET = 0.15
LEARNABILITY_STRUCTURED_TARGET = 0.85
LEARNABILITY_STARTER_TARGET = 0.80
RPO_TARGET_MINUTES = 15.0
RTO_TARGET_SECONDS = 300.0
DEFAULT_RTO_AUDIT_PATH = Path("/var/backups/torchcode-rolling/latest-rto-audit.json")


def priority_score(severity: float, impact: float, leverage: float, safety: float) -> float:
    return round(40.0 * severity + 25.0 * impact + 20.0 * leverage + 15.0 * safety, 1)


def priority_band(score: float) -> str:
    if score >= 80.0:
        return "P0"
    if score >= 60.0:
        return "P1"
    if score >= 40.0:
        return "P2"
    return "Backlog"


def table_exists(connection: sqlite3.Connection, table_name: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None


def measure_classic_runway(connection: sqlite3.Connection) -> dict:
    classics = json.loads((ROOT / "api/daily_classics.json").read_text(encoding="utf-8"))
    history: list[dict] = []
    if table_exists(connection, "daily_issues"):
        for (articles_json,) in connection.execute("SELECT articles_json FROM daily_issues ORDER BY issue_date"):
            history.extend(json.loads(articles_json))
    runway = classic_runway_summary(classics, history)
    runway_days = runway["runway_days"]
    status = "PASS"
    severity = 0.1
    if runway_days < RUNWAY_CRITICAL_DAYS:
        status = "FAIL"
        severity = 1.0
    elif runway_days < RUNWAY_TARGET_DAYS:
        status = "WARN"
        severity = 0.6
    score = priority_score(severity, 0.9, 0.9, 0.95)
    return {
        "standard_id": "daily-source-runway",
        "status": status,
        "target": f">= {RUNWAY_TARGET_DAYS:.0f} days (>= {int(RUNWAY_TARGET_DAYS * DAILY_CLASSIC_QUOTA)} unused slots)",
        "measured": runway,
        "priority_score": score if status != "PASS" else 0.0,
        "priority_band": priority_band(score) if status != "PASS" else "PASS",
    }


def measure_daily_review_efficiency(connection: sqlite3.Connection, window_days: int, since: str | None = None) -> dict:
    cutoff = since or (datetime.now(timezone.utc) - timedelta(days=window_days)).isoformat()
    cutoff_date = cutoff[:10]
    if not table_exists(connection, "model_usage"):
        return {
            "standard_id": "daily-review-efficiency",
            "status": "UNMEASURED",
            "target": "review_reject_rate <= 25%, calls_per_accepted <= 3.0",
            "measured": {"window_days": window_days, "total_daily_calls": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    rows = connection.execute(
        """
        SELECT stage, status, validation, reasoning_tokens, output_tokens, error_type, reasoning_effort
        FROM model_usage
        WHERE workflow = 'daily' AND created_at >= ?
        """,
        (cutoff,),
    ).fetchall()
    total_calls = len(rows)
    review_rows = [row for row in rows if row[0] == "review"]
    review_calls = len(review_rows)
    review_rejected = sum(1 for row in review_rows if row[2] == "rejected")
    review_reasoning_tokens = sum(int(row[3] or 0) for row in review_rows)
    review_output_tokens = sum(int(row[4] or 0) for row in review_rows)
    reject_rate = round(review_rejected / review_calls, 4) if review_calls else 0.0

    low_reviews = [row for row in review_rows if row[6] == "low"]
    low_review_rejected = sum(1 for row in low_reviews if row[2] == "rejected")
    low_reject_rate = round(low_review_rejected / len(low_reviews), 4) if low_reviews else None
    rejection_breakdown: dict[str, int] = {}
    for row in review_rows:
        if row[2] == "rejected":
            key = str(row[5] or "validation_review:legacy")
            rejection_breakdown[key] = rejection_breakdown.get(key, 0) + 1

    accepted_articles = 0
    if table_exists(connection, "daily_issues"):
        for (articles_json,) in connection.execute(
            "SELECT articles_json FROM daily_issues WHERE issue_date >= ?",
            (cutoff_date,),
        ):
            accepted_articles += len(json.loads(articles_json))
    calls_per_accepted = round(total_calls / accepted_articles, 2) if accepted_articles else 0.0

    effective_reject_rate = low_reject_rate if len(low_reviews) >= 4 else reject_rate
    if review_calls == 0:
        status = "UNMEASURED"
        severity = 0.0
    elif effective_reject_rate > REVIEW_REJECT_TARGET:
        status = "FAIL" if effective_reject_rate > 0.40 else "WARN"
        severity = 0.9 if status == "FAIL" else 0.6
    elif accepted_articles and calls_per_accepted > CALLS_PER_ACCEPTED_TARGET and len(low_reviews) < 4:
        status = "WARN"
        severity = 0.5
    else:
        status = "PASS"
        severity = 0.1
    score = priority_score(severity, 0.85, 0.85, 0.9)
    return {
        "standard_id": "daily-review-efficiency",
        "status": status,
        "target": "review_reject_rate <= 25%, calls_per_accepted <= 3.0",
        "measured": {
            "window_days": window_days,
            "since": cutoff,
            "total_daily_calls": total_calls,
            "accepted_articles": accepted_articles,
            "calls_per_accepted": calls_per_accepted,
            "review_calls": review_calls,
            "review_rejected": review_rejected,
            "review_reject_rate": reject_rate,
            "low_effort_review_calls": len(low_reviews),
            "low_effort_reject_rate": low_reject_rate,
            "review_reasoning_tokens": review_reasoning_tokens,
            "review_output_tokens": review_output_tokens,
            "rejection_breakdown": rejection_breakdown,
        },
        "priority_score": score if status in {"FAIL", "WARN"} else 0.0,
        "priority_band": priority_band(score) if status in {"FAIL", "WARN"} else status,
    }


def measure_interactive_ai_reliability(connection: sqlite3.Connection, window_days: int, since: str | None = None) -> dict:
    cutoff = since or (datetime.now(timezone.utc) - timedelta(days=window_days)).isoformat()
    if not table_exists(connection, "model_usage"):
        return {
            "standard_id": "ai-interactive-reliability",
            "status": "UNMEASURED",
            "target": "success_rate >= 95%, truncation_rate == 0%",
            "measured": {"window_days": window_days, "calls": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    rows = connection.execute(
        """
        SELECT workflow, status, error_type, validation
        FROM model_usage
        WHERE workflow != 'daily'
          AND workflow NOT LIKE 'release_evaluation%'
          AND created_at >= ?
        """,
        (cutoff,),
    ).fetchall()
    total_calls = len(rows)
    if total_calls == 0:
        return {
            "standard_id": "ai-interactive-reliability",
            "status": "UNMEASURED",
            "target": "success_rate >= 95%, truncation_rate == 0%",
            "measured": {"window_days": window_days, "calls": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    succeeded = sum(1 for row in rows if row[1] == "response" and row[3] != "rejected")
    truncated = sum(1 for row in rows if "truncat" in str(row[2] or "").lower() or str(row[2] or "") == "length")
    by_workflow: dict[str, dict[str, int]] = {}
    for workflow, row_status, _error_type, validation in rows:
        bucket = by_workflow.setdefault(str(workflow), {"calls": 0, "succeeded": 0})
        bucket["calls"] += 1
        if row_status == "response" and validation != "rejected":
            bucket["succeeded"] += 1
    success_rate = round(succeeded / total_calls, 4)
    truncation_rate = round(truncated / total_calls, 4)
    passed = success_rate >= INTERACTIVE_SUCCESS_TARGET and truncation_rate == 0.0
    status = "PASS" if passed else ("FAIL" if success_rate < 0.85 else "WARN")
    severity = 0.8 if status == "FAIL" else 0.55
    score = priority_score(severity, 0.75, 0.8, 0.9)
    return {
        "standard_id": "ai-interactive-reliability",
        "status": status,
        "target": "success_rate >= 95%, truncation_rate == 0%",
        "measured": {
            "window_days": window_days,
            "calls": total_calls,
            "succeeded": succeeded,
            "truncated": truncated,
            "success_rate": success_rate,
            "truncation_rate": truncation_rate,
            "by_workflow": by_workflow,
        },
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_category_coverage(connection: sqlite3.Connection) -> dict:
    if not table_exists(connection, "custom_tasks") or not table_exists(connection, "task_categories"):
        return {
            "standard_id": "library-category-coverage",
            "status": "UNMEASURED",
            "target": "categorized_ratio >= 95%",
            "measured": {"total_custom_problems": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    task_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
    categorized_ids = {row[0] for row in connection.execute("SELECT DISTINCT task_id FROM task_categories")}
    total = len(task_ids)
    categorized = len(task_ids & categorized_ids)
    ratio = round(categorized / total, 4) if total else 1.0
    passed = ratio >= CATEGORY_COVERAGE_TARGET
    status = "PASS" if passed else "WARN"
    score = priority_score(0.4, 0.6, 0.8, 0.95)
    return {
        "standard_id": "library-category-coverage",
        "status": status,
        "target": "categorized_ratio >= 95%",
        "measured": {
            "total_custom_problems": total,
            "categorized_custom_problems": categorized,
            "uncategorized_custom_problems": total - categorized,
            "categorized_ratio": ratio,
        },
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_taxonomy_health(connection: sqlite3.Connection) -> dict:
    target_desc = f"{TAXONOMY_MIN_DOMAINS}-{TAXONOMY_MAX_DOMAINS} domains (2-level), 0 empty, leaf singleton <= 15%, 100% bilingual"
    if not table_exists(connection, "categories") or not table_exists(connection, "task_categories"):
        return {
            "standard_id": "taxonomy-health",
            "status": "UNMEASURED",
            "target": target_desc,
            "measured": {"total_categories": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    cols = {row[1] for row in connection.execute("PRAGMA table_info(categories)")}
    has_hierarchy = "kind" in cols and "parent_id" in cols
    select_sql = (
        """
        SELECT cat.id, cat.name_zh, cat.name_en,
               COALESCE(cat.kind, 'domain') AS kind, cat.parent_id,
               COUNT(tc.task_id) AS cnt
        FROM categories cat
        LEFT JOIN task_categories tc ON tc.category_id = cat.id
        GROUP BY cat.id
        """
        if has_hierarchy
        else """
        SELECT cat.id, cat.name_zh, cat.name_en,
               'domain' AS kind, NULL AS parent_id,
               COUNT(tc.task_id) AS cnt
        FROM categories cat
        LEFT JOIN task_categories tc ON tc.category_id = cat.id
        GROUP BY cat.id
        """
    )
    rows = connection.execute(select_sql).fetchall()
    total = len(rows)
    if total == 0:
        return {
            "standard_id": "taxonomy-health",
            "status": "UNMEASURED",
            "target": target_desc,
            "measured": {"total_categories": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    children_by_parent: dict[str, list[tuple]] = {}
    for row in rows:
        if row[4]:
            children_by_parent.setdefault(str(row[4]), []).append(row)
    domain_rows = [row for row in rows if row[3] == "domain"]
    topic_rows = [row for row in rows if row[3] == "topic"]
    track_rows = [row for row in rows if row[3] == "track"]

    def effective_count(row) -> int:
        direct = int(row[5])
        if row[3] == "domain":
            return direct + sum(int(child[5]) for child in children_by_parent.get(str(row[0]), ()))
        return direct

    empty_count = sum(1 for row in rows if effective_count(row) == 0)
    leaf_rows = [row for row in rows if row[3] == "topic" or (row[3] == "domain" and not children_by_parent.get(str(row[0])))]
    singleton_count = sum(1 for row in leaf_rows if int(row[5]) == 1)
    singleton_ratio = round(singleton_count / len(leaf_rows), 4) if leaf_rows else 0.0
    bilingual_ok = sum(1 for row in rows if str(row[1] or "").strip() and str(row[2] or "").strip())
    bilingual_ratio = round(bilingual_ok / total, 4)
    domain_count = len(domain_rows)
    in_range = TAXONOMY_MIN_DOMAINS <= domain_count <= TAXONOMY_MAX_DOMAINS
    passed = in_range and empty_count == 0 and singleton_ratio <= TAXONOMY_MAX_SINGLETON_RATIO and bilingual_ratio == 1.0
    severe = domain_count > 20 or singleton_ratio > 0.35 or empty_count >= 3 or bilingual_ratio < 0.90
    status = "PASS" if passed else ("FAIL" if severe else "WARN")
    severity = 0.7 if status == "FAIL" else 0.45
    score = priority_score(severity, 0.9, 0.95, 0.9)
    return {
        "standard_id": "taxonomy-health",
        "status": status,
        "target": target_desc,
        "measured": {
            "total_categories": total,
            "domain_count": domain_count,
            "topic_count": len(topic_rows),
            "track_count": len(track_rows),
            "empty_categories": empty_count,
            "singleton_categories": singleton_count,
            "singleton_ratio": singleton_ratio,
            "bilingual_complete_ratio": bilingual_ratio,
        },
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_disk_headroom(disk_path: Path) -> dict:
    usage = shutil.disk_usage(disk_path)
    free_pct = round(usage.free / usage.total * 100.0, 1) if usage.total else 0.0
    status = "PASS"
    severity = 0.1
    if free_pct < DISK_CRITICAL_PCT:
        status = "FAIL"
        severity = 1.0
    elif free_pct < DISK_FREE_TARGET_PCT:
        status = "WARN"
        severity = 0.6
    score = priority_score(severity, 1.0, 0.8, 0.95)
    return {
        "standard_id": "ops-disk-headroom",
        "status": status,
        "target": f"free_percent >= {DISK_FREE_TARGET_PCT:.0f}%",
        "measured": {
            "total_gb": round(usage.total / (1024 ** 3), 2),
            "used_gb": round(usage.used / (1024 ** 3), 2),
            "free_gb": round(usage.free / (1024 ** 3), 2),
            "free_percent": free_pct,
        },
        "priority_score": score if status != "PASS" else 0.0,
        "priority_band": priority_band(score) if status != "PASS" else "PASS",
    }


VALID_VIZ_TYPES = {"tree", "linked_list", "array", "bars", "matrix", "graph", "steps"}
MIN_SOLUTION_CHARS = 300
MIN_VIZ_FRAMES = 3
CANVAS_QUALITY_TARGET = 0.90
NON_DATA_FRAME_KEYS = {"caption", "note", "description"}
VISUAL_FOCUS_KEYS = (
    "highlights", "active", "queued", "visited", "found", "masked", "pointers",
    "highlight_edges", "active_edges", "window", "cutoff_index", "threshold",
    "elements", "shapes",
)
STRUCTURAL_VIZ_KEYS = NON_DATA_FRAME_KEYS | set(VISUAL_FOCUS_KEYS) | {
    "state", "nodes", "cycle_to", "items", "aux", "aux_label", "values",
    "labels", "water", "grid", "active_row", "active_col", "stages",
}


def _extract_viz_spec(description: str) -> dict | None:
    import re
    for match in re.finditer(r"```(?:viz|canvas-viz|canvas)\s*\n([\s\S]*?)```", description):
        try:
            payload = json.loads(match.group(1).strip())
        except json.JSONDecodeError:
            continue
        if isinstance(payload, dict):
            return payload
    return None


def _frame_visual_signature(frame: dict) -> str:
    payload = {key: value for key, value in frame.items() if key not in NON_DATA_FRAME_KEYS}
    return json.dumps(payload, sort_keys=True, ensure_ascii=False)


def _frame_has_visual_focus(frame: dict) -> bool:
    for key in VISUAL_FOCUS_KEYS:
        val = frame.get(key)
        if val not in (None, [], {}, False):
            return True
    stages = frame.get("stages")
    return isinstance(stages, list) and any(isinstance(stage, dict) and stage.get("status") for stage in stages)


def _frame_has_context_richness(frame: dict) -> bool:
    if isinstance(frame.get("state"), dict) and frame["state"]:
        return True
    if isinstance(frame.get("labels"), list) and frame["labels"]:
        return True
    if isinstance(frame.get("pointers"), dict) and frame["pointers"]:
        return True
    if isinstance(frame.get("aux"), list) and frame["aux"]:
        return True
    return any(
        key not in STRUCTURAL_VIZ_KEYS and isinstance(value, (str, int, float, bool))
        for key, value in frame.items()
    )


def _frame_caption_matches_data(frame: dict) -> bool:
    import re
    caption = str(frame.get("caption", "")).strip()
    if not caption:
        return False
    data_only = {key: value for key, value in frame.items() if key not in NON_DATA_FRAME_KEYS}
    data_blob = json.dumps(data_only, ensure_ascii=False)
    caption_numbers = set(re.findall(r"-?\d+(?:\.\d+)?", caption))
    if caption_numbers:
        data_numbers = set(re.findall(r"-?\d+(?:\.\d+)?", data_blob))
        if caption_numbers & data_numbers:
            return True
    caption_lower = caption.casefold()
    candidate_tokens: list[str] = []
    for stage in frame.get("stages") or []:
        if isinstance(stage, dict):
            for field in ("label", "value", "sub"):
                token = str(stage.get(field, "")).strip()
                if len(token) >= 2:
                    candidate_tokens.append(token)
    for node in frame.get("nodes") or []:
        if isinstance(node, dict):
            token = str(node.get("label", "")).strip()
            if len(token) >= 2:
                candidate_tokens.append(token)
    for label in frame.get("labels") or []:
        token = str(label).strip()
        if len(token) >= 2:
            candidate_tokens.append(token)
    if isinstance(frame.get("state"), dict):
        for key, value in frame["state"].items():
            for raw in (key, value):
                token = str(raw).strip()
                if len(token) >= 2:
                    candidate_tokens.append(token)
    return any(token.casefold() in caption_lower for token in candidate_tokens)


def evaluate_canvas_viz_quality(description: str) -> dict:
    spec = _extract_viz_spec(description)
    if not spec:
        return {"has_viz": False, "passed": False}
    frames = spec.get("frames") if isinstance(spec.get("frames"), list) else spec.get("steps")
    if not isinstance(frames, list) or len(frames) < MIN_VIZ_FRAMES:
        return {"has_viz": True, "valid_structure": False, "passed": False}
    if not all(isinstance(frame, dict) and str(frame.get("caption", "")).strip() for frame in frames):
        return {"has_viz": True, "valid_structure": False, "passed": False}

    signatures = [_frame_visual_signature(frame) for frame in frames]
    transitions = sum(1 for left, right in zip(signatures, signatures[1:]) if left != right)
    required_frames = max(2, len(frames) - 1)
    frame_progression = transitions >= len(frames) - 1
    visual_focus = sum(1 for frame in frames if _frame_has_visual_focus(frame)) >= required_frames
    caption_alignment = sum(1 for frame in frames if _frame_caption_matches_data(frame)) >= required_frames
    context_richness = sum(1 for frame in frames if _frame_has_context_richness(frame)) >= required_frames
    passed = frame_progression and visual_focus and caption_alignment and context_richness
    return {
        "has_viz": True,
        "valid_structure": True,
        "frame_count": len(frames),
        "frame_progression": frame_progression,
        "visual_focus": visual_focus,
        "caption_data_alignment": caption_alignment,
        "context_richness": context_richness,
        "passed": passed,
    }


def has_valid_canvas_viz(description: str) -> bool:
    result = evaluate_canvas_viz_quality(description)
    return bool(result.get("valid_structure"))


def has_complete_three_hints(description: str) -> bool:
    zh_ok = all(f"提示 {index}" in description for index in (1, 2, 3))
    en_ok = all(f"Hint {index}" in description for index in (1, 2, 3))
    return zh_ok or en_ok


def has_deep_solution(solution: str) -> bool:
    import re
    text = solution.strip()
    if len(text) < MIN_SOLUTION_CHARS:
        return False
    has_code = "```" in text
    has_explain = bool(re.search(r"(背景|直觉|思路|推演|原理|步骤|Background|Intuition|Approach|Walkthrough|Trace)", text, re.I))
    has_complexity = bool(re.search(r"(复杂度|Complexity|验收|时间|空间|O\()", text, re.I))
    has_takeaway = bool(re.search(r"(一句话记住|Key Takeaway|常见误区|Pitfall|易错)", text, re.I))
    return has_code and has_explain and has_complexity and has_takeaway


def has_toolbox_with_examples(description: str) -> bool:
    import re
    match = re.search(
        r"(?m)^#{2,4}\s*.*?(?:可用工具箱|Toolbox|API\s*&\s*Definition).*?\n([\s\S]*?)(?=\n#{2,4}\s|\n>\s*\*\*|\n<!--|\Z)",
        description,
        re.I,
    )
    if not match:
        return False
    bullets = [line.strip() for line in match.group(1).splitlines() if line.strip().startswith(("-", "*"))]
    if not bullets:
        return False
    with_examples = sum(1 for bullet in bullets if re.search(r"(例[：:]|示例[：:]|e\.g\.|Example[：:])", bullet, re.I))
    return with_examples >= max(1, len(bullets) - 1)


def _score_problem_rows(rows: list[tuple[str, str, str]]) -> dict:
    import re
    total = len(rows)
    if total == 0:
        return {"total_problems": 0}
    wall_count = 0
    structured_count = 0
    hints_count = 0
    complete_hints_count = 0
    formula_count = 0
    toolbox_count = 0
    toolbox_with_examples_count = 0
    starter_guide_count = 0
    svg_anime_count = 0
    canvas_viz_count = 0
    solution_depth_count = 0
    empty_solution_count = 0
    longest_paras = []
    for desc, initial_code, solution in rows:
        text = str(desc or "")
        code = str(initial_code or "")
        sol = str(solution or "")
        body = re.split(r"(?m)^\s*<!-- torchcode:examples -->\s*$", text)[0].strip()
        paras = [
            p.strip()
            for p in re.split(r"\n\s*\n", body)
            if p.strip() and not p.strip().startswith(("#", ">", "```", "-", "*", "1.", "2.", "3."))
        ]
        max_len = max((len(p) for p in paras), default=0)
        longest_paras.append(max_len)
        if max_len > LEARNABILITY_MAX_PARAGRAPH_CHARS:
            wall_count += 1
        if re.search(r"(^#{2,3}\s|^[-*]\s|^\d+\.\s)", body, re.M):
            structured_count += 1
        if "提示 1" in text or "Hint 1" in text:
            hints_count += 1
        if has_complete_three_hints(text):
            complete_hints_count += 1
        if re.search(r"(\$\$|总公式|核心公式|Overall Formula|→)", body):
            formula_count += 1
        if re.search(r"(工具箱|Toolbox|常用接口|可用函数|关键定义|Definitions?\s*&?\s*APIs?)", body, re.I):
            toolbox_count += 1
        if has_toolbox_with_examples(body):
            toolbox_with_examples_count += 1
        if "```svg-anime" in text or ("<svg" in text and ("<animate" in text or "@keyframes" in text)):
            svg_anime_count += 1
        if has_valid_canvas_viz(text):
            canvas_viz_count += 1
        if "#" in code or '"""' in code or "'''" in code:
            starter_guide_count += 1
        if not sol.strip():
            empty_solution_count += 1
        if has_deep_solution(sol):
            solution_depth_count += 1
    longest_paras.sort()
    p75_para = longest_paras[int(len(longest_paras) * 0.75)]
    return {
        "total_problems": total,
        "wall_of_text_count": wall_count,
        "wall_of_text_ratio": round(wall_count / total, 4),
        "structured_ratio": round(structured_count / total, 4),
        "overall_formula_ratio": round(formula_count / total, 4),
        "toolbox_ratio": round(toolbox_count / total, 4),
        "toolbox_with_examples_ratio": round(toolbox_with_examples_count / total, 4),
        "canvas_viz_count": canvas_viz_count,
        "canvas_viz_ratio": round(canvas_viz_count / total, 4),
        "svg_anime_ratio": round(svg_anime_count / total, 4),
        "annotated_starter_ratio": round(starter_guide_count / total, 4),
        "progressive_hints_ratio": round(hints_count / total, 4),
        "complete_three_hints_ratio": round(complete_hints_count / total, 4),
        "empty_solution_count": empty_solution_count,
        "solution_depth_ratio": round(solution_depth_count / total, 4),
        "p75_paragraph_chars": p75_para,
    }


def _personal_task_ids(connection: sqlite3.Connection) -> set[str]:
    if not table_exists(connection, "study_plans"):
        return {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
    excluded: set[str] = set()
    for category, items_json in connection.execute("SELECT category, items_json FROM study_plans"):
        if category in {"course", "daily"}:
            for item in json.loads(items_json or "[]"):
                if isinstance(item, dict) and item.get("task_id"):
                    excluded.add(str(item["task_id"]))
    all_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
    return all_ids - excluded


def measure_prompt_learnability(connection: sqlite3.Connection) -> dict:
    target_desc = "wall_of_text <= 15%, structured >= 85%, annotated_starter >= 80%, empty_solution == 0 (native concise style)"
    if not table_exists(connection, "custom_tasks"):
        return {
            "standard_id": "content-learnability-and-prompt",
            "status": "UNMEASURED",
            "target": target_desc,
            "measured": {"total_problems": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    all_rows = connection.execute("SELECT id, description, initial_code, solution FROM custom_tasks").fetchall()
    if not all_rows:
        return {
            "standard_id": "content-learnability-and-prompt",
            "status": "UNMEASURED",
            "target": target_desc,
            "measured": {"total_problems": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    overall = _score_problem_rows([(r[1], r[2], r[3]) for r in all_rows])
    personal_ids = _personal_task_ids(connection)
    personal_rows = [(r[1], r[2], r[3]) for r in all_rows if r[0] in personal_ids]
    if personal_rows:
        overall["personal_library"] = _score_problem_rows(personal_rows)
    wall_ratio = overall["wall_of_text_ratio"]
    structured_ratio = overall["structured_ratio"]
    starter_ratio = overall["annotated_starter_ratio"]
    empty_solutions = int(overall["empty_solution_count"])
    passed = (
        wall_ratio <= LEARNABILITY_WALL_TARGET
        and structured_ratio >= LEARNABILITY_STRUCTURED_TARGET
        and starter_ratio >= LEARNABILITY_STARTER_TARGET
        and empty_solutions == 0
    )
    severe = wall_ratio > 0.40 or structured_ratio < 0.60 or starter_ratio < 0.50 or empty_solutions > 0
    status = "PASS" if passed else ("FAIL" if severe else "WARN")
    severity = 0.75 if status == "FAIL" else 0.45
    score = priority_score(severity, 0.95, 0.95, 0.9)
    return {
        "standard_id": "content-learnability-and-prompt",
        "status": status,
        "target": target_desc,
        "measured": overall,
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_canvas_animation_quality(connection: sqlite3.Connection) -> dict:
    if not table_exists(connection, "custom_tasks"):
        return {
            "standard_id": "canvas-animation-quality",
            "status": "UNMEASURED",
            "target": "all 5 Canvas animation gates pass on >= 90% of viz blocks (progression, focus, caption-data alignment, context)",
            "measured": {"viz_problems": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    rows = connection.execute("SELECT id, description FROM custom_tasks").fetchall()
    viz_count = 0
    progression_ok = 0
    focus_ok = 0
    alignment_ok = 0
    context_ok = 0
    all_passed = 0
    for _task_id, desc in rows:
        result = evaluate_canvas_viz_quality(str(desc or ""))
        if not result.get("valid_structure"):
            continue
        viz_count += 1
        if result["frame_progression"]:
            progression_ok += 1
        if result["visual_focus"]:
            focus_ok += 1
        if result["caption_data_alignment"]:
            alignment_ok += 1
        if result["context_richness"]:
            context_ok += 1
        if result["passed"]:
            all_passed += 1
    if viz_count == 0:
        return {
            "standard_id": "canvas-animation-quality",
            "status": "UNMEASURED",
            "target": "all 5 Canvas animation gates pass on >= 90% of viz blocks (progression, focus, caption-data alignment, context)",
            "measured": {"viz_problems": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    pass_ratio = round(all_passed / viz_count, 4)
    passed = pass_ratio >= CANVAS_QUALITY_TARGET
    status = "PASS" if passed else ("FAIL" if pass_ratio < 0.70 else "WARN")
    severity = 0.75 if status == "FAIL" else 0.45
    score = priority_score(severity, 0.85, 0.90, 0.95)
    return {
        "standard_id": "canvas-animation-quality",
        "status": status,
        "target": "all 5 Canvas animation gates pass on >= 90% of viz blocks (progression, focus, caption-data alignment, context)",
        "measured": {
            "viz_problems": viz_count,
            "all_gates_passed": all_passed,
            "pass_ratio": pass_ratio,
            "frame_progression_ratio": round(progression_ok / viz_count, 4),
            "visual_focus_ratio": round(focus_ok / viz_count, 4),
            "caption_data_alignment_ratio": round(alignment_ok / viz_count, 4),
            "context_richness_ratio": round(context_ok / viz_count, 4),
        },
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_discovery_flow(connection: sqlite3.Connection) -> dict:
    if not table_exists(connection, "custom_tasks") or not table_exists(connection, "progress"):
        return {
            "standard_id": "learning-discovery-flow",
            "status": "UNMEASURED",
            "target": f"unseen_frontier_available >= {DISCOVERY_FRONTIER_TARGET} fresh topics, zero quota UI",
            "measured": {"unseen_frontier_available": 0},
            "priority_score": 0.0,
            "priority_band": "UNMEASURED",
        }
    fourteen_days_ago = (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()
    custom_ids = {row[0] for row in connection.execute("SELECT id FROM custom_tasks")}
    opened_or_solved = {
        row[0]
        for row in connection.execute(
            "SELECT task_id FROM progress WHERE status != 'todo' OR last_opened_at IS NOT NULL"
        )
    }
    unseen_frontier = len(custom_ids - opened_or_solved)
    explored_14d = int(
        connection.execute(
            "SELECT COUNT(DISTINCT task_id) FROM progress WHERE COALESCE(last_opened_at, updated_at) >= ?",
            (fourteen_days_ago,),
        ).fetchone()[0]
    )
    solved_total = int(
        connection.execute("SELECT COUNT(*) FROM progress WHERE status = 'solved'").fetchone()[0]
    )
    passed = unseen_frontier >= DISCOVERY_FRONTIER_TARGET
    status = "PASS" if passed else "WARN"
    score = priority_score(0.35, 0.7, 0.75, 0.95)
    return {
        "standard_id": "learning-discovery-flow",
        "status": status,
        "target": f"unseen_frontier_available >= {DISCOVERY_FRONTIER_TARGET} fresh topics, zero quota UI",
        "measured": {
            "unseen_frontier_available": unseen_frontier,
            "new_topics_explored_14d": explored_14d,
            "solved_total": solved_total,
        },
        "priority_score": score if not passed else 0.0,
        "priority_band": priority_band(score) if not passed else "PASS",
    }


def measure_backup_rpo_rto(rto_audit_path: Path | None) -> list[dict]:
    path = rto_audit_path or DEFAULT_RTO_AUDIT_PATH
    if not path.is_file():
        return [
            {
                "standard_id": "db-rpo",
                "status": "UNMEASURED",
                "target": f"<= {RPO_TARGET_MINUTES:.0f} min",
                "measured": {},
                "priority_score": priority_score(0.5, 0.8, 0.85, 0.95),
                "priority_band": "P1",
            },
            {
                "standard_id": "db-rto",
                "status": "UNMEASURED",
                "target": f"<= {RTO_TARGET_SECONDS / 60:.0f} min",
                "measured": {},
                "priority_score": priority_score(0.5, 0.8, 0.85, 0.95),
                "priority_band": "P1",
            },
        ]
    audit = json.loads(path.read_text(encoding="utf-8"))
    backup_dir = path.parent
    snapshots = sorted(backup_dir.glob("library-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    if snapshots:
        age_minutes = round((datetime.now(timezone.utc).timestamp() - snapshots[0].stat().st_mtime) / 60.0, 1)
    else:
        age_minutes = audit.get("rpo_minutes")
    rto_seconds = audit.get("rto_seconds")
    rpo_passed = age_minutes is not None and age_minutes <= RPO_TARGET_MINUTES
    rto_passed = bool(audit.get("ok")) and rto_seconds is not None and rto_seconds <= RTO_TARGET_SECONDS
    rpo_score = priority_score(0.75, 0.9, 0.85, 0.95)
    rto_score = priority_score(0.75, 0.9, 0.85, 0.95)
    return [
        {
            "standard_id": "db-rpo",
            "status": "PASS" if rpo_passed else "WARN",
            "target": f"<= {RPO_TARGET_MINUTES:.0f} min",
            "measured": {
                "latest_backup_age_minutes": age_minutes,
                "snapshot_count": len(snapshots),
                "audited_at": audit.get("audited_at"),
            },
            "priority_score": 0.0 if rpo_passed else rpo_score,
            "priority_band": "PASS" if rpo_passed else priority_band(rpo_score),
        },
        {
            "standard_id": "db-rto",
            "status": "PASS" if rto_passed else "FAIL",
            "target": f"<= {RTO_TARGET_SECONDS / 60:.0f} min",
            "measured": {
                "rto_seconds": rto_seconds,
                "integrity_check": audit.get("integrity_check"),
                "api_health_ok": audit.get("api_health_ok"),
                "library_read_ok": audit.get("library_read_ok"),
                "audited_at": audit.get("audited_at"),
            },
            "priority_score": 0.0 if rto_passed else rto_score,
            "priority_band": "PASS" if rto_passed else priority_band(rto_score),
        },
    ]


def audit_database(
    db_path: Path,
    disk_path: Path | None = None,
    window_days: int = 7,
    since: str | None = None,
    rto_audit_path: Path | None = None,
) -> dict:
    connection = sqlite3.connect(str(db_path))
    try:
        checks = [
            measure_classic_runway(connection),
            measure_daily_review_efficiency(connection, window_days, since=since),
            measure_interactive_ai_reliability(connection, window_days, since=since),
            measure_category_coverage(connection),
            measure_taxonomy_health(connection),
            measure_prompt_learnability(connection),
            measure_discovery_flow(connection),
        ]
    finally:
        connection.close()
    if disk_path is not None:
        checks.append(measure_disk_headroom(disk_path))
    if rto_audit_path is not None or DEFAULT_RTO_AUDIT_PATH.is_file():
        checks.extend(measure_backup_rpo_rto(rto_audit_path))
    action_queue = sorted(
        [item for item in checks if item["priority_score"] > 0],
        key=lambda item: item["priority_score"],
        reverse=True,
    )
    return {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "window_days": window_days,
        "summary": {
            "total_checks": len(checks),
            "pass": sum(1 for item in checks if item["status"] == "PASS"),
            "warn": sum(1 for item in checks if item["status"] == "WARN"),
            "fail": sum(1 for item in checks if item["status"] == "FAIL"),
            "tracked_or_unmeasured": sum(1 for item in checks if item["status"] in {"TRACKED", "UNMEASURED"}),
        },
        "checks": checks,
        "priority_queue": [
            {
                "standard_id": item["standard_id"],
                "status": item["status"],
                "priority_band": item["priority_band"],
                "priority_score": item["priority_score"],
            }
            for item in action_queue
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit live calculable standards.")
    parser.add_argument("--db", type=Path, required=True, help="Path to SQLite library.db")
    parser.add_argument("--disk-path", type=Path, default=None, help="Filesystem path for disk headroom check")
    parser.add_argument("--window-days", type=int, default=7, help="Lookback window for usage metrics")
    parser.add_argument("--since", type=str, default=None, help="Optional ISO-8601 start timestamp")
    parser.add_argument("--rto-audit", type=Path, default=None, help="Optional path to latest-rto-audit.json")
    parser.add_argument("--output", type=Path, default=None, help="Optional JSON output file")
    args = parser.parse_args()
    report = audit_database(
        args.db,
        args.disk_path,
        args.window_days,
        since=args.since,
        rto_audit_path=args.rto_audit,
    )
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8", newline="\n")
    print(payload)


if __name__ == "__main__":
    main()
