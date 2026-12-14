"use client";

import { useReportErrorBoundary } from "@school/observability/react";

import { useEffect } from "react";
import { AlertTriangle, RefreshCcw } from "lucide-react";

export default function KnowledgeLibraryError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useReportErrorBoundary(error, { app: "admin", boundary: "academic/knowledge/library" });
  useEffect(() => {
    console.error("Knowledge library route failed", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-ui-bg px-4 py-12">
      <div className="max-w-xl rounded-3xl border border-status-error-border bg-ui-surface p-8 text-center shadow-xl ring-1 ring-ui-accent-fg">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-status-error-bg text-status-error-fg">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <p className="mt-6 text-[11px] font-black uppercase tracking-[0.22em] text-status-error-fg">
          Failed to load library
        </p>
        <h1 className="mt-2 font-[family-name:var(--melo-font-ui)] text-2xl font-black tracking-tight text-ui-fg">
          Knowledge console unavailable
        </h1>
        <p className="mt-3 text-sm font-medium leading-relaxed text-ui-fg-muted">
          The library could not load. Try again, or return to the academic workspace.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-ui-accent px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-ui-accent-contrast transition-colors hover:bg-ui-accent"
        >
          <RefreshCcw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    </div>
  );
}
