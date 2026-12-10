import { ConvexError, v, type Infer } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { absenceReasonCategory } from "../schema/v2StaffAttendance";
import { checkSchoolDay, finishOperation, startOperation, type ReadCtx } from "./admissionsOpsSupport";
import {
  activeStaffMembership, arrivalContext, checkMinute, clockStatus, getStaffDay, getTeacherAbsence, isActiveStaff,
  overlaps, reasonNote, requireMondayOps, saveStaffDay,
} from "./staffAttendanceSupport";

const input = v.object({
  schoolId: v.id("schools"), teacherId: v.id("users"), startDay: v.string(), endDay: v.string(),
  startMinute: v.optional(v.number()), endMinute: v.optional(v.number()),
  reasonCategory: absenceReasonCategory, reasonNote: v.optional(v.string()), withdraw: v.optional(v.boolean()),
});
const maxDays = 31;
const maxDailyLessons = 100;

async function rangeImpact(ctx: ReadCtx, args: Infer<typeof input>) {
  const { schoolId, teacherId, startDay, endDay, startMinute, endMinute, withdraw } = args;
  checkSchoolDay(startDay);
  checkSchoolDay(endDay);
  const start = Date.parse(`${startDay}T00:00:00Z`);
  const days = (Date.parse(`${endDay}T00:00:00Z`) - start) / 86_400_000 + 1;
  if (days < 1 || days > maxDays) throw new ConvexError("Choose a date range of 1–31 days.");
  if (startMinute !== undefined || endMinute !== undefined) {
    if (withdraw || startMinute === undefined || endMinute === undefined) throw new ConvexError("Set both times for a partial-day absence, or leave both blank.");
    checkMinute(startMinute, "Start time");
    checkMinute(endMinute, "End time", 1440);
    if (endMinute <= startMinute) throw new ConvexError("Set the end time after the start time.");
  }
  const fullDay = startMinute === undefined || (startMinute === 0 && endMinute === 1440);
  const window = { startMinute: fullDay ? undefined : startMinute, endMinute: fullDay ? undefined : endMinute };
  const note = reasonNote(args.reasonNote);
  const user = await ctx.db.get(teacherId);
  const membership = user?.schoolId === schoolId && user.role === "teacher" && isActiveStaff(user)
    ? await activeStaffMembership(ctx, user) : null;
  if (!membership) throw new ConvexError("Choose a teacher with an active membership in this school.");

  const results = await Promise.all(Array.from({ length: days }, async (_, i) => {
    const day = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const [existing, lessons, coverDuties] = await Promise.all([
      getTeacherAbsence(ctx, schoolId, day, teacherId),
      ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_teacher_id", (q) =>
        q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId)).take(maxDailyLessons + 1),
      ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_cover_teacher_id", (q) =>
        q.eq("schoolId", schoolId).eq("day", day).eq("coverTeacherId", teacherId)).take(maxDailyLessons + 1),
    ]);
    if (lessons.length > maxDailyLessons || coverDuties.length > maxDailyLessons) throw new ConvexError("Too many lessons to review this teacher’s absence safely.");
    const affectedSlots = [];
    const conflicts = [];
    for (const slot of lessons) {
      if (slot.cancelled) continue;
      const wasAffected = existing?.absent === true && overlaps(slot, existing);
      const willBeAffected = !withdraw && overlaps(slot, window);
      if (wasAffected && !willBeAffected && slot.coverTeacherId) conflicts.push(slot._id);
      if (withdraw ? wasAffected : willBeAffected) {
        const { _id: slotId, classId, subjectId, startMinute, endMinute, coverTeacherId, version } = slot;
        affectedSlots.push({ slotId, classId, subjectId, startMinute, endMinute, coverTeacherId, version,
          coverage: coverTeacherId ? "already_covered" as const : "uncovered" as const,
          newlyUncovered: !withdraw && !coverTeacherId && !wasAffected });
      }
    }
    if (!withdraw) conflicts.push(...coverDuties.filter((slot) => !slot.cancelled && overlaps(slot, window)).map((slot) => slot._id));
    return { day, existing, affectedSlots, conflicts };
  }));
  return { results, window, fullDay, note, membershipId: membership._id };
}

export const previewTeacherAbsenceRange = query({
  args: input.fields,
  handler: async (ctx, args) => {
    const actor = await requireMondayOps(ctx, args.schoolId, "academic.timetables.manage");
    const { results } = await rangeImpact(ctx, args);
    const canReadReasons = actor.effective.includes("staff.profiles.edit");
    return { days: results.map(({ existing, ...impact }) => {
      if (!existing) return { ...impact, existing: null };
      const { reasonCategory, reasonNote, ...availability } = existing;
      return { ...impact, existing: canReadReasons ? { ...availability, reasonCategory, reasonNote } : availability };
    }) };
  },
});

export const recordTeacherAbsenceRange = mutation({
  args: input.extend({ idempotencyKey: v.string() }).fields,
  handler: async (ctx, args) => {
    const { schoolId, teacherId, reasonCategory, withdraw } = args;
    const actor = await requireMondayOps(ctx, schoolId, "academic.timetables.manage");
    const action = withdraw ? "timetable.absence_range.withdraw" : "timetable.absence_range.record";
    const op = await startOperation(ctx, actor, "teacherAbsenceDays", action, args);
    if (op.resultId) return { absenceId: op.resultId, replayed: true };
    const { results, window, fullDay, note, membershipId } = await rangeImpact(ctx, args);
    if (results.some(({ conflicts }) => conflicts.length)) throw new ConvexError("Remove or reassign the conflicting cover before saving this absence.");
    const arrival = await arrivalContext(ctx, schoolId);
    const now = Date.now();
    let absenceId: Id<"teacherAbsenceDays"> | null = null;
    for (const { day, existing } of results) {
      if (withdraw && !existing?.absent) continue;
      const fields = { absent: !withdraw, version: (existing?.version ?? 0) + 1, reasonCategory, reasonNote: note,
        startMinute: window.startMinute, endMinute: window.endMinute };
      if (existing) {
        await ctx.db.patch(existing._id, fields);
        absenceId ??= existing._id;
      } else {
        const inserted = await ctx.db.insert("teacherAbsenceDays", { schoolId, teacherId, day, ...fields });
        absenceId ??= inserted;
      }
      const current = await getStaffDay(ctx, schoolId, day, teacherId);
      if (current?.source === "admin_override") continue;
      if (!withdraw && fullDay) {
        await saveStaffDay(ctx, current, { schoolId, day, staffUserId: teacherId }, {
          staffMembershipId: membershipId, status: "absent", source: "absence", reasonCategory, reasonNote: note,
          updatedByPersonId: actor.personId, updatedAt: now,
        });
      } else if (current?.source === "absence") {
        await saveStaffDay(ctx, current, { schoolId, day, staffUserId: teacherId }, {
          status: clockStatus(arrival, current.clockInAt), source: "clock_in", reasonCategory: undefined, reasonNote: undefined,
          updatedByPersonId: actor.personId, updatedAt: now,
        });
      }
    }
    if (!absenceId) throw new ConvexError("No recorded absence to withdraw in this date range.");
    await finishOperation(ctx, actor, op, "teacherAbsenceDays", absenceId, "operations", action,
      withdraw ? "Withdrew a teacher absence range." : "Recorded a teacher absence range.");
    return { absenceId, replayed: false };
  },
});
