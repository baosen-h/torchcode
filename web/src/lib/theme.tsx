"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type AppTheme = "dark" | "light";

export const APP_THEME_STORAGE_KEY = "torchcode:theme";

export const THEME_INIT_SCRIPT = `
(function() {
  try {
    var stored = window.localStorage.getItem('${APP_THEME_STORAGE_KEY}');
    var theme = (stored === 'light' || stored === 'dark') ? stored : 'dark';
    var root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  } catch (e) {}
})();
`;

type ThemeContextValue = {
  theme: AppTheme;
  setTheme: (next: AppTheme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => undefined,
  toggleTheme: () => undefined,
});

function applyDomTheme(theme: AppTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>("dark");

  useEffect(() => {
    let initial: AppTheme = "dark";
    try {
      const stored = window.localStorage.getItem(APP_THEME_STORAGE_KEY);
      if (stored === "light" || stored === "dark") {
        initial = stored;
      } else if (document.documentElement.dataset.theme === "light") {
        initial = "light";
      }
    } catch {
      /* optional */
    }
    applyDomTheme(initial);
    const frame = window.requestAnimationFrame(() => setThemeState(initial));

    function onStorage(event: StorageEvent) {
      if (event.key !== APP_THEME_STORAGE_KEY) return;
      const next: AppTheme = event.newValue === "light" ? "light" : "dark";
      applyDomTheme(next);
      setThemeState(next);
    }
    window.addEventListener("storage", onStorage);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setTheme = useCallback((next: AppTheme) => {
    applyDomTheme(next);
    setThemeState(next);
    try {
      window.localStorage.setItem(APP_THEME_STORAGE_KEY, next);
    } catch {
      /* optional */
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
