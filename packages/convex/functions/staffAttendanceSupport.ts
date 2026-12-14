import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { checkedInteger, requireAdmissionsOpsModule, type ReadCtx } from "./admissionsOpsSupport";
import { DEFAULT_SCHOOL_TIMEZONE } from "./academic/emailSender";
import type { PermissionCapability } from "./academic/rbac";

export const maxSchoolUsers = 5_000;
export const defaultArrivalRules = { expectedArrivalMinute: 480, lateGraceMinutes: 0 };
export const requireMondayOps = (ctx: ReadCtx, schoolId: Id<"schools">, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, { schoolId }, ["mondayOps"], ...capabilities);

export function isActiveStaff(user: Doc<"users">) {
  return !user.isArchived && user.employmentStatus !== "departed" &&
    (user.role === "teacher" || user.role === "staff" || user.role === "admin");
}

export async function activeStaffMembership(ctx: ReadCtx, user: Doc<"users">) {
  const links = await ctx.db.query("branchMemberships").withIndex("by_legacy_user", (q) => q.eq("legacyUserId", user._id)).take(2);
  const membership = links[0];
  if (links.length !== 1 || membership.schoolId !== user.schoolId || membership.status !== "active" ||
    (user.personId && user.personId !== membership.personId)) return null;
  const [person, personLinks] = await Promise.all([
    ctx.db.get(membership.personId),
    ctx.db.query("branchMemberships").withIndex("by_person_and_school", (q) =>
      q.eq("personId", membership.personId).eq("schoolId", user.schoolId)).take(2),
  ]);
  return personLinks.length === 1 && person?.status === "active" && person.identityReconciliationState !== "reconciliation_required"
    ? membership : null;
}

export async function arrivalContext(ctx: ReadCtx, schoolId: Id<"schools">) {
  const [school, rules] = await Promise.all([
    ctx.db.get(schoolId),
    ctx.db.query("staffArrivalRules").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).unique(),
  ]);
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: school?.timezone || DEFAULT_SCHOOL_TIMEZONE });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    formatter = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: DEFAULT_SCHOOL_TIMEZONE });
  }
  return { rules, formatter };
}

export function schoolDateTime(formatter: Intl.DateTimeFormat, at: number) {
  const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: 60 * Number(parts.hour) + Number(parts.minute) };
}

export function clockStatus({ rules, formatter }: Awaited<ReturnType<typeof arrivalContext>>, clockInAt: number | undefined) {
  if (clockInAt === undefined) return "no_clock_in";
  const { expectedArrivalMinute, lateGraceMinutes } = rules ?? defaultArrivalRules;
  return schoolDateTime(formatter, clockInAt).minute <= expectedArrivalMinute + lateGraceMinutes ? "present" : "late";
}

export function getStaffDay(ctx: ReadCtx, schoolId: Id<"schools">, day: string, userId: Id<"users">) {
  return ctx.db.query("staffAttendanceDaily").withIndex("by_school_and_day_and_staff_user_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("staffUserId", userId)).unique();
}

export async function saveStaffDay(ctx: MutationCtx, current: Doc<"staffAttendanceDaily"> | null,
  scope: Pick<Doc<"staffAttendanceDaily">, "schoolId" | "day" | "staffUserId">,
  fields: Omit<Doc<"staffAttendanceDaily">, "_id" | "_creationTime" | keyof typeof scope | "version">) {
  const next = { ...fields, version: (current?.version ?? 0) + 1 };
  if (!current) return ctx.db.insert("staffAttendanceDaily", { ...scope, ...next });
  await ctx.db.patch(current._id, next);
  return current._id;
}

export function reasonNote(note: string | undefined) {
  const trimmed = note?.trim();
  if (trimmed && trimmed.length > 500) throw new ConvexError("Use 500 characters or fewer for the note.");
  return trimmed || undefined;
}

export function checkMinute(value: number, label: string, max = 1439) {
  if (checkedInteger(value, label) > max) throw new ConvexError(`${label} must be within the school day.`);
}

export function getTeacherAbsence(ctx: ReadCtx, schoolId: Id<"schools">, day: string, teacherId: Id<"users">) {
  return ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId)).unique();
}

export function overlaps(slot: Pick<Doc<"classTimetableSlots">, "startMinute" | "endMinute">,
  window: { startMinute?: number; endMinute?: number }) {
  return slot.startMinute < (window.endMinute ?? 1440) && slot.endMinute > (window.startMinute ?? 0);
}

export function isFullDayAbsence(row: Doc<"teacherAbsenceDays"> | null | undefined) {
  return row?.absent === true && row.startMinute === undefined && row.endMinute === undefined;
}
