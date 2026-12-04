"use client";

import Link from "next/link";
import { ArrowRight, CalendarRange, Clock, FileText, ShieldCheck } from "lucide-react";
import type { Doc } from "@school/convex/_generated/dataModel";
import { lifecycleButton } from "./LifecycleContextFields";

type Event = Doc<"studentEnrollmentEvents"> | Doc<"staffServiceEvents">;
type Period = Doc<"studentEnrollmentPeriods"> | Doc<"staffServicePeriods">;

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  suspended: "Suspended",
  withdrawn: "Withdrawn",
  graduated: "Graduated",
  transferred_out: "Transferred out",
  departed: "Departed",
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  admitted: "Admitted",
  imported: "Imported",
  withdraw: "Withdrawn",
  suspend: "Suspended",
  re_enrol: "Re-enrolled",
  reinstate: "Reinstated",
  graduate: "Graduated",
  graduation_details_corrected: "Graduation details updated",
  graduation_corrected: "Graduation corrected",
  promote: "Promoted",
  promotion_cancelled: "Promotion cancelled",
  placement_changed: "Placement changed",
  transfer_out: "Transferred out",
  transfer_in: "Transferred in",
  transfer_reversed: "Transfer reversed",
  archive: "Record archived",
  restore: "Record restored",
  joined: "Joined",
  departed: "Departed",
  rehired: "Rehired",
  access_reviewed: "Access reviewed",
};

export function formatLifecycleStatus(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

export function formatLifecycleEventType(type: string): string {
  return EVENT_TYPE_LABELS[type] ?? type.replaceAll("_", " ");
}

export function lifecycleStatusBadgeClasses(status: string): string {
  switch (status) {
    case "active":
      return "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20";
    case "suspended":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20";
    case "withdrawn":
    case "departed":
      return "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20";
    case "graduated":
      return "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20";
    case "transferred_out":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/20";
    default:
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/20";
  }
}

export function LifecycleStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${lifecycleStatusBadgeClasses(status)}`}
    >
      {formatLifecycleStatus(status)}
    </span>
  );
}

export function LifecycleLoadMore({
  status,
  loadMore,
  label,
}: {
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  loadMore: (n: number) => void;
  label: string;
}) {
  if (status === "Exhausted") return null;
  return (
    <button
      type="button"
      className={lifecycleButton}
      disabled={status !== "CanLoadMore"}
      onClick={() => loadMore(25)}
    >
      {status === "CanLoadMore" ? label : "Loading..."}
    </button>
  );
}

export function LifecyclePeriods({
  periods,
  events,
  inactive,
}: {
  periods: Period[];
  events: Event[];
  inactive: boolean;
}) {
  const ordered = [...periods].sort(
    (a, b) => a.recordedAt - b.recordedAt || a._creationTime - b._creationTime,
  );

  return (
    <section className="space-y-3 text-sm" aria-label="Participation periods">
      <div className="flex items-center gap-2">
        <CalendarRange className="h-4 w-4 text-slate-400" aria-hidden="true" />
        <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-700">
          Periods and gaps
        </h3>
      </div>

      {ordered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-500">
          No recorded periods yet. Legacy start dates are not inferred.
        </p>
      ) : (
        <ol className="space-y-2.5">
          {ordered.map((period, i) => {
            const next = ordered[i + 1];
            const closing = events.find((e) => e._id === period.closedByEventId);
            const hasGap = Boolean(
              period.endDay && (next?.startDay || (i === ordered.length - 1 && inactive)),
            );

            return (
              <li
                key={period._id}
                className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900">
                    {period.startDay ?? "Start date unknown"}
                    <ArrowRight className="mx-1.5 inline h-3 w-3 text-slate-400" aria-hidden="true" />
                    {period.endDay ?? "Present"}
                  </p>
                  {"roleAtStart" in period && period.roleAtStart && (
                    <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-semibold capitalize text-slate-600 ring-1 ring-slate-200">
                      {period.roleAtStart}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-500">
                  {period.sessionName ?? "Session not recorded"} · {period.termName ?? "Term not recorded"}
                </p>

                {closing && (
                  <p className="text-xs text-slate-700">
                    <span className="font-semibold">{formatLifecycleEventType(closing.type)}:</span>{" "}
                    {closing.reason}
                  </p>
                )}

                {hasGap && (
                  <p className="inline-flex items-center rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
                    Gap: {period.endDay} to {next?.startDay ?? "present (ongoing)"}
                    {period.endDay === next?.startDay ? " · same-day return" : ""}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function LifecycleEvents({ events }: { events: Event[] }) {
  return (
    <section className="space-y-3 text-sm" aria-label="Lifecycle history">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
        <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-700">
          Recorded history
        </h3>
      </div>

      {events.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-500">
          No recorded events yet.
        </p>
      ) : (
        <ol className="space-y-2.5">
          {events.map((event) => (
            <li
              key={event._id}
              className="rounded-xl border border-slate-200/80 bg-white p-3 space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  {formatLifecycleEventType(event.type)}
                </span>
                <LifecycleStatusBadge status={event.afterStatus} />
              </div>

              <p className="text-xs leading-relaxed text-slate-700">{event.reason}</p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span>Effective: {event.effectiveDay ?? "Not recorded"}</span>
                <span>Recorded: {new Date(event.recordedAt).toLocaleString()}</span>
                {event.sessionName && <span>{event.sessionName}</span>}
                {event.termName && <span>{event.termName}</span>}
                {"className" in event && event.className && <span>{event.className}</span>}
              </div>

              {"studentId" in event && event.sessionId && event.termId && (
                <Link
                  className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-brand-primary underline-offset-2 hover:underline"
                  href={`/assessments/report-cards?${new URLSearchParams({
                    schoolId: event.schoolId,
                    studentId: event.studentId,
                    sessionId: event.sessionId,
                    termId: event.termId,
                    classId: event.classId,
                  })}`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  View report card for this term
                </Link>
              )}

              {"previousPermissions" in event && event.previousPermissions && (
                <details className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs">
                  <summary className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                    <ShieldCheck className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    Recorded access review
                  </summary>
                  <div className="mt-2 space-y-1.5 text-[11px] text-slate-600">
                    <p>
                      <span className="font-semibold text-slate-800">Previous access:</span>{" "}
                      {event.previousPermissions.effective.join(", ") || "None"}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-800">Approved access:</span>{" "}
                      {event.proposedPermissions?.effective.join(", ") || "None"}
                    </p>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
