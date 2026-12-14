"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { hasEffectiveCapability } from "@school/shared";
import { formatDateGBDay, formatMoneyMinor } from "@school/shared/format";
import { PageHeader, StatusBadge, WorkspacePanel, WorkspacePriority, WorkspaceQueueRow, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { admissionsPath, capacityHref, capacityPath, waitlistStatusFrom, waitlistStatuses, type WaitlistStatus } from "./navigation";
import { OfferReview } from "./OfferReview";

const capacity = api.functions.admissionsCapacity;
type Overview = FunctionReturnType<typeof capacity.getClassCapacityOverview>;
type Context = NonNullable<FunctionReturnType<typeof capacity.getCapacityWorkspaceContext>>;
const waitlistPageSize = 20;
const statusText = "px-4 pb-4 text-sm text-ui-fg-muted";
const seatNumber = new Intl.NumberFormat("en-NG");

export default function AdmissionsCapacityPage() {
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow={<><Link href={admissionsPath} className="hover:underline">Admissions</Link><span aria-hidden="true">›</span>Capacity &amp; waitlists</>}
      title="Seat capacity & waitlists" description="Check places before making an offer." />
    <Suspense fallback={<p role="status">Loading seat capacity…</p>}><CapacityWorkspace /></Suspense>
  </main>;
}

function CapacityWorkspace() {
  const { workspaceAccess } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const ready = workspaceAccess?.state === "ready" ? workspaceAccess : null;
  const canView = ready?.compatibility.permissionManaged === true && (hasEffectiveCapability(ready, "enrollment.applications.list") || hasEffectiveCapability(ready, "enrollment.intakes.manage"));
  const schoolId = ready?.branch.schoolId as Id<"schools"> | undefined;
  const wrongBranch = Boolean(schoolId && isDifferentClassBranch(params, schoolId));
  const context = useQuery(capacity.getCapacityWorkspaceContext, canView && schoolId && !wrongBranch ? { schoolId } : "skip");
  if (!workspaceAccess) return <p role="status">Checking access…</p>;
  if (!canView || !schoolId || !ready) return <p role="status">Your account can’t open seat capacity.</p>;
  if (wrongBranch) return <UnavailableClassSelection href={capacityPath} />;
  if (context === undefined) return <p role="status">Loading the current academic period…</p>;
  if (context === null) return <p role="status">Set an active academic session to see seat capacity and waitlists.</p>;
  const classLink = params.has("classId") || params.has("sessionId") || params.has("termId") || params.has("schoolId");
  const matchingPeriod = classLink
    ? params.get("sessionId") === context.session.id && params.get("termId") === context.term?.id
    : params.get("school") === schoolId && params.get("session") === context.session.id;
  const chosen = matchingPeriod ? context.classes.find(row => row.id === params.get(classLink ? "classId" : "class")) : undefined;
  if (classLink && !chosen) return <UnavailableClassSelection href={capacityPath} />;
  const selectedClass = chosen ?? context.classes[0];
  const status = chosen ? waitlistStatusFrom(params.get("status")) : "waiting";
  const entry = chosen ? params.get("entry") ?? undefined : undefined;
  const period = [ready.branch.name, context.session.name, context.term?.name].filter(Boolean).join(" · ");
  const classPicker = selectedClass && <label className="min-w-32 max-w-full"><span className="sr-only">Class</span>
    <select className={workspaceInputClass} value={selectedClass.id} onChange={event => router.replace(capacityHref({ school: schoolId, session: context.session.id, classId: event.target.value, status }), { scroll: false })}>
      {context.classes.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select>
  </label>;
  return <>
    {selectedClass && context.term ? <ClassWorkspaceContext
      selection={{ schoolId, sessionId: context.session.id, termId: context.term.id, classId: selectedClass.id }}
      className={selectedClass.name} sessionName={context.session.name} termName={context.term.name} actions={classPicker} />
      : <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5">
        <p className="text-sm font-bold">{period}</p>{classPicker}
      </div>}
    {params.has("entry") && !chosen && <p role="status" className="text-sm text-ui-fg-muted">The original class or academic period is no longer available.</p>}
    {selectedClass ? <ClassCapacity key={`${schoolId}:${context.session.id}:${selectedClass.id}:${status}`} schoolId={schoolId} context={context} selectedClass={selectedClass}
      status={status} entryId={entry} period={period} canSeeWaitlist={hasEffectiveCapability(ready, "enrollment.applications.view_sensitive")}
      canOffer={hasEffectiveCapability(ready, "enrollment.decisions.record")} /> : <p role="status">No active classes are available in this school.</p>}
  </>;
}

function ClassCapacity({ schoolId, context, selectedClass, status, entryId, period, canSeeWaitlist, canOffer }: {
  schoolId: Id<"schools">; context: Context; selectedClass: Context["classes"][number]; status: WaitlistStatus;
  entryId?: string; period: string; canSeeWaitlist: boolean; canOffer: boolean;
}) {
  const router = useRouter();
  const statusControl = useRef<HTMLSelectElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!entryId && restoreFocus.current) {
      restoreFocus.current = false;
      statusControl.current?.focus();
    }
  }, [entryId]);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const scope = { schoolId, academicSessionId: context.session.id, classId: selectedClass.id };
  const location = { school: schoolId, session: context.session.id, classId: selectedClass.id, status };
  const overview = useQuery(capacity.getClassCapacityOverview, { ...scope, ...(context.term ? { termId: context.term.id } : {}) });
  const waitlist = useQuery(capacity.listWaitlistEntries, canSeeWaitlist ? { ...scope, status, paginationOpts: { cursor: cursors.at(-1) ?? null, numItems: waitlistPageSize } } : "skip");
  const visible = waitlist?.page.find(row => row.id === entryId);
  const restored = useQuery(capacity.listWaitlistEntries, canSeeWaitlist && entryId && waitlist && !visible ? {
    ...scope, status, selectedEntryId: entryId, paginationOpts: { cursor: null, numItems: 1 },
  } : "skip");
  const entry = visible ?? restored?.selectedEntry;
  const close = () => router.replace(capacityHref(location), { scroll: false });

  return <div className="grid min-w-0 items-start gap-3 min-[960px]:grid-cols-[3fr_2fr]">
    <div className="grid min-w-0 gap-3">
      <WorkspacePanel title={`${selectedClass.name} seat capacity`} compact>
        {overview ? <SeatGrid overview={overview} /> : <p role="status" className={statusText}>Checking seat capacity…</p>}
      </WorkspacePanel>
      <WorkspacePanel title={`${selectedClass.name} waitlist`} description="Shown in waitlist order" compact action={canSeeWaitlist && <label className="text-xs font-bold">
        <span className="sr-only">Waitlist status</span><select ref={statusControl} className={workspaceInputClass} value={status} onChange={event => router.replace(capacityHref({ ...location, status: waitlistStatusFrom(event.target.value) }), { scroll: false })}>
          {Object.entries(waitlistStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}>
        {!canSeeWaitlist ? <p className={statusText}>Your account can see seat counts, but not individual waitlist entries.</p> : !waitlist ? <p role="status" className={statusText}>Loading waitlist…</p> : waitlist.page.length === 0 ? <p role="status" className={statusText}>No entries with this status.</p> : <ul>
          {waitlist.page.map(row => <WorkspaceQueueRow key={row.id} title={row.applicantName} detail={`Added ${formatDateGBDay(row.addedAt)}`}
            status={<StatusBadge label={waitlistStatuses[row.status]} tone={row.status === "offered" ? "info" : "neutral"} />}
            action={(canOffer && row.status === "waiting" || row.linkedApplication) && <button type="button" aria-haspopup="dialog" className={workspaceControlClass}
              onClick={() => router.replace(capacityHref({ ...location, entry: row.id }), { scroll: false })}>{canOffer && row.status === "waiting" ? "Review offer" : "View entry"}</button>} />)}
        </ul>}
        {waitlist && (cursors.length > 1 || !waitlist.isDone) && <div className="flex justify-between gap-2 border-t border-ui-border px-3 py-2">
          <button type="button" className={workspaceControlClass} disabled={cursors.length === 1} onClick={() => setCursors(prev => prev.slice(0, -1))}>Previous</button>
          <button type="button" className={workspaceControlClass} disabled={waitlist.isDone} onClick={() => setCursors(prev => [...prev, waitlist.continueCursor])}>Next</button>
        </div>}
      </WorkspacePanel>
    </div>
    <div className="grid min-w-0 gap-3">
      {overview?.termRevenueForecastMinor != null && overview.expectedTuitionMinor !== null && <WorkspacePanel title="Term revenue at full capacity" compact>
        <div className="space-y-1 px-4 pb-4">
          <p className="text-2xl font-extrabold tracking-tight tabular-nums">{formatMoneyMinor(overview.termRevenueForecastMinor, "NGN")}</p>
          <p className="text-xs text-ui-fg-muted">{overview.seatLimit} seats × {formatMoneyMinor(overview.expectedTuitionMinor, "NGN")} expected tuition. This is a forecast, not billed or received fees.</p>
        </div>
      </WorkspacePanel>}
      {overview?.remainingSeats === 0 && <p className="rounded-lg border border-dashed border-status-warning-fg bg-status-warning-bg p-3 text-xs text-status-warning-fg">This class is full. Reserving an extra seat requires permission and a reason.</p>}
    </div>
    {entry && <OfferReview key={entry.id} entry={entry} schoolId={schoolId} context={`${selectedClass.name} · ${period}`} returnTo={capacityHref({ ...location, entry: entry.id })}
      canReview={canOffer && entry.status === "waiting"} onClose={close} onReserved={() => { restoreFocus.current = true; close(); }} />}
    {entryId && restored && !entry && <p role="status" className="text-sm text-ui-fg-muted">This entry is no longer in the selected waitlist. <button type="button" className={workspaceControlClass} onClick={close}>Clear selection</button></p>}
  </div>;
}

function SeatGrid({ overview }: { overview: Overview }) {
  const { activeEnrolled, remainingSeats, reservedSeats, seatLimit, seatsOverLimit } = overview;
  const used = activeEnrolled + reservedSeats;
  return <div className="grid min-w-0 gap-3 px-3 pb-3 min-[560px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] min-[560px]:items-center">
    <WorkspacePriority compact label="Seats used" title={seatLimit === null ? seatNumber.format(used) : `${seatNumber.format(used)} / ${seatNumber.format(seatLimit)}`}
      description={remainingSeats === null ? "No seat limit set" : seatsOverLimit ? `${seatNumber.format(seatsOverLimit)} over the seat limit` : `${seatNumber.format(remainingSeats)} ${remainingSeats === 1 ? "seat" : "seats"} open`} />
    <div className="min-w-0 space-y-2">
      {seatLimit !== null && seatLimit > 0 && seatLimit <= 100 && <div aria-hidden="true" className="grid grid-cols-10 gap-1">
        {Array.from({ length: seatLimit }, (_, index) => <span key={index} className={`aspect-square rounded border ${index < activeEnrolled ? "border-status-success-fg bg-status-success-fg" : index < used ? "border-dashed border-status-info-fg bg-status-info-bg" : "border-ui-border bg-ui-surface"}`} />)}
      </div>}
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ui-fg-muted"><span><b>{seatNumber.format(activeEnrolled)}</b> enrolled</span><span><b>{seatNumber.format(reservedSeats)}</b> reserved</span><span>{remainingSeats === null ? "Open seats not set" : <><b>{seatNumber.format(remainingSeats)}</b> open</>}</span></p>
    </div>
  </div>;
}
