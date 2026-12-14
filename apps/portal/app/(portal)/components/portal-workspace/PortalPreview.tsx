"use client";

import type { PortalWorkspaceMode } from "@/portal-types";
import { getGreeting } from "./format";

const MODE_TITLES: Record<PortalWorkspaceMode, string> = {
  dashboard: "Your academic overview",
  results: "Academic history",
  "report-cards": "Report cards",
  notifications: "School updates",
  billing: "Fees & payments",
};

export function PortalPreview({ mode }: { mode: PortalWorkspaceMode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <div className="space-y-6">
        <div>
          <p className="text-sm font-medium text-ui-fg-muted">{getGreeting()}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ui-fg">
            {MODE_TITLES[mode]}
          </h1>
        </div>
        <div className="rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle p-6 text-sm text-ui-fg-muted">
          Portal data is temporarily unavailable. Please check back later or
          contact your school.
        </div>
      </div>
    </div>
  );
}
