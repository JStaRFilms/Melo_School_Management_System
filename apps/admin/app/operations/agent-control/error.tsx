"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function AgentControlError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "operations-agent-control" });
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" title="Couldn’t open Agent Control"
      description="Try again. If your permissions have changed, check with your school administrator."
      actions={<button type="button" className={workspaceControlClass} onClick={reset}>Try again</button>} />
  </div>;
}
