"use client";

import { useReportErrorBoundary } from "@school/observability/react";
import { StandaloneRoleWorkspace, workspaceControlClass } from "@school/ui";

export default function OpsError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "ops-purchases" });
  return <StandaloneRoleWorkspace name="Purchases">
    <p role="alert" className="mb-3 text-sm text-ui-fg-muted">Couldn’t load purchases.</p>
    <button type="button" className={workspaceControlClass} onClick={reset}>Try again</button>
  </StandaloneRoleWorkspace>;
}
