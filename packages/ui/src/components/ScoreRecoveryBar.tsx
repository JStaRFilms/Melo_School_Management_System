"use client";

import { useId, type ReactNode } from "react";
import { workspaceControlClass } from "./WorkspaceRecords";

interface ScoreRecoveryBarProps {
  status?: ReactNode;
  message: string;
  recovery?: {
    message: string;
    count: number;
    onRestore: () => void;
    disabled: boolean;
  };
  secondaryActions?: ReactNode;
  children: (descriptionId: string) => ReactNode;
}

export function ScoreRecoveryBar({ status, message, recovery, secondaryActions, children }: ScoreRecoveryBarProps) {
  const descriptionId = useId();
  return (
    <div role="group" aria-label="Score saving" className="sticky bottom-0 z-30 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-ui-border bg-ui-surface px-3 py-2">
      <div className="min-w-0 flex-1 basis-full sm:basis-56">
        {status}
        <p id={descriptionId} role="status" className={`text-xs ${recovery ? "font-semibold text-status-warning-fg" : "text-ui-fg-muted"}`}>
          {recovery?.message ?? message}
        </p>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {secondaryActions}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {recovery && (
            <button type="button" className={workspaceControlClass} disabled={recovery.disabled} aria-describedby={descriptionId} onClick={recovery.onRestore}>
              {recovery.count === 1 ? "Restore previous score" : "Restore previous scores"}
            </button>
          )}
          {children(descriptionId)}
        </div>
      </div>
    </div>
  );
}
