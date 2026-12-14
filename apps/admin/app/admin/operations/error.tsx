"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function OperationsError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "operations" });
  return <section className={workspaceContentClass}>
    <h1 className="text-xl font-extrabold">Operations</h1>
    <p role="alert" className="text-sm text-ui-fg-muted">Couldn’t load this Operations page.</p>
    <div><button type="button" className={workspaceControlClass} onClick={reset}>Try again</button></div>
  </section>;
}
