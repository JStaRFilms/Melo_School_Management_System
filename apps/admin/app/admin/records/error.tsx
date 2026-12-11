"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function RecordProfileError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "admin/records" });
  return <div role="alert" className={workspaceContentClass}>
    <h1 className="text-lg font-extrabold">Couldn’t open this record</h1>
    <p className="text-sm text-ui-fg-muted">Try again or use Search to find the record.</p>
    <button className={`${workspaceControlClass} justify-self-start`} type="button" onClick={reset}>Try again</button>
  </div>;
}
