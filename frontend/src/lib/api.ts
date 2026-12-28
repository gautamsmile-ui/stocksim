import type {
  Dashboard, IngestionRun, MarketStatus, OrderResult, Page, PortfolioDetail, PortfolioSummary,
  Holding, Stock, StockHistory, TokenResponse, Transaction, User,
} from "./types";

import { ApiError, STATIC_MODE, tokenStore } from "./http";
import { staticApi } from "./staticApi";

export { ApiError, tokenStore };
const BASE = import.meta.env.VITE_API_BASE_URL ?? "";

function errorMessage(body: unknown, status: number): string {
  const detail = (body as { detail?: unknown })?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((d: { msg?: string; loc?: string[] }) => {
      const field = d.loc?.filter((x) => x !== "body").join(".");
      return field ? `${field}: ${d.msg?.replace(/^Value error, /, "")}` : d.msg?.replace(/^Value error, /, "");
    }).join("; ");
  }
  return `Request failed (${status})`;
}

async function request<T>(method: string, path: string, body?: unknown, params?: Record<string, unknown>): Promise<T> {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  Object.entries(params ?? {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v)); });
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) { tokenStore.clear(); window.dispatchEvent(new Event("stocksim:logout")); }
    throw new ApiError(res.status, errorMessage(data, res.status));
  }
  return data as T;
}

const enc = encodeURIComponent;

const serverApi = {
  register: (email: string, password: string, display_name: string) =>
    request<TokenResponse>("POST", "/api/auth/register", { email, password, display_name }),
  login: (email: string, password: string) => request<TokenResponse>("POST", "/api/auth/login", { email, password }),
  me: () => request<User>("GET", "/api/auth/me"),

  stocks: (p: { q?: string; market?: string; exchange?: string; sector?: string; sort?: string; page?: number; page_size?: number }) =>
    request<Page<Stock>>("GET", "/api/stocks", undefined, p),
  sectors: () => request<string[]>("GET", "/api/stocks/sectors"),
  stock: (exchange: string, symbol: string) => request<Stock>("GET", `/api/stocks/${enc(exchange)}/${enc(symbol)}`),
  history: (exchange: string, symbol: string, range: string) =>
    request<StockHistory>("GET", `/api/stocks/${enc(exchange)}/${enc(symbol)}/history`, undefined, { range }),
  marketStatus: () => request<MarketStatus>("GET", "/api/market/status"),

  dashboard: () => request<Dashboard>("GET", "/api/dashboard"),
  portfolio: () => request<PortfolioDetail>("GET", "/api/portfolio"),
  holding: (stockId: number) => request<Holding | null>("GET", `/api/portfolio/holdings/${stockId}`),
  transactions: (p: { page?: number; page_size?: number; type?: string; stock_id?: number }) =>
    request<Page<Transaction>>("GET", "/api/portfolio/transactions", undefined, p),
  archived: () => request<PortfolioSummary[]>("GET", "/api/portfolio/archived"),
  buy: (body: { stock_id: number; amount_points?: string; quantity?: string; confirm_unusual?: boolean }) =>
    request<OrderResult>("POST", "/api/portfolio/orders/buy", body),
  sell: (body: { stock_id: number; quantity?: string; amount_points?: string; sell_all?: boolean; confirm_unusual?: boolean }) =>
    request<OrderResult>("POST", "/api/portfolio/orders/sell", body),
  reset: () => request<PortfolioSummary>("POST", "/api/portfolio/reset", { confirm: true }),

  ingest: (market: string, backfill_days?: number) =>
    request<IngestionRun>("POST", "/api/admin/ingest", { market, backfill_days }),
  ingestionRuns: () => request<IngestionRun[]>("GET", "/api/admin/ingestion-runs"),
};

export type Api = typeof serverApi;

// The GitHub Pages build (VITE_STATIC=true) has no server: it reads the daily
// price files published by GitHub Actions and keeps profiles in the browser.
export const api: Api = STATIC_MODE ? staticApi : serverApi;
