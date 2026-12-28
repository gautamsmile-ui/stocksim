import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { stockPath } from "../lib/format";
import { amount } from "../lib/plain";
import { Change, ExchangeBadge } from "./ui";

/** Global stock search with live suggestions. Press "/" anywhere to focus it. */
export default function HeaderSearch({ className = "" }: { className?: string }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Debounce typing so we don't search on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 150);
    return () => clearTimeout(t);
  }, [text]);

  const { data, isFetching } = useQuery({
    queryKey: ["search", term],
    queryFn: () => api.stocks({ q: term, page_size: 8 }),
    enabled: term.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
  const results: Stock[] = term ? data?.items ?? [] : [];

  useEffect(() => setActive(0), [term]);

  // Close when clicking outside.
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // "/" focuses the search box (unless the user is already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (s: Stock) => {
    navigate(stockPath(s.exchange, s.symbol));
    setText(""); setTerm(""); setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Escape") { setOpen(false); inputRef.current?.blur(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (results[active]) go(results[active]);
      else if (text.trim()) { navigate(`/markets?q=${encodeURIComponent(text.trim())}`); setOpen(false); }
    }
  };

  const showPanel = open && text.trim().length > 0;

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={inputRef}
        type="search"
        className="input py-1.5 pl-9 pr-8"
        placeholder="Find a company, for example TCS or Apple"
        aria-label="Find a company"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="header-search-results"
        autoComplete="off"
        value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 px-1.5 text-[10px] text-slate-400 lg:block">/</kbd>

      {showPanel && (
        <div id="header-search-results" role="listbox" className="absolute left-0 right-0 z-30 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-surface shadow-lg">
          {results.length === 0 ? (
            <div className="px-4 py-3 text-sm text-slate-500">
              {isFetching || text.trim() !== term ? "Searching…" : `Nothing found for “${text.trim()}”.`}
            </div>
          ) : (
            <ul className="max-h-96 overflow-y-auto py-1">
              {results.map((s, i) => (
                <li key={s.id} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={`flex w-full items-center gap-3 px-3 py-2 text-left ${i === active ? "bg-brand-50" : "hover:bg-slate-50"}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(s)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">{s.symbol}<ExchangeBadge exchange={s.exchange} /></div>
                      <div className="truncate text-xs text-slate-500">{s.company_name}</div>
                    </div>
                    <div className="shrink-0 text-right text-sm">
                      <div className="tabular-nums">{amount(s.quote.latest_close, s.currency)}</div>
                      <Change pct={s.quote.change_percent} className="text-xs" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data && data.total > results.length && results.length > 0 && (
            <button
              type="button"
              className="block w-full border-t border-slate-100 px-3 py-2 text-left text-xs font-medium text-brand-700 hover:bg-slate-50"
              onClick={() => { navigate(`/markets?q=${encodeURIComponent(text.trim())}`); setOpen(false); }}
            >
              See all {data.total} results →
            </button>
          )}
        </div>
      )}
    </div>
  );
}
