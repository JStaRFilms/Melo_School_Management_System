"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { ADMIN_COVER_DESK_PATH, getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import type { Id } from "@school/convex/_generated/dataModel";
import { Calendar } from "./Calendar";
import { CoverDesk } from "./CoverDesk";
import { formatDay, isScheduleDay, scheduleLocation, timetable, timetableHref, weekDays, type ScheduleScope } from "./schedule";

export function TimetableWorkspace({ cover = false }: { cover?: boolean }) {
  return <main className={workspaceContentClass}>
    <Suspense fallback={<p role="status">Loading timetable…</p>}><RouteContent cover={cover} /></Suspense>
  </main>;
}

function RouteContent({ cover }: { cover: boolean }) {
  const { workspaceAccess } = useAuth();
  const ready = workspaceAccess?.state === "ready" ? workspaceAccess : null;
  const decision = getAdminWorkspaceAccess(ADMIN_COVER_DESK_PATH, workspaceAccess);
  if (decision.state === "loading") return <p role="status">Checking timetable access…</p>;
  if (!ready || decision.state !== "allowed") return <PageHeader title="Timetable unavailable" description="Your account does not have access to the timetable for this school." />;
  return <Schedule key={ready.branch.schoolId} scope={{ schoolId: ready.branch.schoolId as Id<"schools"> }} cover={cover} />;
}

const teacherPageSize = 50;

function Schedule({ scope, cover }: { scope: ScheduleScope; cover: boolean }) {
  const base = useQuery(timetable.getTimetableOptions, scope);
  const roster = usePaginatedQuery(timetable.listTimetableTeachers, scope, { initialNumItems: teacherPageSize });
  const params = useSearchParams();
  const teacherId = params.get("teacher");
  const needsSelectedTeacher = teacherId && !roster.results.some(row => row.id === teacherId);
  const selected = useQuery(timetable.getTimetableTeacher, needsSelectedTeacher ? { ...scope, teacherId } : "skip");
  const router = useRouter();
  const title = cover ? "Cover desk" : "Timetable & cover";
  const eyebrow = <><span>Academics</span><span aria-hidden="true">›</span><span>Timetable</span></>;
  if (!base || roster.status === "LoadingFirstPage" || (needsSelectedTeacher && selected === undefined)) {
    return <><PageHeader tone="first-bell" eyebrow={eyebrow} title={title} /><p role="status">Loading timetable…</p></>;
  }
  const teachers = selected && !roster.results.some(row => row.id === selected.id) ? [...roster.results, selected] : [...roster.results];
  teachers.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }) || a.id.localeCompare(b.id));
  const options = { ...base, teachers, teacherPaging: roster.status === "Exhausted" ? undefined : {
    loading: roster.status === "LoadingMore", loadMore: () => roster.loadMore(teacherPageSize),
  } };
  const location = scheduleLocation(params, options);
  const requestedCoverDay = params.get("coverDay");
  const coverDay = isScheduleDay(requestedCoverDay) ? requestedCoverDay : location.day;
  const days = weekDays(location.day);
  const period = cover ? formatDay(coverDay) : location.view === "day" ? formatDay(location.day) : `${formatDay(days[0], true)} to ${formatDay(days.at(-1) ?? location.day, true)}`;
  const zone = new Intl.DateTimeFormat("en-GB", { timeZone: options.timezone, timeZoneName: "short" }).formatToParts(new Date()).find(part => part.type === "timeZoneName")?.value ?? options.timezone;
  const heading = <>
    <PageHeader tone="first-bell" eyebrow={eyebrow} title={title} description={`${period} · ${zone}`}
      actions={cover ? <Link className={workspaceControlClass} href={timetableHref(location)}>← Back to timetable</Link> : undefined} />
    {options.limits.classes && <p role="status" className="text-sm text-ui-fg-muted">Some classes aren’t listed.</p>}
  </>;
  return cover ? <CoverDesk key={coverDay} scope={scope} day={coverDay} options={options} heading={heading} slotId={params.get("slot")}
    selectSlot={slotId => router.replace(timetableHref(location, { day: coverDay, slotId }), { scroll: false })}
    selectDay={day => router.replace(timetableHref(location, { day }), { scroll: false })} />
    : <Calendar heading={heading} scope={scope} options={options} location={location} onLocation={next => router.replace(timetableHref(next), { scroll: false })} />;
}
