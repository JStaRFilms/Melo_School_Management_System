"use client";
import { useReportErrorBoundary } from "@school/observability/react";
import { workspaceControlClass } from "@school/ui";

export default function CommercialError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportErrorBoundary(error, { app: "platform", boundary: "commercial" });
  return (
    <section role="alert" className="space-y-3 rounded-xl border border-dotted border-status-error-border bg-status-error-bg p-5 text-status-error-fg">
      <h1 className="font-extrabold">Commercial access unavailable</h1>
      <p className="text-sm">Check your connection or Platform access and try again.</p>
      <button
        type="button"
        onClick={reset}
        className={workspaceControlClass}
      >
        Retry
      </button>
    </section>
  );
}
