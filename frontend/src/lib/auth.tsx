import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, tokenStore } from "./api";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const logout = useCallback(() => { tokenStore.clear(); setUser(null); qc.clear(); }, [qc]);

  useEffect(() => {
    if (!tokenStore.get()) { setLoading(false); return; }
    api.me().then(setUser).catch(() => tokenStore.clear()).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const h = () => { setUser(null); qc.clear(); };
    window.addEventListener("stocksim:logout", h);
    return () => window.removeEventListener("stocksim:logout", h);
  }, [qc]);

  const login = async (email: string, password: string) => {
    const r = await api.login(email, password);
    tokenStore.set(r.access_token); setUser(r.user);
  };
  const register = async (email: string, password: string, name: string) => {
    const r = await api.register(email, password, name);
    tokenStore.set(r.access_token); setUser(r.user);
  };

  return <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
