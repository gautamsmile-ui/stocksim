import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { STATIC_MODE } from "../lib/http";
import { APP_NAME, Coin, Logo, START_COINS, TAGLINE } from "../lib/brand";

const PERKS = [
  { icon: "🪙", text: `Start with ${START_COINS} pretend coins` },
  { icon: "📈", text: "Real prices from India, the U.S. and the world" },
  { icon: "🎓", text: "Learn how investing works, one small step at a time" },
];

export default function Login() {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-surface to-emerald-50 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <Logo className="mx-auto h-16 w-16" />
          <h1 className="mt-3 text-3xl font-extrabold">{APP_NAME}</h1>
          <p className="font-bold text-emerald-700">{TAGLINE}</p>
          <ul className="mx-auto mt-4 max-w-xs space-y-1.5 text-left text-sm text-slate-600">
            {PERKS.map((p) => <li key={p.text} className="flex gap-2"><span aria-hidden>{p.icon}</span>{p.text}</li>)}
          </ul>
        </div>
        <div className="card">
          <div className="mb-5 flex rounded-xl bg-slate-100 p-1 text-sm font-bold">
            {(["signup", "login"] as const).map((m) => (
              <button key={m} className={`flex-1 rounded-lg py-1.5 ${mode === m ? "bg-surface shadow-sm" : "text-slate-500"}`} onClick={() => { setMode(m); setError(null); }}>
                {m === "login" ? "I have a profile" : "I'm new here"}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="space-y-4">
            {mode === "signup" && (
              <div>
                <label className="label" htmlFor="name">{STATIC_MODE ? "What should we call you?" : "Display name"}</label>
                <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required={!STATIC_MODE} maxLength={40}
                  placeholder={STATIC_MODE ? "e.g. Aarav, Mia, Captain Coins" : ""} />
                {STATIC_MODE && <p className="mt-1 text-xs text-slate-500">A first name or a fun name. Please don't use your full name.</p>}
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">{idLabel}{STATIC_MODE && " (to log in)"}</label>
              <input id="email" type={STATIC_MODE ? "text" : "email"} autoComplete="username" autoCapitalize="none" className="input"
                value={email} onChange={(e) => setEmail(e.target.value)} required placeholder={STATIC_MODE ? "e.g. coinmaster7" : ""} />
            </div>
            <div>
              <label className="label" htmlFor="password">{STATIC_MODE ? "Secret password" : "Password"}</label>
              <input id="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} className="input"
                value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "signup" ? (STATIC_MODE ? 4 : 8) : 1} />
              {mode === "signup" && <p className="mt-1 text-xs text-slate-500">{STATIC_MODE ? "At least 4 characters. Keep it secret!" : "At least 8 characters."}</p>}
            </div>
            {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
            <button className="btn-primary w-full py-2.5 text-base" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Let's go!" : <>Get my {START_COINS} <Coin /> coins</>}
            </button>
          </form>
        </div>
        <div className="mt-4 rounded-2xl bg-surface/70 px-4 py-3 text-xs text-slate-600">
          <b>For grown-ups:</b> {APP_NAME} is a practice game. Coins are pretend: there is no real money, no payments,
          no ads and no real trading. {STATIC_MODE ? "Profiles are saved only on this device — nothing is sent anywhere." : ""}
        </div>
      </div>
    </div>
  );
}
