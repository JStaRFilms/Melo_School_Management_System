import type { CSSProperties, ReactNode } from "react";
import { AppShell } from "./AppShell";

export function StandaloneRoleWorkspace({ children, name, schoolName, theme, signOut }: {
  children: ReactNode;
  name: string;
  schoolName?: string;
  theme?: CSSProperties;
  signOut?: () => Promise<void>;
}) {
  return <AppShell standalone style={theme} brandSlot={<div className="min-w-0">
    <p className="truncate text-sm font-extrabold">{schoolName ?? name}</p>
    {schoolName && <p className="truncate text-xs text-ui-fg-muted">{name}</p>}
  </div>} headerRight={signOut && <button type="button" className="min-h-11 rounded-lg border border-ui-border px-3 text-xs font-bold hover:bg-ui-surface-subtle" onClick={() => void signOut()}>Sign out</button>}
    contentClassName="mx-auto max-w-[1120px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
    {children}
  </AppShell>;
}
