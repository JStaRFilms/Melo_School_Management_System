import { ConvexError } from "convex/values";
import { getActiveSession } from "./sessionScope";
import { listActiveStudentsInClassForSession } from "./studentClassMembership";
import { isActiveStudentUser, isCurrentEnrollment } from "./studentEnrollmentCounts";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import {
  formatClassDisplayName,
  normalizeHumanName,
} from "@school/shared/name-format";

function buildClassName(classDoc: {
  gradeName?: string | null;
  classLabel?: string | null;
  name: string;
}) {
  return formatClassDisplayName({
    gradeName: classDoc.gradeName,
    classLabel: classDoc.classLabel,
    name: classDoc.name,
  });
}

type ArchiveGuardrailCtx = QueryCtx | MutationCtx;

function summarizeBlockers(blockers: string[]) {
  const uniqueBlockers = [...new Set(blockers)].filter(Boolean);

  if (uniqueBlockers.length === 0) {
    return "";
  }

  if (uniqueBlockers.length <= 3) {
    return uniqueBlockers.join(", ");
  }

  return `${uniqueBlockers.slice(0, 3).join(", ")}, and ${
    uniqueBlockers.length - 3
  } more`;
}

export async function listTeacherArchiveBlockers(
  ctx: ArchiveGuardrailCtx,
  args: {
    schoolId: Id<"schools">;
    teacherId?: Id<"users">;
  }
) {
  const teacherAssignmentsPromise = args.teacherId
    ? ctx.db
        .query("teacherAssignments")
        .withIndex("by_teacher", (q) => q.eq("teacherId", args.teacherId!))
        .take(1001)
    : ctx.db
        .query("teacherAssignments")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(1001);

  const [activeSession, classes, classSubjects, teacherAssignments, subjects] =
    await Promise.all([
      getActiveSession(ctx, args.schoolId),
      ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(1001),
      ctx.db
        .query("classSubjects")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(1001),
      teacherAssignmentsPromise,
      ctx.db
        .query("subjects")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .take(1001),
    ]);
  if ([classes, classSubjects, teacherAssignments, subjects].some(rows => rows.length > 1000))
    throw new ConvexError("Staff teaching links require bounded review before departure or archive");

  const activeClasses: Map<string, any> = new Map(
    classes
      .filter((classDoc: any) => !classDoc.isArchived)
      .map((classDoc: any) => [String(classDoc._id), classDoc] as const)
  );
  const activeSubjects: Map<string, any> = new Map(
    subjects
      .filter((subject: any) => !subject.isArchived)
      .map((subject: any) => [String(subject._id), subject] as const)
  );

  const activeSessionFormAssignments = activeSession
    ? await ctx.db
        .query("classSessionFormTeachers")
        .withIndex("by_school_and_session", (q) =>
          q.eq("schoolId", args.schoolId).eq("sessionId", activeSession._id)
        )
        .take(1001)
    : [];
  if (activeSessionFormAssignments.length > 1000)
    throw new ConvexError("Staff form-teacher links require bounded review before departure or archive");

  const blockersByTeacherId = new Map<string, string[]>();
  const targetTeacherId = args.teacherId ? String(args.teacherId) : null;
  const addBlocker = (teacherId: Id<"users"> | null | undefined, blocker: string) => {
    if (!teacherId || !blocker) {
      return;
    }

    const key = String(teacherId);
    if (targetTeacherId && key !== targetTeacherId) {
      return;
    }

    const teacherBlockers = blockersByTeacherId.get(key) ?? [];
    teacherBlockers.push(blocker);
    blockersByTeacherId.set(key, teacherBlockers);
  };

  const classesWithSessionFormTeacher = new Set<string>();

  for (const assignment of activeSessionFormAssignments) {
    const classDoc = activeClasses.get(String(assignment.classId));
    if (classDoc) {
      classesWithSessionFormTeacher.add(String(assignment.classId));
      addBlocker(
        assignment.formTeacherId,
        `form teacher for ${buildClassName(classDoc)} (${activeSession?.name ?? "Active Session"})`
      );
    }
  }

  for (const classDoc of activeClasses.values()) {
    if (!classesWithSessionFormTeacher.has(String(classDoc._id))) {
      addBlocker(
        classDoc.formTeacherId,
        `form teacher for ${buildClassName(classDoc)}`
      );
    }
  }

  for (const offering of classSubjects) {
    const classDoc = activeClasses.get(String(offering.classId));
    const subject = activeSubjects.get(String(offering.subjectId));
    if (!classDoc || !subject) {
      continue;
    }

    addBlocker(
      offering.teacherId,
      `${normalizeHumanName(subject.name)} in ${buildClassName(classDoc)}`
    );
  }

  for (const assignment of teacherAssignments) {
    const classDoc = activeClasses.get(String(assignment.classId));
    const subject = activeSubjects.get(String(assignment.subjectId));
    if (!classDoc || !subject) {
      continue;
    }

    addBlocker(
      assignment.teacherId,
      `${normalizeHumanName(subject.name)} in ${buildClassName(classDoc)}`
    );
  }

  for (const [teacherId, blockers] of blockersByTeacherId) {
    blockersByTeacherId.set(teacherId, [...new Set(blockers)].filter(Boolean));
  }

  return blockersByTeacherId;
}

export async function getTeacherArchiveBlockers(
  ctx: ArchiveGuardrailCtx,
  args: {
    schoolId: Id<"schools">;
    teacherId: Id<"users">;
  }
) {
  const blockersByTeacherId = await listTeacherArchiveBlockers(ctx, {
    schoolId: args.schoolId,
    teacherId: args.teacherId,
  });

  return blockersByTeacherId.get(String(args.teacherId)) ?? [];
}

export async function assertTeacherCanBeArchived(
  ctx: ArchiveGuardrailCtx,
  args: {
    schoolId: Id<"schools">;
    teacherId: Id<"users">;
  }
) {
  const blockers = await getTeacherArchiveBlockers(ctx, args);

  if (blockers.length > 0) {
    throw new ConvexError(
      `Reassign this teacher before archiving. Active links: ${summarizeBlockers(
        blockers
      )}.`
    );
  }
}

export async function assertSessionCanBeArchived(
  ctx: any,
  args: {
    schoolId: Id<"schools">;
    sessionId: Id<"academicSessions">;
  }
) {
  const terms = await ctx.db
    .query("academicTerms")
    .withIndex("by_session", (q: any) => q.eq("sessionId", args.sessionId))
    .collect();

  const activeTerms = terms.filter(
    (term: any) => term.schoolId === args.schoolId && term.isActive
  );

  if (activeTerms.length > 0) {
    const termNames = activeTerms.map((term: any) => normalizeHumanName(term.name));
    throw new ConvexError(
      `Make all terms in this session inactive before archiving it. Active terms: ${summarizeBlockers(
        termNames
      )}.`
    );
  }
}

export async function assertSubjectCanBeArchived(
  ctx: any,
  args: {
    schoolId: Id<"schools">;
    subjectId: Id<"subjects">;
  }
) {
  const [classes, sessions, classOfferings, selections] = await Promise.all([
    ctx.db
      .query("classes")
      .withIndex("by_school", (q: any) => q.eq("schoolId", args.schoolId))
      .collect(),
    ctx.db
      .query("academicSessions")
      .withIndex("by_school", (q: any) => q.eq("schoolId", args.schoolId))
      .collect(),
    ctx.db
      .query("classSubjects")
      .withIndex("by_subject", (q: any) => q.eq("subjectId", args.subjectId))
      .collect(),
    ctx.db
      .query("studentSubjectSelections")
      .withIndex("by_subject", (q: any) => q.eq("subjectId", args.subjectId))
      .collect(),
  ]);

  const activeClasses: Map<string, any> = new Map(
    classes
      .filter((classDoc: any) => !classDoc.isArchived)
      .map((classDoc: any) => [String(classDoc._id), classDoc] as const)
  );
  const activeSessions = new Set(
    sessions
      .filter((session: any) => !session.isArchived)
      .map((session: any) => String(session._id))
  );
  const sessionNames = new Map(
    sessions.map((session: any) => [
      String(session._id),
      normalizeHumanName(session.name),
    ] as const)
  );

  const blockers = new Set<string>();

  for (const offering of classOfferings) {
    if (String(offering.schoolId) !== String(args.schoolId)) {
      continue;
    }

    const classDoc = activeClasses.get(String(offering.classId));
    if (!classDoc) {
      continue;
    }

    blockers.add(buildClassName(classDoc));
  }

  for (const selection of selections) {
    if (
      String(selection.schoolId) !== String(args.schoolId) ||
      !activeSessions.has(String(selection.sessionId))
    ) {
      continue;
    }

    const classDoc = activeClasses.get(String(selection.classId));
    if (!classDoc) {
      continue;
    }

    const sessionName =
      sessionNames.get(String(selection.sessionId)) ?? "current session";
    blockers.add(`${buildClassName(classDoc)} (${sessionName})`);
  }

  if (blockers.size > 0) {
    throw new ConvexError(
      `Remove this subject from active class setups before archiving it. Still used in: ${summarizeBlockers(
        [...blockers]
      )}.`
    );
  }
}

export async function assertClassCanBeArchived(
  ctx: ArchiveGuardrailCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    className: string;
  }
) {
  const [activeSession, sessions, directStudents] = await Promise.all([
    getActiveSession(ctx, args.schoolId),
    ctx.db
      .query("academicSessions")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect(),
    ctx.db
      .query("students")
      .withIndex("by_school_and_class", (q) =>
        q.eq("schoolId", args.schoolId).eq("classId", args.classId)
      )
      .collect(),
  ]);

  // Protect stored student.classId assignments for active students so activating a
  // later session without a new promotion cannot fall back to an archived class.
  for (const student of directStudents) {
    if (!isCurrentEnrollment(student)) continue;
    const studentUser = await ctx.db.get(student.userId);
    if (isActiveStudentUser(studentUser, args.schoolId)) {
      throw new ConvexError(
        `Move all enrolled students out of ${args.className} before archiving it.`
      );
    }
  }

  const activeStudents = await listActiveStudentsInClassForSession(ctx, {
    schoolId: args.schoolId,
    classId: args.classId,
    session: activeSession,
    activeSession,
  });

  if (activeStudents.length > 0) {
    throw new ConvexError(
      `Move all enrolled students out of ${args.className} before archiving it.`
    );
  }

  // Also block archiving if active students have staged promotions into this class
  // (for upcoming sessions when an active session exists, or any non-archived session before first activation).
  const candidateStagedSessions = activeSession
    ? sessions.filter(
        (session) =>
          !session.isArchived &&
          !session.isActive &&
          session.startDate > activeSession.startDate
      )
    : sessions.filter((session) => !session.isArchived && !session.isActive);

  for (const stagedSession of candidateStagedSessions) {
    const incomingPromotions = await ctx.db
      .query("studentPromotions")
      .withIndex("by_to_class_and_to_session", (q) =>
        q.eq("toClassId", args.classId).eq("toSessionId", stagedSession._id)
      )
      .collect();
    for (const promo of incomingPromotions) {
      if (promo.schoolId !== args.schoolId) continue;
      const student = await ctx.db.get(promo.studentId);
      if (!student || student.schoolId !== args.schoolId || !isCurrentEnrollment(student)) {
        continue;
      }
      const studentUser = await ctx.db.get(student.userId);
      if (!isActiveStudentUser(studentUser, args.schoolId)) continue;
      const studentPromotions = await ctx.db
        .query("studentPromotions")
        .withIndex("by_student_and_to_session", (q) =>
          q.eq("studentId", student._id).eq("toSessionId", stagedSession._id)
        )
        .collect();
      const latestPromo = studentPromotions
        .filter((entry) => entry.schoolId === args.schoolId)
        .sort(
          (left, right) =>
            right.createdAt - left.createdAt ||
            right._creationTime - left._creationTime
        )[0];
      if (latestPromo?.toClassId === args.classId) {
        throw new ConvexError(
          `Move all enrolled students out of ${args.className} before archiving it.`
        );
      }
    }
  }
}
