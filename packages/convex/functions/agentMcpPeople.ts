import { formatClassDisplayName } from "@school/shared/name-format";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { currentStudentFees } from "./agentMcpFinance";
import { boundedRows, invalidMcpTarget, pageCursor, pageOptions, schoolRecord, staffProjection, textArg,
  type McpArgs, type McpReadContext } from "./agentMcpReadSupport";

export async function listStaff(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs) {
  const page = await ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .filter((q) => q.and(q.neq(q.field("isArchived"), true), q.neq(q.field("employmentStatus"), "departed"),
      q.or(q.eq(q.field("role"), "teacher"), q.eq(q.field("role"), "staff"), q.eq(q.field("role"), "admin"))))
    .paginate(pageOptions(args, 10));
  const staff = await Promise.all(page.page.map(async (user) => {
    const projection = staffProjection(user, schoolId);
    if (!projection) return null;
    const assignments = await boundedRows(ctx.db.query("teacherAssignments")
      .withIndex("by_teacher", (q) => q.eq("teacherId", user._id)), 12);
    const teachingAssignments = await Promise.all(assignments.rows.map(async (row) => {
      if (row.schoolId !== schoolId) return null;
      const [klass, subject, offering] = await Promise.all([ctx.db.get(row.classId), ctx.db.get(row.subjectId),
        ctx.db.query("classSubjects").withIndex("by_class_and_subject", q => q.eq("classId", row.classId).eq("subjectId", row.subjectId)).first()]);
      if (!klass || klass.schoolId !== schoolId || !subject || subject.schoolId !== schoolId || offering?.inactive) return null;
      return { classId: klass._id, className: formatClassDisplayName(klass), subjectId: subject._id, subjectName: subject.name };
    }));
    return { ...projection, branchIds: [schoolId], teachingAssignments: teachingAssignments.filter((row) => row !== null),
      assignmentsComplete: assignments.complete };
  }));
  return { staff: staff.filter((row) => row !== null), nextCursor: pageCursor(page) };
}

async function studentProjection(ctx: QueryCtx, schoolId: Id<"schools">, student: Doc<"students">) {
  const [user, klass] = await Promise.all([ctx.db.get(student.userId), ctx.db.get(student.classId)]);
  if (student.schoolId !== schoolId || student.isArchived || !user || user.schoolId !== schoolId || user.isArchived || user.role !== "student") return null;
  return { studentId: student._id, name: user.name, admissionNumber: student.admissionNumber,
    enrollmentStatus: student.enrollmentStatus ?? "active",
    placement: klass && klass.schoolId === schoolId ? { classId: klass._id, name: formatClassDisplayName(klass) } : null };
}

export async function searchStudents(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs) {
  const admissionNumber = textArg(args, "admissionNumber");
  const name = textArg(args, "name");
  const rawClassId = textArg(args, "classId");
  const klass = rawClassId ? await schoolRecord(ctx, schoolId, "classes", rawClassId) : null;
  const status = textArg(args, "enrollmentStatus");
  const matches = (row: Doc<"students">) => (!klass || row.classId === klass._id) && (!status || (row.enrollmentStatus ?? "active") === status);
  const options = pageOptions(args);
  let records: Doc<"students">[];
  let nextCursor: string | null = null;
  if (admissionNumber) {
    if (args.cursor !== undefined) return invalidMcpTarget();
    records = await ctx.db.query("students").withIndex("by_school_and_admission_number", (q) =>
      q.eq("schoolId", schoolId).eq("admissionNumber", admissionNumber)).take(options.numItems);
  } else if (name) {
    const users = await ctx.db.query("users").withSearchIndex("search_name_and_school", (q) =>
      q.search("name", name).eq("schoolId", schoolId)).paginate(options);
    const linked = await Promise.all(users.page.map(async (user) => {
      if (user.role !== "student" || user.isArchived) return null;
      return ctx.db.query("students").withIndex("by_school_and_user", (q) => q.eq("schoolId", schoolId).eq("userId", user._id)).first();
    }));
    records = linked.filter((row) => row !== null);
    nextCursor = pageCursor(users);
  } else {
    const source = klass ? ctx.db.query("students").withIndex("by_school_and_class", (q) => q.eq("schoolId", schoolId).eq("classId", klass._id))
      : ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId));
    const page = await source.filter((q) => q.neq(q.field("isArchived"), true)).paginate(options);
    records = page.page;
    nextCursor = pageCursor(page);
  }
  const students = await Promise.all(records.filter(matches).map((row) => studentProjection(ctx, schoolId, row)));
  return { students: students.filter((row) => row && (!name || !admissionNumber || row.name.toLowerCase().includes(name.toLowerCase()))), nextCursor };
}

export async function getStudentSummary(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const { schoolId } = actor;
  const student = await schoolRecord(ctx, schoolId, "students", textArg(args, "studentId") ?? "");
  const identity = await studentProjection(ctx, schoolId, student);
  if (!identity) return invalidMcpTarget();
  const family = student.familyId ? await ctx.db.get(student.familyId) : null;
  return { ...identity, ...await householdGuardians(ctx, schoolId, family), ...await currentStudentFees(ctx, actor, student) };
}

async function householdGuardians(ctx: QueryCtx, schoolId: Id<"schools">, family: Doc<"families"> | null) {
  const links = family?.schoolId === schoolId ? await boundedRows(ctx.db.query("familyMembers")
    .withIndex("by_family", q => q.eq("familyId", family._id)), 20) : { rows: [], complete: true };
  const guardians = await Promise.all(links.rows.map(async (link) => {
    if (link.schoolId !== schoolId) return null;
    const user = await ctx.db.get(link.parentUserId);
    return user && user.schoolId === schoolId && !user.isArchived && user.role !== "student"
      ? { name: user.name, relationship: link.relationship ?? null } : null;
  }));
  return { guardians: guardians.filter(row => row !== null), guardiansComplete: links.complete };
}

export async function getClassRoster(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const { schoolId } = actor;
  const klass = await schoolRecord(ctx, schoolId, "classes", textArg(args, "classId") ?? "");
  const page = await ctx.db.query("students").withIndex("by_school_and_class", q => q.eq("schoolId", schoolId).eq("classId", klass._id))
    .filter(q => q.neq(q.field("isArchived"), true)).paginate(pageOptions(args, 20));
  const students = await Promise.all(page.page.map(async student => {
    const identity = await studentProjection(ctx, schoolId, student);
    if (!identity) return null;
    const family = student.familyId ? await ctx.db.get(student.familyId) : null;
    return { ...identity, household: family?.schoolId === schoolId ? { familyId: family._id, name: family.name } : null,
      ...await currentStudentFees(ctx, actor, student) };
  }));
  return { classId: klass._id, students: students.filter(row => row !== null), nextCursor: pageCursor(page) };
}

export async function listHouseholds(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs) {
  const page = await ctx.db.query("families").withIndex("by_school", q => q.eq("schoolId", schoolId)).paginate(pageOptions(args, 15));
  const households = await Promise.all(page.page.map(async family => {
    const [students, guardians] = await Promise.all([
      boundedRows(ctx.db.query("students").withIndex("by_family", q => q.eq("familyId", family._id)), 100),
      householdGuardians(ctx, schoolId, family),
    ]);
    return { familyId: family._id, name: family.name,
      linkedStudentCount: students.complete ? students.rows.filter(row => row.schoolId === schoolId && !row.isArchived).length : null,
      ...guardians };
  }));
  return { households, nextCursor: pageCursor(page) };
}
