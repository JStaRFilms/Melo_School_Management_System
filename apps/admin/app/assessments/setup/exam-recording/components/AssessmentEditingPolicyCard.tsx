"use client";

import { useEffect, useId, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { AlertCircle, CalendarClock } from "lucide-react";
import type { AssessmentEditingPolicyDraft } from "./assessmentEditingPolicyDraft";
import {
  EditingWindowStatusIcon,
  ProtocolTimeline,
  getEditingWindowStatus,
} from "./ProtocolTimeline";

export function getEditingWindowError(draft: AssessmentEditingPolicyDraft) {
  if (!draft.restrictionsEnabled) {
    return null;
  }

  if (!draft.editingStartsAt || !draft.editingEndsAt) {
    return "Set both editing window dates.";
  }

  const start = new Date(draft.editingStartsAt);
  const end = new Date(draft.editingEndsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "Enter valid editing window dates.";
  }

  if (end.getTime() <= start.getTime()) {
    return "Editing end must be after the start.";
  }

  return null;
}

interface AssessmentEditingPolicyProps {
  draft: AssessmentEditingPolicyDraft;
  termLabel?: string;
  onToggleChange: (value: boolean) => void;
  onDateChange: (
    field: "editingStartsAt" | "editingEndsAt",
    value: string
  ) => void;
  footer?: ReactNode;
}

function handleCheckedChange(
  event: ChangeEvent<HTMLInputElement>,
  callback: (value: boolean) => void
) {
  callback(event.target.checked);
}

export function AssessmentEditingPolicy({
  draft,
  termLabel,
  onToggleChange,
  onDateChange,
  footer,
}: AssessmentEditingPolicyProps) {
  const startId = useId();
  const endId = useId();
  const isTargetReady = Boolean(draft.sessionId && draft.termId);
  const editingDateError = getEditingWindowError(draft);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const status = useMemo(
    () =>
      getEditingWindowStatus(
        draft.editingStartsAt,
        draft.editingEndsAt,
        draft.restrictionsEnabled,
        nowTick
      ),
    [draft.editingEndsAt, draft.editingStartsAt, draft.restrictionsEnabled, nowTick]
  );

  return (
    <section
      aria-label="Score editing window"
      className="rounded-2xl border border-ui-border bg-ui-surface shadow-sm overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ui-border px-5 py-4 sm:px-6 sm:py-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-ui-fg tracking-tight">
              Score Editing Window
            </h2>
            {termLabel && (
              <span className="inline-flex items-center rounded-md border border-ui-border bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ui-fg">
                {termLabel}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-ui-fg-muted">
            Control when teachers can enter or edit scores for the selected term.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold shrink-0 ${status.badgeClass}`}
        >
          <EditingWindowStatusIcon icon={status.icon} />
          {status.label}
        </span>
      </div>

      <div className="p-5 sm:p-6 space-y-5 flex-1">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-ui-border bg-ui-surface-subtle px-4 py-3.5">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-ui-fg">
              Restrict editing dates
            </p>
            <p className="text-xs text-ui-fg-muted">
              {draft.restrictionsEnabled
                ? "Score entry is open only during the scheduled window below."
                : "Teachers can enter and update scores anytime during this term."}
            </p>
          </div>
          <label className="relative inline-flex shrink-0 cursor-pointer items-center">
            <input
              type="checkbox"
              role="switch"
              aria-label="Restrict editing dates"
              checked={draft.restrictionsEnabled}
              disabled={!isTargetReady}
              onChange={(event) => handleCheckedChange(event, onToggleChange)}
              className="peer sr-only"
            />
            <div className="peer h-6 w-11 rounded-full bg-ui-surface-subtle transition-colors after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-ui-surface after:shadow-sm after:transition-transform after:content-[''] peer-checked:bg-brand-primary peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-focus peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-50" />
          </label>
        </div>

        {draft.restrictionsEnabled ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor={startId}
                  className="block text-xs font-semibold text-ui-fg"
                >
                  Window Open
                </label>
                <input
                  id={startId}
                  type="datetime-local"
                  value={draft.editingStartsAt}
                  disabled={!isTargetReady}
                  onChange={(event) =>
                    onDateChange("editingStartsAt", event.target.value)
                  }
                  className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface px-3 font-mono text-xs font-medium text-ui-fg outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:cursor-not-allowed disabled:bg-ui-surface-subtle"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={endId}
                  className="block text-xs font-semibold text-ui-fg"
                >
                  Window Close
                </label>
                <input
                  id={endId}
                  type="datetime-local"
                  value={draft.editingEndsAt}
                  disabled={!isTargetReady}
                  onChange={(event) =>
                    onDateChange("editingEndsAt", event.target.value)
                  }
                  className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface px-3 font-mono text-xs font-medium text-ui-fg outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-focus disabled:cursor-not-allowed disabled:bg-ui-surface-subtle"
                />
              </div>
            </div>

            {editingDateError && (
              <p
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-bg px-3.5 py-2.5 text-xs font-medium text-status-error-fg"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-status-error-fg" />
                {editingDateError}
              </p>
            )}

            <ProtocolTimeline
              startsAt={draft.editingStartsAt}
              endsAt={draft.editingEndsAt}
              isEnabled={draft.restrictionsEnabled}
            />
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle px-4 py-3.5 text-xs text-ui-fg-muted">
            <CalendarClock className="w-4 h-4 shrink-0 text-ui-fg-muted" />
            <span>
              {isTargetReady
                ? `Enable date restrictions above to set opening and closing times for ${termLabel ?? "this term"}.`
                : "Select a session and term above to configure its editing window."}
            </span>
          </div>
        )}
      </div>

      {footer}
    </section>
  );
}
