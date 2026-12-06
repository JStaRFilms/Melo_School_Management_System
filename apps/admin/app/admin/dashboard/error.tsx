"use client";

import { WorkspacePanel } from "@school/ui";

export default function HomeError({ reset }: { reset: () => void }) {
  return (
    <WorkspacePanel title="Couldn’t load Home">
      <div className="space-y-3 p-4" role="alert">
        <p className="text-sm text-ui-fg-muted">Try again, or use the navigation to open another page.</p>
        <button type="button" className="min-h-11 rounded-lg border border-ui-border px-3 text-sm font-medium hover:bg-ui-surface-subtle" onClick={reset}>Try again</button>
      </div>
    </WorkspacePanel>
  );
}
