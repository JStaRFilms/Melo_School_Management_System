"use client";

import { workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useReportErrorBoundary } from "@school/observability/react";

export default function ReportCardError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "assessments/report-cards" });
  const locked = /session scoring regrade|scores, reports and certification are unavailable/i.test(error.message);
  return <div className={`${workspaceContentClass} rc-no-print`}>
    <div role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">
      <h1 className="text-lg font-extrabold">{locked ? "Session reports temporarily locked" : "Could not load report cards"}</h1>
      <p className="mt-2">{locked ? "Cancel the scoring check or finish the regrade in Exam Recording before opening reports." : "Try again. If reports still don’t load, contact your school administrator."}</p>
      <button type="button" onClick={reset} className={`${workspaceControlClass} mt-3`}>Try again</button>
    </div>
  </div>;
}
