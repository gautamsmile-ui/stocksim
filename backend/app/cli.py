"""Command line tools.

  python -m app.cli seed-stocks [--file seed/stocks.csv]   # upsert the stock universe
  python -m app.cli backfill [--days 365] [--market ALL]    # load historical prices
  python -m app.cli ingest [--market ALL]                   # daily update (same as scheduler)
  python -m app.cli make-admin EMAIL                        # grant admin role
"""
from __future__ import annotations

import argparse
import csv
import logging
import sys
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select

from app.config import get_settings
from app.db import session_factory
from app.ingestion.service import run_ingestion
from app.models import Exchange, Stock, User

DEFAULT_SEED = Path(__file__).resolve().parent.parent / "seed" / "stocks.csv"


def seed_stocks(path: Path) -> tuple[int, int]:
    created = updated = 0
    with session_factory()() as db, open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            symbol = row["symbol"].strip().upper()
            exchange = Exchange(row["exchange"].strip().upper())
            stock = db.execute(select(Stock).where(Stock.symbol == symbol, Stock.exchange == exchange)).scalar_one_or_none()
            fields = {
                "company_name": row["company_name"].strip(),
                "currency": row["currency"].strip().upper(),
                "sector": (row.get("sector") or "").strip() or None,
                "provider_symbol": (row.get("provider_symbol") or "").strip() or None,
                "is_active": (row.get("is_active") or "true").strip().lower() in {"1", "true", "yes"},
            }
            if (row.get("isin") or "").strip():
                fields["isin"] = row["isin"].strip()
            if (row.get("reference_price") or "").strip():
                fields["reference_price"] = Decimal(row["reference_price"].strip())
            if (row.get("sim_volatility") or "").strip():
                fields["sim_volatility"] = Decimal(row["sim_volatility"].strip())
            if stock is None:
                db.add(Stock(symbol=symbol, exchange=exchange, **fields))
                created += 1
            else:
                for k, v in fields.items():
                    setattr(stock, k, v)
                updated += 1
        db.commit()
    return created, updated


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    p = argparse.ArgumentParser(prog="app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("seed-stocks")
    s.add_argument("--file", type=Path, default=DEFAULT_SEED)
    b = sub.add_parser("backfill")
    b.add_argument("--days", type=int, default=None)
    b.add_argument("--market", default="ALL", choices=["ALL", "IN", "US"])
    b.add_argument("--symbols", nargs="*")
    i = sub.add_parser("ingest")
    i.add_argument("--market", default="ALL", choices=["ALL", "IN", "US"])
    i.add_argument("--symbols", nargs="*")
    a = sub.add_parser("make-admin")
    a.add_argument("email")
    args = p.parse_args(argv)
    get_settings().assert_safe()

    if args.cmd == "seed-stocks":
        c, u = seed_stocks(args.file)
        print(f"stocks seeded: {c} created, {u} updated")
    elif args.cmd in {"backfill", "ingest"}:
        days = (args.days or get_settings().backfill_days) if args.cmd == "backfill" else None
        with session_factory()() as db:
            run = run_ingestion(db, market=args.market, trigger="cli", backfill_days=days, symbols=args.symbols)
            print(f"run {run.id}: {run.status} ok={run.symbols_ok} failed={run.symbols_failed} rows={run.rows_written}")
            for sym, err in (run.errors or {}).items():
                print(f"  {sym}: {err}")
            return 0 if run.status in {"success", "partial"} else 1
    elif args.cmd == "make-admin":
        with session_factory()() as db:
            user = db.execute(select(User).where(User.email == args.email.lower())).scalar_one_or_none()
            if not user:
                print("no such user", file=sys.stderr)
                return 1
            user.is_admin = True
            db.commit()
            print(f"{user.email} is now an admin")
    return 0


if __name__ == "__main__":
    sys.exit(main())
