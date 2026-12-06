"""Publish the current TorchCode digest using the California calendar date."""

import argparse
from datetime import date, datetime
import logging
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from api.daily import PACIFIC, publish_issue, recover_issue, refresh_issue_lessons
from api.daily_images import backfill_article_images
from api.library import LibraryStore
from api.main import ProblemPack
from fastapi import HTTPException
from torch_judge.tasks import TASKS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--date", type=date.fromisoformat)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh-images", action="store_true")
    mode.add_argument("--refresh-lessons", action="store_true")
    mode.add_argument("--recover", action="store_true", help="Publish this date's previously verified drafts.")
    mode.add_argument("--pending", action="store_true", help="Resume the latest incomplete edition from the past seven days.")
    options = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    issue_date = options.date or datetime.now(PACIFIC).date()
    store = LibraryStore(os.environ.get("TORCHCODE_DB_PATH", "data/library.db"))
    store.initialize(set(TASKS))
    if options.pending:
        from api.daily_pipeline import pending_dates
        dates = pending_dates(store, issue_date)
        if not dates:
            return 0
        issue_date = date.fromisoformat(dates[0])
    if options.refresh_images:
        logging.info("Updated images in %d editions.", backfill_article_images(store))
        return 0
    from api.daily_pipeline import record_publication_attempt, publication_status
    is_publication = not (options.refresh_lessons or options.recover)
    if is_publication:
        record_publication_attempt(store, issue_date.isoformat(), "running")
    try:
        if options.refresh_lessons:
            refresh_issue_lessons(store, issue_date, ProblemPack)
        elif options.recover:
            recover_issue(store, issue_date, ProblemPack)
        else:
            publish_issue(store, issue_date, ProblemPack)
    except HTTPException as error:
        detail = error.detail
        if is_publication:
            record_publication_attempt(store, issue_date.isoformat(), "failed", str(detail))
        logging.error("Model request failed: %s", detail.get("message") if isinstance(detail, dict) else detail)
        return 1
    except ValueError as error:
        if is_publication:
            record_publication_attempt(store, issue_date.isoformat(), "failed", str(error))
        logging.error("Digest validation failed: %s", error)
        return 1
    except Exception as error:
        if is_publication:
            record_publication_attempt(store, issue_date.isoformat(), "failed", type(error).__name__)
        logging.exception("Unexpected publication failure")
        return 1
    if is_publication:
        state = "complete" if publication_status(store, issue_date.isoformat())["is_complete"] else "pending"
        record_publication_attempt(store, issue_date.isoformat(), state)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
