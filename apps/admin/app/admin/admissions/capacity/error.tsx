"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function CapacityError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "admissions-capacity" });
  return <section className={workspaceContentClass}>
    <h1 className="text-xl font-extrabold">Seat capacity &amp; waitlists</h1>
    <p role="alert" className="text-sm text-ui-fg-muted">Couldn’t load seat capacity and waitlists.</p>
    <div><button type="button" className={workspaceControlClass} onClick={reset}>Try again</button></div>
  </section>;
}
