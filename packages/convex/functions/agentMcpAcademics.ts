import { formatClassDisplayName } from "@school/shared/name-format";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getAssessmentEditingState, normalizeAssessmentEditingPolicy } from "./academic/assessmentEditingPolicyHelpers";
import { getActiveSession } from "./academic/sessionScope";
import { listActiveStudentsInClassForSession, studentMembershipReadBudget } from "./academic/studentClassMembership";
import { isActiveEnrolledStudent, isCurrentEnrollment } from "./academic/studentEnrollmentCounts";
import { boundedRows, canViewTeachingAssignments, invalidMcpTarget, pageCursor, pageOptions, period, schoolRecord, staffProjection, textArg,
  type McpArgs, type McpReadContext } from "./agentMcpReadSupport";
import { evidenceForSubject, scoreImpactReader } from "./agentScoreImpact";

export async function getSchoolContext(ctx: QueryCtx, actor: McpReadContext) {
  const { schoolId } = actor;
  const [school, { session, term }] = await Promise.all([ctx.db.get(schoolId), period(ctx, schoolId, {}, true)]);
  if (!school) return invalidMcpTarget();
  const capabilities = actor.effectiveCapabilities;
  const classRows = capabilities.includes("academic.classes.manage")
    ? await boundedRows(ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", schoolId)), 150) : null;
  const subjectRows = capabilities.includes("academic.subjects.manage")
    ? await boundedRows(ctx.db.query("subjects").withIndex("by_school", (q) => q.eq("schoolId", schoolId)), 150) : null;
  const showEnrollment = capabilities.includes("enrollment.intakes.manage");
  let activeStudents: number | null = null;
  if (showEnrollment) {
    const enrollment = await ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).unique();
    if (enrollment) activeStudents = enrollment.currentStudentCount;
    else {
      const sample = await boundedRows(ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId)), 150);
      if (sample.complete) {
        const students = sample.rows.filter(isCurrentEnrollment);
        const users = await Promise.all(students.map((row) => ctx.db.get(row.userId)));
        activeStudents = students.filter((row, i) => isActiveEnrolledStudent(row, users[i], schoolId)).length;
      }
    }
  }
  return {
    school: { schoolId, name: school.name }, branches: [{ branchId: schoolId, name: school.name }],
    activeSession: session ? { sessionId: session._id, name: session.name } : null,
    activeTerm: term ? { termId: term._id, name: term.name } : null,
    enabledModules: Object.entries(resolveSchoolModuleFeatures(school.features)).filter(([, enabled]) => enabled).map(([name]) => name),
    counts: {
      ...(classRows && { activeClasses: classRows.complete ? classRows.rows.filter((row) => !row.isArchived).length : null }),
      ...(subjectRows && { activeSubjects: subjectRows.complete ? subjectRows.rows.filter((row) => !row.isArchived).length : null }),
      ...(showEnrollment && { activeStudents }),
    },
    branchId: actor.branchId ?? schoolId, executionMode: actor.executionMode,
  };
}

export async function listAcademicPeriods(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs, now: number) {
  const [{ session, term }, page] = await Promise.all([
    period(ctx, schoolId, {}, true),
    ctx.db.query("academicSessions").withIndex("by_schoolId_and_startDate", q => q.eq("schoolId", schoolId))
      .order("desc").paginate(pageOptions(args, 10)),
  ]);
  const project = ({ name, startDate, endDate, isActive, isArchived }: Doc<"academicSessions"> | Doc<"academicTerms">) =>
    ({ name, startDate, endDate, active: isActive && !isArchived, archived: isArchived ?? false });
  const [sessions, policy] = await Promise.all([
    Promise.all(page.page.map(async row => {
      const terms = await boundedRows(ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", row._id)), 16);
      return { sessionId: row._id, ...project(row), terms: terms.rows.filter(item => item.schoolId === schoolId)
        .map(item => ({ termId: item._id, ...project(item) })), termsComplete: terms.complete };
    })),
    term ? ctx.db.query("assessmentEditingPolicies").withIndex("by_school_session_term", q =>
      q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id)).unique() : null,
  ]);
  return { sessions, nextCursor: pageCursor(page), activeSessionId: session?._id ?? null, activeTermId: term?._id ?? null,
    assessmentEditing: term ? getAssessmentEditingState(policy ? normalizeAssessmentEditingPolicy(policy) : null, now) : null };
}

export async function listClasses(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const { schoolId } = actor;
  const activeSession = await getActiveSession(ctx, schoolId);
  const sessionId = textArg(args, "sessionId");
  const session = sessionId ? await schoolRecord(ctx, schoolId, "academicSessions", sessionId) : activeSession;
  const classPage = await ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .filter((q) => q.neq(q.field("isArchived"), true)).paginate(pageOptions(args, 5));
  const showStaff = canViewTeachingAssignments(actor);
  const showEnrollment = actor.effectiveCapabilities.includes("enrollment.intakes.manage");
  const classes = await Promise.all(classPage.page.map(async (row) => {
    const [assignment, subjects] = await Promise.all([
      session && showStaff ? ctx.db.query("classSessionFormTeachers").withIndex("by_class_and_session", (q) =>
        q.eq("classId", row._id).eq("sessionId", session._id)).first() : null,
      boundedRows(ctx.db.query("classSubjects").withIndex("by_class", (q) => q.eq("classId", row._id)), 40),
    ]);
    const teacherId = (assignment?.schoolId === schoolId ? assignment.formTeacherId : undefined) ?? row.formTeacherId;
    const teacher = showStaff && teacherId ? staffProjection(await ctx.db.get(teacherId), schoolId) : null;
    const subjectIds = new Set(subjects.rows.filter((link) => link.schoolId === schoolId && !link.inactive).map((link) => link.subjectId));
    const linkedSubjects = await Promise.all([...subjectIds].map((id) => ctx.db.get(id)));
    let activeStudentCount: number | null = null;
    if (showEnrollment) {
      try {
        activeStudentCount = (await listActiveStudentsInClassForSession(ctx, {
          schoolId, classId: row._id, session, activeSession, read: studentMembershipReadBudget(600),
        })).length;
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
      }
    }
    return {
      classId: row._id, name: formatClassDisplayName(row), level: row.level, arm: row.classLabel ?? null,
      currentSubjectCount: subjects.complete ? linkedSubjects.filter((subject) => subject?.schoolId === schoolId && !subject.isArchived).length : null,
      ...(showStaff && { formTeacher: teacher }), ...(showEnrollment && { activeStudentCount }),
    };
  }));
  return { sessionId: session?._id ?? null, classes, nextCursor: pageCursor(classPage) };
}

async function subjectLink(ctx: QueryCtx, actor: McpReadContext, link: Doc<"classSubjects">) {
  if (link.schoolId !== actor.schoolId) return null;
  const [klass, teacher] = await Promise.all([
    ctx.db.get(link.classId), link.teacherId && canViewTeachingAssignments(actor) ? ctx.db.get(link.teacherId) : null,
  ]);
  if (!klass || klass.schoolId !== actor.schoolId) return null;
  return { classId: klass._id, className: formatClassDisplayName(klass), active: !klass.isArchived && !link.inactive,
    ...(canViewTeachingAssignments(actor) && { teacher: staffProjection(teacher, actor.schoolId) }) };
}

export async function listSubjects(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const { schoolId } = actor;
  const classId = textArg(args, "classId");
  const includeInactive = args.includeInactive === true;
  const project = (subject: Doc<"subjects">) => ({ subjectId: subject._id, name: subject.name, code: subject.code, active: !subject.isArchived });
  if (classId) {
    const klass = await schoolRecord(ctx, schoolId, "classes", classId);
    const page = await ctx.db.query("classSubjects").withIndex("by_class", (q) => q.eq("classId", klass._id))
      .paginate(pageOptions(args, 10));
    const subjects = await Promise.all(page.page.map(async (link) => {
      const subject = await ctx.db.get(link.subjectId);
      if (!subject || subject.schoolId !== schoolId || (!includeInactive && (subject.isArchived || klass.isArchived || link.inactive))) return null;
      const projection = await subjectLink(ctx, actor, link);
      return projection && { ...project(subject), classLinks: [projection] };
    }));
    return { subjects: subjects.filter((subject) => subject !== null), nextCursor: pageCursor(page) };
  }
  const page = await ctx.db.query("subjects").withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .filter((q) => includeInactive ? true : q.neq(q.field("isArchived"), true)).paginate(pageOptions(args, 10));
  const subjects = await Promise.all(page.page.map(async (subject) => {
    const links = await boundedRows(ctx.db.query("classSubjects").withIndex("by_subject", (q) => q.eq("subjectId", subject._id)), 20);
    const classLinks = await Promise.all(links.rows.map((link) => subjectLink(ctx, actor, link)));
    return { ...project(subject), classLinks: classLinks.filter((link) => link && (includeInactive || link.active)), classLinksComplete: links.complete };
  }));
  return { subjects, nextCursor: pageCursor(page) };
}

export async function checkSubjectScoreImpact(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const { schoolId } = actor;
  const subject = await schoolRecord(ctx, schoolId, "subjects", textArg(args, "subjectId") ?? "");
  const requestedClass = textArg(args, "classId");
  const klass = requestedClass ? await schoolRecord(ctx, schoolId, "classes", requestedClass) : null;
  const { session, term } = await period(ctx, schoolId, args, false);
  const scope = { subjectId: subject._id, classId: klass?._id ?? null, sessionId: session?._id ?? null, termId: term?._id ?? null };
  const { rows, complete } = await scoreImpactReader(ctx, schoolId, subject._id)(scope);
  const students = new Set<Id<"students">>();
  const groups = new Map<string, { classId: Id<"classes">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; students: Set<Id<"students">> }>();
  for (const row of evidenceForSubject(rows, subject._id)) {
    students.add(row.studentId);
    const key = `${row.classId}:${row.sessionId}:${row.termId}`;
    const group = groups.get(key) ?? { classId: row.classId, sessionId: row.sessionId, termId: row.termId, students: new Set<Id<"students">>() };
    group.students.add(row.studentId);
    groups.set(key, group);
  }
  return { scope, complete, affectedStudentCount: students.size,
    breakdown: [...groups.values()].map(({ students: groupStudents, ...group }) => ({ ...group, affectedStudentCount: groupStudents.size })),
    disposition: students.size ? "has_existing_scores_requires_decision" : complete ? "safe_to_deactivate" : "review_incomplete",
    options: students.size ? ["keep_scores", "move_scores", "skip"] : complete ? [] : ["skip"],
  };
}
