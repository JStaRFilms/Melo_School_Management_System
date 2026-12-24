import { ConvexError } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { getDerivedUmbrellaSubjectIdsForClass } from "./subjectAggregationHelpers";

type TeacherAccessCtx = Pick<QueryCtx, "db">;

/**
 * Teacher assignment checks (consolidation P8). Extracted unchanged from
 * academic/auth.ts; auth.ts owns identity/membership, this module owns
 * teacher-to-class/subject authorization.
 *
 * Granularity policy (class vs class+subject):
 * - Score entry (assessmentRecords) uses the strict class+subject pair via
 *   assertTeacherAssignment: a teacher must own the exact pair to record.
 * - Report cards, extras, and enrollment use class-level teacherHasClassAccess:
 *   form teachers own the class but not every subject, so tightening those
 *   calls to pair level would block legitimate form-teacher reads/writes.
 * - Selectors and knowledge surfaces use the assignable-id listings.
 */
/**
 * Assert that a teacher is assigned to a class-subject pair
 *
 * @throws ConvexError "Not assigned to this class-subject" if no matching assignment
 */
export async function assertTeacherAssignment(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  classId: Id<"classes">,
  subjectId: Id<"subjects">
): Promise<void> {
  const hasAssignment = await teacherHasClassSubjectAccess(
    ctx,
    teacherId,
    classId,
    subjectId
  );

  if (!hasAssignment) {
    throw new ConvexError("Not assigned to this class-subject");
  }
}

export async function getTeacherAssignableClassIds(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  schoolId: Id<"schools">
): Promise<Array<Id<"classes">>> {
  const [
    linkedTeacherIds,
    teacherAssignments,
    classOfferings,
    schoolClasses,
    schoolSubjects,
  ] = await Promise.all([
    getLinkedTeacherIds(ctx, teacherId, schoolId),
    ctx.db
      .query("teacherAssignments")
      .withIndex("by_teacher", (q) => q.eq("teacherId", teacherId))
      .collect(),
    ctx.db
      .query("classSubjects")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect(),
    ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect(),
    ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .collect(),
  ]);

  if (linkedTeacherIds.size === 0) {
    return [];
  }

  const activeClassIds = new Set(
    schoolClasses
      .filter((classDoc) => !classDoc.isArchived)
      .map((classDoc) => String(classDoc._id))
  );
  const activeSubjectIds = new Set(
    schoolSubjects
      .filter((subject) => !subject.isArchived)
      .map((subject) => String(subject._id))
  );

  const classIds = new Set<string>();
  const inactive = new Set(classOfferings.filter(offering => offering.inactive).map(offering => `${offering.classId}:${offering.subjectId}`));

  for (const assignment of teacherAssignments) {
    if (inactive.has(`${assignment.classId}:${assignment.subjectId}`)) continue;
    if (
      String(assignment.schoolId) === String(schoolId) &&
      linkedTeacherIds.has(String(assignment.teacherId)) &&
      activeClassIds.has(String(assignment.classId)) &&
      activeSubjectIds.has(String(assignment.subjectId))
    ) {
      classIds.add(String(assignment.classId));
    }
  }

  for (const offering of classOfferings) {
    if (
      !offering.inactive && activeClassIds.has(String(offering.classId)) &&
      activeSubjectIds.has(String(offering.subjectId)) &&
      offering.teacherId &&
      linkedTeacherIds.has(String(offering.teacherId))
    ) {
      classIds.add(String(offering.classId));
    }
  }

  for (const classDoc of schoolClasses) {
    if (
      !classDoc.isArchived &&
      classDoc.formTeacherId &&
      linkedTeacherIds.has(String(classDoc.formTeacherId))
    ) {
      classIds.add(String(classDoc._id));
    }
  }

  return [...classIds] as Array<Id<"classes">>;
}

export async function getTeacherAssignableSubjectIds(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  schoolId: Id<"schools">,
  classId: Id<"classes">
): Promise<Array<Id<"subjects">>> {
  const [
    linkedTeacherIds,
    classDoc,
    teacherAssignments,
    classOfferings,
    derivedUmbrellaIds,
  ] = await Promise.all([
    getLinkedTeacherIds(ctx, teacherId, schoolId),
    ctx.db.get(classId),
    ctx.db
      .query("teacherAssignments")
      .withIndex("by_teacher_and_class", (q) =>
        q.eq("teacherId", teacherId).eq("classId", classId)
      )
      .collect(),
    ctx.db
      .query("classSubjects")
      .withIndex("by_class", (q) => q.eq("classId", classId))
      .collect(),
    getDerivedUmbrellaSubjectIdsForClass(ctx, {
      schoolId,
      classId,
    }),
  ]);

  if (
    linkedTeacherIds.size === 0 ||
    !classDoc ||
    classDoc.schoolId !== schoolId ||
    classDoc.isArchived
  ) {
    return [];
  }

  const candidateSubjectIds = new Set<Id<"subjects">>();
  const inactive = new Set(classOfferings.filter(offering => offering.schoolId === schoolId && offering.inactive).map(offering => offering.subjectId));

  for (const assignment of teacherAssignments) {
    if (inactive.has(assignment.subjectId)) continue;
    if (
      String(assignment.schoolId) === String(schoolId) &&
      linkedTeacherIds.has(String(assignment.teacherId)) &&
      !derivedUmbrellaIds.has(String(assignment.subjectId))
    ) {
      candidateSubjectIds.add(assignment.subjectId);
    }
  }

  const isFormTeacher = Boolean(
    classDoc.formTeacherId &&
      linkedTeacherIds.has(String(classDoc.formTeacherId))
  );

  for (const offering of classOfferings) {
    if (
      !offering.inactive && String(offering.schoolId) === String(schoolId) &&
      !derivedUmbrellaIds.has(String(offering.subjectId)) &&
      (isFormTeacher ||
        (offering.teacherId && linkedTeacherIds.has(String(offering.teacherId))))
    ) {
      candidateSubjectIds.add(offering.subjectId);
    }
  }

  if (candidateSubjectIds.size === 0) {
    return [];
  }

  const uniqueCandidates = [...candidateSubjectIds];
  const subjectDocs = await Promise.all(
    uniqueCandidates.map((subjectId) => ctx.db.get(subjectId))
  );

  const activeSubjectIds: Array<Id<"subjects">> = [];
  for (let i = 0; i < uniqueCandidates.length; i += 1) {
    const subject = subjectDocs[i];
    if (subject && subject.schoolId === schoolId && !subject.isArchived) {
      activeSubjectIds.push(uniqueCandidates[i]);
    }
  }

  return activeSubjectIds;
}

export async function teacherHasClassAccess(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  schoolId: Id<"schools">,
  classId: Id<"classes">
): Promise<boolean> {
  const classIds = await getTeacherAssignableClassIds(ctx, teacherId, schoolId);

  return classIds.some((id) => String(id) === String(classId));
}

async function teacherHasClassSubjectAccess(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  classId: Id<"classes">,
  subjectId: Id<"subjects">
): Promise<boolean> {
  const [classDoc, subjectDoc] = await Promise.all([
    ctx.db.get(classId),
    ctx.db.get(subjectId),
  ]);
  if (
    !classDoc ||
    classDoc.isArchived ||
    !subjectDoc ||
    subjectDoc.isArchived ||
    subjectDoc.schoolId !== classDoc.schoolId
  ) {
    return false;
  }
  const schoolId = classDoc.schoolId;
  const [linkedTeacherIds, assignment, offering] = await Promise.all([
    getLinkedTeacherIds(ctx, teacherId, schoolId),
    ctx.db
      .query("teacherAssignments")
      .withIndex("by_teacher_and_class_and_subject", (q) =>
        q
          .eq("teacherId", teacherId)
          .eq("classId", classId)
          .eq("subjectId", subjectId)
      )
      .unique(),
    ctx.db
      .query("classSubjects")
      .withIndex("by_class_and_subject", (q) =>
        q.eq("classId", classId).eq("subjectId", subjectId)
      )
      .unique(),
  ]);

  if (offering?.schoolId === schoolId && offering.inactive) return false;
  if (assignment && assignment.schoolId === schoolId && linkedTeacherIds.has(String(assignment.teacherId))) {
    return true;
  }

  if (
    !classDoc.isArchived &&
    classDoc.formTeacherId &&
    linkedTeacherIds.has(String(classDoc.formTeacherId)) &&
    offering &&
    offering.schoolId === schoolId
  ) {
    return true;
  }

  return Boolean(
    offering &&
      offering.schoolId === schoolId &&
      offering.teacherId &&
      linkedTeacherIds.has(String(offering.teacherId))
  );
}

async function getLinkedTeacherIds(
  ctx: TeacherAccessCtx,
  teacherId: Id<"users">,
  schoolId: Id<"schools">
): Promise<Set<string>> {
  const teacher = await ctx.db.get(teacherId);
  // Branch projections must be explicitly selected by membership, not joined by email.
  return teacher && !teacher.isArchived && teacher.employmentStatus !== "departed" && teacher.schoolId === schoolId
    ? new Set<string>([String(teacherId)])
    : new Set<string>();
}
