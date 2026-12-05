import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../lib/auth";
import HeaderSearch from "./HeaderSearch";
import { ThemeToggle } from "../lib/theme";

const links = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/markets", label: "Markets" },
  { to: "/portfolio", label: "Portfolio" },
  { to: "/settings", label: "Settings" },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"}`;

  return (
    <div className="min-h-screen">
      <div className="bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-800 pt-[max(0.375rem,env(safe-area-inset-top))]">
        Simulated investment with virtual points — not real money. Prices are end-of-day closes, updated once per trading day.
      </div>
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
          <NavLink to="/" className="flex items-center gap-2 font-semibold">
            <svg viewBox="0 0 32 32" className="h-7 w-7"><rect width="32" height="32" rx="8" fill="#2f6fed" /><path d="M7 21l6-6 4 4 8-9" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" /></svg>
            StockSim
          </NavLink>
          <nav className="hidden gap-1 md:flex">
            {links.map((l) => <NavLink key={l.to} to={l.to} end={l.end} className={linkCls}>{l.label}</NavLink>)}
          </nav>
          <HeaderSearch className="ml-auto hidden w-full max-w-xs md:block lg:max-w-sm" />
          <div className="hidden items-center gap-3 md:flex">
            <ThemeToggle />
            <span className="text-sm text-slate-600">{user?.display_name}</span>
            <button className="btn-secondary py-1.5" onClick={logout}>Log out</button>
          </div>
          <ThemeToggle className="ml-auto md:hidden" />
          <button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        </div>
        <div className="px-4 pb-2 md:hidden">
          <HeaderSearch />
        </div>
        {open && (
          <nav className="flex flex-col gap-1 border-t border-slate-200 px-4 py-2 md:hidden" onClick={() => setOpen(false)}>
            {links.map((l) => <NavLink key={l.to} to={l.to} end={l.end} className={linkCls}>{l.label}</NavLink>)}
            <button className="rounded-lg px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-100" onClick={logout}>Log out</button>
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
