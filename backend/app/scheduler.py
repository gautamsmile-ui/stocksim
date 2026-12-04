"""APScheduler process for the daily end-of-day ingestion.

Run with:  python -m app.scheduler

Two cron jobs are registered, one per market, each in that market's own time
zone so they fire after the respective close:
  * India (NSE bhavcopy)  - NSE_INGEST_CRON in NSE_TIMEZONE (default 19:30 IST, Mon-Fri)
  * U.S.  (Alpha Vantage) - US_INGEST_CRON  in US_TIMEZONE  (default 18:30 New York, Mon-Fri)

The job itself (app.ingestion.service.run_ingestion) is plain Python, so the
same entry point can be triggered by cron, Celery beat or a cloud scheduler:
  python -m app.cli ingest --market IN
"""
from __future__ import annotations

import logging
import signal
import sys

from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger

from app.config import get_settings
from app.db import session_factory
from app.ingestion.service import run_ingestion

log = logging.getLogger("scheduler")


def ingest_job(market: str) -> None:
    with session_factory()() as db:
        run = run_ingestion(db, market=market, trigger="scheduler")
        log.info("scheduled %s ingestion -> run %s status=%s", market, run.id, run.status)


def build_scheduler() -> BlockingScheduler:
    s = get_settings()
    s.assert_safe()
    sched = BlockingScheduler()
    sched.add_job(
        ingest_job, CronTrigger.from_crontab(s.nse_ingest_cron, timezone=s.nse_timezone), args=["IN"],
        id="ingest_in", max_instances=1, coalesce=True, misfire_grace_time=6 * 3600,
    )
    sched.add_job(
        ingest_job, CronTrigger.from_crontab(s.us_ingest_cron, timezone=s.us_timezone), args=["US"],
        id="ingest_us", max_instances=1, coalesce=True, misfire_grace_time=6 * 3600,
    )
    return sched


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    sched = build_scheduler()
    for job in sched.get_jobs():
        log.info("registered job %s trigger=%s", job.id, job.trigger)
    signal.signal(signal.SIGTERM, lambda *_: (sched.shutdown(wait=False), sys.exit(0)))
    sched.start()


if __name__ == "__main__":
    main()
