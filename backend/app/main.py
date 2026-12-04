"""FastAPI application entry point."""
import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.errors import DomainError
from app.routers import admin, auth, portfolio, stocks

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def create_app() -> FastAPI:
    settings = get_settings()
    settings.assert_safe()
    app = FastAPI(
        title="StockSim API",
        version="1.0.0",
        description="Points-based stock investing simulator. Virtual points only - not real money.",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(DomainError)
    async def domain_error_handler(_: Request, exc: DomainError):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.get("/api/health", tags=["meta"])
    def health():
        return {"status": "ok", "data_mode": settings.market_data_mode}

    for r in (auth.router, stocks.router, portfolio.router, admin.router):
        app.include_router(r)
    return app


app = create_app()
