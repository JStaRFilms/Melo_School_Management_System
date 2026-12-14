"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function TimetableError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "timetable" });
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" title="Timetable couldn’t load" description="Try again to check the latest timetable." />
    <div><button type="button" className={workspaceControlClass} onClick={reset}>Try again</button></div>
  </main>;
}
