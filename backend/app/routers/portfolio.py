from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user
from app.models import User
from app.schemas import (
    BuyRequest,
    DashboardOut,
    HoldingOut,
    OrderResult,
    Page,
    PortfolioDetail,
    PortfolioSummary,
    ResetRequest,
    SellRequest,
    TransactionOut,
)
from app.services import market_service
from app.services import portfolio_service as svc

router = APIRouter(prefix="/api", tags=["portfolio"])


@router.get("/portfolio", response_model=PortfolioDetail)
def get_portfolio(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.portfolio_detail(db, svc.get_active_portfolio(db, user))


@router.get("/portfolio/holdings/{stock_id}", response_model=HoldingOut | None)
def get_holding(stock_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.holding_for(db, svc.get_active_portfolio(db, user), stock_id)


@router.get("/portfolio/transactions", response_model=Page[TransactionOut])
def transactions(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    type: Literal["BUY", "SELL"] | None = None,
    stock_id: int | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return svc.list_transactions(db, svc.get_active_portfolio(db, user), page, page_size, type, stock_id)


@router.get("/portfolio/archived", response_model=list[PortfolioSummary])
def archived(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.archived_portfolios(db, user)


def _order_result(db: Session, user: User, txn) -> OrderResult:
    db.refresh(txn, attribute_names=["stock"])
    return OrderResult(transaction=svc.txn_out(txn), portfolio=svc.summarize(db, svc.get_active_portfolio(db, user)))


@router.post("/portfolio/orders/buy", response_model=OrderResult, status_code=status.HTTP_201_CREATED)
def buy(body: BuyRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    txn = svc.buy(db, user, body.stock_id, amount_points=body.amount_points, quantity=body.quantity)
    return _order_result(db, user, txn)


@router.post("/portfolio/orders/sell", response_model=OrderResult, status_code=status.HTTP_201_CREATED)
def sell(body: SellRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    txn = svc.sell(db, user, body.stock_id, quantity=body.quantity, amount_points=body.amount_points, sell_all=body.sell_all)
    return _order_result(db, user, txn)


@router.post("/portfolio/reset", response_model=PortfolioSummary)
def reset(body: ResetRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.summarize(db, svc.reset_portfolio(db, user))


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    portfolio = svc.get_active_portfolio(db, user)
    gainers, losers = market_service.movers(db, 5)
    return DashboardOut(
        portfolio=svc.summarize(db, portfolio),
        top_gainers=gainers,
        top_losers=losers,
        recent_transactions=svc.list_transactions(db, portfolio, 1, 8).items,
        market_status=market_service.market_status(db),
    )
