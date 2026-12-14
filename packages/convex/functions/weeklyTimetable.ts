import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { admissionsOpsScope } from "../schema/v2AdmissionsOps";
import { weeklyTimetableAllocation } from "../schema/v2WeeklyTimetable";
import { checkSchoolDay, finishOperation, operationDigest, requireAdmissionsOpsModule, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import { overlaps } from "./staffAttendanceSupport";
import { checkAllocations, classOfferings, getPattern, type ClassScope } from "./weeklyTimetableSetup";

const scope = { ...admissionsOpsScope, classId: v.id("classes") };
const patternInput = { ...scope, expectedVersion: v.number(), allocations: v.array(weeklyTimetableAllocation) };
const rangeInput = { ...scope, startDay: v.string(), endDay: v.string(), expectedVersion: v.number() };
const requestKey = { idempotencyKey: v.string() };
const maxDays = 31;
const dayMillis = 86_400_000;

const requireAccess = (ctx: ReadCtx, args: BranchScope) =>
  requireAdmissionsOpsModule(ctx, args, ["mondayOps"], "academic.timetables.manage");

function checkVersion(current: Doc<"weeklyTimetablePatterns"> | null, expectedVersion: number) {
  if ((current?.version ?? 0) !== expectedVersion) throw new ConvexError("The weekly timetable changed. Review it again before continuing.");
}

export const getClassSetup = query({
  args: scope,
  handler: async (ctx, args) => {
    await requireAccess(ctx, args);
    const [pattern, offerings] = await Promise.all([getPattern(ctx, args), classOfferings(ctx, args)]);
    return { pattern, offerings };
  },
});

async function patternImpact(ctx: ReadCtx, args: ClassScope & {
  expectedVersion: number; allocations: Doc<"weeklyTimetablePatterns">["allocations"];
}) {
  const [current, offerings] = await Promise.all([getPattern(ctx, args), classOfferings(ctx, args)]);
  checkVersion(current, args.expectedVersion);
  return { current, weekly: checkAllocations(args.allocations, offerings) };
}

export const previewSavePattern = query({
  args: patternInput,
  handler: async (ctx, args) => {
    await requireAccess(ctx, args);
    return patternImpact(ctx, args);
  },
});

export const savePattern = mutation({
  args: { ...patternInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requireAccess(ctx, args);
    const action = "timetable.weekly.save";
    const op = await startOperation(ctx, actor, "weeklyTimetablePatterns", action, args);
    if (op.resultId) return { patternId: op.resultId, replayed: true };
    const { current } = await patternImpact(ctx, args);
    const fields = { schoolId: args.schoolId, classId: args.classId, allocations: args.allocations, version: args.expectedVersion + 1 };
    const patternId = current?._id ?? await ctx.db.insert("weeklyTimetablePatterns", fields);
    if (current) await ctx.db.patch(current._id, fields);
    await finishOperation(ctx, actor, op, "weeklyTimetablePatterns", patternId, "operations", action, "Saved a weekly class timetable.");
    return { patternId, replayed: false };
  },
});

async function generationImpact(ctx: ReadCtx, args: ClassScope & { startDay: string; endDay: string; expectedVersion: number }) {
  const { schoolId, classId, startDay, endDay, expectedVersion } = args;
  checkSchoolDay(startDay);
  checkSchoolDay(endDay);
  const first = Date.parse(startDay);
  const last = Date.parse(endDay);
  if (last < first || (last - first) / dayMillis >= maxDays) throw new ConvexError("Choose a date range of 1–31 days.");

  const pattern = await getPattern(ctx, args);
  checkVersion(pattern, expectedVersion);
  if (!pattern) throw new ConvexError("Save a weekly timetable for this class first.");
  const weekly = checkAllocations(pattern.allocations, await classOfferings(ctx, args));
  const maxDatedRows = 4_000;
  const [dated, prior] = await Promise.all([
    ctx.db.query("classTimetableSlots").withIndex("by_school_and_day_and_start_minute", (q) =>
      q.eq("schoolId", schoolId).gte("day", startDay).lte("day", endDay)).take(maxDatedRows + 1),
    ctx.db.query("weeklyTimetableOccurrences").withIndex("by_school_and_class_id_and_day_and_start_minute", (q) =>
      q.eq("schoolId", schoolId).eq("classId", classId).gte("day", startDay).lte("day", endDay)).take(maxDatedRows + 1),
  ]);
  if (dated.length > maxDatedRows || prior.length > maxDatedRows)
    throw new ConvexError("Too many dated lessons to check safely. Choose a shorter date range.");
  const byDay = new Map<string, Doc<"classTimetableSlots">[]>();
  for (const slot of dated) {
    if (slot.cancelled) continue;
    const day = byDay.get(slot.day) ?? [];
    day.push(slot);
    byDay.set(slot.day, day);
  }
  const keyOf = (day: string, startMinute: number) => `${day}:${startMinute}`;
  const generated = new Map(prior.map((row) => [keyOf(row.day, row.startMinute), row.slotId]));
  const proposals = [];
  let conflictCount = 0;
  for (let at = first; at <= last; at += dayMillis) {
    const date = new Date(at);
    const day = date.toISOString().slice(0, 10);
    for (const { classSubjectId, subjectId, teacherId, slots } of weekly) {
      if (!teacherId) continue;
      for (const slot of slots) {
        if (slot.weekday !== date.getUTCDay()) continue;
        const { startMinute, endMinute } = slot;
        const key = keyOf(day, startMinute);
        const previousSlotId = generated.get(key) ?? null;
        const conflicts = (byDay.get(day) ?? []).flatMap((existing) => {
          if (existing._id === previousSlotId || !overlaps(existing, slot)) return [];
          const classConflict = existing.classId === classId;
          const teacherConflict = existing.teacherId === teacherId || existing.coverTeacherId === teacherId;
          return classConflict || teacherConflict ? [{ slotId: existing._id, version: existing.version, classConflict, teacherConflict }] : [];
        });
        conflictCount += conflicts.length;
        if (conflictCount > 1_000) throw new ConvexError("Too many lesson conflicts to review. Choose a shorter date range.");
        proposals.push({ key, day, classSubjectId, subjectId, teacherId, startMinute, endMinute, previousSlotId, conflicts });
      }
    }
  }
  const reviewToken = await operationDigest(JSON.stringify([schoolId, classId, pattern._id, pattern.version, startDay, endDay, weekly, proposals]));
  return { patternId: pattern._id, patternVersion: pattern.version, reviewToken, weekly, proposals };
}

export const previewGenerateLessons = query({
  args: rangeInput,
  handler: async (ctx, args) => {
    await requireAccess(ctx, args);
    return generationImpact(ctx, args);
  },
});

export const generateLessons = mutation({
  args: { ...rangeInput, ...requestKey, reviewToken: v.string(), selectedKeys: v.array(v.string()), confirmed: v.literal(true) },
  handler: async (ctx, args) => {
    const actor = await requireAccess(ctx, args);
    const selected = new Set(args.selectedKeys);
    if (!selected.size || selected.size !== args.selectedKeys.length || selected.size > 240 ||
        args.selectedKeys.some((key) => !/^\d{4}-\d{2}-\d{2}:\d{1,4}$/.test(key)) || !/^[0-9a-f]{64}$/.test(args.reviewToken))
      throw new ConvexError("Choose distinct lessons from the timetable preview.");
    const action = "timetable.weekly.generate";
    const op = await startOperation(ctx, actor, "weeklyTimetableRuns", action, args);
    if (op.resultId) {
      const run = await ctx.db.get(op.resultId);
      if (!run) throw new ConvexError("This timetable request is no longer available.");
      return { runId: run._id, slotIds: run.slotIds, replayed: true };
    }
    const impact = await generationImpact(ctx, args);
    if (impact.reviewToken !== args.reviewToken) throw new ConvexError("The dated timetable changed. Review the lessons again.");
    const proposals = impact.proposals.filter(({ key }) => selected.has(key));
    if (proposals.length !== selected.size || proposals.some(({ previousSlotId, conflicts }) => previousSlotId || conflicts.length))
      throw new ConvexError("Choose only new lessons without conflicts.");
    const { schoolId, classId, startDay, endDay } = args;
    const slotIds = [];
    for (const { day, subjectId, teacherId, startMinute, endMinute } of proposals) {
      const slotId = await ctx.db.insert("classTimetableSlots", { schoolId, classId, day, subjectId, teacherId,
        startMinute, endMinute, cancelled: false, version: 1 });
      await ctx.db.insert("weeklyTimetableOccurrences", { schoolId, classId, day, startMinute, slotId });
      slotIds.push(slotId);
    }
    const runId = await ctx.db.insert("weeklyTimetableRuns", { schoolId, patternId: impact.patternId,
      patternVersion: impact.patternVersion, startDay, endDay, slotIds });
    await finishOperation(ctx, actor, op, "weeklyTimetableRuns", runId, "operations", action, "Added reviewed lessons from a weekly timetable.");
    return { runId, slotIds, replayed: false };
  },
});
