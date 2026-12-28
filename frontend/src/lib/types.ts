// Decimal values arrive as strings from the API to preserve precision.
export type Dec = string;

export interface User { id: number; email: string; display_name: string; is_admin: boolean; created_at: string }
export interface TokenResponse { access_token: string; token_type: "bearer"; expires_in: number; user: User }

export interface Quote {
  snapshot_date: string | null;
  latest_close: Dec | null;
  previous_close: Dec | null;
  change_points: Dec | null;
  change_percent: Dec | null;
}
export interface Stock {
  id: number; symbol: string; exchange: "NSE" | "NASDAQ" | "NYSE" | "INDEX" | "PRIVATE"; company_name: string; currency: string;
  sector: string | null; isin: string | null; is_active: boolean; market: "IN" | "US" | "INTL"; quote: Quote;
  source?: string | null; // static edition only: data source of the latest price
  derived_from?: string; // static edition: index estimated from another index (SENSEX from NIFTY 50)
  first_date?: string | null; // static edition: first day of available history
  intraday?: boolean; // static edition: a 1-day (5-minute) chart is available
  fx?: { rate: Dec; as_of: string | null } | null; // static edition: rate to the INR balance (null = unavailable)
  last_trade?: { price: Dec; date: string } | null; // static edition: NSE last traded price that day (trades use the official close)
}
export interface Page<T> { items: T[]; total: number; page: number; page_size: number; pages: number }
export interface PricePoint { trade_date: string; open: Dec; high: Dec; low: Dec; close: Dec; volume: number }
export interface StockHistory {
  stock_id: number; range: string; source: string | null; points: PricePoint[];
  /** 1D charts only: regular trading hours in exchange minutes-of-day, and a note such as "closed early". */
  session?: [number, number] | null; note?: string | null; prev_close?: Dec | null;
}

export interface Transaction {
  id: number; stock_id: number; symbol: string; exchange: string; company_name: string;
  transaction_type: "BUY" | "SELL"; quantity: Dec; price_points_per_share: Dec; total_points: Dec;
  commission_points: Dec; points_balance_after: Dec; realized_pnl_points: Dec | null; executed_at: string; data_date: string;
  // price_points_per_share is in `currency`; totals and balances are INR. fx_rate is null for INR stocks.
  currency?: string; fx_rate?: Dec | null; fx_time?: string | null; price_base?: Dec | null; price_time?: string | null;
}
export interface Holding {
  stock_id: number; symbol: string; exchange: string; company_name: string; sector: string | null;
  quantity: Dec; average_cost_points: Dec; cost_basis_points: Dec; latest_close: Dec | null; price_date: string | null;
  market_value_points: Dec; unrealized_pnl_points: Dec; unrealized_pnl_percent: Dec | null; day_change_points: Dec;
  allocation_percent: Dec;
  // latest_close is in `currency`; average cost, value and profit are INR.
  currency?: string; fx_rate?: Dec | null; latest_close_base?: Dec | null; fx_missing?: boolean; change_percent?: Dec | null;
}
export interface PortfolioSummary {
  portfolio_id: number; name: string; starting_points: Dec; available_points: Dec; invested_points: Dec;
  holdings_value_points: Dec; total_value_points: Dec; unrealized_pnl_points: Dec; realized_pnl_points: Dec;
  total_return_points: Dec; total_return_percent: Dec; day_change_points: Dec; day_change_percent: Dec | null; created_at: string;
}
export interface PortfolioDetail extends PortfolioSummary { holdings: Holding[] }
export interface MarketStatus {
  data_mode: string;
  generated_at?: string;
  markets: { market: string; latest_trade_date: string | null; stocks_with_data: number; active_stocks: number; demo_stocks?: number }[];
}
export interface Dashboard {
  portfolio: PortfolioSummary; top_gainers: Stock[]; top_losers: Stock[]; recent_transactions: Transaction[]; market_status: MarketStatus;
}
export interface OrderResult { transaction: Transaction; portfolio: PortfolioSummary }
export interface IngestionRun {
  id: number; trigger: string; market: string; status: string; started_at: string; finished_at: string | null;
  rows_written: number; symbols_ok: number; symbols_failed: number; errors: Record<string, string> | null; message: string | null;
}
