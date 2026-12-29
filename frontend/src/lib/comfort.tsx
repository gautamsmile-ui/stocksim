import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Reading comfort settings, saved on the device and applied to every page:
 * - bigNumbers: digits and money signs are drawn larger than the text around them
 * - clearFont: Atkinson Hyperlegible, a font where 0/O, 1/l/I and 5/S are easy to tell apart
 * - reduced: hides extra content (anything marked with the "extra" class)
 * - readAloud: shows "Read aloud" buttons next to numbers and sentences
 */
export interface Comfort { bigNumbers: boolean; clearFont: boolean; reduced: boolean; readAloud: boolean }
const KEY = "stocksim.comfort";
const DEFAULTS: Comfort = { bigNumbers: false, clearFont: false, reduced: false, readAloud: false };

function read(): Comfort {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Comfort>) };
  } catch {
    return DEFAULTS;
  }
}

interface Ctx { comfort: Comfort; set: (k: keyof Comfort, v: boolean) => void }
const ComfortContext = createContext<Ctx>({ comfort: DEFAULTS, set: () => {} });

export function ComfortProvider({ children }: { children: ReactNode }) {
  const [comfort, setComfort] = useState<Comfort>(read);
  useEffect(() => {
    const c = document.documentElement.classList;
    c.toggle("big-numbers", comfort.bigNumbers);
    c.toggle("clear-font", comfort.clearFont);
    c.toggle("reduced", comfort.reduced);
  }, [comfort]);
  const set = useCallback((k: keyof Comfort, v: boolean) => {
    setComfort((prev) => {
      const next = { ...prev, [k]: v };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, []);
  return <ComfortContext.Provider value={{ comfort, set }}>{children}</ComfortContext.Provider>;
}

export const useComfort = () => useContext(ComfortContext);

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
