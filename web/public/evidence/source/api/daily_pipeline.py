"""Durable editorial selection followed by incremental, verified publication."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import logging

from fastapi import HTTPException
from api.model_usage import CandidateGenerationBudgetExceeded, DailyGenerationBudgetExceeded, GenerationBudgetExceeded

LOGGER = logging.getLogger(__name__)
SECTION_TARGET = 1
NEWS_CANDIDATE_POOL = 5
SECTIONS = ("news", "classic")


def classic_runway_for_store(store):
    from api.daily import CLASSICS
    from api.daily_classic_topics import classic_runway_summary
    catalog = json.loads(CLASSICS.read_text(encoding="utf-8"))
    with store.connection() as database:
        history = [
            item
            for row in database.execute("SELECT articles_json FROM daily_issues ORDER BY issue_date")
            for item in json.loads(row[0])
        ]
    return classic_runway_summary(catalog, history)


def publication_status(store, day):
    with store.connection() as database:
        row = database.execute("SELECT articles_json FROM daily_issues WHERE issue_date=?", (day,)).fetchone()
        articles = json.loads(row[0]) if row else []
        attempt = database.execute("SELECT value FROM metadata WHERE key=?", ("daily.attempt." + day,)).fetchone()
    counts = {section: sum(article["section"] == section for article in articles) for section in SECTIONS}
    return {"is_complete": all(count >= SECTION_TARGET for count in counts.values()),
            "target_per_section": SECTION_TARGET, "counts": counts,
            "missing": {section: max(0, SECTION_TARGET - count) for section, count in counts.items()},
            "retry_minutes": 10, "last_attempt": json.loads(attempt[0]) if attempt else None,
            "classic_runway": classic_runway_for_store(store)}


def record_publication_attempt(store, day, state, error=""):
    lower = error.lower()
    reason = "provider_unavailable" if any(term in lower for term in ("额度不足", "余额不足", "insufficient", "no available publishing model")) else "validation_or_source"
    if "pool exhausted" in lower or "no unused eligible sources" in lower:
        reason = "pool_exhausted"
    elif "budget reached" in lower or "retry limit" in lower:
        reason = "generation_budget"
    attempt = {"state": state, "at": datetime.now(timezone.utc).isoformat(), "reason": reason if error else None}
    with store.connection() as database:
        database.execute("INSERT OR REPLACE INTO metadata VALUES (?,?)", ("daily.attempt." + day, json.dumps(attempt)))


def replenish_jobs(store, issue_date):
    from api.daily import classic_candidates, recent_candidates
    day = issue_date.isoformat()
    status = publication_status(store, day)
    if status["is_complete"]:
        return
    with store.connection() as database:
        jobs = [dict(row) for row in database.execute("SELECT * FROM daily_editorial_jobs WHERE issue_date=?", (day,))]
        queued = [json.loads(row[0]) for row in database.execute(
            "SELECT article_json FROM daily_generation_queue WHERE issue_date=?", (day,))]
        row = database.execute("SELECT articles_json FROM daily_issues WHERE issue_date=?", (day,)).fetchone()
        published = json.loads(row[0]) if row else []
        earlier = [json.loads(row[0]) for row in database.execute(
            "SELECT articles_json FROM daily_issues WHERE issue_date<? ORDER BY issue_date DESC LIMIT 7", (day,))]
        classic_history = [item for row in database.execute('SELECT articles_json FROM daily_issues WHERE issue_date<? ORDER BY issue_date', (day,))
                           for item in json.loads(row[0])]
    next_job = max((job["job_id"] for job in jobs), default=-1) + 1
    for section in SECTIONS:
        if not status["missing"][section] or any(job["section"] == section and not job["completed"] for job in jobs):
            continue
        # Extra candidates let persistent bad drafts stop blocking a column's minimum.
        from api.model_usage import article_has_budget
        available = {article["source_id"] for article in published if article["section"] == section}
        from api.daily_classic_topics import eligible_classic, classic_identity
        available.update(article["source_id"] for article in queued
                         if article["section"] == section and article_has_budget(store, day, article["source_id"])
                         and (section != 'classic' or eligible_classic(article, classic_history)))
        replacement_pool = SECTION_TARGET
        if len(available) >= replacement_pool:
            continue
        assigned = {item["id"] for job in jobs if job["section"] == section for item in json.loads(job["candidates_json"])}
        if section == "classic":
            candidates = classic_candidates(issue_date, classic_history, excluded_ids=assigned,
                excluded_topics={classic_identity(article) for article in [*queued,*published] if article['section']=='classic'})
        if section == "news":
            used_urls = {article["url"] for issue in earlier for article in issue if article["section"] == "news"}
            candidates = recent_candidates(issue_date, used_urls)
        fresh = [item for item in candidates if item["id"] not in assigned]
        fresh = fresh[:min(5, replacement_pool - len(available))]
        if not fresh:
            LOGGER.warning("%s %s still below %d verified articles; no unused eligible sources", day, section, SECTION_TARGET)
            continue
        with store.connection() as database:
            database.execute("INSERT OR IGNORE INTO daily_editorial_jobs (issue_date,job_id,section,candidates_json) VALUES (?,?,?,?)",
                             (day, next_job, section, json.dumps(fresh, ensure_ascii=False)))
        next_job += 1


def initialize_jobs(store, issue_date):
    from api.daily import classic_candidates, recent_candidates
    day = issue_date.isoformat()
    with store.connection() as database:
        if database.execute("SELECT 1 FROM daily_editorial_jobs WHERE issue_date=?", (day,)).fetchone():
            return
        earlier = [json.loads(row[0]) for row in database.execute(
            "SELECT articles_json FROM daily_issues WHERE issue_date < ? ORDER BY issue_date DESC LIMIT 7", (day,))]
        classic_history = [item for row in database.execute('SELECT articles_json FROM daily_issues WHERE issue_date<? ORDER BY issue_date', (day,))
                           for item in json.loads(row[0])]
    seen = {article["url"] for issue in earlier for article in issue if article["section"] == "news"}
    current = recent_candidates(issue_date, seen)
    classics = classic_candidates(issue_date, classic_history)
    batches = [("news", diverse_candidates(current)), ("classic", classics)]
    with store.connection() as database:
        database.executemany("INSERT OR IGNORE INTO daily_editorial_jobs "
            "(issue_date,job_id,section,candidates_json) VALUES (?,?,?,?)",
            [(day, index, section, json.dumps(candidates, ensure_ascii=False))
             for index, (section, candidates) in enumerate(batches)])


def diverse_candidates(candidates):
    selected = []
    counts = {}
    limit = max(SECTION_TARGET, NEWS_CANDIDATE_POOL)
    for candidate in candidates:
        publisher = candidate["source"]
        if counts.get(publisher, 0) >= 2:
            continue
        selected.append(candidate)
        counts[publisher] = counts.get(publisher, 0) + 1
        if len(selected) == limit:
            return selected
    selected_ids = {candidate["id"] for candidate in selected}
    for candidate in candidates:
        if candidate["id"] in selected_ids:
            continue
        selected.append(candidate)
        selected_ids.add(candidate["id"])
        if len(selected) == limit:
            break
    return selected


def interleave_sections(articles):
    columns = {section: [article for article in articles if article["section"] == section] for section in SECTIONS}
    balanced = []
    max_length = max((len(column) for column in columns.values()), default=0)
    for offset in range(max_length):
        for section in SECTIONS:
            if offset < len(columns[section]):
                balanced.append(columns[section][offset])
    return balanced


def select_job(connection, store, issue_date, job):
    from api.daily import edit_articles, enrich_article_images, recent_candidates
    candidates = json.loads(job["candidates_json"])
    if job["section"] == "classic":
        from api.daily_classic_topics import eligible_classic
        with store.connection() as database:
            history = [item for row in database.execute(
                "SELECT articles_json FROM daily_issues WHERE issue_date<?", (issue_date.isoformat(),))
                for item in json.loads(row[0])]
        candidates = [item for item in candidates if eligible_classic(item, history)]
        if not candidates:
            return []
    if not candidates and job["section"] == "news":
        candidates = recent_candidates(issue_date, set())[job["job_id"]::2]
        with store.connection() as database:
            database.execute("UPDATE daily_editorial_jobs SET candidates_json=? WHERE issue_date=? AND job_id=?",
                             (json.dumps(candidates, ensure_ascii=False), issue_date.isoformat(), job["job_id"]))
    if not candidates:
        raise ValueError("No eligible sources for " + job["section"])
    from api.model_usage import usage_scope
    with usage_scope(store, workflow="daily", issue_date=issue_date.isoformat(), source_id="editorial-" + str(job["job_id"]), stage="editorial"):
        from api.model_usage import mark_validation
        try:
            articles = edit_articles(connection, candidates[:5], job["section"])
            mark_validation("accepted")
            return enrich_article_images(articles)
        except (ValueError, HTTPException) as error:
            mark_validation("rejected", error)
            raise


def run_editorial_jobs(store, issue_date, connection):
    day = issue_date.isoformat()
    with store.connection() as database:
        jobs = [dict(row) for row in database.execute(
            "SELECT * FROM daily_editorial_jobs WHERE issue_date=? AND completed=0 ORDER BY job_id", (day,))]
    missing = publication_status(store, day)["missing"]
    jobs = [job for job in jobs if missing[job["section"]] > 0]
    with ThreadPoolExecutor(max_workers=1) as pool:
        futures = {pool.submit(select_job, connection, store, issue_date, job): job for job in jobs}
        for future in as_completed(futures):
            job = futures[future]
            try:
                articles = future.result()
            except DailyGenerationBudgetExceeded:
                raise
            except CandidateGenerationBudgetExceeded as error:
                LOGGER.warning("Skipping exhausted editorial batch %s/%s (%s)", day, job["job_id"], error)
                with store.connection() as database:
                    database.execute("UPDATE daily_editorial_jobs SET completed=1,last_error=? WHERE issue_date=? AND job_id=?",
                                     (str(error)[:2000], day, job["job_id"]))
                continue
            except GenerationBudgetExceeded:
                raise
            except (HTTPException, ValueError, OSError) as error:
                reason = str(error) if not isinstance(error, HTTPException) else str(error.detail)
                LOGGER.error("Pending editorial job %s/%s: %s", day, job["job_id"], reason)
                with store.connection() as database:
                    database.execute("UPDATE daily_editorial_jobs SET last_error=? WHERE issue_date=? AND job_id=?",
                                     (reason[:2000], day, job["job_id"]))
                continue
            with store.connection() as database:
                database.executemany("INSERT OR IGNORE INTO daily_generation_queue VALUES (?,?,?)",
                    [(day, article["source_id"], json.dumps(article, ensure_ascii=False)) for article in articles])
                database.execute("UPDATE daily_editorial_jobs SET completed=1,last_error='' WHERE issue_date=? AND job_id=?",
                                 (day, job["job_id"]))


def pending_articles(store, day):
    with store.connection() as database:
        articles = [json.loads(row[0]) for row in database.execute("""SELECT article_json FROM daily_generation_queue AS queue
            WHERE issue_date=? AND NOT EXISTS (
                SELECT 1 FROM daily_issues AS issue, json_each(issue.articles_json) AS article
                WHERE issue.issue_date=queue.issue_date AND json_extract(article.value,'$.source_id')=queue.source_id)
            ORDER BY source_id""", (day,))]
    missing = publication_status(store, day)["missing"]
    from api.daily_classic_topics import eligible_classic
    with store.connection() as database:
        classic_history = [item for row in database.execute('SELECT articles_json FROM daily_issues WHERE issue_date<?', (day,))
                           for item in json.loads(row[0])]
    selected = []
    has_exhausted_source = False
    from api.model_usage import article_has_budget
    for article in articles:
        if missing[article["section"]] <= 0:
            continue
        if article['section']=='classic' and not eligible_classic(article, classic_history):
            continue
        if not article_has_budget(store, day, article["source_id"]):
            has_exhausted_source = True
            continue
        selected.append(article)
        missing[article["section"]] -= 1
    if not selected and has_exhausted_source:
        if missing["classic"] > 0 and classic_runway_for_store(store)["unused_slots"] == 0:
            raise ValueError("classic source pool exhausted; expand daily_classics.json or REVISIT_FOCUSES")
        from api.model_usage import GenerationBudgetExceeded
        raise GenerationBudgetExceeded("article retry limit reached; inspect rejected drafts before resuming")
    return interleave_sections(selected)


def pending_dates(store, latest):
    with store.connection() as database:
        return [row[0] for row in database.execute("""SELECT DISTINCT candidate.issue_date FROM (
                SELECT issue_date FROM daily_editorial_jobs
                UNION
                SELECT substr(key, 15) AS issue_date FROM metadata WHERE key LIKE 'daily.attempt.____-__-__'
            ) AS candidate
            WHERE candidate.issue_date BETWEEN date(?, '-1 days') AND ? AND (
              NOT EXISTS (SELECT 1 FROM daily_issues AS issue WHERE issue.issue_date=candidate.issue_date
                AND (SELECT count(*) FROM json_each(issue.articles_json) WHERE json_extract(value,'$.section')='news')>=?
                AND (SELECT count(*) FROM json_each(issue.articles_json) WHERE json_extract(value,'$.section')='classic')>=?)
              )
            ORDER BY candidate.issue_date DESC LIMIT 1""", (latest.isoformat(), latest.isoformat(), SECTION_TARGET, SECTION_TARGET))]


def publish_progressive(store, issue_date, pack_model):
    from api.daily import model_connection, recover_issue, save_issue
    from api.daily_lessons import develop_articles
    day = issue_date.isoformat()
    did_publish = recover_issue(store, issue_date, pack_model)
    if publication_status(store, day)["is_complete"]:
        return did_publish
    initialize_jobs(store, issue_date)
    replenish_jobs(store, issue_date)
    connection = model_connection(store)
    run_editorial_jobs(store, issue_date, connection)

    def publish_verified(article):
        nonlocal did_publish
        did_publish = save_issue(store, day, [article], pack_model) or did_publish

    articles = pending_articles(store, day)
    if articles:
        try:
            develop_articles(connection, articles, store, day, on_verified=publish_verified)
        except ValueError:
            if not publication_status(store, day)["is_complete"]:
                raise
    if publication_status(store, day)["is_complete"]:
        return did_publish
    with store.connection() as database:
        unfinished = database.execute(
            "SELECT count(*) FROM daily_editorial_jobs WHERE issue_date=? AND completed=0", (day,)).fetchone()[0]
    if unfinished:
        raise ValueError(f"{unfinished} editorial batches remain pending; verified articles are already published.")
    status = publication_status(store, day)
    if not status["is_complete"]:
        if status["missing"]["classic"] > 0 and status["classic_runway"]["unused_slots"] == 0:
            raise ValueError("classic source pool exhausted; expand daily_classics.json or REVISIT_FOCUSES")
        raise ValueError(f"Each section requires at least {SECTION_TARGET} verified article(s); this edition remains incomplete.")
    return did_publish
