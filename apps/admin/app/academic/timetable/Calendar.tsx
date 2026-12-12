"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePaginatedQuery, useQueries } from "convex/react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { StatusBadge, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { LessonReview } from "./LessonReview";
import { LoadMoreTeachers } from "./TeacherPicker";
import "./timetable.css";
import { formatDay, formatMinute, isScheduleDay, matchesSchedule, shiftDay, slotTime, slotTitle, timetable, timetableHref, todayInSchool, weekDays, type Lesson, type ScheduleLocation, type ScheduleScope, type SlotPage, type TimetableOptions } from "./schedule";

const slotPageSize = 48;
const modes = [["week", "Week"], ["day", "Day"], ["teacher", "By teacher"]] as const;

export function Calendar({ scope, options, location, onLocation, heading }: { scope: ScheduleScope; options: TimetableOptions; location: ScheduleLocation; onLocation: (next: ScheduleLocation) => void; heading: ReactNode }) {
  const { day, view } = location;
  const [editor, setEditor] = useState<{ slot?: Lesson; day: string }>();
  const [expanded, setExpanded] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!editor && returnFocus.current) { returnFocus.current = false; addButton.current?.focus(); }
  }, [editor]);
  const days = useMemo(() => weekDays(day), [day]);
  const weekRequest = useMemo(() => view === "day" ? {} : Object.fromEntries(days.map(key => [key, {
    query: timetable.listDaySlots,
    args: { ...scope, day: key, paginationOpts: { cursor: null, numItems: slotPageSize } },
  }])), [days, scope, view]);
  const week: Record<string, SlotPage | Error | undefined> = useQueries(weekRequest);
  const daily = usePaginatedQuery(timetable.listDaySlots, view === "day" ? { ...scope, day } : "skip", { initialNumItems: slotPageSize });
  const visible = (rows: Lesson[]) => rows.filter(row => matchesSchedule(row, location));
  const weekFailed = view !== "day" && days.some(key => week[key] instanceof Error);
  const currentPage = week[day];
  const current = view === "day" ? daily.results : currentPage && !(currentPage instanceof Error) ? currentPage.page : [];
  const coverCount = visible(current).filter(row => row.needsCover).length;
  const completeDay = view === "day" ? daily.status === "Exhausted" : currentPage && !(currentPage instanceof Error) && currentPage.isDone;
  const readyWeek = view !== "day" && !weekFailed && days.every(key => week[key] !== undefined);
  const pages = days.map(key => { const entry = week[key]; return entry && !(entry instanceof Error) ? entry : undefined; });

  function lesson(row: Lesson) {
    const content = <><strong className="block">{row.subjectLabel ?? "Subject unavailable"}</strong>
      <span className="block text-ui-fg-muted">{row.teacherLabel ?? "Teacher unavailable"}{!location.classId || view === "teacher" ? ` · ${row.classLabel ?? "Class unavailable"}` : ""}</span>
      {row.needsCover ? <StatusBadge label="Needs cover" tone="warning" /> : row.coverTeacherId ? <StatusBadge label={row.coverTeacherLabel ? `Cover: ${row.coverTeacherLabel}` : "Cover assigned"} tone="success" /> : null}
    </>;
    const classes = `block min-h-11 w-full rounded-sm px-2 py-1.5 text-left text-xs leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${row.needsCover ? "border-t-2 border-dashed border-status-warning-fg bg-status-warning-bg" : "hover:bg-ui-surface-subtle"}`;
    return row.needsCover || row.coverTeacherId
      ? <Link key={row._id} href={timetableHref(location, { day: row.day, slotId: row._id })} className={classes} aria-label={`Review cover for ${slotTitle(row)}, ${slotTime(row)}`}>{content}</Link>
      : <button key={row._id} type="button" className={classes} onClick={() => setEditor({ slot: row, day: row.day })}>{content}</button>;
  }

  if (editor) return <LessonReview scope={scope} options={options} location={location} day={editor.day} slot={editor.slot} onClose={() => { returnFocus.current = true; setEditor(undefined); }} />;
  return <div className="contents" data-timetable-expanded={expanded && view !== "day" ? "" : undefined}>
    {heading}
    {coverCount > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-r-lg border-l-2 border-dashed border-status-warning-fg bg-status-warning-bg px-3 py-2">
      <div><p className="text-sm font-extrabold">Lessons need cover</p><p className="text-xs text-ui-fg-muted">Check the uncovered lessons for {formatDay(day, true)}.</p></div>
      <Link href={timetableHref(location, { day })} className={workspacePrimaryClass}>{completeDay ? `Review ${coverCount} uncovered ${coverCount === 1 ? "slot" : "slots"}` : "Review uncovered slots"}</Link>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-ui-border py-1.5">
      <nav aria-label="Timetable view" className="flex items-center">
        {modes.map(([value, label]) => <button key={value} type="button" aria-pressed={view === value}
          className={`min-h-11 border-b-2 px-2.5 text-xs font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${view === value ? "border-ui-accent-fg" : "border-transparent text-ui-fg-muted"}`}
          onClick={() => onLocation({ ...location, view: value })}>{label}</button>)}
      </nav>
      <div className="flex flex-wrap gap-2">
        <button ref={addButton} type="button" className={workspaceControlClass} onClick={() => setEditor({ day })} disabled={!options.classes.length || !options.teachers.length}><Plus aria-hidden="true" size={14} /> Add lesson</button>
        <Link href={timetableHref(location, { day })} className={workspaceControlClass}>Cover desk</Link>
        {view !== "day" && <button type="button" aria-pressed={expanded} className={`${workspaceControlClass} hidden lg:inline-flex`} onClick={() => setExpanded(!expanded)}>{expanded ? "Restore sidebar" : "Expand calendar"}</button>}
      </div>
    </div>
    <div className="flex flex-wrap items-end gap-2 text-xs font-bold">
      <button type="button" aria-label={view === "day" ? "Previous day" : "Previous week"} className={`${workspaceControlClass} min-w-11`} onClick={() => onLocation({ ...location, day: shiftDay(day, view === "day" ? -1 : -7) })}><ChevronLeft aria-hidden="true" size={16} /></button>
      <label className="min-w-32 grow sm:grow-0">School date<input type="date" className={`${workspaceInputClass} mt-1`} value={day} onChange={event => { if (isScheduleDay(event.target.value)) onLocation({ ...location, day: event.target.value }); }} /></label>
      <button type="button" aria-label={view === "day" ? "Next day" : "Next week"} className={`${workspaceControlClass} min-w-11`} onClick={() => onLocation({ ...location, day: shiftDay(day, view === "day" ? 1 : 7) })}><ChevronRight aria-hidden="true" size={16} /></button>
      <button type="button" className={workspaceControlClass} onClick={() => onLocation({ ...location, day: todayInSchool(options.timezone) })}>Today</button>
      {view === "teacher" ? <label className="min-w-36 grow sm:grow-0">Teacher
        <select className={`${workspaceInputClass} mt-1`} value={location.teacherId ?? ""} onChange={event => onLocation({ ...location, teacherId: options.teachers.find(row => row.id === event.target.value)?.id })}>
          <option value="">All teachers</option>{options.teachers.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select>
      </label> : <label className="min-w-36 grow sm:grow-0">Class
        <select className={`${workspaceInputClass} mt-1`} value={location.classId ?? ""} onChange={event => onLocation({ ...location, classId: options.classes.find(row => row.id === event.target.value)?.id })}>
          <option value="">All classes</option>{options.classes.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select>
      </label>}
      {(view === "teacher" || !options.teachers.length) && <LoadMoreTeachers paging={options.teacherPaging} />}
    </div>
    {view !== "day" && <div className="flex overflow-x-auto border-y border-ui-border lg:hidden" aria-label="Days this week">
      {days.map(date => <button key={date} type="button" aria-pressed={date === day} className={`min-h-11 min-w-11 flex-1 border-b-2 px-1 text-[11px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${date === day ? "border-ui-accent-fg" : "border-transparent text-ui-fg-muted"}`}
        onClick={() => onLocation({ ...location, day: date })}>{formatDay(date, true)}</button>)}
    </div>}
    {view === "day" ? <>
      {daily.status === "LoadingFirstPage" ? <p role="status">Loading lessons…</p> : <DayAgenda slots={visible(daily.results)} complete={daily.status === "Exhausted"} render={lesson} />}
      {(daily.status === "CanLoadMore" || daily.status === "LoadingMore") && <div><button type="button" className={workspaceControlClass} disabled={daily.status === "LoadingMore"} onClick={() => daily.loadMore(slotPageSize)}>{daily.status === "LoadingMore" ? "Loading lessons…" : "Load more lessons"}</button></div>}
    </> : weekFailed ? <p role="alert">Some days couldn’t load. Open Day view to try again.</p> : !readyWeek ? <p role="status">Loading this week…</p> : <>
      <div className="lg:hidden"><DayAgenda slots={visible(current)} complete={Boolean(completeDay)} render={lesson} /></div>
      <div className="hidden min-w-0 overflow-x-auto rounded-lg border border-ui-border lg:block" role="region" aria-label="Dated timetable grid" tabIndex={0}>
        <WeekGrid days={days} selectedDay={day} pages={pages} filter={visible} render={lesson} openDay={date => onLocation({ ...location, day: date, view: "day" })} />
      </div>
      {!completeDay && <div className="lg:hidden"><button type="button" className={workspaceControlClass} onClick={() => onLocation({ ...location, view: "day" })}>See all lessons on this day</button></div>}
      {pages.some(page => !page?.isDone) && <p className="text-sm text-ui-fg-muted">Some lessons aren’t shown in Week view. Open a day to load more.</p>}
    </>}
  </div>;
}

function DayAgenda({ slots, complete, render }: { slots: Lesson[]; complete: boolean; render: (row: Lesson) => React.ReactNode }) {
  return slots.length ? <ul className="divide-y divide-ui-border border-y border-ui-border">
    {slots.map(row => <li key={row._id} className="grid grid-cols-[68px_minmax(0,1fr)] items-start py-1.5">
      <span className="pt-1.5 font-mono text-xs font-bold text-ui-fg-muted">{formatMinute(row.startMinute)}<br />{formatMinute(row.endMinute)}</span>{render(row)}
    </li>)}
  </ul> : <p className="text-sm text-ui-fg-muted">{complete ? "No lessons on this day for the current filters." : "No matching lessons loaded yet."}</p>;
}

function WeekGrid({ days, selectedDay, pages, filter, render, openDay }: {
  days: string[]; selectedDay: string; pages: (SlotPage | undefined)[]; filter: (rows: Lesson[]) => Lesson[];
  render: (row: Lesson) => ReactNode; openDay: (day: string) => void;
}) {
  const rows = pages.map(page => filter(page?.page ?? []));
  const starts = [...new Set(rows.flatMap(row => row.map(slot => slot.startMinute)))].sort((a, b) => a - b);
  return <table className="w-full border-collapse text-left text-xs">
    <thead className="bg-ui-surface-subtle"><tr><th scope="col" className="p-2">Day</th>
      {starts.length ? starts.map(time => <th key={time} scope="col" className="min-w-28 border-l border-ui-border p-2 font-mono">{formatMinute(time)}</th>) : <th scope="col" className="border-l border-ui-border p-2">Lessons</th>}
    </tr></thead>
    <tbody>{days.map((day, i) => <tr key={day} className="border-t border-ui-border align-top">
      <th scope="row" className={`bg-ui-surface-subtle ${day === selectedDay ? "border-l-2 border-ui-accent-fg" : ""}`}><button type="button" className="min-h-11 min-w-[72px] p-1.5 text-left font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg" onClick={() => openDay(day)}>{formatDay(day, true)}{!pages[i]?.isDone && <small className="block text-ui-fg-muted">See more</small>}</button></th>
      {rows[i].length ? starts.map(time => <td key={time} className="border-l border-ui-border bg-ui-surface align-top">{rows[i].filter(row => row.startMinute === time).map(render)}</td>)
        : <td colSpan={Math.max(starts.length, 1)} className="border-l border-ui-border bg-ui-surface p-2 text-ui-fg-muted">{pages[i]?.isDone ? "No lessons" : "No matching lessons loaded"}</td>}
    </tr>)}</tbody>
  </table>;
}
