import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { checkedInteger, checkSchoolDay, finishOperation, requireAdmissionsOpsModule, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

const requireTimetableAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["mondayOps"], ...capabilities);

const capability = "academic.timetables.manage";
const key = { idempotencyKey: v.string() };
const dayScope = { ...scope, day: v.string() };
const slotInput = { ...dayScope, slotId: v.optional(v.id("classTimetableSlots")), expectedVersion: v.number(),
  classId: v.id("classes"), subjectId: v.id("subjects"), teacherId: v.id("users"),
  startMinute: v.number(), endMinute: v.number(), cancelled: v.boolean() };
const absenceInput = { ...dayScope, teacherId: v.id("users"), expectedVersion: v.number(), absent: v.boolean() };
const coverInput = { ...scope, slotId: v.id("classTimetableSlots"), expectedVersion: v.number(),
  coverTeacherId: v.union(v.id("users"), v.null()) };

type Slot = Doc<"classTimetableSlots">;
type Day = Pick<Slot, "schoolId" | "day">;
type TeacherDay = Day & { teacherId: Id<"users"> };

async function checkTeacher(ctx: ReadCtx, schoolId: Id<"schools">, teacherId: Id<"users">) {
  const user = await ctx.db.get(teacherId);
  if (!user || user.schoolId !== schoolId || user.role !== "teacher" || user.isArchived || user.employmentStatus === "departed") {
    throw new ConvexError("Choose an active teacher in this school.");
  }
  const links = await ctx.db.query("branchMemberships").withIndex("by_legacy_user", (q) => q.eq("legacyUserId", teacherId)).take(2);
  const membership = links[0];
  if (links.length !== 1 || membership.schoolId !== schoolId || membership.status !== "active" ||
      (user.personId && user.personId !== membership.personId)) throw new ConvexError("Choose a teacher with an active school membership.");
  const person = await ctx.db.get(membership.personId);
  if (!person || person.status !== "active" || person.identityReconciliationState === "reconciliation_required") {
    throw new ConvexError("Choose a teacher with an active school membership.");
  }
}

async function checkClassOffering(ctx: ReadCtx, { schoolId, classId, subjectId }: Pick<Slot, "schoolId" | "classId" | "subjectId">) {
  const [classRow, subject, link] = await Promise.all([
    ctx.db.get(classId), ctx.db.get(subjectId),
    ctx.db.query("classSubjects").withIndex("by_class_and_subject", (q) => q.eq("classId", classId).eq("subjectId", subjectId)).first(),
  ]);
  if (!classRow || classRow.schoolId !== schoolId || classRow.isArchived || !subject || subject.schoolId !== schoolId ||
      subject.isArchived || link?.schoolId !== schoolId) throw new ConvexError("Choose an active subject assigned to this class.");
}

async function getSlot(ctx: ReadCtx, schoolId: Id<"schools">, slotId: Id<"classTimetableSlots">) {
  const slot = await ctx.db.get(slotId);
  if (!slot || slot.schoolId !== schoolId) throw new ConvexError("Timetable slot not found in this school.");
  return slot;
}

function verifyVersion(current: { version: number } | null, expectedVersion: number) {
  if ((current?.version ?? 0) !== expectedVersion) throw new ConvexError("The timetable changed. Review it again before saving.");
}

function getAbsence(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId)).unique();
}

function teacherSlots(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", teacherId));
}

function coverSlots(ctx: ReadCtx, { schoolId, day, teacherId }: TeacherDay) {
  return ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_cover_teacher_id", (q) =>
    q.eq("schoolId", schoolId).eq("day", day).eq("coverTeacherId", teacherId));
}

async function activeSlots(rows: ReturnType<typeof teacherSlots>) {
  const slots = await rows.take(1_501);
  if (slots.length > 1_500) throw new ConvexError("This timetable has too many changes for one day. Review it before continuing.");
  return slots.filter((slot) => !slot.cancelled);
}

function overlaps(slot: Slot, args: { startMinute: number; endMinute: number; slotId?: Id<"classTimetableSlots"> }) {
  return slot._id !== args.slotId && slot.startMinute < args.endMinute && slot.endMinute > args.startMinute;
}

async function slotImpact(ctx: ReadCtx, args: Omit<Slot, "_id" | "_creationTime" | "version" | "coverTeacherId"> & {
  slotId?: Id<"classTimetableSlots">; expectedVersion: number;
}) {
  const { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled } = args;
  const current = args.slotId ? await getSlot(ctx, schoolId, args.slotId) : null;
  verifyVersion(current, args.expectedVersion);
  if (current?.coverTeacherId) throw new ConvexError("Remove the cover assignment before changing this slot.");
  if (cancelled) {
    if (!current || current.cancelled) throw new ConvexError("Choose an active slot to cancel.");
    const { day, classId, subjectId, teacherId, startMinute, endMinute } = current;
    return { current, next: { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled, version: current.version + 1 }, conflicts: [] };
  }
  checkSchoolDay(day);
  checkedInteger(startMinute, "Start minute");
  checkedInteger(endMinute, "End minute", startMinute + 1);
  if (endMinute > 1_440) throw new ConvexError("Choose times within the school day.");
  await Promise.all([checkClassOffering(ctx, args), checkTeacher(ctx, schoolId, teacherId)]);
  const [classSlots, lessons, covers] = await Promise.all([
    activeSlots(ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_class_id", (q) =>
      q.eq("schoolId", schoolId).eq("day", day).eq("classId", classId))),
    activeSlots(teacherSlots(ctx, args)), activeSlots(coverSlots(ctx, args)),
  ]);
  const conflicts = [...new Set([...classSlots, ...lessons, ...covers].filter((slot) => overlaps(slot, args)).map((slot) => slot._id))];
  return { current, next: { schoolId, day, classId, subjectId, teacherId, startMinute, endMinute, cancelled, version: args.expectedVersion + 1 }, conflicts };
}

export const previewSaveSlot = query({
  args: slotInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    return slotImpact(ctx, args);
  },
});

export const saveSlot = mutation({
  args: { ...slotInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "classTimetableSlots", "timetable.slot.save", args);
    if (op.resultId) return { slotId: op.resultId, replayed: true };
    const { current, next, conflicts } = await slotImpact(ctx, args);
    if (conflicts.length) throw new ConvexError("The class or teacher already has a slot at that time.");
    const slotId = current?._id ?? await ctx.db.insert("classTimetableSlots", next);
    if (current) await ctx.db.patch(slotId, next);
    await finishOperation(ctx, actor, op, "classTimetableSlots", slotId, "operations", "timetable.slot.save",
      next.cancelled ? "Cancelled a timetable slot." : "Saved a timetable slot.");
    return { slotId, replayed: false };
  },
});

async function absenceImpact(ctx: ReadCtx, args: TeacherDay & { expectedVersion: number; absent: boolean }) {
  checkSchoolDay(args.day);
  const current = await getAbsence(ctx, args);
  verifyVersion(current, args.expectedVersion);
  if ((current?.absent ?? false) === args.absent) throw new ConvexError("The teacher already has this attendance status for the day.");
  if (args.absent) await checkTeacher(ctx, args.schoolId, args.teacherId);
  const slots = await activeSlots(teacherSlots(ctx, args));
  const conflicts = args.absent
    ? (await activeSlots(coverSlots(ctx, args))).map((slot) => slot._id)
    : slots.filter((slot) => slot.coverTeacherId !== undefined).map((slot) => slot._id);
  return { current, affectedSlotIds: slots.map((slot) => slot._id), conflicts };
}

function timetableAbsence({ _id, _creationTime, schoolId, teacherId, day, absent, version }: Doc<"teacherAbsenceDays">) {
  return { _id, _creationTime, schoolId, teacherId, day, absent, version };
}

export const previewSetTeacherAbsence = query({
  args: absenceInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    const { current, ...impact } = await absenceImpact(ctx, args);
    return { ...impact, current: current ? timetableAbsence(current) : null };
  },
});

export const setTeacherAbsence = mutation({
  args: { ...absenceInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "teacherAbsenceDays", "timetable.absence.set", args);
    if (op.resultId) return { absenceId: op.resultId, replayed: true };
    const { current, conflicts } = await absenceImpact(ctx, args);
    if (conflicts.length) throw new ConvexError("Remove the affected cover assignments before changing this absence.");
    const fields = { absent: args.absent, version: args.expectedVersion + 1 };
    const absenceId = current?._id ?? await ctx.db.insert("teacherAbsenceDays", {
      schoolId: args.schoolId, day: args.day, teacherId: args.teacherId, ...fields,
    });
    if (current) await ctx.db.patch(absenceId, {
      ...fields, startMinute: undefined, endMinute: undefined, reasonCategory: undefined, reasonNote: undefined,
    });
    await finishOperation(ctx, actor, op, "teacherAbsenceDays", absenceId, "operations", "timetable.absence.set",
      args.absent ? "Recorded a teacher absence." : "Withdrew a teacher absence.");
    return { absenceId, replayed: false };
  },
});

export async function coverImpact(ctx: ReadCtx, args: { schoolId: Id<"schools">; slotId: Id<"classTimetableSlots">;
  expectedVersion: number; coverTeacherId: Id<"users"> | null }) {
  const current = await getSlot(ctx, args.schoolId, args.slotId);
  verifyVersion(current, args.expectedVersion);
  if (current.cancelled || (current.coverTeacherId ?? null) === args.coverTeacherId) throw new ConvexError("Choose an active slot and a different cover assignment.");
  if (!args.coverTeacherId) return { current, conflicts: [] };
  if (args.coverTeacherId === current.teacherId || !(await getAbsence(ctx, current))?.absent) throw new ConvexError("Cover can only be assigned for an absent teacher.");
  const substitute = { schoolId: args.schoolId, day: current.day, teacherId: args.coverTeacherId };
  await Promise.all([checkClassOffering(ctx, current), checkTeacher(ctx, args.schoolId, args.coverTeacherId)]);
  if ((await getAbsence(ctx, substitute))?.absent) throw new ConvexError("This cover teacher is absent that day.");
  const [lessons, covers] = await Promise.all([activeSlots(teacherSlots(ctx, substitute)), activeSlots(coverSlots(ctx, substitute))]);
  const conflicts = [...new Set([...lessons, ...covers].filter((slot) => overlaps(slot, { ...current, slotId: current._id })).map((slot) => slot._id))];
  return { current, conflicts };
}

export const previewAssignCover = query({
  args: coverInput,
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    return { ...await coverImpact(ctx, args), coverTeacherId: args.coverTeacherId };
  },
});

// Callers authorize the scheduler and bind the request before applying the shared timetable rules.
export async function applyCover(ctx: MutationCtx, args: Parameters<typeof coverImpact>[1]) {
  const { current, conflicts } = await coverImpact(ctx, args);
  if (conflicts.length) throw new ConvexError("This cover teacher already has a slot at that time.");
  await ctx.db.patch(current._id, { coverTeacherId: args.coverTeacherId ?? undefined, version: current.version + 1 });
  return current._id;
}

export const assignCover = mutation({
  args: { ...coverInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireTimetableAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "classTimetableSlots", "timetable.cover.assign", args);
    if (op.resultId) return { slotId: op.resultId, replayed: true };
    const slotId = await applyCover(ctx, args);
    await finishOperation(ctx, actor, op, "classTimetableSlots", slotId, "operations", "timetable.cover.assign",
      args.coverTeacherId ? "Assigned class cover." : "Removed class cover.");
    return { slotId, replayed: false };
  },
});

async function slotNeedsCover(ctx: ReadCtx, slot: Slot) {
  if (slot.cancelled || !(await getAbsence(ctx, slot))?.absent) return false;
  if (!slot.coverTeacherId) return true;
  try {
    await checkTeacher(ctx, slot.schoolId, slot.coverTeacherId);
    return false;
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return true;
  }
}

export const listDaySlots = query({
  args: { ...dayScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const result = await ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_start_minute", (q) =>
      q.eq("schoolId", args.schoolId).eq("day", args.day)).paginate({ ...args.paginationOpts, maximumRowsRead: 100 });
    return { ...result, page: await Promise.all(result.page.map(async (slot) => ({ ...slot, needsCover: await slotNeedsCover(ctx, slot) }))) };
  },
});

export const listDayAbsences = query({
  args: { ...dayScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireTimetableAccess(ctx, args, capability);
    checkSchoolDay(args.day);
    const result = await ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
      q.eq("schoolId", args.schoolId).eq("day", args.day)).paginate(args.paginationOpts);
    return { ...result, page: result.page.map(timetableAbsence) };
  },
});
