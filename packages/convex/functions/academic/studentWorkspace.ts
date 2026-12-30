import { ConvexError, v } from "convex/values";
import { formatClassDisplayName } from "@school/shared/name-format";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import type { Doc, Id } from "../../_generated/dataModel";
import { query, type QueryCtx } from "../../_generated/server";
import { activeTermId, effectiveCapacity } from "../admissions/capacityPolicy";
import { requireCapability } from "./rbac";
import { getActiveSession } from "./sessionScope";
import { classifySessionPhase, isStudentPromotionSupersededByDeparture, listActiveStudentsInClassForSession, studentMembershipReadBudget, type MembershipRead } from "./studentClassMembership";
import { portalAccountState } from "./studentEnrollment";
import { getReadableUserName } from "./studentNameCompat";
import { getSafeReportImageUrl } from "./assetStorageBoundary";

const scope = { schoolId: v.id("schools"), sessionId: v.id("academicSessions") };

async function workspaceSession(ctx: QueryCtx, args: { schoolId: Id<"schools">; sessionId: Id<"academicSessions"> }) {
  await requireCapability(ctx, args.schoolId, "enrollment.intakes.manage");
  const [session, activeSession] = await Promise.all([ctx.db.get(args.sessionId), getActiveSession(ctx, args.schoolId)]);
  if (session?.schoolId !== args.schoolId || session.isArchived) throw new ConvexError("This session is not available in your branch.");
  return { session, activeSession };
}

function familyLinks(ctx: QueryCtx, schoolId: Id<"schools">, read: MembershipRead, withPortal: boolean) {
  const cache = new Map<Id<"families">, Promise<{ linked: boolean; portal: boolean }>>();
  async function load(familyId: Id<"families">) {
    const family = await ctx.db.get(familyId);
    if (family?.schoolId !== schoolId) return { linked: false, portal: false };
    const members = await read(ctx.db.query("familyMembers").withIndex("by_family", q => q.eq("familyId", familyId)), 16);
    let linked = false;
    for (const member of members) {
      if (member.schoolId !== schoolId) continue;
      const guardian = await ctx.db.get(member.parentUserId);
      if (guardian?.schoolId !== schoolId || guardian.isArchived || guardian.role === "student") continue;
      linked = true;
      if (!withPortal || await portalAccountState(ctx, guardian) === "provisioned") return { linked: true, portal: withPortal };
    }
    return { linked, portal: false };
  }
  return (familyId: Id<"families"> | undefined) => {
    if (!familyId) return Promise.resolve({ linked: false, portal: false });
    let result = cache.get(familyId);
    if (!result) {
      result = load(familyId);
      cache.set(familyId, result);
    }
    return result;
  };
}

async function classOverviewSetup(ctx: QueryCtx, klass: Doc<"classes">, session: Doc<"academicSessions">,
  activeSession: Doc<"academicSessions"> | null, read: MembershipRead, guardian: ReturnType<typeof familyLinks>,
  subjectCache: Map<Id<"subjects">, Promise<Doc<"subjects"> | null>>) {
  const { _id: classId, schoolId } = klass;
  const sessionId = session._id;
  const historical = classifySessionPhase(session, activeSession) === "historical";
  const roster = await listActiveStudentsInClassForSession(ctx, { schoolId, classId, session, activeSession, read });
  if (!roster.length) return { roster: [] };
  const offered = historical ? null : await loadOfferedSubjects(ctx, classId, schoolId, read);
  const loadSubject = (id: Id<"subjects">) => {
    let entry = subjectCache.get(id);
    if (!entry) {
      entry = ctx.db.get(id);
      subjectCache.set(id, entry);
    }
    return entry;
  };
  const isValidSelection = async (row: Doc<"studentSubjectSelections">) => {
    if (row.schoolId !== schoolId) return false;
    if (offered) return offered.has(row.subjectId);
    return (await loadSubject(row.subjectId))?.schoolId === schoolId;
  };
  const hasAnySubject = async (studentId: Id<"students">) => {
    if (offered && offered.size === 0) return false;
    const baseQuery = () => ctx.db.query("studentSubjectSelections")
      .withIndex("by_student_and_class_and_session", q => q.eq("studentId", studentId).eq("classId", classId).eq("sessionId", sessionId));
    const first = await baseQuery().first();
    if (!first) return false;
    if (await isValidSelection(first)) return true;
    const all = await read(baseQuery(), 100);
    for (const row of all) {
      if (row._id !== first._id && await isValidSelection(row)) return true;
    }
    return false;
  };
  const students = await Promise.all(roster.map(async ({ student, user }) => {
    const [family, hasSubjects] = await Promise.all([guardian(student.familyId), hasAnySubject(student._id)]);
    return { student, user, hasSubjects, hasGuardianLink: family.linked, hasPortal: family.portal };
  }));
  return { roster: students };
}

async function classSetup(ctx: QueryCtx, klass: Doc<"classes">, session: Doc<"academicSessions">,
  activeSession: Doc<"academicSessions"> | null, read: MembershipRead, guardian: ReturnType<typeof familyLinks>) {
  const { _id: classId, schoolId } = klass;
  const sessionId = session._id;
  const historical = classifySessionPhase(session, activeSession) === "historical";
  const roster = await listActiveStudentsInClassForSession(ctx, { schoolId, classId, session, activeSession, read });
  const [selections, offered] = await Promise.all([
    roster.length ? read(ctx.db.query("studentSubjectSelections").withIndex("by_class_and_session", q => q.eq("classId", classId).eq("sessionId", sessionId)), 4_000) : [],
    historical ? null : loadOfferedSubjects(ctx, classId, schoolId, read),
  ]);
  // Current class offerings are not evidence of what was offered in an older session.
  const available = offered ?? new Set((await Promise.all([...new Set(selections.filter(row => row.schoolId === schoolId)
    .map(row => row.subjectId))].map(id => ctx.db.get(id)))).flatMap(row => row?.schoolId === schoolId ? [row._id] : []));
  const subjectsByStudent = new Map<Id<"students">, Set<Id<"subjects">>>();
  for (const row of selections) {
    if (row.schoolId !== schoolId || !available.has(row.subjectId)) continue;
    const selected = subjectsByStudent.get(row.studentId) ?? new Set<Id<"subjects">>();
    selected.add(row.subjectId);
    subjectsByStudent.set(row.studentId, selected);
  }
  const students = await Promise.all(roster.map(async ({ student, user }) => {
    const family = await guardian(student.familyId);
    const subjectCount = subjectsByStudent.get(student._id)?.size ?? 0;
    return { student, user, subjectCount, hasGuardianLink: family.linked, hasPortal: family.portal };
  }));
  return { roster: students, classSubjectCount: offered?.size ?? null };
}

async function loadOfferedSubjects(ctx: QueryCtx, classId: Id<"classes">, schoolId: Id<"schools">, read: MembershipRead) {
  const offerings = await read(ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", classId)), 200);
  const subjects = await Promise.all([...new Set(offerings.filter(row => row.schoolId === schoolId && !row.inactive).map(row => row.subjectId))]
    .map(id => ctx.db.get(id)));
  return new Set(subjects.flatMap(subject => subject?.schoolId === schoolId && !subject.isArchived ? [subject._id] : []));
}

export const getStudentsOverview = query({
  args: { ...scope, termId: v.optional(v.id("academicTerms")) },
  handler: async (ctx, { schoolId, sessionId, termId }) => {
    const { session, activeSession } = await workspaceSession(ctx, { schoolId, sessionId });
    const [school, term] = await Promise.all([ctx.db.get(schoolId), termId ? ctx.db.get(termId) : null]);
    const portalEnabled = resolveSchoolModuleFeatures(school?.features).familyPortal;
    if (termId && (term?.schoolId !== schoolId || term.sessionId !== sessionId || term.isArchived))
      throw new ConvexError("This term is not available in your branch.");
    const capacityTermId = termId ?? (session.isActive ? await activeTermId(ctx, schoolId, sessionId) : undefined);
    const read = studentMembershipReadBudget(28_000);
    const [classes, branchStudents, teachers] = await Promise.all([
      read(ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)), 150),
      read(ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)), 1_600),
      read(ctx.db.query("classSessionFormTeachers").withIndex("by_school_and_session", q => q.eq("schoolId", schoolId).eq("sessionId", sessionId)), 150),
    ]);
    const teacherIds = new Map(teachers.map(row => [row.classId, row.formTeacherId]));
    const guardian = familyLinks(ctx, schoolId, read, portalEnabled);
    const active = new Map<Id<"students">, Doc<"students">>();
    const needsSetup = new Set<Id<"students">>();
    const guardianLinked = new Set<Id<"students">>();
    const portalCovered = new Set<Id<"students">>();
    const promotedStudents = new Set<Id<"students">>();
    const subjectCache = new Map<Id<"subjects">, Promise<Doc<"subjects"> | null>>();
    const breakdown = [];
    for (const klass of classes) {
      if (klass.isArchived) continue;
      const { roster } = await classOverviewSetup(ctx, klass, session, activeSession, read, guardian, subjectCache);
      let missingSubjectsCount = 0;
      let missingGuardianCount = 0;
      const rosterById = new Map<Id<"students">, Doc<"students">>();
      for (const row of roster) {
        const id = row.student._id;
        rosterById.set(id, row.student);
        active.set(id, row.student);
        if (!row.hasSubjects) missingSubjectsCount++;
        if (!row.hasGuardianLink) missingGuardianCount++;
        if (!row.hasSubjects || !row.hasGuardianLink) needsSetup.add(id);
        if (row.hasGuardianLink) guardianLinked.add(id);
        if (row.hasPortal) portalCovered.add(id);
      }
      const teacherId = teacherIds.get(klass._id) ?? (session.isActive ? klass.formTeacherId : undefined);
      const [teacher, capacity, arrivals] = await Promise.all([
        teacherId ? ctx.db.get(teacherId) : null,
        effectiveCapacity(ctx, { schoolId, academicSessionId: sessionId, classId: klass._id, termId: capacityTermId }),
        rosterById.size
          ? read(ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", q => q.eq("toClassId", klass._id).eq("toSessionId", sessionId)), 1_600)
          : [],
      ]);
      const matchingArrivals = arrivals.filter(row => row.schoolId === schoolId && rosterById.has(row.studentId));
      await Promise.all(matchingArrivals.map(async arrival => {
        if (!await isStudentPromotionSupersededByDeparture(ctx, arrival)) {
          promotedStudents.add(arrival.studentId);
        }
      }));
      breakdown.push({ classId: klass._id, name: formatClassDisplayName(klass),
        formTeacherName: teacher?.schoolId === schoolId && !teacher.isArchived && teacher.employmentStatus !== "departed"
          ? getReadableUserName(teacher).displayName : null,
        enrolledCount: roster.length, seatCapacity: capacity?.seatLimit ?? null, missingSubjectsCount, missingGuardianCount,
        readiness: !roster.length ? "empty" as const : missingSubjectsCount || missingGuardianCount ? "needsSetup" as const : "ready" as const,
      });
    }
    const firstEvents = await Promise.all([...active.values()].map(student =>
      ctx.db.query("studentEnrollmentEvents").withIndex("by_student_revision", q => q.eq("studentId", student._id).eq("revision", 1)).first(),
    ));
    const newIntakes = firstEvents.filter(firstEvent =>
      firstEvent?.schoolId === schoolId && firstEvent.type === "admitted" && firstEvent.sessionId === sessionId,
    ).length;
    const promoted = promotedStudents.size;
    return {
      activeStudents: active.size, activeClasses: breakdown.length, needsSetup: needsSetup.size,
      inactive: branchStudents.filter(row => row.isArchived || row.enrollmentStatus === "graduated" || row.enrollmentStatus === "withdrawn").length,
      classes: breakdown.sort((a, b) => b.enrolledCount - a.enrolledCount || a.name.localeCompare(b.name)),
      sessionSnapshot: { guardianLinked: guardianLinked.size, portalEnabled, portalCovered: portalCovered.size,
        portalPercent: portalEnabled && active.size ? Math.round(portalCovered.size / active.size * 100) : null, newIntakes, promoted },
    };
  },
});

export const getClassRoster = query({
  args: { ...scope, classId: v.id("classes") },
  handler: async (ctx, { schoolId, classId, sessionId }) => {
    const { session, activeSession } = await workspaceSession(ctx, { schoolId, sessionId });
    const klass = await ctx.db.get(classId);
    if (klass?.schoolId !== schoolId || klass.isArchived) throw new ConvexError("This class is not available in your branch.");
    const read = studentMembershipReadBudget();
    const { roster, classSubjectCount } = await classSetup(ctx, klass, session, activeSession, read, familyLinks(ctx, schoolId, read, false));
    const students = await Promise.all(roster.map(async ({ student, user, subjectCount, hasGuardianLink }) => ({
      studentId: student._id, name: getReadableUserName(user).displayName || "Unnamed student", admissionNumber: student.admissionNumber,
      photoUrl: await getSafeReportImageUrl(ctx, student.photoStorageId), subjectCount, hasGuardianLink,
      status: !subjectCount ? "missingSubjects" as const : !hasGuardianLink ? "missingGuardian" as const : "ready" as const,
    })));
    students.sort((a, b) => a.name.localeCompare(b.name) || a.admissionNumber.localeCompare(b.admissionNumber));
    return { classSubjectCount, students, activeStudents: students.length,
      needsSetup: students.filter(row => row.status !== "ready").length,
      guardianLinked: students.filter(row => row.hasGuardianLink).length };
  },
});
