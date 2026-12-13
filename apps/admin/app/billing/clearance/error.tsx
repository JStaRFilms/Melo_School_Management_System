"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function ClearanceError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "billing.clearance" });
  return <section className={workspaceContentClass} role="alert">
    <h1 className="text-lg font-bold">Fee clearance unavailable</h1>
    <p>Check your connection and permissions, then try again.</p>
    <button className={`${workspaceControlClass} justify-self-start`} type="button" onClick={reset}>Try again</button>
  </section>;
}
