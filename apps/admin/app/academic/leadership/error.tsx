"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { WorkspacePanel, workspaceControlClass } from "@school/ui";
import { leadershipError } from "./leadership-data";

export default function AcademicLeadershipError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "academic-leadership" });
  return <WorkspacePanel title="Academic leadership" compact>
    <div className="space-y-3 border-t border-ui-border p-3">
      <p role="alert" className="text-sm text-status-error-fg">{leadershipError(error, "We couldn't load academic leadership. Try again.")}</p>
      <button className={workspaceControlClass} type="button" onClick={reset}>Try again</button>
    </div>
  </WorkspacePanel>;
}
