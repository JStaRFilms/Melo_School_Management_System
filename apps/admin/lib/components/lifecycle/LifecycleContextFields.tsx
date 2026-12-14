"use client";

import { useId } from "react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { CalendarDays } from "lucide-react";

export const lifecycleInput = `${workspaceInputClass} mt-1`;

export const lifecycleTextarea =
  "mt-1 w-full rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-sm text-ui-fg outline-none transition focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-accent-fg disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted";

export const lifecycleButton = workspaceControlClass;

export const lifecyclePrimaryButton = workspacePrimaryClass;

export const lifecycleDangerButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-status-error-border bg-status-error-bg px-3.5 py-2 text-xs font-semibold text-status-error-fg transition hover:bg-status-error-bg disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

export const lifecycleWarningButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3.5 py-2 text-xs font-semibold text-status-warning-fg transition hover:bg-status-warning-bg disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

export function LifecycleContextFields({
  sessionName,
  termName,
  reason,
  onReasonChange,
  correction,
  onCorrectionChange,
  effectiveDay,
  onDayChange,
  disabled = false,
  reasonMinLength = 1,
  reasonMaxLength = 500,
}: {
  sessionName?: string;
  termName?: string;
  reason: string;
  onReasonChange: (value: string) => void;
  correction: boolean;
  onCorrectionChange: (value: boolean) => void;
  effectiveDay: string;
  onDayChange: (value: string) => void;
  disabled?: boolean;
  reasonMinLength?: number;
  reasonMaxLength?: number;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const trimmedLength = reason.trim().length;
  const effectiveDayId = useId();
  const reasonId = useId();

  return (
    <fieldset disabled={disabled} className="space-y-3.5 text-sm">
      <legend className="text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
        Action context
      </legend>

      <dl className="grid grid-cols-1 gap-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 sm:grid-cols-3">
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
            Effective day
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-ui-fg">
            {correction ? effectiveDay || "Choose a day" : `${today} (today)`}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
            Current session
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-ui-fg">
            {sessionName ?? "Not configured"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
            Current term
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-ui-fg">
            {termName ?? "Not configured"}
          </dd>
        </div>
      </dl>

      <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-medium text-ui-fg transition hover:bg-ui-surface-subtle">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-ui-border text-ui-accent-fg focus:ring-ui-accent-fg"
          checked={correction}
          onChange={(e) => onCorrectionChange(e.target.checked)}
        />
        <CalendarDays className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
        <span>Record an earlier effective day</span>
      </label>

      {correction && (
        <div className="space-y-1">
          <label
            htmlFor={effectiveDayId}
            className="block text-xs font-semibold text-ui-fg"
          >
            Effective day
          </label>
          <input
            id={effectiveDayId}
            type="date"
            className={lifecycleInput}
            max={today}
            value={effectiveDay}
            onChange={(e) => onDayChange(e.target.value)}
          />
          <p className="text-[11px] text-ui-fg-muted">
            Must be today or an earlier date. Recorded timestamp is always captured automatically.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor={reasonId} className="font-semibold text-ui-fg">
            Reason
          </label>
          <span className="text-[11px] text-ui-fg-muted">
            {trimmedLength}/{reasonMaxLength}
            {reasonMinLength > 1 && trimmedLength < reasonMinLength
              ? ` (min ${reasonMinLength})`
              : ""}
          </span>
        </div>
        <textarea
          id={reasonId}
          rows={3}
          className={lifecycleTextarea}
          maxLength={reasonMaxLength}
          placeholder="Record the reason for this change..."
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
        />
      </div>
    </fieldset>
  );
}

export function validLifecycleDay(correction: boolean, day: string) {
  if (!correction) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day &&
    day <= new Date().toISOString().slice(0, 10)
  );
}
