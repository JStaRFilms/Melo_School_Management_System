import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { WORKSPACE_ROUTE_REGISTRY } from "../../shared/src/workspace-route-registry";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { absenceReasonCategory, confirmedAttendanceStatus, staffAttendanceStatus } from "../schema/v2StaffAttendance";
import { checkSchoolDay, checkedInteger, finishOperation, startOperation } from "./admissionsOpsSupport";
import { resolveActiveMembership } from "./academic/auth";
import { requireSchoolModule } from "./foundation/moduleAccess";
import {
  activeStaffMembership, arrivalContext, checkMinute, clockStatus, defaultArrivalRules, getStaffDay, getTeacherAbsence,
  isActiveStaff, isFullDayAbsence, maxSchoolUsers, reasonNote, requireMondayOps, saveStaffDay, schoolDateTime,
} from "./staffAttendanceSupport";

const scope = { schoolId: v.id("schools") };
const key = { idempotencyKey: v.string() };
const staffProfilePath = WORKSPACE_ROUTE_REGISTRY.find((route) => route.id === "staff-profile")?.path;

export const getStaffArrivalRules = query({
  args: scope,
  handler: async (ctx, { schoolId }) => {
    await requireMondayOps(ctx, schoolId, "staff.list.view", "staff.profiles.edit");
    const { rules, formatter } = await arrivalContext(ctx, schoolId);
    return {
      expectedArrivalMinute: rules?.expectedArrivalMinute ?? defaultArrivalRules.expectedArrivalMinute,
      lateGraceMinutes: rules?.lateGraceMinutes ?? defaultArrivalRules.lateGraceMinutes,
      absentCutoffMinute: rules?.absentCutoffMinute,
      version: rules?.version ?? 0,
      timezone: formatter.resolvedOptions().timeZone,
    };
  },
});

export const updateStaffArrivalRules = mutation({
  args: { ...scope, ...key, expectedVersion: v.number(), expectedArrivalMinute: v.number(), lateGraceMinutes: v.number(), absentCutoffMinute: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { schoolId, expectedArrivalMinute, lateGraceMinutes, absentCutoffMinute, expectedVersion } = args;
    const actor = await requireMondayOps(ctx, schoolId, "staff.profiles.edit");
    const action = "staff.arrival_rules.update";
    const op = await startOperation(ctx, actor, "staffArrivalRules", action, args);
    if (op.resultId) return { rulesId: op.resultId, replayed: true };
    checkMinute(expectedArrivalMinute, "Expected arrival");
    checkedInteger(lateGraceMinutes, "Grace period");
    checkMinute(expectedArrivalMinute + lateGraceMinutes, "End of grace period");
    if (absentCutoffMinute !== undefined) {
      checkMinute(absentCutoffMinute, "Missing clock-in cutoff");
      if (absentCutoffMinute <= expectedArrivalMinute + lateGraceMinutes) throw new ConvexError("Set the cutoff after the grace period.");
    }
    const { rules } = await arrivalContext(ctx, schoolId);
    if ((rules?.version ?? 0) !== expectedVersion) throw new ConvexError("Arrival rules changed. Review them before saving.");
    const fields = { expectedArrivalMinute, lateGraceMinutes, absentCutoffMinute, version: expectedVersion + 1,
      updatedByPersonId: actor.personId, updatedAt: Date.now() };
    const rulesId = rules?._id ?? await ctx.db.insert("staffArrivalRules", { schoolId, ...fields });
    if (rules) await ctx.db.patch(rulesId, fields);
    await finishOperation(ctx, actor, op, "staffArrivalRules", rulesId, "operations", action, "Updated staff arrival rules.");
    return { rulesId, replayed: false };
  },
});

async function recordClock(ctx: MutationCtx, args: { schoolId: Id<"schools">; idempotencyKey: string }, direction: "in" | "out") {
  const { schoolId } = args;
  const { personId, membershipId, userId, isPlatformAdmin } = await resolveActiveMembership(ctx, schoolId);
  const user = userId ? await ctx.db.get(userId) : null;
  if (!personId || !membershipId || !user || isPlatformAdmin || !isActiveStaff(user) ||
      (await activeStaffMembership(ctx, user))?._id !== membershipId) {
    throw new ConvexError("An active staff membership is required.");
  }
  const actor = { schoolId, personId, membershipId };
  await requireSchoolModule(ctx, schoolId, "mondayOps");
  const action = `staff.clock_${direction}`;
  const intent = { ...args, staffUserId: user._id, staffMembershipId: membershipId };
  const op = await startOperation(ctx, actor, "staffAttendanceDaily", action, intent);
  if (op.resultId) return { attendanceId: op.resultId, replayed: true };
  const at = Date.now();
  const arrival = await arrivalContext(ctx, schoolId);
  const { day } = schoolDateTime(arrival.formatter, at);
  const current = await getStaffDay(ctx, schoolId, day, user._id);
  if (direction === "in" && current?.clockInAt !== undefined) throw new ConvexError("You already clocked in for this school day.");
  if (direction === "out" && (current?.clockInAt === undefined || current.clockOutAt !== undefined || at < current.clockInAt))
    throw new ConvexError("You need an open clock-in for this school day.");
  const absence = user.role === "teacher" ? await getTeacherAbsence(ctx, schoolId, day, user._id) : null;
  const fullDay = isFullDayAbsence(absence);
  const override = current?.source === "admin_override";
  const clockInAt = direction === "in" ? at : current?.clockInAt;
  const status = override ? current.status : fullDay ? "absent" : current?.source === "clock_in" && direction === "out"
    ? current.status : clockStatus(arrival, clockInAt);
  const attendanceId = await saveStaffDay(ctx, current, { schoolId, day, staffUserId: user._id }, {
    staffMembershipId: membershipId, status, clockInAt, clockOutAt: direction === "out" ? at : undefined,
    reasonCategory: override ? current.reasonCategory : fullDay ? absence?.reasonCategory : undefined,
    reasonNote: override ? current.reasonNote : fullDay ? absence?.reasonNote : undefined,
    source: override ? "admin_override" : fullDay ? "absence" : "clock_in", updatedByPersonId: personId, updatedAt: at,
  });
  await finishOperation(ctx, actor, op, "staffAttendanceDaily", attendanceId, "operations", action,
    direction === "in" ? "Recorded a staff clock-in." : "Recorded a staff clock-out.");
  return { attendanceId, replayed: false };
}

export const recordStaffClockIn = mutation({ args: { ...scope, ...key }, handler: (ctx, args) => recordClock(ctx, args, "in") });
export const recordStaffClockOut = mutation({ args: { ...scope, ...key }, handler: (ctx, args) => recordClock(ctx, args, "out") });

export const annotateStaffAttendanceDay = mutation({
  args: { ...scope, ...key, day: v.string(), staffUserId: v.id("users"), status: confirmedAttendanceStatus,
    reasonCategory: absenceReasonCategory, reasonNote: v.optional(v.string()), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { schoolId, day, staffUserId, status, reasonCategory } = args;
    const actor = await requireMondayOps(ctx, schoolId, "staff.profiles.edit");
    const action = "staff.attendance.annotate";
    const op = await startOperation(ctx, actor, "staffAttendanceDaily", action, args);
    if (op.resultId) return { attendanceId: op.resultId, replayed: true };
    checkSchoolDay(day);
    const user = await ctx.db.get(staffUserId);
    if (!user || user.schoolId !== schoolId || !isActiveStaff(user)) throw new ConvexError("Choose an active staff member from this school.");
    const [current, membership] = await Promise.all([getStaffDay(ctx, schoolId, day, staffUserId), activeStaffMembership(ctx, user)]);
    if ((current?.version ?? 0) !== args.expectedVersion) throw new ConvexError("Attendance changed. Review it before saving.");
    const attendanceId = await saveStaffDay(ctx, current, { schoolId, day, staffUserId }, {
      status, reasonCategory, reasonNote: reasonNote(args.reasonNote), staffMembershipId: membership?._id ?? current?.staffMembershipId,
      source: "admin_override", updatedByPersonId: actor.personId, updatedAt: Date.now(),
    });
    await finishOperation(ctx, actor, op, "staffAttendanceDaily", attendanceId, "operations", action, "Updated a staff attendance day.");
    return { attendanceId, replayed: false };
  },
});

export const listStaffDailyArrivals = query({
  args: { ...scope, day: v.string(), statusFilter: v.optional(staffAttendanceStatus), search: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, day, statusFilter, search, paginationOpts }) => {
    const actor = await requireMondayOps(ctx, schoolId, "staff.list.view", "staff.profiles.edit");
    checkSchoolDay(day);
    checkedInteger(paginationOpts.numItems, "Page size", 1);
    if (paginationOpts.numItems > 50) throw new ConvexError("Request up to 50 staff per page.");
    const term = search?.trim().toLowerCase() ?? "";
    if (term.length > 100) throw new ConvexError("Use 100 characters or fewer to search.");
    const [users, attendance, absences, arrival] = await Promise.all([
      ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(maxSchoolUsers + 1),
      ctx.db.query("staffAttendanceDaily").withIndex("by_school_and_day", (q) => q.eq("schoolId", schoolId).eq("day", day)).take(maxSchoolUsers + 1),
      ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) => q.eq("schoolId", schoolId).eq("day", day)).take(maxSchoolUsers + 1),
      arrivalContext(ctx, schoolId),
    ]);
    // Do not infer missing clock-ins from a truncated attendance or absence scan.
    if (attendance.length > maxSchoolUsers || absences.length > maxSchoolUsers) throw new ConvexError("Too many attendance records to show this day reliably.");
    const byStaff = new Map(attendance.map((row) => [row.staffUserId, row]));
    const byTeacher = new Map(absences.map((row) => [row.teacherId, row]));
    const counts = { total: 0, present: 0, late: 0, absent: 0, noClockIn: 0, limitReached: users.length > maxSchoolUsers };
    const canSeeReasons = actor.effective.includes("staff.profiles.edit");
    const roster = users.slice(0, maxSchoolUsers);
    // Use the underlying roster position so a status edit does not invalidate a filter cursor.
    const cursorIndex = paginationOpts.cursor === null ? -1 : roster.findIndex((user) => user._id === paginationOpts.cursor);
    if (paginationOpts.cursor !== null && cursorIndex === -1) throw new ConvexError("The arrivals list changed. Start again from the first page.");
    const matches = roster.flatMap((user, index) => {
      if (!isActiveStaff(user) || !user.name.toLowerCase().includes(term)) return [];
      const row = byStaff.get(user._id);
      const absence = user.role === "teacher" ? byTeacher.get(user._id) : undefined;
      const fullDay = isFullDayAbsence(absence);
      const override = row?.source === "admin_override";
      const status: Doc<"staffAttendanceDaily">["status"] = override ? row.status : fullDay ? "absent"
        : row?.source === "clock_in" ? row.status : clockStatus(arrival, row?.clockInAt);
      counts.total++;
      counts[status === "no_clock_in" ? "noClockIn" : status]++;
      if (index <= cursorIndex || (statusFilter && statusFilter !== status)) return [];
      const reason = override ? row : absence?.absent ? absence : undefined;
      return [{ staffUserId: user._id, name: user.name, role: user.role, status,
        clockInAt: row?.clockInAt, clockOutAt: row?.clockOutAt, version: row?.version ?? 0,
        reasonCategory: canSeeReasons ? reason?.reasonCategory : undefined,
        reasonNote: canSeeReasons ? reason?.reasonNote : undefined,
        staffProfileHref: staffProfilePath ? `${staffProfilePath}?userId=${encodeURIComponent(user._id)}` : null }];
    });
    const page = matches.slice(0, paginationOpts.numItems);
    return { page, isDone: page.length === matches.length, continueCursor: page.at(-1)?.staffUserId ?? "", counts };
  },
});
