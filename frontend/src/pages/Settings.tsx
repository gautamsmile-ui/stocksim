import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { date, dateTime } from "../lib/format";
import { aheadBehind, amount, gainDirection, toneOf } from "../lib/plain";
import { ErrorBox } from "../components/ui";
import { STATIC_MODE } from "../lib/http";
import { ThemePicker } from "../lib/theme";
import { canSpeak, useComfort, type Comfort } from "../lib/comfort";
import { APP_NAME } from "../lib/brand";

function DataStatusPanel() {
  const status = useQuery({ queryKey: ["market-status"], queryFn: api.marketStatus });
  if (!status.data) return null;
  return (
    <div className="card space-y-3">
      <h2 className="text-lg">Where prices come from</h2>
      <p className="text-sm text-slate-500">
        New prices are fetched by themselves every few hours. Last checked: {dateTime(status.data.generated_at)}.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {status.data.markets.map((m) => (
          <div key={m.market} className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="text-slate-500">{m.market === "IN" ? "NSE (India)" : m.market === "INDEX" ? "Indexes" : "NASDAQ and NYSE (U.S.)"}</div>
            <div className="font-medium">Prices from {date(m.latest_trade_date)}</div>
            <div className="text-xs text-slate-500">
              {m.active_stocks.toLocaleString("en-US")} {m.market === "INDEX" ? "indexes" : "companies"}
              {m.demo_stocks ? ` · ${m.demo_stocks === m.active_stocks ? "all" : m.demo_stocks.toLocaleString("en-US")} with practice prices` : " · real prices"}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AdminPanel() {
  const qc = useQueryClient();
  const [market, setMarket] = useState("ALL");
  const [backfill, setBackfill] = useState("");
  const status = useQuery({ queryKey: ["market-status"], queryFn: api.marketStatus });
  const runs = useQuery({
    queryKey: ["ingestion-runs"],
    queryFn: api.ingestionRuns,
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === "running" || r.status === "queued") ? 2000 : false),
  });
  const ingest = useMutation({
    mutationFn: () => api.ingest(market, backfill ? Number(backfill) : undefined),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ingestion-runs"] }); setTimeout(() => qc.invalidateQueries(), 3000); },
  });

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-semibold">Market data <span className="pill ml-1 bg-brand-50 text-brand-700">Admin</span></h2>
        <p className="text-sm text-slate-500">
          The scheduler fetches end-of-day prices automatically after each market closes. Use this to refresh manually; it is idempotent and safe to repeat.
        </p>
      </div>
      {status.data && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm"><div className="text-slate-500">Data mode</div><div className="font-medium">{status.data.data_mode}</div></div>
          {status.data.markets.map((m) => (
            <div key={m.market} className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="text-slate-500">{m.market === "IN" ? "India (NSE)" : m.market === "INDEX" ? "Indexes" : "U.S."}</div>
              <div className="font-medium">Latest: {date(m.latest_trade_date)}</div>
              <div className="text-xs text-slate-500">{m.stocks_with_data}/{m.active_stocks} stocks have prices</div>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="mkt">Market</label>
          <select id="mkt" className="input w-40" value={market} onChange={(e) => setMarket(e.target.value)}>
            <option value="ALL">All</option><option value="IN">India</option><option value="US">U.S.</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="bf">Backfill days (optional)</label>
          <input id="bf" className="input w-40" inputMode="numeric" placeholder="default: last 7" value={backfill} onChange={(e) => setBackfill(e.target.value.replace(/\D/g, ""))} />
        </div>
        <button className="btn-primary" onClick={() => ingest.mutate()} disabled={ingest.isPending}>Refresh today's data</button>
      </div>
      {ingest.error && <ErrorBox error={ingest.error} />}
      <div>
        <h3 className="mb-2 text-sm font-semibold">Recent ingestion runs</h3>
        <div className="-mx-4 overflow-x-auto sm:mx-0">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead><tr><th className="th">#</th><th className="th">Started</th><th className="th">Trigger</th><th className="th">Market</th><th className="th">Status</th><th className="th text-right">OK</th><th className="th text-right">Failed</th><th className="th text-right">Rows</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {runs.data?.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="td">{r.id}</td>
                  <td className="td">{dateTime(r.started_at)}</td>
                  <td className="td">{r.trigger}</td>
                  <td className="td">{r.market}</td>
                  <td className="td">
                    <span className={`pill ${r.status === "success" ? "bg-emerald-50 text-emerald-700" : r.status === "partial" ? "bg-amber-50 text-amber-700" : r.status === "failed" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>{r.status}</span>
                    {r.errors && Object.keys(r.errors).length > 0 && (
                      <details className="mt-1 max-w-md whitespace-normal text-xs text-slate-600">
                        <summary className="cursor-pointer">{Object.keys(r.errors).length} symbol errors</summary>
                        <ul className="mt-1 space-y-0.5">{Object.entries(r.errors).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul>
                      </details>
                    )}
                  </td>
                  <td className="td text-right">{r.symbols_ok}</td>
                  <td className="td text-right">{r.symbols_failed}</td>
                  <td className="td text-right">{r.rows_written}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const COMFORT: [keyof Comfort, string, string][] = [
  ["bigNumbers", "Bigger numbers", "Numbers and money signs are drawn larger than the words around them."],
  ["clearFont", "Clearer letters and numbers", "Uses a font where look-alike characters are easy to tell apart, like 0 and O, or 1, l and I."],
  ["reduced", "Show less on each page", "Hides extra lists and notes, so each page shows only the main things."],
  ["readAloud", "Read aloud", "Adds a Read button next to numbers and sentences. Your device speaks them."],
];

function ComfortPanel() {
  const { comfort, set } = useComfort();
  return (
    <div className="card">
      <h2 className="mb-1 text-lg">Reading comfort</h2>
      <p className="mb-4 text-sm text-slate-600">Turn on anything that makes the app easier for you. Your choices are saved on this device and used on every page.</p>
      <div className="space-y-3">
        {COMFORT.map(([key, title, help]) => {
          const off = key === "readAloud" && !canSpeak();
          return (
            <label key={key} className={`flex items-start gap-3 rounded-xl border border-slate-200 p-3 ${off ? "opacity-60" : "cursor-pointer hover:bg-slate-50"}`}>
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-brand-600" checked={comfort[key]} disabled={off}
                onChange={(e) => set(key, e.target.checked)} />
              <span>
                <span className="block font-semibold">{title}</span>
                <span className="block text-sm text-slate-600">{off ? "This device or browser cannot read aloud." : help}</span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

export default function Settings() {
  const { user, logout } = useAuth();
  const qc = useQueryClient();
  const [confirmText, setConfirmText] = useState("");
  const archived = useQuery({ queryKey: ["archived"], queryFn: api.archived });
  const reset = useMutation({
    mutationFn: api.reset,
    onSuccess: () => { setConfirmText(""); qc.invalidateQueries(); },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl">Settings</h1>

      <div className="card">
        <h2 className="mb-3 text-lg">Your profile</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-slate-500">Name</dt><dd className="font-bold">{user?.display_name}</dd></div>
          <div><dt className="text-slate-500">{STATIC_MODE ? "Username (to log in)" : "Email"}</dt><dd className="font-bold">{user?.email}</dd></div>
          <div><dt className="text-slate-500">Started on</dt><dd className="font-bold">{date(user?.created_at)}</dd></div>
        </dl>
        {STATIC_MODE && <p className="mt-3 text-xs text-slate-500">Your profile is saved only on this device. If you clear the app or browser data, it is deleted.</p>}
        <button className="btn-secondary mt-4" onClick={logout}>Log out</button>
      </div>

      <ComfortPanel />

      <div className="card">
        <h2 className="mb-1 text-lg">Light or dark?</h2>
        <p className="mb-3 text-sm text-slate-500">"Automatic" uses the same setting as your device.</p>
        <ThemePicker />
      </div>

      <div className="card border-rose-200">
        <h2 className="text-lg text-rose-700">Start over</h2>
        <p className="mt-1 text-sm text-slate-600">
          Start again with ₹100,000 of practice money. What you have now is kept in the list below, so you can look back at it.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input className="input w-56" placeholder='Type RESET to be sure' value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          <button className="btn-danger" disabled={confirmText !== "RESET" || reset.isPending} onClick={() => reset.mutate()}>Start over</button>
        </div>
        {reset.isSuccess && <p className="mt-2 text-sm text-emerald-700">Done. You have ₹100,000 of practice money again.</p>}
        {reset.error && <div className="mt-2"><ErrorBox error={reset.error} /></div>}
        {archived.data && archived.data.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-bold">Earlier tries</h3>
            <ul className="divide-y divide-slate-100 text-sm">
              {archived.data.map((a) => (
                <li key={a.portfolio_id} className="flex justify-between py-1.5">
                  <span>Started {date(a.created_at)}</span>
                  <span>Ended with {amount(a.total_value_points)} · <span className={toneOf(gainDirection(a.total_return_points))}>{aheadBehind(a.total_return_points, "")}</span></span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="mb-1 text-lg">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>{APP_NAME} is for practice. The money is not real. There are no payments, no ads and no real buying or selling.</li>
          <li>Prices are real prices from the NSE (India) and from NASDAQ and NYSE (U.S.), from the end of each trading day. A few are marked "Practice price".</li>
          <li>{STATIC_MODE ? "Your profile (username and password) is kept only on this device and is never sent anywhere." : "Profiles are stored on this server."}</li>
        </ul>
      </div>

      {STATIC_MODE ? <DataStatusPanel /> : user?.is_admin && <AdminPanel />}

      <p className="text-center text-xs text-slate-500">
        <a className="hover:underline" href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noreferrer">Privacy policy</a>
        {" · "}<Link className="hover:underline" to="/disclaimer">About this app</Link>
      </p>
    </div>
  );
}
