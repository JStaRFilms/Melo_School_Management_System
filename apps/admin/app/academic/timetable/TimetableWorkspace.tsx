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
import { StaffArrivals } from "./StaffArrivals";
import { WeeklyTimetable } from "./WeeklyTimetable";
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
  const staffEdit = ready.effectiveCapabilities.includes("staff.profiles.edit");
  const staffView = staffEdit || ready.effectiveCapabilities.includes("staff.list.view");
  return <Schedule key={ready.branch.schoolId} scope={{ schoolId: ready.branch.schoolId as Id<"schools"> }} cover={cover}
    staffView={staffView} staffEdit={staffEdit} />;
}

const teacherPageSize = 50;

function Schedule({ scope, cover, staffView, staffEdit }: { scope: ScheduleScope; cover: boolean; staffView: boolean; staffEdit: boolean }) {
  const base = useQuery(timetable.getTimetableOptions, scope);
  const roster = usePaginatedQuery(timetable.listTimetableTeachers, scope, { initialNumItems: teacherPageSize });
  const params = useSearchParams();
  const teacherId = params.get("teacher");
  const needsSelectedTeacher = teacherId && !roster.results.some(row => row.id === teacherId);
  const selected = useQuery(timetable.getTimetableTeacher, needsSelectedTeacher ? { ...scope, teacherId } : "skip");
  const router = useRouter();
  const mode = cover ? "cover" : params.get("mode") === "weekly" ? "weekly" : params.get("mode") === "arrivals" ? "arrivals" : "dated";
  const title = mode === "cover" ? "Cover desk" : mode === "arrivals" ? "Staff arrivals" : mode === "weekly" ? "Weekly timetable" : "Timetable & cover";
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
  const period = cover ? formatDay(coverDay) : mode === "arrivals" || location.view === "day" ? formatDay(location.day) : `${formatDay(days[0], true)} to ${formatDay(days.at(-1) ?? location.day, true)}`;
  const datedHref = timetableHref(location);
  const views = [
    { mode: "dated", href: datedHref, label: "Dated timetable" },
    { mode: "cover", href: timetableHref(location, { day: coverDay }), label: "Cover desk" },
    ...(staffView ? [{ mode: "arrivals", href: `${datedHref}&mode=arrivals`, label: "Staff arrivals" }] : []),
    { mode: "weekly", href: `${datedHref}&mode=weekly`, label: "Weekly template" },
  ];
  const zone = new Intl.DateTimeFormat("en-GB", { timeZone: options.timezone, timeZoneName: "short" }).formatToParts(new Date()).find(part => part.type === "timeZoneName")?.value ?? options.timezone;
  const heading = <>
    <PageHeader tone="first-bell" eyebrow={eyebrow} title={title} description={mode === "weekly" ? `Recurring class schedules · ${zone}` : `${period} · ${zone}`} />
    <nav aria-label="Timetable workspace" className="flex flex-wrap gap-2">
      {views.map(view => <Link key={view.mode} href={view.href} aria-current={mode === view.mode ? "page" : undefined}
        className={`${workspaceControlClass} ${mode === view.mode ? "border-ui-accent-fg bg-ui-surface-subtle" : ""}`}>{view.label}</Link>)}
    </nav>
    {options.limits.classes && <p role="status" className="text-sm text-ui-fg-muted">Some classes aren’t listed.</p>}
  </>;
  if (mode === "arrivals") return <>{heading}{staffView ? <StaffArrivals key={location.day} scope={scope} day={location.day} canEdit={staffEdit}
    onDay={day => router.replace(`${timetableHref({ ...location, day })}&mode=arrivals`, { scroll: false })} />
    : <p>Your account does not have permission to view staff arrivals.</p>}</>;
  if (mode === "weekly") return <>{heading}<WeeklyTimetable scope={scope} options={options} initialClass={location.classId} day={location.day} /></>;
  return cover ? <CoverDesk key={coverDay} scope={scope} day={coverDay} options={options} heading={heading} slotId={params.get("slot")}
    selectSlot={slotId => router.replace(timetableHref(location, { day: coverDay, slotId }), { scroll: false })}
    selectDay={day => router.replace(timetableHref(location, { day }), { scroll: false })} />
    : <Calendar heading={heading} scope={scope} options={options} location={location} onLocation={next => router.replace(timetableHref(next), { scroll: false })} />;
}
