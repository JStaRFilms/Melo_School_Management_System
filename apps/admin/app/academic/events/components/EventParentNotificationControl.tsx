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
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={value.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 bg-white text-slate-950 focus:ring-slate-950/10"
        />
        <span className="space-y-0.5">
          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            <Mail className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>Notify parents by email</span>
          </span>
          <span className="block text-[11px] text-slate-500">
            Sends a date &amp; time teaser to active families with a Family Portal link.
          </span>
        </span>
      </label>

      {value.enabled && (
        <div className="space-y-3 border-t border-slate-200/80 pt-3">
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
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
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
                className="block text-[10px] font-bold uppercase tracking-wider text-slate-500"
              >
                Send email at ({timezone})
              </label>
              <input
                id="event-email-scheduled-for"
                type="datetime-local"
                value={value.scheduledForInput}
                disabled={disabled}
                onChange={(e) => onChange({ ...value, scheduledForInput: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900 outline-none focus:border-slate-400"
              />
            </div>
          )}

          {/* Live recipient count preview */}
          {preview ? (
            <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700 space-y-1.5">
              <p className="font-semibold text-slate-900">
                {preview.uniqueEmailCount}{" "}
                {preview.uniqueEmailCount === 1 ? "parent email" : "parent emails"} across{" "}
                {preview.deliverableGuardianCount}{" "}
                {preview.deliverableGuardianCount === 1 ? "guardian" : "guardians"}
                {preview.studentsWithoutEmail.length > 0 && (
                  <span className="text-amber-800">
                    {" · "}
                    {preview.studentsWithoutEmail.length} without linked email
                  </span>
                )}
              </p>
              {preview.willExceedDailyQuota && (
                <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 font-semibold text-amber-950">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    Exceeds today&apos;s remaining UTC quota ({preview.remainingDailyQuota}/
                    {preview.dailyQuotaLimit}). Remaining emails will auto-resume at 00:05 UTC.
                  </span>
                </p>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">Checking eligible parent recipients...</p>
          )}

          {/* Teaser-only email copy preview */}
          <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Email preview (date &amp; time only — event title is never included)
            </p>
            <p className="text-[11px] font-bold text-slate-900">
              {schoolName}: New event on the school calendar
            </p>
            <p className="text-[11px] leading-relaxed text-slate-600">
              There is a new event on the {schoolName} school calendar scheduled for{" "}
              <span className="font-semibold text-slate-900">{formattedDate}</span>. Sign in to the
              Family Portal to view full details.
            </p>
          </div>

          <Link
            href="/admin/settings#communications"
            className="inline-block text-[11px] font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-950"
          >
            Configure email &amp; timezone settings
          </Link>
        </div>
      )}
    </div>
  );
}
