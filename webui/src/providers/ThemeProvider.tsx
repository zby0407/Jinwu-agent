"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { dayStart, nightStart, type PlatformTheme } from "@/lib/platformTheme";

const ThemeContext = createContext<PlatformTheme>("light");

export function usePlatformTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<PlatformTheme>("light");

  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const now = new Date();
      const hour = now.getHours();
      const night = hour < dayStart || hour >= nightStart;
      document.documentElement.classList.toggle("dark", night);
      setTheme(night ? "dark" : "light");
      const boundary = new Date(now);
      if (hour >= nightStart) boundary.setDate(boundary.getDate() + 1);
      boundary.setHours(night ? dayStart : nightStart, 0, 0, 0);
      timer = window.setTimeout(update, Math.max(1, Math.min(60_000, +boundary - +now)));
    }
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return <ThemeContext.Provider value={theme}>{children}<Toaster theme={theme} /></ThemeContext.Provider>;
}
