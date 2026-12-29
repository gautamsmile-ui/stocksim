import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { STATIC_MODE } from "../lib/http";
import { APP_NAME, START_BALANCE, TAGLINE } from "../lib/brand";

const PERKS = [
  `You get ${START_BALANCE} of practice money (one hundred thousand rupees)`,
  "Real share prices, explained in words instead of percentages",
  "No real money, no payments, no ads",
];

const LAST_KEY = "stocksim.lastLogin";

export default function Login() {
  const { user, login, register } = useAuth();
  // Pre-fill the nickname last used on this device (never the password).
  const remembered = (() => { try { return localStorage.getItem(LAST_KEY) ?? ""; } catch { return ""; } })();
  const [mode, setMode] = useState<"login" | "signup">(remembered ? "login" : "signup");
  const [email, setEmail] = useState(remembered);
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  // The website/app edition stores profiles on the device, so a nickname is enough (no email).
  const idLabel = STATIC_MODE ? "Nickname" : "Email";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(email, password, STATIC_MODE ? name || email : name);
      try { localStorage.setItem(LAST_KEY, email.trim()); } catch { /* private mode */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Please check your nickname and password, and try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-surface to-emerald-50 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="text-4xl font-extrabold tracking-tight">{APP_NAME}</h1>
          <p className="font-bold text-emerald-700">{TAGLINE}</p>
          <ul className="mx-auto mt-4 max-w-xs space-y-1.5 text-left text-sm text-slate-600">
            {PERKS.map((p) => (
              <li key={p} className="flex gap-2">
                <svg className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                {p}
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <div className="mb-5 flex rounded-xl bg-slate-100 p-1 text-sm font-bold">
            {(["signup", "login"] as const).map((m) => (
              <button key={m} className={`flex-1 rounded-lg py-1.5 ${mode === m ? "bg-surface shadow-sm" : "text-slate-500"}`} onClick={() => { setMode(m); setError(null); }}>
                {m === "login" ? "I have used this before" : "I am new"}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="space-y-4">
            {mode === "signup" && (
              <div>
                <label className="label" htmlFor="name">{STATIC_MODE ? "Your name (first name is fine)" : "Display name"}</label>
                <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required={!STATIC_MODE} maxLength={40}
                  placeholder={STATIC_MODE ? "For example: Priya" : ""} />
                {STATIC_MODE && <p className="mt-1 text-xs text-slate-500">This is only shown to you.</p>}
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">{STATIC_MODE ? "Username (you will use this to log in)" : idLabel}</label>
              <input id="email" type={STATIC_MODE ? "text" : "email"} autoComplete="username" autoCapitalize="none" className="input"
                value={email} onChange={(e) => setEmail(e.target.value)} required placeholder={STATIC_MODE ? "For example: priya22" : ""} />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} className="input"
                value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "signup" ? (STATIC_MODE ? 4 : 8) : 1} />
              {mode === "signup" && <p className="mt-1 text-xs text-slate-500">{STATIC_MODE ? "At least 4 letters or numbers." : "At least 8 letters or numbers."}</p>}
            </div>
            {error && <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">{error}</div>}
            <button className="btn-primary w-full py-2.5 text-base" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Log in" : "Start"}
            </button>
          </form>
        </div>
        <div className="mt-4 rounded-2xl bg-surface/70 px-4 py-3 text-xs text-slate-600">
          <b>Good to know:</b> {APP_NAME} is for practice. The money is not real, nothing can be paid in or taken out,
          and no real shares are bought. {STATIC_MODE ? "Your profile stays on this device only. " : ""}
          <Link to="/disclaimer" className="font-semibold underline underline-offset-2">Read more</Link>.
        </div>
      </div>
    </div>
  );
}
