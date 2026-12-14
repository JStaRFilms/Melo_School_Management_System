"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { AlertTriangle, Mail } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatFullTeaserDateTime, utcDateString } from "@/commsSchedule";

export type EventParentNotificationDraft = {
  enabled: boolean;
  timing: "now" | "scheduled";
  scheduledForInput: string;
};

export function EventParentNotificationControl({
  schoolId,
  schoolName,
  timezone,
  canSendParentEmails,
  eventStartTimestamp,
  value,
  onChange,
  disabled,
}: {
  schoolId: Id<"schools"> | null;
  schoolName: string;
  timezone: string;
  canSendParentEmails: boolean;
  eventStartTimestamp: number | null;
  value: EventParentNotificationDraft;
  onChange: (next: EventParentNotificationDraft) => void;
  disabled?: boolean;
}) {
  const utcDate = useMemo(() => utcDateString(), []);
  const preview = useQuery(
    api.functions.academic.comms.previewParentEmailAudience,
    schoolId && canSendParentEmails && value.enabled
      ? { schoolId, scope: { kind: "school_active" }, utcDate }
      : "skip",
  );

  if (!canSendParentEmails) return null;

  const formattedDate =
    eventStartTimestamp !== null
      ? formatFullTeaserDateTime(eventStartTimestamp, timezone)
      : "[Event Date & Time]";

  return (
    <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5 space-y-3">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={value.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
          className="mt-0.5 h-4 w-4 rounded border-ui-border bg-ui-surface text-ui-fg focus:ring-ui-border"
        />
        <span className="space-y-0.5">
          <span className="flex items-center gap-1.5 text-xs font-bold text-ui-fg">
            <Mail className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
            <span>Notify parents by email</span>
          </span>
          <span className="block text-[11px] text-ui-fg-muted">
            Sends a date &amp; time teaser to active families with a Family Portal link.
          </span>
        </span>
      </label>

      {value.enabled && (
        <div className="space-y-3 border-t border-ui-border pt-3">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: "now", label: "Send now" },
                { id: "scheduled", label: "Schedule" },
              ] as const
            ).map((option) => {
              const active = value.timing === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => onChange({ ...value, timing: option.id })}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? "border-ui-accent-fg bg-ui-accent text-ui-accent-contrast"
                      : "border-ui-border bg-ui-surface text-ui-fg hover:border-ui-border"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {value.timing === "scheduled" && (
            <div className="space-y-1">
              <label
                htmlFor="event-email-scheduled-for"
                className="block text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted"
              >
                Send email at ({timezone})
              </label>
              <input
                id="event-email-scheduled-for"
                type="datetime-local"
                value={value.scheduledForInput}
                disabled={disabled}
                onChange={(e) => onChange({ ...value, scheduledForInput: e.target.value })}
                className="h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-semibold text-ui-fg outline-none focus:border-ui-accent-fg"
              />
            </div>
          )}

          {/* Live recipient count preview */}
          {preview ? (
            <div className="rounded-lg border border-ui-border bg-ui-surface p-2.5 text-[11px] text-ui-fg space-y-1.5">
              <p className="font-semibold text-ui-fg">
                {preview.uniqueEmailCount}{" "}
                {preview.uniqueEmailCount === 1 ? "parent email" : "parent emails"} across{" "}
                {preview.deliverableGuardianCount}{" "}
                {preview.deliverableGuardianCount === 1 ? "guardian" : "guardians"}
                {preview.studentsWithoutEmail.length > 0 && (
                  <span className="text-status-warning-fg">
                    {" · "}
                    {preview.studentsWithoutEmail.length} without linked email
                  </span>
                )}
              </p>
              {preview.willExceedDailyQuota && (
                <p className="flex items-start gap-1.5 rounded-md border border-status-warning-border bg-status-warning-bg p-2 font-semibold text-status-warning-fg">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-warning-fg" />
                  <span>
                    Exceeds today&apos;s remaining UTC quota ({preview.remainingDailyQuota}/
                    {preview.dailyQuotaLimit}). Remaining emails will auto-resume at 00:05 UTC.
                  </span>
                </p>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-ui-fg-muted">Checking eligible parent recipients...</p>
          )}

          {/* Teaser-only email copy preview */}
          <div className="rounded-lg border border-ui-border bg-ui-surface p-2.5 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Email preview (date &amp; time only — event title is never included)
            </p>
            <p className="text-[11px] font-bold text-ui-fg">
              {schoolName}: New event on the school calendar
            </p>
            <p className="text-[11px] leading-relaxed text-ui-fg-muted">
              There is a new event on the {schoolName} school calendar scheduled for{" "}
              <span className="font-semibold text-ui-fg">{formattedDate}</span>. Sign in to the
              Family Portal to view full details.
            </p>
          </div>

          <Link
            href="/admin/settings#communications"
            className="inline-block text-[11px] font-semibold text-ui-fg underline underline-offset-2 hover:text-ui-fg"
          >
            Configure email &amp; timezone settings
          </Link>
        </div>
      )}
    </div>
  );
}
