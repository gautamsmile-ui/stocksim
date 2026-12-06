"""Application configuration loaded from environment variables / .env."""
from __future__ import annotations

from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    # --- core ---
    app_env: str = Field("development", description="development | test | production")
    database_url: str = "postgresql+psycopg://stocksim:stocksim@localhost:5432/stocksim"
    secret_key: str = "change-me"
    access_token_expire_minutes: int = 60 * 24
    cors_origins: str = "http://localhost:5173"
    admin_emails: str = ""  # comma separated

    # --- simulation ---
    starting_points: Decimal = Decimal("100000")
    commission_points: Decimal = Decimal("0")

    # --- market data ---
    # "live" uses NSE bhavcopy + Alpha Vantage.  "demo" uses a deterministic
    # synthetic generator and is refused when APP_ENV=production.
    market_data_mode: str = "live"
    # U.S. stocks and world indexes: "yahoo" (no key needed) or "alpha_vantage" (needs a key, 25 requests/day).
    us_data_source: str = "yahoo"
    yahoo_base_url: str = "https://query1.finance.yahoo.com/v8/finance/chart/"
    yahoo_min_interval_seconds: float = 0.25
    alpha_vantage_api_key: str = ""
    alpha_vantage_base_url: str = "https://www.alphavantage.co/query"
    alpha_vantage_min_interval_seconds: float = 12.5  # free tier: 5 req/min
    alpha_vantage_daily_limit: int = 25  # free tier: 25 req/day
    # outputsize=full (20y history) is premium on many keys; with false, backfills use compact (~100 days)
    alpha_vantage_full_history: bool = True
    nse_archive_base_url: str = "https://nsearchives.nseindia.com"
    http_timeout_seconds: float = 30.0
    http_max_retries: int = 3
    data_cache_dir: Path = Path("./data_cache")
    backfill_days: int = 365
    # Automatically add every NSE equity (EQ series) trading at or above this price.
    nse_auto_discover: bool = False
    nse_auto_min_price: Decimal = Decimal("100")

    # --- scheduler (cron fields, evaluated in the given time zones) ---
    nse_ingest_cron: str = "30 19 * * mon-fri"  # 19:30 IST, after bhavcopy publication
    nse_timezone: str = "Asia/Kolkata"
    us_ingest_cron: str = "30 18 * * mon-fri"  # 18:30 New York, after the close
    us_timezone: str = "America/New_York"

    @field_validator("market_data_mode")
    @classmethod
    def _mode(cls, v: str) -> str:
        v = v.lower().strip()
        if v not in {"live", "demo"}:
            raise ValueError("MARKET_DATA_MODE must be 'live' or 'demo'")
        return v

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    @property
    def admin_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def assert_safe(self) -> None:
        """Refuse dangerous configurations in production."""
        if self.is_production:
            if self.market_data_mode == "demo":
                raise RuntimeError("MARKET_DATA_MODE=demo is not allowed when APP_ENV=production")
            if self.secret_key in {"", "change-me"} or len(self.secret_key) < 32:
                raise RuntimeError("SECRET_KEY must be set to a random value of 32+ chars in production")


@lru_cache
def get_settings() -> Settings:
    return Settings()
