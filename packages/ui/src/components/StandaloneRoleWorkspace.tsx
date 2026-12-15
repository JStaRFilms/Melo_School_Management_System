"use client";

import type { CSSProperties, ReactNode } from "react";
import type { ResolvedThemeMode } from "../tokens";
import { AppShell } from "./AppShell";
import { ThemeToggle, useThemePreference } from "./ThemeToggle";

export function StandaloneRoleWorkspace({ children, name, schoolName, theme, signOut, connectionStatus }: {
  children: ReactNode;
  name: string;
  schoolName?: string;
  theme?: (mode: ResolvedThemeMode) => CSSProperties;
  signOut?: () => Promise<void>;
  connectionStatus?: ReactNode;
}) {
  const { mode, preference, onChange } = useThemePreference();
  return <AppShell standalone dark={mode === "dark"} style={theme?.(mode)} headerCenter={<ThemeToggle preference={preference} onChange={onChange} />} brandSlot={<div className="min-w-0">
    <p className="truncate text-sm font-extrabold">{schoolName ?? name}</p>
    {schoolName && <p className="truncate text-xs text-ui-fg-muted">{name}</p>}
  </div>} headerRight={<>{connectionStatus}{signOut && <button type="button" className="min-h-11 rounded-lg border border-ui-border px-3 text-xs font-bold hover:bg-ui-surface-subtle" onClick={() => void signOut()}>Sign out</button>}</>}
    contentClassName="mx-auto max-w-[1120px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
    {children}
  </AppShell>;
}
