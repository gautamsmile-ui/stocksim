# Dyscalc — stock market practice made for dyscalculia

A stock market practice app for people who find numbers hard, including people with **dyscalculia**.
Players start with **₹100,000 of pretend money** and buy real **Indian (NSE)** and **U.S. (NASDAQ/NYSE)** companies
and **market indexes** at **real prices**. U.S. prices are converted to rupees at the latest exchange rate.

The app avoids percentages and +/− signs everywhere. Changes are described in words ("Went up a little",
"about twice as much", "₹4 more for every ₹100"), money is rounded to whole rupees, and share counts are
shown as "about 8 shares" or "part of 1 share". The font is Lexend, designed for easier reading. The exact numbers are still
stored and used for every calculation; only the wording on screen changes (see `frontend/src/lib/plain.ts`).

Runs on the web and as an **Android app** (see [docs/ANDROID.md](docs/ANDROID.md)), with light and dark themes.
It's a simulation: there are no payments, no brokerage, no KYC, no real trading and no withdrawals. **Not real money.**

(The code, package and repository names still say `stocksim`, the project's original name.)

| Layer | Tech |
|---|---|
| API | Python 3.12+, FastAPI, SQLAlchemy 2, Alembic, Pydantic v2 |
| DB | PostgreSQL 16 (NUMERIC for all points, prices and quantities — no floats in accounting) |
| Auth | Email + password (Argon2id hashing), JWT bearer tokens |
| Jobs | APScheduler (separate process), plain-Python ingestion service so it can move to cron / Celery beat / a cloud scheduler |
| Web | React 18 + TypeScript, Vite, Tailwind CSS, TanStack Query, Recharts |
| Tests | pytest (65 tests: pricing, orders, valuation, ingestion idempotency, NSE + Yahoo providers, corporate actions, deep backfill, API) |
| Android | Capacitor 8 wrapper of the static build, built by GitHub Actions |

```
stocksim/
├── docker-compose.yml        db + api + scheduler + web
├── .env.example
├── backend/
│   ├── app/
│   │   ├── main.py           FastAPI app, error handling
│   │   ├── config.py         settings from env / .env
│   │   ├── models.py         SQLAlchemy models
│   │   ├── schemas/          request/response models
│   │   ├── routers/          auth, stocks/market, portfolio, admin
│   │   ├── services/         auth, market reads, portfolio accounting (buy/sell/valuation/reset)
│   │   ├── repositories/     query helpers (latest snapshot, history…)
│   │   ├── ingestion/        nse.py, nse_index.py, nse_history.py (deep backfill), corporate_actions.py,
│   │   │                     alphavantage.py, demo.py, http.py (retry+cache), service.py (orchestration)
│   │   ├── scheduler.py      APScheduler entry point
│   │   └── cli.py            seed-stocks / backfill / ingest / make-admin
│   ├── alembic/              migrations (0001 schema, 0002 immutable-ledger trigger, 0003 simulation, 0004 corporate actions + indexes)
│   ├── seed/stocks.csv       stock universe (edit to add symbols)
│   └── tests/
├── docs/ANDROID.md           installing the APK, signing, publishing on Google Play
└── frontend/                 React app (pages: Login, Dashboard, Markets, Stock detail, Portfolio, Settings)
    └── android/              Capacitor Android project
```

---

## Publish on GitHub (free, no server needed)

The repository includes a **GitHub Pages edition** that runs entirely on GitHub:

* **GitHub Actions** (`.github/workflows/deploy-pages.yml`) runs the same Python ingestion pipeline every
  trading day: NSE after the Indian close, Yahoo Finance after the U.S. close. It keeps the price
  history in a cached SQLite file, exports JSON data files, builds the React app and publishes it
  to the `gh-pages` branch.
* The site reads those data files directly. Since there is no server, **profiles, portfolios and transactions
  are saved in each visitor's browser** (the "simple local profile" option). Passwords are hashed with
  PBKDF2, and all accounting uses exact fixed-point arithmetic with the same rules as the backend.
* Address: `https://<your-user>.github.io/<repo-name>/`

Setup:

1. Push this repository to GitHub (public repositories get GitHub Pages for free).
2. The first workflow run starts automatically on push. If the site link doesn't open afterwards, go to
   **Settings → Pages**, choose **Deploy from a branch**, select **gh-pages / (root)**, and save.
3. Prices refresh automatically. To refresh now, open **Actions → Update prices & deploy site → Run workflow**.

Stocks that have no real data yet get **clearly labelled demo prices**. This happens when a source
has no data for a symbol, or blocks GitHub's servers. A "Demo" badge and a dashboard banner mark them, and real data
replaces them automatically on the next successful run. To turn this off, set `ALLOW_DEMO_FALLBACK: "false"`
in the workflow.

To build the static edition locally:

```bash
cd backend && DATABASE_URL=sqlite:///data_cache/stocksim.db python -m app.export_static --out ../frontend/public/data
```

```bash
cd frontend && VITE_STATIC=true npm run build
```

---

## Quick start (Docker)

```bash
cp .env.example .env
```

Edit `.env`: set `SECRET_KEY`, `ALPHA_VANTAGE_API_KEY` (free key from alphavantage.co) and `ADMIN_EMAILS`.

```bash
docker compose up --build -d
```

```bash
docker compose run --rm api python -m app.cli backfill --days 365
```

* Web app: http://localhost:8080 — API docs: http://localhost:8000/docs
* The `api` container runs `alembic upgrade head` and seeds the stock universe on start.
* The `scheduler` container runs the daily jobs.
* Sign up with an email listed in `ADMIN_EMAILS` to see the **Refresh today's data** panel in Settings.

## Local development (without Docker)

Prerequisites: Python 3.12+, Node 20+, PostgreSQL 16 (or `docker compose up -d db`).

```bash
cp .env.example .env
```

```bash
cd backend && python -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
```

```bash
alembic upgrade head
```

```bash
python -m app.cli seed-stocks
```

```bash
python -m app.cli backfill --days 365
```

```bash
uvicorn app.main:app --reload --port 8000
```

In another terminal, the scheduler (optional for development):

```bash
cd backend && . .venv/bin/activate && python -m app.scheduler
```

And the web app (Vite proxies `/api` to `localhost:8000`):

```bash
cd frontend && npm install && npm run dev
```

Open http://localhost:5173.

### Working offline: demo mode

If you have no network access to NSE or Alpha Vantage, set `MARKET_DATA_MODE=demo` in `.env`. A
deterministic synthetic price generator is then used, rows are stored with `source = "demo"`, and the
dashboard shows a "synthetic demo data" banner. **Demo mode is refused when `APP_ENV=production`**
(the API, scheduler and CLI all refuse to start), so placeholder prices can never reach production.
To switch back to real data, clear the demo rows and backfill again:

```sql
TRUNCATE daily_market_snapshots, stock_prices;
```

---

## Environment variables

All variables are documented in [`.env.example`](.env.example). The important ones:

| Variable | Purpose |
|---|---|
| `APP_ENV` | `development`, `test` or `production`. Production enforces a strong `SECRET_KEY` and forbids demo data. |
| `SECRET_KEY` | JWT signing key (32+ random characters in production). |
| `DATABASE_URL` | SQLAlchemy URL, e.g. `postgresql+psycopg://user:pass@host:5432/stocksim`. |
| `TEST_DATABASE_URL` | Database for pytest. If unset, tests use in-memory SQLite. |
| `ADMIN_EMAILS` | Comma-separated emails that get the admin role (granted at sign-up or next login). |
| `MARKET_DATA_MODE` | `live` (NSE + Yahoo Finance) or `demo`. |
| `US_DATA_SOURCE` | `yahoo` (default, no key) or `alpha_vantage`. |
| `ALPHA_VANTAGE_API_KEY` | Key for U.S. prices. |
| `ALPHA_VANTAGE_MIN_INTERVAL_SECONDS` / `ALPHA_VANTAGE_DAILY_LIMIT` | Request pacing and daily budget (free tier: 5/min, 25/day). |
| `NSE_ARCHIVE_BASE_URL` | Base URL of NSE archives (default `https://nsearchives.nseindia.com`). |
| `HTTP_MAX_RETRIES`, `HTTP_TIMEOUT_SECONDS` | Retry and timeout settings for providers. |
| `DATA_CACHE_DIR` | On-disk cache for downloaded bhavcopies and API responses. |
| `NSE_INGEST_CRON` / `NSE_TIMEZONE` | When the India job runs (default 19:30 Asia/Kolkata, Mon–Fri). |
| `US_INGEST_CRON` / `US_TIMEZONE` | When the U.S. job runs (default 18:30 America/New_York, Mon–Fri). |
| `STARTING_POINTS`, `COMMISSION_POINTS` | Simulation parameters (100,000 and 0 by default). |

---

## Market data pipeline

### India — NSE CM bhavcopy (official end-of-day file)
NSE publishes one bhavcopy per trading day with OHLCV for every listed security, so **one download covers
the entire Indian universe**:

* Since 8 Jul 2024 (UDiFF format): `/content/cm/BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip`
* Earlier (legacy format): `/content/historical/EQUITIES/YYYY/MON/cmDDMONYYYYbhav.csv.zip`

Both formats are parsed. The pipeline does the following:

* Matches on the NSE trading symbol (`TckrSymb`/`SYMBOL`) and prefers the `EQ` series, falling back to `BE`/`BZ`/`SM`.
* Learns each stock's **ISIN** from the file. If NSE renames a symbol, the stock is still matched by ISIN.
* Treats a **404 as a market holiday or weekend**, not as an error. Weekends are never requested.
* Caches past files on disk, because they don't change. The current day's file is never cached.
* Sends browser-like headers, which NSE requires.
* Records which days were checked (`market_days`).

### Long-term history and corporate actions
Raw prices drop sharply on a split or bonus issue even though shareholders lost nothing. NSE's bhavcopy does
**not** adjust its "previous close" for these, so actions are inferred from the stored closes
(`app/ingestion/corporate_actions.py`): a gap between two consecutive rows that is within a few percent of a
standard factor (1/2 for a 1:1 bonus, 2/3 for 1:2, 1/5 or 1/10 for splits, 1/10 for Bajaj Finance's split +
bonus, ×2…×10 for consolidations) after removing that day's market-wide move, and that persists over the
following rows, is recorded in `corporate_actions`. Dates where many stocks jump together are ignored, and all
actions are recomputed on every export. Charts and the history API multiply all earlier prices by the ratio
(volumes are divided), so a "MAX" chart compares like with like. Open positions held across an ex-date are
rescaled (quantity ÷ ratio, average cost × ratio) so their value is unchanged, and the day's change uses the
adjusted previous close. Demergers (e.g. HUL's ice-cream business) don't follow a standard factor and are not
adjusted; in the weekly history older than two years the ex-date shown is the end of that week.

`app/ingestion/nse_history.py` walks the bhavcopy archive **backwards to 2000**, a time-boxed chunk per run
(`DEEP_BACKFILL_MINUTES`), resuming from the earliest checked day. It follows renames through the ISIN and
ISIN changes (face-value splits) through the symbol, and never attaches an old row whose ISIN belongs to a
different issuer. The static export keeps daily rows for two years and one close per week before that.

### Indexes
NSE indexes (NIFTY 50, Next 50, Bank, IT, 500, Midcap 100, Smallcap 100, Auto, Pharma, FMCG, Metal) come from
NSE's daily `ind_close_all_DDMMYYYY.csv`, matched by name including old names (`CNX Nifty`...). SENSEX and the
international indexes (KOSPI, KOSDAQ, NASDAQ Composite, NASDAQ-100, S&P 500, Dow, Russell 2000, Nikkei, Hang Seng,
Shanghai, FTSE 100, DAX, CAC 40, Euro Stoxx 50, ASX 200, TSX, Bovespa) come from Yahoo Finance; their Yahoo
ticker is the seed's `provider_symbol` (`^GSPC`, `^KS11`, `^BSESN`...). Indexes are tradable like an
index fund: one unit costs the index level.

### U.S. stocks and world indexes — Yahoo Finance chart API (`app/ingestion/yahoo.py`)
* `query1.finance.yahoo.com/v8/finance/chart/<ticker>`: daily OHLCV back to 2000, no API key. `BRK.B` → `BRK-B`.
* Prices arrive **split-adjusted**. When a split appears in the update window, the full history is reloaded and
  open positions are rescaled; these rows are never back-adjusted a second time.
* A session that is still trading is skipped, so a run during U.S. hours never stores a half-day close.
* New symbols get their full history on the first run; older rows are thinned to one per week like NSE's.
* **1-day charts:** the export also writes 5-minute closes of each stock's latest session (`data/intraday/`),
  most important first (indexes, U.S., then NSE by traded value) within `INTRADAY_MINUTES`.
* Set `US_DATA_SOURCE=alpha_vantage` (with `ALPHA_VANTAGE_API_KEY`) to use Alpha Vantage instead.

### U.S. — Alpha Vantage `TIME_SERIES_DAILY` (optional)
* Requests are spaced at least `ALPHA_VANTAGE_MIN_INTERVAL_SECONDS` apart. The per-day request budget is tracked on disk, and remaining symbols are skipped with a logged error once it runs out.
* If the per-minute rate limit is hit, the pipeline waits 60 s and retries once. Transient HTTP errors are retried with exponential backoff.
* Responses are cached per (symbol, output size, U.S. trading date).
* Daily runs use `outputsize=compact` (last 100 days). Backfills ask for `full`. If your key isn't entitled to `full` (it is a premium feature on some keys), the pipeline falls back to `compact`. **With a free key, U.S. history is limited to about 100 trading days.**
* The seed has 20 U.S. symbols, which fits the free tier's 25 requests/day. To add more, raise `ALPHA_VANTAGE_DAILY_LIMIT` (premium key) or deactivate other symbols.

### The ingestion job (`app/ingestion/service.py::run_ingestion`)
1. Loads active stocks per market (`IN`, `US` or `ALL`).
2. Fetches bars from `today − 7 days` up to today in that market's time zone. The lookback means a missed run fixes itself on the next one. `backfill_days` widens the window.
3. **Upserts** prices on `(stock_id, trade_date)` and snapshots on `(stock_id, snapshot_date)`. Running it any number of times creates no duplicates, and corrected vendor data overwrites the old row in place.
4. Recomputes each stock's snapshot from its two latest stored closes. If no new trading day arrived (weekend, holiday, outage), the **latest available close is retained**.
5. Records every run in `ingestion_runs` with status `success`, `partial` or `failed`, row counts and **per-symbol errors**. One failing symbol never stops the others.

Ways to trigger it:

| How | Command / action |
|---|---|
| Scheduler | `python -m app.scheduler` (two cron jobs, one per market time zone) |
| CLI / system cron | `python -m app.cli ingest --market IN` |
| Backfill | `python -m app.cli backfill --days 365 [--market US] [--symbols AAPL MSFT]` |
| Admin UI | Settings → **Refresh today's data** (`POST /api/admin/ingest`) |

To move to Celery or a cloud scheduler, call `run_ingestion(session, market=...)` from that task. It has no
APScheduler dependency.

### Adding stocks
Add rows to [`backend/seed/stocks.csv`](backend/seed/stocks.csv) and re-run the seed (it upserts):

```bash
python -m app.cli seed-stocks
```

Alternatively, an admin can call `POST /api/admin/stocks`. Use `PATCH /api/admin/stocks/{id}` with
`{"is_active": false}` to retire a symbol. Use `provider_symbol` when the vendor's ticker differs from the
display symbol. Then backfill the new symbols:

```bash
python -m app.cli backfill --symbols NEWSYM
```

**Universe.** The seed file holds 94 curated NSE large caps, about 320 U.S. stocks and ADRs (mega caps down to
niche names) and 29 indexes. The private companies of earlier versions are retired (`is_active=false`); the
static app closes any open position in a retired stock at its last price. With
`NSE_AUTO_DISCOVER=true` (on in the GitHub workflow), every NSE equity in the EQ series that trades at or above
`NSE_AUTO_MIN_PRICE` (₹100) is added automatically from the bhavcopy, with a year of history. ETFs and funds are skipped.

**Practice (simulated) prices.** Only symbols without real data use the deterministic
simulator in `app/ingestion/demo.py`. It runs a mean-reverting random walk anchored to each stock's
`reference_price`, scaled by its `sim_volatility`, with roughly yearly 8–15% crash days and occasional jumps.
These prices are labelled "Practice price" everywhere in the app. Index membership changes over time, so review the list periodically. For example, the Tata Motors
demerger produced `TMPV` and `TMCV`, and Zomato is now `ETERNAL`.

---

## Trading and accounting rules

* **Balance vs. currency:** the virtual balance ("points" in the code and API) uses the same numbers as the
  quoted prices, with no currency conversion, and the UI shows amounts without any unit.
  Returns therefore reflect stock performance only, not currency moves.
* **Execution price** = the latest stored daily close. The trading date of that close is saved on the
  transaction as `data_date`, never the time the user clicked.
* **Buy** by points amount (quantity = amount ÷ price, rounded *down* to 8 decimal places, so fractional shares are allowed) or by quantity.
  Cost = quantity × price + commission. The order is rejected if cost > available points.
* **Sell** by quantity, by points amount, or the whole position. Proceeds = quantity × price − commission.
  The order is rejected if quantity > shares owned.
* **Weighted-average cost:** `new_avg = (old_qty × old_avg + buy_cost) / new_qty`. Selling doesn't change the average.
* **Realized P/L** (stored on each SELL) = proceeds − quantity × average cost.
  **Unrealized P/L** = Σ quantity × (latest close − average cost).
* **Portfolio value** = available points + Σ quantity × latest close.
* **Daily change** = Σ quantity × (latest close − previous close) over current holdings.
* **Rounding:** points to 4 decimal places (half-up), quantities and average cost to 8 decimal places. All stored as `NUMERIC`.
* **Concurrency:** orders lock the portfolio row (`SELECT … FOR UPDATE`), so parallel orders can't overspend.
* **Immutable ledger:** transactions are insert-only. Migration `0002` adds a PostgreSQL trigger that rejects
  `UPDATE`/`DELETE` on `transactions`. **Reset** archives the current portfolio (`is_active = false`) and
  opens a fresh one with 100,000 points, so past history stays intact. Archived portfolios are listed in Settings.

## Database schema

`users`, `portfolios`, `holdings`, `transactions`, `stocks`, `stock_prices`
(unique `stock_id, trade_date`), `daily_market_snapshots` (unique `stock_id, snapshot_date`) and
`ingestion_runs` (audit log). Beyond the required columns, the following were added:

* `users.is_admin`
* `portfolios.is_active` and `portfolios.archived_at`
* `stocks.isin` and `stocks.provider_symbol`
* `stock_prices.prev_close`, `market_days`, `corporate_actions` and `holdings.adjusted_through`
* `transactions.commission_points` and `transactions.realized_pnl_points`

See `backend/app/models.py` and `backend/alembic/versions/`.

## API overview

Interactive docs are served at `/docs`. All routes except register and login require `Authorization: Bearer <token>`.

| Method | Path | |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | returns JWT + user |
| GET | `/api/auth/me` | current user |
| GET | `/api/stocks?q=&market=IN\|US&exchange=&sector=&sort=&page=&page_size=` | paginated list with latest quote |
| GET | `/api/stocks/movers`, `/api/stocks/sectors` | top gainers/losers, sector list |
| GET | `/api/stocks/{exchange}/{symbol}` | detail + quote (URL-encode symbols like `M%26M`) |
| GET | `/api/stocks/{exchange}/{symbol}/history?range=1M\|3M\|6M\|1Y\|3Y\|ALL` | daily OHLCV |
| GET | `/api/market/status` | latest trading date per market, data mode |
| GET | `/api/dashboard` | summary, movers, recent transactions |
| GET | `/api/portfolio`, `/api/portfolio/holdings/{stock_id}` | holdings & valuation |
| GET | `/api/portfolio/transactions?page=&type=&stock_id=` | paginated history |
| POST | `/api/portfolio/orders/buy` | `{stock_id, amount_points}` or `{stock_id, quantity}` |
| POST | `/api/portfolio/orders/sell` | `{stock_id, quantity}` / `{stock_id, amount_points}` / `{stock_id, sell_all: true}` |
| POST | `/api/portfolio/reset` | `{confirm: true}` |
| GET | `/api/portfolio/archived` | archived portfolios after resets |
| POST | `/api/admin/ingest` | admin: manual refresh `{market, backfill_days?, symbols?}` |
| GET | `/api/admin/ingestion-runs` | admin: job log with per-symbol errors |
| POST/PATCH | `/api/admin/stocks` | admin: add / update / deactivate stocks |

Errors use the shape `{"detail": "..."}` with these status codes:

* 401 / 403: not authenticated / not an admin
* 404: not found
* 409: conflict, or no price available yet
* 422: validation error, insufficient points or shares

## Tests

Against PostgreSQL (recommended):

```bash
cd backend && TEST_DATABASE_URL=postgresql+psycopg://stocksim:stocksim@localhost:5432/stocksim_test pytest
```

With in-memory SQLite (fallback, no setup):

```bash
cd backend && pytest
```

With Docker (the `stocksim_test` database is created on first start of the `db` container):

```bash
docker compose run --rm -e TEST_DATABASE_URL=postgresql+psycopg://stocksim:stocksim@db:5432/stocksim_test api pytest
```

Coverage by test file:

* `test_pricing.py`: snapshot change and % change, rounding.
* `test_trading.py`: buy by amount or quantity, balance checks, weighted-average cost, partial and full sells, realized P/L, oversell, commission, reset and archive with an immutable ledger.
* `test_valuation.py`: portfolio value, unrealized vs. realized P/L, daily change, allocation.
* `test_ingestion.py`: idempotent re-runs, in-place corrections, per-symbol failure isolation, provider crash isolation, retaining the last close on holidays, NSE UDiFF and legacy parsing, ISIN rename matching, 404-as-holiday, Alpha Vantage parsing, caching, daily budget and premium fallback, HTTP retries, demo mode refused in production.
* `test_api.py`: auth flow, validation, trading flow, pagination, admin authorization, manual refresh.

## Production notes
* Set `APP_ENV=production`, a strong `SECRET_KEY`, real `CORS_ORIGINS`, and `MARKET_DATA_MODE=live`.
* Run exactly **one** scheduler instance. Jobs use `max_instances=1` and `coalesce=True`.
* NSE may throttle or block datacenter IPs. If bhavcopy downloads fail, the per-symbol errors appear in
  the ingestion log and the last close stays in place. Re-run once access is restored; the job is idempotent.
* Market data is subject to each provider's terms of use. Review NSE's, Yahoo's and Alpha Vantage's terms before deploying publicly.
