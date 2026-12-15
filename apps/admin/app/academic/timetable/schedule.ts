import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { ADMIN_COVER_DESK_PATH, ADMIN_TIMETABLE_PATH } from "@school/shared";

export const timetable = api.functions.classTimetable;
export type TeacherPaging = { loading: boolean; loadMore: () => void };
export type TimetableOptions = FunctionReturnType<typeof timetable.getTimetableOptions> & {
  teachers: FunctionReturnType<typeof timetable.listTimetableTeachers>["page"];
  teacherPaging?: TeacherPaging;
};
export type SlotPage = FunctionReturnType<typeof timetable.listDaySlots>;
export type Lesson = SlotPage["page"][number];
export type Absence = FunctionReturnType<typeof timetable.listDayAbsences>["page"][number];
export type ScheduleScope = { schoolId: Id<"schools"> };
export type ScheduleLocation = {
  day: string;
  view: "week" | "day" | "teacher";
  classId?: Id<"classes">;
  teacherId?: Id<"users">;
  period?: { schoolId: Id<"schools">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms"> };
};

const dateOptions = { timeZone: "UTC" } as const;
const shortDay = new Intl.DateTimeFormat("en-GB", { ...dateOptions, day: "numeric", month: "short", weekday: "short" });
const longDay = new Intl.DateTimeFormat("en-GB", { ...dateOptions, day: "numeric", month: "long", weekday: "long", year: "numeric" });

function atMidnight(day: string) { return new Date(`${day}T00:00:00Z`); }
export function isScheduleDay(day: string | null): day is string {
  if (!day || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = atMidnight(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
export function todayInSchool(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return parts.filter(part => part.type === "year" || part.type === "month" || part.type === "day").map(part => part.value).join("-");
}
export function shiftDay(day: string, count: number) {
  const date = atMidnight(day);
  date.setUTCDate(date.getUTCDate() + count);
  const shifted = date.toISOString().slice(0, 10);
  return isScheduleDay(shifted) ? shifted : count < 0 ? "0001-01-01" : "9999-12-31";
}
export function weekDays(day: string) {
  const start = -atMidnight(day).getUTCDay();
  return [...new Set(Array.from({ length: 7 }, (_, index) => shiftDay(day, start + index)))];
}
export function formatDay(day: string, short = false) { return (short ? shortDay : longDay).format(atMidnight(day)); }
export function formatMinute(minute: number) { return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`; }
export function minuteFromInput(value: string) {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return minutes < 60 && (hours < 24 || hours === 24 && minutes === 0) ? hours * 60 + minutes : null;
}

export function scheduleLocation(params: Pick<URLSearchParams, "get">, options: TimetableOptions): ScheduleLocation {
  const day = params.get("day");
  const view = params.get("view");
  const classParam = params.get("classId") ?? params.get("class");
  const classId = classParam === "all" ? undefined : options.classes.find(row => row.id === classParam)?.id ?? options.classes[0]?.id;
  const teacherId = options.teachers.find(row => row.id === params.get("teacher"))?.id;
  return { day: isScheduleDay(day) ? day : todayInSchool(options.timezone), view: view === "day" || view === "teacher" ? view : "week", classId, teacherId };
}

export function timetableHref(location: ScheduleLocation, cover?: { day: string; slotId?: string }) {
  const path = cover ? ADMIN_COVER_DESK_PATH : ADMIN_TIMETABLE_PATH;
  const params = new URLSearchParams({ day: location.day, view: location.view, class: location.classId ?? "all" });
  if (location.period && location.classId) {
    params.delete("class");
    params.set("classId", location.classId);
    for (const [key, value] of Object.entries(location.period)) params.set(key, value);
  }
  if (location.teacherId) params.set("teacher", location.teacherId);
  if (cover) {
    params.set("coverDay", cover.day);
    if (cover.slotId) params.set("slot", cover.slotId);
  }
  return `${path}?${params}`;
}

export function slotTitle(row: Lesson) { return `${row.classLabel ?? "Class unavailable"} · ${row.subjectLabel ?? "Subject unavailable"}`; }
export function slotTime(row: Lesson) { return `${formatMinute(row.startMinute)}–${formatMinute(row.endMinute)}`; }
export function matchesSchedule(row: Lesson, location: ScheduleLocation) {
  if (row.cancelled) return false;
  const classScoped = location.view !== "teacher" || Boolean(location.period);
  if (classScoped && location.classId && row.classId !== location.classId) return false;
  return location.view !== "teacher" || !location.teacherId || row.teacherId === location.teacherId || row.coverTeacherId === location.teacherId;
}
