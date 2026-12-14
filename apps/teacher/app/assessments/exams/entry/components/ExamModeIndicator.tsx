"use client";

import { CheckCircle, Info } from "lucide-react";
import type { ExamInputMode } from "@school/shared";

interface ExamModeIndicatorProps {
  examInputMode: ExamInputMode;
}

export function ExamModeIndicator({ examInputMode }: ExamModeIndicatorProps) {
  if (examInputMode === "raw40") {
    return (
      <div className="bg-ui-surface-subtle border border-ui-border px-3 py-2 rounded-lg flex items-center gap-2">
        <CheckCircle className="w-4 h-4 text-ui-accent-fg" />
        <span className="text-[10px] font-bold editorial-spacing text-ui-accent-fg">
          Active Rule: ExamRawMode=raw40
        </span>
      </div>
    );
  }

  return (
    <div className="bg-status-warning-bg border border-status-warning-border px-3 py-2 rounded-lg flex items-center gap-2">
      <Info className="w-4 h-4 text-status-warning-fg" />
      <span className="text-[10px] font-bold editorial-spacing text-status-warning-fg">
        Active Rule: ExamRawMode=raw60_scaled
      </span>
    </div>
  );
}
