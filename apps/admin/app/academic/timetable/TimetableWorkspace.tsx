"use client";

import { Suspense, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { ADMIN_COVER_DESK_PATH, ADMIN_TIMETABLE_PATH, getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import type { Id } from "@school/convex/_generated/dataModel";
import { Calendar } from "./Calendar";
import { CoverDesk } from "./CoverDesk";
import { StaffArrivals } from "./StaffArrivals";
import { WeeklyTimetable } from "./WeeklyTimetable";
import { formatDay, isScheduleDay, scheduleLocation, timetable, timetableHref, todayInSchool, weekDays, type ScheduleScope } from "./schedule";

export function TimetableWorkspace({ cover = false }: { cover?: boolean }) {
  return <main className={workspaceContentClass}>
    <Suspense fallback={<p role="status">Loading timetable…</p>}><RouteContent cover={cover} /></Suspense>
  </main>;
}

function RouteContent({ cover }: { cover: boolean }) {
  const { workspaceAccess } = useAuth();
  const params = useSearchParams();
  const ready = workspaceAccess?.state === "ready" ? workspaceAccess : null;
  const decision = getAdminWorkspaceAccess(ADMIN_COVER_DESK_PATH, workspaceAccess);
  const readySchoolId = ready?.branch.schoolId as Id<"schools"> | undefined;
  const scope = useMemo(
    () => (readySchoolId ? { schoolId: readySchoolId } : null),
    [readySchoolId],
  );
  if (decision.state === "loading") return <p role="status">Checking timetable access…</p>;
  if (!ready || !scope || decision.state !== "allowed") return <PageHeader title="Timetable unavailable" description="Your account does not have access to the timetable for this school." />;
  if (isDifferentClassBranch(params, ready.branch.schoolId)) return <UnavailableClassSelection href={cover ? ADMIN_COVER_DESK_PATH : ADMIN_TIMETABLE_PATH} />;
  const staffEdit = ready.effectiveCapabilities.includes("staff.profiles.edit");
  const staffView = staffEdit || ready.effectiveCapabilities.includes("staff.list.view");
  return <Schedule key={ready.branch.schoolId} scope={scope} cover={cover}
    staffView={staffView} staffEdit={staffEdit} />;
}

const teacherPageSize = 50;

function Schedule({ scope, cover, staffView, staffEdit }: { scope: ScheduleScope; cover: boolean; staffView: boolean; staffEdit: boolean }) {
  const base = useQuery(timetable.getTimetableOptions, scope);
  const roster = usePaginatedQuery(timetable.listTimetableTeachers, scope, { initialNumItems: teacherPageSize });
  const params = useSearchParams();
  const classId = params.get("classId");
  const sessionId = params.get("sessionId");
  const termId = params.get("termId");
  const requestedPeriod = sessionId !== null || termId !== null;
  const explicitClass = base?.classes.find(row => row.id === classId);
  const academicPeriod = useQuery(timetable.getTimetableClassPeriod,
    requestedPeriod ? (explicitClass && sessionId && termId ? { ...scope, selection: { sessionId, termId } } : "skip")
      : (!cover && params.get("mode") !== "arrivals" ? scope : "skip"));
  const teacherId = params.get("teacher");
  const needsSelectedTeacher = teacherId && !roster.results.some(row => row.id === teacherId);
  const selected = useQuery(timetable.getTimetableTeacher, needsSelectedTeacher ? { ...scope, teacherId } : "skip");
  const router = useRouter();
  const mode = cover ? "cover" : params.get("mode") === "weekly" ? "weekly" : params.get("mode") === "arrivals" ? "arrivals" : "dated";
  const title = mode === "cover" ? "Cover desk" : mode === "arrivals" ? "Staff arrivals" : mode === "weekly" ? "Weekly timetable" : "Timetable & cover";
  const eyebrow = <><span>Academics</span><span aria-hidden="true">›</span><span>Timetable</span></>;
  const teachers = useMemo(() => {
    const merged = selected && !roster.results.some(row => row.id === selected.id)
      ? [...roster.results, selected]
      : [...roster.results];
    merged.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }) || a.id.localeCompare(b.id));
    return merged;
  }, [roster.results, selected]);
  const loadMoreTeachers = roster.loadMore;
  const teacherPaging = useMemo(
    () => (roster.status === "Exhausted" ? undefined : {
      loading: roster.status === "LoadingMore",
      loadMore: () => loadMoreTeachers(teacherPageSize),
    }),
    [loadMoreTeachers, roster.status],
  );
  const options = useMemo(
    () => (base ? { ...base, teachers, teacherPaging } : null),
    [base, teachers, teacherPaging],
  );
  const timezone = options?.timezone;
  const zone = useMemo(() => {
    if (!timezone) return "";
    return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, timeZoneName: "short" })
      .formatToParts(new Date())
      .find(part => part.type === "timeZoneName")?.value ?? timezone;
  }, [timezone]);
  if ((classId !== null && base && !explicitClass) || (requestedPeriod && (!classId || !sessionId || !termId || academicPeriod === null))) {
    return <><PageHeader tone="first-bell" eyebrow={eyebrow} title={title} /><UnavailableClassSelection href={cover ? ADMIN_COVER_DESK_PATH : ADMIN_TIMETABLE_PATH} /></>;
  }
  if (!options || (requestedPeriod && academicPeriod === undefined) || roster.status === "LoadingFirstPage" || (needsSelectedTeacher && selected === undefined)) {
    return <><PageHeader tone="first-bell" eyebrow={eyebrow} title={title} /><p role="status">Loading timetable…</p></>;
  }
  const location = scheduleLocation(params, options);
  const start = academicPeriod && todayInSchool(options.timezone, new Date(academicPeriod.startDate));
  const end = academicPeriod && todayInSchool(options.timezone, new Date(academicPeriod.endDate));
  if (requestedPeriod && start && end && !isScheduleDay(params.get("day")) && (location.day < start || location.day > end)) {
    location.day = start;
  }
  if (academicPeriod && location.classId && (requestedPeriod || location.view !== "teacher")) location.period = { schoolId: scope.schoolId, sessionId: academicPeriod.sessionId, termId: academicPeriod.termId };
  const selectedClass = options.classes.find(row => row.id === location.classId);
  const showClassContext = academicPeriod && selectedClass && (mode === "weekly" ||
    (mode === "dated" && (location.view !== "teacher" || requestedPeriod) && start && end && location.day >= start && location.day <= end));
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
  const scopedHeader = showClassContext && academicPeriod && selectedClass;
  const dateLabel = mode === "weekly" ? `Recurring class schedules · ${zone}` : `${period} · ${zone}`;
  const heading = <>
    {scopedHeader ? <ClassWorkspaceContext
      selection={{ schoolId: scope.schoolId, classId: selectedClass.id, sessionId: academicPeriod.sessionId, termId: academicPeriod.termId }}
      className={selectedClass.label} sessionName={academicPeriod.sessionName} termName={academicPeriod.termName} eyebrow="Academics / Timetable & cover" />
      : <PageHeader tone="first-bell" eyebrow={eyebrow} title={title} description={dateLabel} />}
    {scopedHeader && <p className="text-sm text-ui-fg-muted">{dateLabel}</p>}
    <nav aria-label="Timetable workspace" className="flex flex-wrap gap-2">
      {views.map(view => <Link key={view.mode} href={view.href} aria-current={mode === view.mode ? "page" : undefined}
        className={`${workspaceControlClass} ${mode === view.mode ? "border-ui-accent-fg bg-ui-surface-subtle" : ""}`}>{view.label}</Link>)}
    </nav>
    {options.limits.classes && <p role="status" className="text-sm text-ui-fg-muted">Some classes aren’t listed.</p>}
  </>;
  if (mode === "arrivals") return <>{heading}{staffView ? <StaffArrivals key={location.day} scope={scope} day={location.day} canEdit={staffEdit}
    onDay={day => router.replace(`${timetableHref({ ...location, day })}&mode=arrivals`, { scroll: false })} />
    : <p>Your account does not have permission to view staff arrivals.</p>}</>;
  if (mode === "weekly") return <>{heading}<WeeklyTimetable key={location.classId} scope={scope} options={options}
    selected={location.classId ?? options.classes[0]?.id} day={location.day}
    onSelect={classId => router.replace(`${timetableHref({ ...location, classId })}&mode=weekly`, { scroll: false })} /></>;
  return cover ? <CoverDesk key={coverDay} scope={scope} day={coverDay} options={options} heading={heading} slotId={params.get("slot")}
    selectSlot={slotId => router.replace(timetableHref(location, { day: coverDay, slotId }), { scroll: false })}
    selectDay={day => router.replace(timetableHref(location, { day }), { scroll: false })} />
    : <Calendar heading={heading} scope={scope} options={options} location={location} onLocation={next => router.replace(timetableHref(next), { scroll: false })} />;
}
