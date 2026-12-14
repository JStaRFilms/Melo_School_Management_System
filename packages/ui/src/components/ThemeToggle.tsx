"use client";

import { useEffect, useState } from "react";

import { resolveThemeMode, type ThemePreference } from "../tokens";

// Keep the existing First Bell preference when adding System and standalone workspaces.
const storageKey = "melo:admin-theme";
const systemQuery = "(prefers-color-scheme: dark)";

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

/** Mount once per opted-in workspace; legacy routes don't change the root theme. */
export function useThemePreference(enabled = true) {
  const [preference, setPreference] = useState<ThemePreference>("light");
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (isThemePreference(saved)) setPreference(saved);
    } catch { /* The preference still works for this visit. */ }
  }, []);

  useEffect(() => {
    if (!enabled || preference !== "system" || !window.matchMedia) return;
    const media = window.matchMedia(systemQuery);
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [enabled, preference]);

  const mode = resolveThemeMode(preference, systemDark);
  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    root.classList.toggle("dark", mode === "dark");
    return () => root.classList.remove("dark");
  }, [enabled, mode]);

  return {
    preference,
    mode,
    onChange(next: ThemePreference) {
      setPreference(next);
      try { window.localStorage.setItem(storageKey, next); } catch { /* The preference still works for this visit. */ }
    },
  };
}

export function ThemeToggle({ preference, onChange }: {
  preference: ThemePreference;
  onChange: (preference: ThemePreference) => void;
}) {
  return <select
    aria-label="Color theme"
    className="min-h-11 rounded-lg border border-ui-border bg-ui-surface px-2 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg print:hidden"
    value={preference}
    onChange={event => {
      const value = event.currentTarget.value;
      if (isThemePreference(value)) onChange(value);
    }}
  >
    <option value="light">Light</option>
    <option value="dark">Dark</option>
    <option value="system">System</option>
  </select>;
}
