import { Link, NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../lib/auth";
import HeaderSearch from "./HeaderSearch";
import { ThemeToggle } from "../lib/theme";
import { APP_NAME, Logo, TAGLINE } from "../lib/brand";

const Icon = ({ d }: { d: string }) => (
  <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d={d} /></svg>
);
const links = [
  { to: "/", label: "Home", end: true, icon: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" },
  { to: "/markets", label: "Explore", icon: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3" },
  { to: "/portfolio", label: "My stocks", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { to: "/settings", label: "Settings", icon: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `rounded-xl px-3 py-2 text-sm font-bold ${isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"}`;

  return (
    <div className="min-h-screen pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <div className="bg-emerald-50 px-4 py-1.5 text-center text-xs font-semibold text-emerald-800 pt-[max(0.375rem,env(safe-area-inset-top))]">
        Simulation only. You trade with a virtual balance, not real money.{" "}
        <Link to="/disclaimer" className="underline underline-offset-2">Disclaimer</Link>
      </div>
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
          <NavLink to="/" className="flex items-center gap-2">
            <Logo />
            <span className="leading-tight">
              <span className="block text-lg font-extrabold">{APP_NAME}</span>
              <span className="hidden text-[11px] font-semibold text-slate-500 sm:block">{TAGLINE}</span>
            </span>
          </NavLink>
          <nav className="hidden gap-1 md:flex">
            {links.map((l) => <NavLink key={l.to} to={l.to} end={l.end} className={linkCls}>{l.label}</NavLink>)}
          </nav>
          <HeaderSearch className="ml-auto hidden w-full max-w-xs md:block lg:max-w-sm" />
          <div className="hidden items-center gap-3 md:flex">
            <ThemeToggle />
            <span className="text-sm font-semibold text-slate-600">{user?.display_name}</span>
            <button className="btn-secondary py-1.5" onClick={logout}>Log out</button>
          </div>
          <ThemeToggle className="ml-auto md:hidden" />
        </div>
        <div className="px-4 pb-2 md:hidden">
          <HeaderSearch />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-slate-500">
        {APP_NAME} is a simulator. Balances are virtual and cannot be withdrawn; nothing here is investment advice.{" "}
        <Link to="/disclaimer" className="font-semibold hover:underline">Disclaimer</Link>
        {" · "}<a href={`${import.meta.env.BASE_URL}privacy.html`} className="font-semibold hover:underline">Privacy</a>
      </footer>
      {/* Phone: app-style tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end}
            className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] font-bold ${isActive ? "text-brand-700" : "text-slate-500"}`}>
            <Icon d={l.icon} />{l.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
