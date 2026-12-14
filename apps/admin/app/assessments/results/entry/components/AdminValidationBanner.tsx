"use client";

import { AlertTriangle, X } from "lucide-react";

interface AdminValidationBannerProps {
  errorSummaries: Array<{ studentName: string; message: string }>;
  onDismiss?: () => void;
}

export function AdminValidationBanner({
  errorSummaries,
  onDismiss,
}: AdminValidationBannerProps) {
  if (errorSummaries.length === 0) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-status-warning-border bg-status-warning-bg px-4 py-3 text-status-warning-fg shadow-sm">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-status-warning-bg text-status-warning-fg">
          <AlertTriangle className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-black">Some scores still need attention</h3>
          <p className="mt-1 text-sm font-medium text-status-warning-fg">
            {errorSummaries.length} field{errorSummaries.length === 1 ? "" : "s"} are not ready to save. Check the highlighted cells in the score grid.
          </p>
        </div>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="text-status-warning-fg hover:text-status-warning-fg"
            aria-label="Dismiss errors"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
