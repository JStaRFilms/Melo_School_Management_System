"use client";

import { useId } from "react";
import { CalendarDays } from "lucide-react";

export const lifecycleInput =
  "mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/15 disabled:bg-slate-50 disabled:text-slate-400";

export const lifecycleTextarea =
  "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/15 disabled:bg-slate-50 disabled:text-slate-400";

export const lifecycleButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

export const lifecyclePrimaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-brand-primary px-3.5 py-2 text-xs font-semibold text-[var(--school-primary-contrast)] shadow-2xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

export const lifecycleDangerButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

export const lifecycleWarningButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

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
      <legend className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
        Action context
      </legend>

      <dl className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 sm:grid-cols-3">
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Effective day
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-slate-900">
            {correction ? effectiveDay || "Choose a day" : `${today} (today)`}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Current session
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-slate-900">
            {sessionName ?? "Not configured"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Current term
          </dt>
          <dd className="mt-0.5 text-xs font-semibold text-slate-900">
            {termName ?? "Not configured"}
          </dd>
        </div>
      </dl>

      <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
          checked={correction}
          onChange={(e) => onCorrectionChange(e.target.checked)}
        />
        <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        <span>Record an earlier effective day</span>
      </label>

      {correction && (
        <div className="space-y-1">
          <label
            htmlFor={effectiveDayId}
            className="block text-xs font-semibold text-slate-700"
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
          <p className="text-[11px] text-slate-500">
            Must be today or an earlier date. Recorded timestamp is always captured automatically.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor={reasonId} className="font-semibold text-slate-700">
            Reason
          </label>
          <span className="text-[11px] text-slate-400">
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
