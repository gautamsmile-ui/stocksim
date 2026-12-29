import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemeMode = "light" | "dark" | "system";
const KEY = "stocksim.theme";

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}
const systemDark = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;

interface Ctx { mode: ThemeMode; dark: boolean; setMode: (m: ThemeMode) => void }
const ThemeContext = createContext<Ctx>({ mode: "system", dark: false, setMode: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readMode);
  const [sysDark, setSysDark] = useState(systemDark);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setSysDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const dark = mode === "dark" || (mode === "system" && sysDark);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0f172a" : "#ffffff");
  }, [dark]);
  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    try { if (m === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, m); } catch { /* private mode */ }
  }, []);
  return <ThemeContext.Provider value={{ mode, dark, setMode }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

/** Colours for SVG charts, which cannot use Tailwind classes. */
export function chartColors(dark: boolean) {
  return dark
    ? { grid: "#334155", axis: "#94a3b8", up: "#34d399", down: "#fb7185", tooltipBg: "#0f172a", tooltipBorder: "#334155", text: "#f1f5f9" }
    : { grid: "#e2e8f0", axis: "#64748b", up: "#059669", down: "#e11d48", tooltipBg: "#ffffff", tooltipBorder: "#e2e8f0", text: "#0f172a" };
}

const ICONS: Record<ThemeMode, ReactNode> = {
  light: <path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m0-11.32L4.93 4.93m14.14 14.14-1.41-1.41M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z" />,
  dark: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
  system: <path d="M4 5h16v11H4zM8 20h8m-4-4v4" />,
};
const NEXT: Record<ThemeMode, ThemeMode> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<ThemeMode, string> = { system: "Theme: automatic", light: "Theme: light", dark: "Theme: dark" };

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <button
      type="button"
      className={`rounded-lg p-2 text-slate-600 hover:bg-slate-100 ${className}`}
      onClick={() => setMode(NEXT[mode])}
      title={`${LABEL[mode]} (click to change)`}
      aria-label={`${LABEL[mode]}. Switch theme`}
    >
      <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">{ICONS[mode]}</svg>
    </button>
  );
}

export function ThemePicker() {
  const { mode, setMode } = useTheme();
  const opts: [ThemeMode, string][] = [["light", "Light"], ["dark", "Dark"], ["system", "Automatic"]];
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm" role="radiogroup" aria-label="Theme">
      {opts.map(([m, label]) => (
        <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
          className={`rounded-md px-3 py-1.5 ${mode === m ? "bg-surface font-bold shadow-sm ring-1 ring-slate-300" : "text-slate-700"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}
