from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user
from app.repositories import market as market_repo
from app.schemas import MarketStatus, Page, StockHistory, StockWithQuote
from app.services import market_service

router = APIRouter(prefix="/api", tags=["market"], dependencies=[Depends(get_current_user)])


@router.get("/stocks", response_model=Page[StockWithQuote])
def list_stocks(
    q: str | None = Query(None, max_length=100, description="Search symbol or company name"),
    market: Literal["IN", "US", "INDEX"] | None = None,
    exchange: Literal["NSE", "NASDAQ", "NYSE", "PRIVATE"] | None = None,
    sector: str | None = Query(None, max_length=100),
    sort: Literal["symbol", "name", "change_percent", "-change_percent", "price", "-price"] = "symbol",
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    return market_service.list_stocks(
        db, search=q, market=market, exchange=exchange, sector=sector, sort=sort, page=page, page_size=page_size
    )


@router.get("/stocks/sectors", response_model=list[str])
def sectors(db: Session = Depends(get_db)):
    return market_repo.sectors(db)


@router.get("/stocks/movers")
def movers(
    limit: int = Query(5, ge=1, le=20), market: Literal["IN", "US", "INDEX"] | None = None, db: Session = Depends(get_db)
) -> dict[str, list[StockWithQuote]]:
    gainers, losers = market_service.movers(db, limit, market)
    return {"gainers": gainers, "losers": losers}


@router.get("/stocks/{exchange}/{symbol}", response_model=StockWithQuote)
def stock_detail(exchange: str, symbol: str, db: Session = Depends(get_db)):
    return market_service.stock_detail(db, market_service.get_stock(db, exchange, symbol))


@router.get("/stocks/{exchange}/{symbol}/history", response_model=StockHistory)
def stock_history(
    exchange: str,
    symbol: str,
    range: Literal["1D", "1W", "1M", "3M", "6M", "1Y", "3Y", "5Y", "ALL"] = "1Y",
    db: Session = Depends(get_db),
):
    return market_service.stock_history(db, market_service.get_stock(db, exchange, symbol), range)


@router.get("/market/status", response_model=MarketStatus)
def status(db: Session = Depends(get_db)):
    return market_service.market_status(db)
