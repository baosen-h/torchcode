"""Account for actual provider usage and reserve bounded daily work before sending."""

from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
import json
import time
from uuid import uuid4

USAGE_CONTEXT = ContextVar("model_usage", default=None)
DAILY_MAX_CALLS = 36
DAILY_TOKEN_BUDGET = 240_000
ARTICLE_TOKEN_BUDGET = 45_000
DAILY_MAX_COST_CNY = 1.50
FLASH_CACHE_HIT_CNY_PER_M = 0.05
FLASH_CACHE_MISS_CNY_PER_M = 2.20
FLASH_OUTPUT_CNY_PER_M = 9.00
STAGE_CALL_LIMITS = {"editorial": 2, "lesson": 2, "tutorial": 2, "exercise": 2, "review": 2}
DAILY_STAGE_OUTPUT_TOKENS = {"editorial": 6144, "lesson": 16384, "tutorial": 12288, "exercise": 12288, "review": 6144}
DAILY_TRUNCATION_RETRY_TOKENS = {"editorial": 10240, "lesson": 24576, "tutorial": 16384, "exercise": 16384, "review": 10240}
STAGE_EXPECTED_OUTPUT_FOR_COST = {"editorial": 2000, "lesson": 7500, "tutorial": 4500, "exercise": 5000, "review": 1500}


class GenerationBudgetExceeded(ValueError):
    pass


class DailyGenerationBudgetExceeded(GenerationBudgetExceeded):
    pass


class CandidateGenerationBudgetExceeded(GenerationBudgetExceeded):
    pass


@contextmanager
def usage_scope(store=None, **fields):
    parent = USAGE_CONTEXT.get() or {}
    context = {**parent, **fields}
    context.pop("last_request_id", None)
    if store is not None:
        context["store"] = store
    token = USAGE_CONTEXT.set(context)
    try:
        yield context
    finally:
        USAGE_CONTEXT.reset(token)


def reserve_request(payload):
    context = USAGE_CONTEXT.get()
    if not context or "store" not in context or not payload or not payload.get("model"):
        return None
    if context.get("workflow") == "daily" and payload["model"] != "deepseek-flash":
        raise GenerationBudgetExceeded("daily publishing is restricted to deepseek-flash")
    messages = payload.get("messages", payload.get("input", []))
    input_bytes = len(json.dumps(messages, ensure_ascii=False).encode())
    maximum = payload.get("max_tokens", payload.get("max_output_tokens"))
    reserved = input_bytes + 128 + (maximum or 0)
    identifier = uuid4().hex
    with context["store"].connection() as database:
        database.execute("BEGIN IMMEDIATE")
        if context.get("workflow") == "daily":
            enforce_daily_budget(database, context, reserved)
        database.execute("""INSERT INTO model_usage
            (id,created_at,workflow,issue_date,source_id,stage,model,input_bytes,max_output_tokens,reserved_tokens)
            VALUES (?,?,?,?,?,?,?,?,?,?)""", (identifier, datetime.now(timezone.utc).isoformat(),
                context.get("workflow", "other"), context.get("issue_date", ""), context.get("source_id", ""),
                context.get("stage", "request"), payload["model"], input_bytes, maximum, reserved))
        effort = payload.get("reasoning_effort") or (payload.get("reasoning") or {}).get("effort")
        thinking = (payload.get("thinking") or {}).get("type") or ("enabled" if effort in {"low", "high", "max"} else None)
        database.execute("UPDATE model_usage SET thinking_mode=?,reasoning_effort=? WHERE id=?", (thinking, effort, identifier))
    context["last_request_id"] = identifier
    return {"id": identifier, "store": context["store"], "started": time.monotonic()}


def row_estimated_cost_cny(row):
    output_tokens = row["output_tokens"]
    input_tokens = row["input_tokens"]
    if output_tokens is not None and input_tokens is not None:
        hit = row["cache_hit_tokens"] or 0
        miss = max(0, input_tokens - hit)
        return (hit * FLASH_CACHE_HIT_CNY_PER_M + miss * FLASH_CACHE_MISS_CNY_PER_M
                + output_tokens * FLASH_OUTPUT_CNY_PER_M) / 1_000_000
    stage = row["stage"] if "stage" in row.keys() else "lesson"
    est_out = min(row["max_output_tokens"] or 6144, STAGE_EXPECTED_OUTPUT_FOR_COST.get(stage, 5000))
    est_in = min(row["reserved_tokens"] or 4000, 6000)
    return (est_in * FLASH_CACHE_MISS_CNY_PER_M + est_out * FLASH_OUTPUT_CNY_PER_M) / 1_000_000


def enforce_daily_budget(database, context, reserved):
    today_utc = datetime.now(timezone.utc).date().isoformat()
    calendar_rows = database.execute(
        """SELECT stage, input_tokens, output_tokens, cache_hit_tokens, max_output_tokens, reserved_tokens
           FROM model_usage
           WHERE workflow='daily' AND substr(created_at, 1, 10) = ?""",
        (today_utc,),
    ).fetchall()
    stage = context.get("stage", "request")
    pending_est_out = STAGE_EXPECTED_OUTPUT_FOR_COST.get(stage, 5000)
    pending_cost_cny = (4000 * FLASH_CACHE_MISS_CNY_PER_M + pending_est_out * FLASH_OUTPUT_CNY_PER_M) / 1_000_000
    spent_today_cny = sum(row_estimated_cost_cny(row) for row in calendar_rows)
    if spent_today_cny + pending_cost_cny > DAILY_MAX_COST_CNY:
        raise DailyGenerationBudgetExceeded(
            f"daily cost budget reached ({spent_today_cny:.2f}/{DAILY_MAX_COST_CNY:.2f} CNY); keep verified articles"
        )
    rows = database.execute("""SELECT source_id,stage,reserved_tokens,max_output_tokens,output_tokens,validation FROM model_usage
        WHERE workflow='daily' AND issue_date=?""", (context["issue_date"],)).fetchall()
    if len(rows) >= DAILY_MAX_CALLS or sum(row["reserved_tokens"] for row in rows) + reserved > DAILY_TOKEN_BUDGET:
        raise DailyGenerationBudgetExceeded("daily generation budget reached; keep verified articles and review failures")
    source_rows = [row for row in rows if row["source_id"] == context.get("source_id", "")]
    if sum(row["stage"] == stage for row in source_rows) >= STAGE_CALL_LIMITS.get(stage, 3) and not has_legacy_truncation_recovery(source_rows, stage):
        raise CandidateGenerationBudgetExceeded("stage retry limit reached: " + stage)
    if sum(row["reserved_tokens"] for row in source_rows) + reserved > ARTICLE_TOKEN_BUDGET:
        raise CandidateGenerationBudgetExceeded("article generation budget reached")


def has_legacy_truncation_recovery(rows, stage):
    attempts = [row for row in rows if row["stage"] == stage]
    limit = STAGE_CALL_LIMITS.get(stage, 2)
    if len(attempts) != limit:
        return False
    return all(row["validation"] == "rejected" and row["output_tokens"] == row["max_output_tokens"]
               and row["output_tokens"] is not None and row["max_output_tokens"] < DAILY_STAGE_OUTPUT_TOKENS[stage]
               for row in attempts)


def normalized_usage(result):
    usage = (result or {}).get("usage") or {}
    prompt = usage.get("prompt_tokens", usage.get("input_tokens"))
    output = usage.get("completion_tokens", usage.get("output_tokens"))
    details = usage.get("prompt_tokens_details", usage.get("input_tokens_details")) or {}
    hit = usage.get("prompt_cache_hit_tokens", details.get("cached_tokens"))
    reasoning = (usage.get("completion_tokens_details", usage.get("output_tokens_details")) or {}).get("reasoning_tokens")
    return {"input_tokens": prompt, "output_tokens": output, "cache_hit_tokens": hit,
            "cache_miss_tokens": usage.get("prompt_cache_miss_tokens"), "reasoning_tokens": reasoning,
            "total_tokens": usage.get("total_tokens") if isinstance(usage.get("total_tokens"), int)
                else prompt + output if isinstance(prompt, int) and isinstance(output, int) else None}


def finish_request(ticket, result=None, status="response", error_type=""):
    if ticket is None:
        return
    usage = normalized_usage(result)
    with ticket["store"].connection() as database:
        database.execute("""UPDATE model_usage SET status=?,error_type=?,latency_ms=?,input_tokens=?,output_tokens=?,
            cache_hit_tokens=?,cache_miss_tokens=?,reasoning_tokens=?,total_tokens=?,
            reserved_tokens=coalesce(?,reserved_tokens) WHERE id=?""", (status, error_type,
                round((time.monotonic() - ticket["started"]) * 1000), *usage.values(), usage["total_tokens"], ticket["id"]))


def output_was_truncated(error):
    detail = getattr(error, "detail", None)
    if not isinstance(detail, dict) or detail.get("truncated") is not True:
        return False
    message = str(detail.get("message", ""))
    return any(label in message for label in ("用完输出额度", "输出上限", "output-token ceiling", "max_output_tokens"))


def validation_category(error):
    if output_was_truncated(error):
        return "output_truncated"
    if type(error).__name__ == "ValidationError":
        return "validation_schema"
    if "reference" in str(error) or isinstance(error, SyntaxError):
        return "validation_reference"
    if str(error).startswith("content review:"):
        detail = str(error).lower()
        if any(term in detail for term in ("repeat", "previous", "overview", "duplicate")):
            return "validation_review:repeat"
        if any(term in detail for term in ("bilingual", "english", "translation", "chinese")):
            return "validation_review:bilingual"
        if any(term in detail for term in ("misconception", "counterexample", "wrong reference", "wrong_reference")):
            return "validation_review:misconception"
        if any(term in detail for term in ("omitted", "prerequisite", "formula", "equation", "define", "shape", "unit")):
            return "validation_review:prerequisite"
        if any(term in detail for term in ("contract", "threshold", "boundary", "reveal", "complexity", "constraint")):
            return "validation_review:contract"
        return "validation_review:general"
    if getattr(error, "status_code", None):
        return "provider_response"
    return "validation_other"


def mark_validation(state, error=None):
    context = USAGE_CONTEXT.get() or {}
    if not context.get("last_request_id"):
        return
    with context["store"].connection() as database:
        database.execute("UPDATE model_usage SET validation=? WHERE id=?", (state, context["last_request_id"]))
        if error is not None:
            category = validation_category(error)
            database.execute("UPDATE model_usage SET error_type=? WHERE id=? AND status='response'", (category, context["last_request_id"]))


def current_usage_summary():
    context = USAGE_CONTEXT.get() or {}
    if not context.get("last_request_id"):
        return {"status": "unknown"}
    fields = "model,status,latency_ms,input_tokens,output_tokens,reasoning_tokens,total_tokens,thinking_mode,reasoning_effort"
    with context["store"].connection() as database:
        row = database.execute("SELECT " + fields + " FROM model_usage WHERE id=?", (context["last_request_id"],)).fetchone()
    return dict(row) if row else {"status": "unknown"}


def article_has_budget(store, day, source_id):
    with store.connection() as database:
        rows = database.execute("SELECT stage,reserved_tokens,max_output_tokens,output_tokens,validation FROM model_usage WHERE workflow='daily' AND issue_date=? AND source_id=?",
                                (day, source_id)).fetchall()
        completed = {row[0] for row in database.execute("SELECT stage FROM daily_stage_drafts WHERE issue_date=? AND source_id=?",
                                                      (day, source_id))}
    if sum(row["reserved_tokens"] for row in rows) >= ARTICLE_TOKEN_BUDGET:
        return False
    if "tutorial" not in completed and "exercise" not in completed:
        if sum(row["stage"] == "lesson" for row in rows) >= STAGE_CALL_LIMITS["lesson"] and not has_legacy_truncation_recovery(rows, "lesson"):
            return False
    return all(stage in completed or sum(row["stage"] == stage for row in rows) < limit or has_legacy_truncation_recovery(rows, stage)
               for stage, limit in STAGE_CALL_LIMITS.items() if stage not in {"editorial", "lesson"})


def usage_report(store, issue_date=""):
    query = "SELECT * FROM model_usage"
    parameters = ()
    if issue_date:
        query += " WHERE workflow='daily' AND issue_date=?"
        parameters = (issue_date,)
    query += " ORDER BY created_at DESC LIMIT 1000"
    with store.connection() as database:
        rows = [dict(row) for row in database.execute(query, parameters)]
    groups = {}
    for row in rows:
        key = row["workflow"] + "/" + row["stage"]
        group = groups.setdefault(key, {"calls": 0, "known_usage_calls": 0, "input_tokens": 0, "output_tokens": 0, "reasoning_tokens": 0,
                                        "total_tokens": 0, "errors": 0, "rejected": 0, "truncated": 0, "content_rejected": 0})
        group["calls"] += 1
        group["known_usage_calls"] += row["total_tokens"] is not None
        for field in ("input_tokens", "output_tokens", "total_tokens", "reasoning_tokens"):
            group[field] += row[field] or 0
        group["errors"] += row["status"] != "response"
        group["rejected"] += row["validation"] == "rejected"
        is_truncated = row["error_type"] == "output_truncated" or (
            row["validation"] == "rejected" and row["output_tokens"] is not None and row["output_tokens"] == row["max_output_tokens"])
        group["truncated"] += is_truncated
        group["content_rejected"] += row["validation"] == "rejected" and not is_truncated and row["error_type"] != "provider_response"
    published = None
    first_pass_completed = 0
    if issue_date:
        with store.connection() as database:
            issue = database.execute("SELECT articles_json FROM daily_issues WHERE issue_date=?", (issue_date,)).fetchone()
        published_articles = json.loads(issue[0]) if issue else []
        measured_sources = {row["source_id"] for row in rows}
        published = sum(article["source_id"] in measured_sources for article in published_articles)
        for article in published_articles:
            attempts = [row for row in rows if row["source_id"] == article["source_id"] and row["workflow"] == "daily"]
            if attempts and all(row["validation"] == "accepted" for row in attempts):
                stages = [row["stage"] for row in attempts]
                first_pass_completed += len(stages) == len(set(stages))
    known_total = sum(row["total_tokens"] or 0 for row in rows)
    unknown = sum(row["total_tokens"] is None for row in rows)
    flash_rows = [row for row in rows if row["model"] == "deepseek-flash" and row["total_tokens"] is not None]
    peak_estimate = sum(((row["cache_hit_tokens"] or 0) * 0.006
        + max(0, row["input_tokens"] - (row["cache_hit_tokens"] or 0)) * 0.3
        + row["output_tokens"] * 1.2) / 1_000_000 for row in flash_rows)
    cny_estimate = sum(((row["cache_hit_tokens"] or 0) * FLASH_CACHE_HIT_CNY_PER_M
        + max(0, row["input_tokens"] - (row["cache_hit_tokens"] or 0)) * FLASH_CACHE_MISS_CNY_PER_M
        + row["output_tokens"] * FLASH_OUTPUT_CNY_PER_M) / 1_000_000 for row in flash_rows)
    return {"protocol": 1, "issue_date": issue_date, "recorded_calls": len(rows), "groups": groups,
            "estimated_flash_peak_usd": round(peak_estimate, 8) if flash_rows else None,
            "estimated_flash_cost_cny": round(cny_estimate, 4) if flash_rows else None,
            "daily_cost_cap_cny": DAILY_MAX_COST_CNY,
            "tariff": "DeepSeek Flash upper estimate (CNY <= 1.50/day cap); not an invoice",
            "known_total_tokens": known_total, "published_articles": published,
            "tokens_per_published_article": known_total / published if published and rows and not unknown else None,
            "calls_per_published_article": len(rows) / published if published else None,
            "first_pass_completed_articles": first_pass_completed if issue_date else None,
            "normal_call_target": 22,
            "truncation_note": "Historical rejected responses exactly at their configured output cap are inferred cap hits, not proven content defects.",
            "unknown_usage_calls": sum(row["total_tokens"] is None for row in rows),
            "budget_accounted_tokens": sum(row["reserved_tokens"] for row in rows),
            "thinking_modes": {mode: sum((row.get("thinking_mode") or "unknown") == mode for row in rows)
                               for mode in ("enabled", "disabled", "unknown")},
            "reasoning_efforts": {effort: sum((row.get("reasoning_effort") or "unknown") == effort for row in rows)
                                  for effort in ("low", "high", "max", "unknown")},
            "limits": {"calls": DAILY_MAX_CALLS, "edition_tokens": DAILY_TOKEN_BUDGET, "article_tokens": ARTICLE_TOKEN_BUDGET},
            "stage_output_tokens": DAILY_STAGE_OUTPUT_TOKENS,
            "truncation_retry_tokens": DAILY_TRUNCATION_RETRY_TOKENS,
            "records": rows, "note": "Provider usage only; missing usage is unknown, not zero. Records capped at latest 1000."}
