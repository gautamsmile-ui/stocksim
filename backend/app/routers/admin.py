"""Admin-only endpoints: manual data refresh, ingestion logs, stock universe management."""
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db, session_factory
from app.deps import require_admin
from app.errors import ConflictError, NotFoundError
from app.ingestion.service import run_ingestion
from app.models import Exchange, IngestionRun, Stock
from app.schemas import IngestionRunOut, IngestRequest, StockCreate, StockOut, StockUpdate

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


def _run_in_background(run_id: int, body: IngestRequest) -> None:
    with session_factory()() as db:
        try:
            run_ingestion(
                db, market=body.market, trigger="manual", backfill_days=body.backfill_days,
                symbols=body.symbols, run_id=run_id,
            )
        except Exception:
            log.exception("manual ingestion %s failed", run_id)
            run = db.get(IngestionRun, run_id)
            if run:
                run.status = "failed"
                db.commit()


@router.post("/ingest", response_model=IngestionRunOut, status_code=status.HTTP_202_ACCEPTED)
def refresh_market_data(body: IngestRequest, background: BackgroundTasks, db: Session = Depends(get_db)):
    """Manual "Refresh today's data". Runs the same idempotent job as the scheduler."""
    run = IngestionRun(trigger="manual", market=body.market, status="queued")
    db.add(run)
    db.commit()
    background.add_task(_run_in_background, run.id, body)
    return run


@router.get("/ingestion-runs", response_model=list[IngestionRunOut])
def ingestion_runs(limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db)):
    return db.execute(select(IngestionRun).order_by(IngestionRun.id.desc()).limit(limit)).scalars().all()


@router.get("/ingestion-runs/{run_id}", response_model=IngestionRunOut)
def ingestion_run(run_id: int, db: Session = Depends(get_db)):
    run = db.get(IngestionRun, run_id)
    if run is None:
        raise NotFoundError("Run not found")
    return run


@router.post("/stocks", response_model=StockOut, status_code=status.HTTP_201_CREATED)
def add_stock(body: StockCreate, db: Session = Depends(get_db)):
    ex = Exchange(body.exchange)
    stock = Stock(
        symbol=body.symbol.upper(),
        exchange=ex,
        company_name=body.company_name,
        currency=(body.currency or ("INR" if ex == Exchange.NSE else "USD")).upper(),
        sector=body.sector,
        provider_symbol=body.provider_symbol,
        is_active=body.is_active,
    )
    db.add(stock)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(f"{body.exchange}:{body.symbol} already exists") from exc
    return stock


@router.patch("/stocks/{stock_id}", response_model=StockOut)
def update_stock(stock_id: int, body: StockUpdate, db: Session = Depends(get_db)):
    stock = db.get(Stock, stock_id)
    if stock is None:
        raise NotFoundError("Stock not found")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(stock, k, v)
    db.commit()
    return stock
