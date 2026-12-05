import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { STATIC_MODE } from "../lib/http";

export default function Login() {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(email, password, name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-white to-emerald-50 px-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <svg viewBox="0 0 32 32" className="mx-auto h-12 w-12"><rect width="32" height="32" rx="8" fill="#2f6fed" /><path d="M7 21l6-6 4 4 8-9" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" /></svg>
          <h1 className="mt-3 text-2xl font-semibold">StockSim</h1>
          <p className="mt-1 text-sm text-slate-600">Practise investing in Indian and U.S. stocks with 100,000 virtual points.</p>
        </div>
        <div className="card">
          <div className="mb-5 flex rounded-lg bg-slate-100 p-1 text-sm font-medium">
            {(["login", "signup"] as const).map((m) => (
              <button key={m} className={`flex-1 rounded-md py-1.5 ${mode === m ? "bg-surface shadow-sm" : "text-slate-500"}`} onClick={() => { setMode(m); setError(null); }}>
                {m === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="space-y-4">
            {mode === "signup" && (
              <div>
                <label className="label" htmlFor="name">Display name</label>
                <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} className="input"
                value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "signup" ? 8 : 1} />
              {mode === "signup" && <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>}
            </div>
            {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
            <button className="btn-primary w-full" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</button>
          </form>
        </div>
        {STATIC_MODE && (
          <p className="mt-4 rounded-lg bg-surface/70 px-3 py-2 text-center text-xs text-slate-600">
            Your profile and portfolio are saved privately in this browser. Use the same browser to come back to them.
          </p>
        )}
        <p className="mt-4 text-center text-xs text-slate-500">
          This is a simulation using virtual points. No real money, brokerage, or trading is involved.
        </p>
      </div>
    </div>
  );
}
