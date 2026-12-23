import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { isPermissionManaged } from "./academic/rbac";
import { getActiveSession } from "./academic/sessionScope";
import { checkedInteger, type ReadCtx } from "./admissionsOpsSupport";
import { activeStaffMembership, checkMinute, isActiveStaff, overlaps } from "./staffAttendanceSupport";

type Pattern = Doc<"weeklyTimetablePatterns">;
export type ClassScope = Pick<Pattern, "schoolId" | "classId">;
const maxOfferings = 60;
const maxAssignments = 240;
const maxWeeklySlots = 48;
const minutesInWeek = 7 * 1_440;

export function getPattern(ctx: ReadCtx, { schoolId, classId }: ClassScope) {
  return ctx.db.query("weeklyTimetablePatterns").withIndex("by_school_and_class_id", (q) =>
    q.eq("schoolId", schoolId).eq("classId", classId)).unique();
}

export async function classOfferings(ctx: ReadCtx, { schoolId, classId }: ClassScope) {
  const classRow = await ctx.db.get(classId);
  if (!classRow || classRow.schoolId !== schoolId || classRow.isArchived)
    throw new ConvexError("Choose an active class in this school.");
  const [offerings, assignments, activeSession] = await Promise.all([
    ctx.db.query("classSubjects").withIndex("by_class", (q) => q.eq("classId", classId)).take(maxOfferings + 1),
    ctx.db.query("teacherAssignments").withIndex("by_class", (q) => q.eq("classId", classId)).take(maxAssignments + 1),
    getActiveSession(ctx, schoolId),
  ]);
  if (offerings.length > maxOfferings || assignments.length > maxAssignments)
    throw new ConvexError("Too many subjects or teacher assignments to check this class timetable.");
  const sessionTeacher = activeSession && await ctx.db.query("classSessionFormTeachers").withIndex("by_class_and_session", (q) =>
    q.eq("classId", classId).eq("sessionId", activeSession._id)).unique();
  const formTeacherId = sessionTeacher?.schoolId === schoolId ? sessionTeacher.formTeacherId : classRow.formTeacherId;
  const schoolOfferings = offerings.filter((row) => row.schoolId === schoolId && !row.inactive);
  const schoolAssignments = assignments.filter((row) => row.schoolId === schoolId);
  const teacherIds = new Set([
    ...schoolOfferings.flatMap((row) => row.teacherId ? [row.teacherId] : []),
    ...schoolAssignments.map((row) => row.teacherId),
    ...(formTeacherId ? [formTeacherId] : []),
  ]);
  const [subjects, teachers] = await Promise.all([
    Promise.all(schoolOfferings.map((row) => ctx.db.get(row.subjectId))),
    Promise.all([...teacherIds].map(async (teacherId) => {
      const teacher = await ctx.db.get(teacherId);
      if (!teacher || teacher.schoolId !== schoolId || teacher.role !== "teacher" || !isActiveStaff(teacher)) return null;
      const membership = await activeStaffMembership(ctx, teacher);
      if (!membership || (membership.permissionsManagedAt === undefined && !await isPermissionManaged(ctx, {
        schoolId, membershipId: membership._id, role: teacher.role, isPlatformAdmin: false,
      }))) return null;
      return { teacherId, name: teacher.name };
    })),
  ]);
  const eligibleTeachers = teachers.filter((teacher) => teacher !== null);
  return schoolOfferings.flatMap(({ _id: classSubjectId, subjectId, teacherId }, index) => {
    const subject = subjects[index];
    if (!subject || subject.schoolId !== schoolId || subject.isArchived) return [];
    const assigned = new Set(schoolAssignments.filter((row) => row.subjectId === subjectId).map((row) => row.teacherId));
    return [{ classSubjectId, subjectId, name: subject.name,
      teachers: eligibleTeachers.filter((teacher) => teacher.teacherId === teacherId ||
        teacher.teacherId === formTeacherId || assigned.has(teacher.teacherId)),
    }];
  });
}

export function checkAllocations(allocations: Pattern["allocations"], offerings: Awaited<ReturnType<typeof classOfferings>>) {
  if (allocations.length > maxOfferings) throw new ConvexError("Choose no more than 60 class subjects.");
  const byId = new Map(offerings.map((row) => [row.classSubjectId, row]));
  const subjectIds = new Set<Doc<"subjects">["_id"]>();
  const placed: Pattern["allocations"][number]["slots"] = [];
  return allocations.map(({ classSubjectId, teacherId, weeklyMinutes, slots }) => {
    const offering = byId.get(classSubjectId);
    if (!offering || subjectIds.has(offering.subjectId)) throw new ConvexError("Choose distinct active subjects offered to this class.");
    subjectIds.add(offering.subjectId);
    if ((teacherId && !offering.teachers.some((teacher) => teacher.teacherId === teacherId)) || (slots.length && !teacherId))
      throw new ConvexError("Choose an active assigned teacher before placing lessons.");
    if (checkedInteger(weeklyMinutes, "Weekly minutes", 1) > minutesInWeek)
      throw new ConvexError("Weekly minutes cannot exceed the length of a week.");
    if (placed.length + slots.length > maxWeeklySlots) throw new ConvexError("Choose no more than 48 weekly lessons for this class.");
    let placedMinutes = 0;
    for (const slot of slots) {
      if (checkedInteger(slot.weekday, "Day of the week") > 6) throw new ConvexError("Choose a day from Sunday to Saturday.");
      checkMinute(slot.startMinute, "Start minute");
      checkMinute(slot.endMinute, "End minute", 1_440);
      if (slot.endMinute <= slot.startMinute) throw new ConvexError("End time must be after start time.");
      if (placed.some((other) => slot.weekday === other.weekday && overlaps(other, slot)))
        throw new ConvexError("The class has overlapping weekly lessons.");
      placedMinutes += slot.endMinute - slot.startMinute;
      placed.push(slot);
    }
    if (placedMinutes > weeklyMinutes) throw new ConvexError("Placed lessons exceed the weekly target for this subject.");
    return { classSubjectId, subjectId: offering.subjectId, teacherId, slots, weeklyMinutes, placedMinutes,
      unfilledMinutes: weeklyMinutes - placedMinutes };
  });
}
