"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WifiOff } from "lucide-react";
import type { DraftConnection } from "./useFormDraft";

export const DraftHeaderContext = createContext<HTMLElement | null | undefined>(undefined);

/** Keep draft actions in the reserved header, with an inline fallback outside a workspace. */
export function DraftHeaderStatus({ children }: { children: ReactNode }) {
  const target = useContext(DraftHeaderContext);
  return target ? createPortal(children, target) : target === undefined ? <>{children}</> : null;
}

export function WorkspaceConnectionStatus({ connected, authenticated, compact = false }: Pick<DraftConnection, "connected" | "authenticated"> & { compact?: boolean }) {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const label = !online ? "Browser offline" : !authenticated ? "Sign in required" : !connected ? "Server reconnecting" : "Connected";
  if (compact) return (
    <span role="status" aria-live="polite" title={connected && authenticated && online ? undefined : label} className="inline-flex items-center gap-1.5 text-[11px] font-bold text-status-warning-fg empty:hidden">
      {(!online || !authenticated || !connected) && <><WifiOff aria-hidden="true" className="h-4 w-4" /><span className="sr-only min-[840px]:not-sr-only">{label}</span></>}
    </span>
  );
  return <span role="status" aria-live="polite" className="shrink-0 text-[11px] text-slate-600">{label}</span>;
}
