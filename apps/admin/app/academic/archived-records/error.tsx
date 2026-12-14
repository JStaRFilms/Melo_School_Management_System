"use client";

import { useReportErrorBoundary } from "@school/observability/react";

interface ArchivedRecordsErrorProps {
  error: Error;
  reset: () => void;
}

export default function ArchivedRecordsError({
  error,
  reset,
}: ArchivedRecordsErrorProps) {
  useReportErrorBoundary(error, { app: "admin", boundary: "academic/archived-records" });
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <section className="rounded-[28px] border border-status-error-border bg-status-error-bg px-6 py-6 shadow-sm">
        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-status-error-fg">
          Archived Records Unavailable
        </p>
        <h1 className="mt-2 text-2xl font-bold text-status-error-fg">
          The archive audit view could not load.
        </h1>
        <p className="mt-3 text-sm text-status-error-fg">
          {error.message || "Something went wrong while loading archived records."}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-5 inline-flex h-11 items-center rounded-2xl bg-status-error-bg px-5 text-sm font-bold text-status-error-fg transition hover:bg-status-error-bg"
        >
          Retry
        </button>
      </section>
    </div>
  );
}
