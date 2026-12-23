import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { checkSchoolDay, finishOperation, startOperation, type ReadCtx } from "./admissionsOpsSupport";
import { recordAuditEventHelper } from "./academic/audit";
import { activeStaffMembership, isActiveStaff, maxSchoolUsers, overlaps, requireMondayOps } from "./staffAttendanceSupport";

type Slot = Doc<"classTimetableSlots">;
type Day = Pick<Slot, "schoolId" | "day">;
const scope = { schoolId: v.id("schools"), day: v.string() };
const assignmentInput = v.object({ slotId: v.id("classTimetableSlots"), coverTeacherId: v.id("users"), expectedVersion: v.number() });
const maxBatch = 100;
const maxDaySlots = 3_000;
const maxDayAbsences = 1_000;
const maxTeachers = 500;
const maxHistory = 1_500;

function checkBatch(ids: readonly Id<"classTimetableSlots">[]) {
  if (!ids.length || ids.length > maxBatch || new Set(ids).size !== ids.length)
    throw new ConvexError("Choose 1–100 different timetable slots.");
}

async function daySchedule(ctx: ReadCtx, { schoolId, day }: Day) {
  checkSchoolDay(day);
  const [slots, absences, arrivals] = await Promise.all([
    ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_start_minute", (q) =>
      q.eq("schoolId", schoolId).eq("day", day)).take(maxDaySlots + 1),
    ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
      q.eq("schoolId", schoolId).eq("day", day)).take(maxDayAbsences + 1),
    ctx.db.query("staffAttendanceDaily").withIndex("by_school_and_day", (q) =>
      q.eq("schoolId", schoolId).eq("day", day)).take(maxDayAbsences + 1),
  ]);
  const confirmedAbsent = new Set(arrivals.filter((row) => row.source === "admin_override" && row.status === "absent")
    .map((row) => row.staffUserId));
  const absenceByTeacher = new Map(absences.filter((row) => row.absent).map((row) => [row.teacherId, row]));
  const busy = new Map<Id<"users">, Slot[]>();
  function book(teacherId: Id<"users">, slot: Slot) {
    const queue = busy.get(teacherId) ?? [];
    queue.push(slot);
    busy.set(teacherId, queue);
  }
  for (const slot of slots) {
    if (slot.cancelled) continue;
    book(slot.teacherId, slot);
    if (slot.coverTeacherId && slot.coverTeacherId !== slot.teacherId) book(slot.coverTeacherId, slot);
  }
  function isAbsent(teacherId: Id<"users">, slot: Slot) {
    const absence = absenceByTeacher.get(teacherId);
    return confirmedAbsent.has(teacherId) || (absence !== undefined && overlaps(slot, absence));
  }
  return {
    slots, busy, book, isAbsent,
    available: (teacherId: Id<"users">, slot: Slot) => teacherId !== slot.teacherId && !isAbsent(teacherId, slot) &&
      !(busy.get(teacherId) ?? []).some((other) => overlaps(other, slot)),
    limitReached: slots.length > maxDaySlots || absences.length > maxDayAbsences || arrivals.length > maxDayAbsences,
  };
}

async function isActiveOffering(ctx: ReadCtx, slot: Slot) {
  const [classRow, subject, link] = await Promise.all([
    ctx.db.get(slot.classId), ctx.db.get(slot.subjectId),
    ctx.db.query("classSubjects").withIndex("by_class_and_subject", (q) => q.eq("classId", slot.classId).eq("subjectId", slot.subjectId)).first(),
  ]);
  return classRow?.schoolId === slot.schoolId && !classRow.isArchived && subject?.schoolId === slot.schoolId &&
    !subject.isArchived && link?.schoolId === slot.schoolId && !link.inactive;
}

async function isEligibleTeacher(ctx: ReadCtx, schoolId: Id<"schools">, user: Doc<"users"> | null) {
  return user?.schoolId === schoolId && user.role === "teacher" && isActiveStaff(user) && Boolean(await activeStaffMembership(ctx, user));
}

export const previewAutoCoverSuggestions = query({
  args: { ...scope, slotIds: v.optional(v.array(v.id("classTimetableSlots"))) },
  handler: async (ctx, { schoolId, day, slotIds }) => {
    await requireMondayOps(ctx, schoolId, "academic.timetables.manage");
    if (slotIds) checkBatch(slotIds);
    const schedule = await daySchedule(ctx, { schoolId, day });
    if (schedule.limitReached) return { suggestions: [], unassignableSlots: [], preservedManualCount: 0, limitReached: true };
    const requested = slotIds ? new Set(slotIds) : undefined;
    if (requested && schedule.slots.filter((slot) => requested.has(slot._id)).length !== requested.size)
      throw new ConvexError("Choose timetable slots from this school and day.");
    const impacted = schedule.slots.filter((slot) => !slot.cancelled && (!requested || requested.has(slot._id)) && schedule.isAbsent(slot.teacherId, slot));
    const uncovered = impacted.filter((slot) => !slot.coverTeacherId);
    const preservedManualCount = impacted.length - uncovered.length;
    if (!uncovered.length) return { suggestions: [], unassignableSlots: [], preservedManualCount, limitReached: false };
    const [users, history, subjectAssignments] = await Promise.all([
      ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(maxSchoolUsers + 1),
      ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_start_minute", (q) => q.eq("schoolId", schoolId).lt("day", day))
        .order("desc").take(maxHistory + 1),
      ctx.db.query("teacherAssignments").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(maxHistory + 1),
    ]);
    const teachers = users.slice(0, maxSchoolUsers).filter((user) => user.role === "teacher" && isActiveStaff(user));
    const rosterLimited = users.length > maxSchoolUsers || teachers.length > maxTeachers;
    const teacherBatch = teachers.slice(0, maxTeachers);
    const eligible = await Promise.all(teacherBatch.map((teacher) => isEligibleTeacher(ctx, schoolId, teacher)));
    const candidates = teacherBatch.filter((_, index) => eligible[index]);
    const knownSubjects = new Map<Id<"users">, Set<Id<"subjects">>>();
    function taught(teacherId: Id<"users">, subjectId: Id<"subjects">) {
      const subjects = knownSubjects.get(teacherId) ?? new Set();
      subjects.add(subjectId);
      knownSubjects.set(teacherId, subjects);
    }
    for (const row of subjectAssignments.slice(0, maxHistory)) taught(row.teacherId, row.subjectId);
    for (const slot of history.slice(0, maxHistory)) {
      if (!slot.cancelled) taught(slot.coverTeacherId ?? slot.teacherId, slot.subjectId);
    }
    for (const slot of schedule.slots) {
      if (!slot.cancelled) taught(slot.teacherId, slot.subjectId);
    }
    const batch = uncovered.slice(0, maxBatch);
    const active = await Promise.all(batch.map((slot) => isActiveOffering(ctx, slot)));
    const suggestions = [];
    const unassignableSlots = uncovered.slice(maxBatch).map((slot) => ({ slotId: slot._id, reason: "review_in_batches" }));
    for (const [index, slot] of batch.entries()) {
      const ranked = active[index] ? candidates.filter((teacher) => schedule.available(teacher._id, slot)).map((teacher) => ({
        coverTeacherId: teacher._id, teacherName: teacher.name,
        subjectMatch: knownSubjects.get(teacher._id)?.has(slot.subjectId) ?? false,
        dailyLoad: schedule.busy.get(teacher._id)?.length ?? 0,
      })).sort((a, b) => Number(b.subjectMatch) - Number(a.subjectMatch) || a.dailyLoad - b.dailyLoad ||
        a.coverTeacherId.localeCompare(b.coverTeacherId)) : [];
      const top = ranked[0];
      if (!top) {
        unassignableSlots.push({ slotId: slot._id, reason: !active[index] ? "inactive_offering" : rosterLimited ? "roster_limit" : "no_eligible_teacher" });
        continue;
      }
      suggestions.push({ slotId: slot._id, expectedVersion: slot.version, ...top });
      schedule.book(top.coverTeacherId, slot);
    }
    return { suggestions, unassignableSlots, preservedManualCount,
      limitReached: rosterLimited || uncovered.length > maxBatch || subjectAssignments.length > maxHistory || history.length > maxHistory };
  },
});

export const applyAutoCoverSuggestions = mutation({
  args: { ...scope, assignments: v.array(assignmentInput), approved: v.literal(true), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { schoolId, assignments } = args;
    const actor = await requireMondayOps(ctx, schoolId, "academic.timetables.manage");
    const slotIds = assignments.map(({ slotId }) => slotId);
    checkBatch(slotIds);
    const action = "timetable.auto_cover.apply";
    const op = await startOperation(ctx, actor, "classTimetableSlots", action, args);
    if (op.resultId) return { slotIds, replayed: true };
    const schedule = await daySchedule(ctx, args);
    if (schedule.limitReached) throw new ConvexError("Too many timetable entries to check cover safely for this day.");
    const byId = new Map(schedule.slots.map((slot) => [slot._id, slot]));
    const teachers = new Set(assignments.map(({ coverTeacherId }) => coverTeacherId));
    const eligibility = await Promise.all([...teachers].map(async (id) => isEligibleTeacher(ctx, schoolId, await ctx.db.get(id))));
    if (eligibility.some((eligible) => !eligible)) throw new ConvexError("Choose cover teachers with active memberships in this school.");
    for (const { slotId, coverTeacherId, expectedVersion } of assignments) {
      const slot = byId.get(slotId);
      if (!slot || slot.version !== expectedVersion) throw new ConvexError("The timetable changed. Review the suggestions again.");
      if (slot.cancelled || slot.coverTeacherId || !schedule.isAbsent(slot.teacherId, slot) || !await isActiveOffering(ctx, slot))
        throw new ConvexError("Only active lessons that still need cover can be assigned.");
      if (!schedule.available(coverTeacherId, slot)) throw new ConvexError("A cover teacher is absent or already has a lesson at that time.");
      schedule.book(coverTeacherId, slot);
    }
    for (const { slotId, coverTeacherId, expectedVersion } of assignments) {
      await ctx.db.patch(slotId, { coverTeacherId, version: expectedVersion + 1 });
    }
    const summary = "Approved and assigned suggested class cover.";
    const person = assignments.length > 1 ? await ctx.db.get(actor.personId) : null;
    for (const slotId of slotIds.slice(1)) {
      await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
        actorEmailSnapshot: person?.email ?? "", module: "operations", action, targetType: "classTimetableSlots", targetId: slotId,
        outcome: "success", safeSummary: summary });
    }
    await finishOperation(ctx, actor, op, "classTimetableSlots", slotIds[0], "operations", action, summary);
    return { slotIds, replayed: false };
  },
});
