"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";

export default function AgentCoverError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "agent-cover" });
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" title="Cover assistant couldn’t load" description="Try again to check the latest cover proposals." />
    <div><button type="button" className={workspaceControlClass} onClick={reset}>Try again</button></div>
  </main>;
}
