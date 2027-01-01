"use client";

import { useEffect, useId, useRef, useState } from "react";

import { resolveThemeMode, type ThemePreference } from "../tokens";
import { workspaceControlClass } from "./WorkspaceRecords";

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

const themeOptions = [
  { value: "light", label: "Light", icon: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" /></> },
  { value: "dark", label: "Dark", icon: <path d="M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z" /> },
  { value: "system", label: "System", icon: <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M12 17v4m-4 0h8" /></> },
] as const;

function ThemeIcon({ icon }: { icon: (typeof themeOptions)[number]["icon"] }) {
  return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>;
}

export function ThemeToggle({ preference, onChange, placement = "below-end", label }: {
  preference: ThemePreference;
  onChange: (preference: ThemePreference) => void;
  placement?: "below-end" | "above-start";
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const current = themeOptions.find(option => option.value === preference) ?? themeOptions[0];

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [open]);

  function closeAndFocus() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div ref={root} className="relative shrink-0 print:hidden"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeAndFocus();
    }}>
    <button ref={trigger} type="button" className={`${workspaceControlClass} min-w-11`}
      aria-label={label ?? "Color theme"} aria-describedby={`${optionsId}-current`} aria-expanded={open} aria-controls={optionsId}
      title={`Color theme: ${current.label}`} onClick={() => setOpen(wasOpen => !wasOpen)}>
      {label ?? <ThemeIcon icon={current.icon} />}
      <svg aria-hidden="true" className="size-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    <span id={`${optionsId}-current`} className="sr-only">{current.label}</span>
    <div id={optionsId} role="group" aria-label="Color theme options" hidden={!open}
      className={`absolute z-50 w-36 rounded-xl border border-ui-border bg-ui-surface p-1 shadow-lg ${placement === "above-start" ? "bottom-full left-0 mb-2" : "right-0 top-full mt-2"}`}>
      {themeOptions.map(({ value, label, icon }) => <button key={value} type="button" aria-pressed={value === preference}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg aria-pressed:bg-ui-surface-subtle"
        onClick={() => { onChange(value); closeAndFocus(); }}>
        <ThemeIcon icon={icon} />{label}
        {value === preference && <svg aria-hidden="true" className="ml-auto size-4 text-ui-fg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4 10-10" /></svg>}
      </button>)}
    </div>
  </div>;
}
