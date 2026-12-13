"use client";

import { Calendar } from "lucide-react";
import { lifecycleInput } from "./LifecycleContextFields";

export function JoiningDayField({
  value,
  onChange,
  label = "Joining day",
  disabled = false,
}: {
  value: string;
  onChange: (day: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const today = new Date().toISOString().slice(0, 10);

  return (
    <label className="block space-y-1.5">
      <span className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-ui-fg-muted">
          <Calendar className="h-3 w-3 text-ui-fg-muted" aria-hidden="true" />
          {label} correction
        </span>
        <span className="text-[10px] font-medium text-ui-fg-muted">Optional</span>
      </span>
      <input
        type="date"
        className={lifecycleInput}
        max={today}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
      <span className="block text-[11px] leading-relaxed text-ui-fg-muted">
        Leave blank to record today (UTC). Current session and term are recorded automatically.
      </span>
    </label>
  );
}
