import { ConvexError, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { agentUndoStep } from "../schema/v2AgentControl";
import { getAssessmentEditingState, normalizeAssessmentEditingPolicy } from "./academic/assessmentEditingPolicyHelpers";
import { getActiveSession, getActiveTerm } from "./academic/sessionScope";
import { boundedRows } from "./agentMcpReadSupport";
import type { Operation } from "./agentChangeSetAccess";
import { evidenceForSubject, scoreImpactReader } from "./agentScoreImpact";
import { activeStaffMembership } from "./staffAttendanceSupport";

export type UndoStep = Infer<typeof agentUndoStep>;
type AcademicOp = Exclude<Operation, { kind: "propose_invoice_reduction" }>;
type Apply = (ctx: MutationCtx, userId: Id<"users"> | undefined, now: number) => Promise<UndoStep[]>;
export type AcademicPlan = { evidence: unknown; apply?: Apply; conflict?: string;
  scoreWarning?: { affectedStudentCount: number; complete: boolean }; skipped?: boolean; incomplete?: boolean };
const unavailable = "A class, subject, or teacher is not available in this school.";
const incompleteMessage = "The review could not check all related records. Use a smaller change set or review the records in Admin.";

async function checkTeacher(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"users">, form: boolean) {
  const user = await ctx.db.get(id);
  if (!user || user.schoolId !== schoolId || user.isArchived || user.employmentStatus === "departed" ||
      !(user.role === "teacher" || (form && (user.role === "admin" || user.isSchoolAdmin === true)))) return null;
  const membership = await activeStaffMembership(ctx, user);
  return membership ? { id, role: user.role, isSchoolAdmin: user.isSchoolAdmin,
    membershipId: membership._id, membershipVersion: membership.updatedAt } : null;
}

export function academicChangeReader(ctx: QueryCtx, schoolId: Id<"schools">, now: number) {
  const { db } = ctx;
  const scoreScan = scoreImpactReader(ctx, schoolId);
  let session: ReturnType<typeof getActiveSession> | undefined;
  const activeSession = () => session ??= getActiveSession(ctx, schoolId);
  const changeContext = async () => {
    const active = await activeSession();
    const term = active ? await getActiveTerm(ctx, schoolId, active._id) : null;
    const policy = term ? await db.query("assessmentEditingPolicies").withIndex("by_school_session_term", q =>
      q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id)).unique() : null;
    return { active, term, policy };
  };
  let period: ReturnType<typeof changeContext> | undefined;
  let slots: ReturnType<typeof loadSlots> | undefined;
  // Past timetable rows are history. Include yesterday to cover every school time zone.
  const firstDay = new Date(now - 86_400_000).toISOString().slice(0, 10);
  const loadSlots = () => boundedRows(db.query("classTimetableSlots").withIndex("by_school_and_day_and_class_id", q =>
    q.eq("schoolId", schoolId).gte("day", firstDay)), 800);
  const offeringFor = (classId: Id<"classes">, subjectId: Id<"subjects">) =>
    db.query("classSubjects").withIndex("by_class_and_subject", q => q.eq("classId", classId).eq("subjectId", subjectId)).take(2);

  return async (op: AcademicOp): Promise<AcademicPlan> => {
    const { classId } = op;
    const klass = await db.get(classId);
    if (!klass || klass.schoolId !== schoolId || klass.isArchived) return { evidence: null, conflict: unavailable };
    const scan = await scoreScan({ classId, sessionId: null, termId: null });
    const scheduled = await (slots ??= loadSlots());
    const incomplete = !scan.complete || !scheduled.complete;
    const relatedSlots = scheduled.rows.filter(row => row.classId === classId && ("subjectId" in op ? row.subjectId === op.subjectId : true));
    if (op.kind === "assign_class_form_teacher") {
      const active = await activeSession();
      const [teacher, assignment] = await Promise.all([checkTeacher(ctx, schoolId, op.teacherId, true), active
        ? db.query("classSessionFormTeachers").withIndex("by_class_and_session", q => q.eq("classId", classId).eq("sessionId", active._id)).unique() : null]);
      const evidence: unknown[] = [klass, teacher, active, assignment, scan.rows, scan.complete, relatedSlots, scheduled.complete];
      if (!teacher || (assignment && assignment.schoolId !== schoolId)) return { evidence, conflict: unavailable };
      if (!active || active.isArchived) return { evidence, conflict: "Activate an academic session before assigning a form teacher." };
      const narrativeReports = await db.query("issuedNarrativeReports").withIndex("by_classId_and_sessionId", q =>
        q.eq("classId", classId).eq("sessionId", active._id)).take(101);
      evidence.push(narrativeReports.map(row => [row._id, row.issuedAt]));
      if (incomplete || narrativeReports.length > 100) return { evidence, incomplete: true, conflict: incompleteMessage };
      if (klass.formTeacherId === op.teacherId && assignment?.formTeacherId === op.teacherId) return { evidence, skipped: true };
      const previous = await Promise.all([...new Set([klass.formTeacherId, assignment?.formTeacherId])]
        .flatMap(id => id ? [checkTeacher(ctx, schoolId, id, true)] : []));
      evidence.push(previous);
      if (previous.some(row => !row)) return { evidence, conflict: "The previous form teacher is not available for Undo. Review this assignment in Admin." };
      return { evidence, apply: async ({ db: writer }, userId, at) => {
        if (!userId) throw new ConvexError("A linked staff account is required to assign a form teacher.");
        await writer.patch(klass._id, { formTeacherId: op.teacherId, updatedAt: at });
        const patch = { formTeacherId: op.teacherId, updatedAt: at, updatedBy: userId };
        if (assignment) await writer.patch(assignment._id, patch);
        const id = assignment?._id ?? await writer.insert("classSessionFormTeachers", { ...patch, schoolId, classId, sessionId: active._id, createdAt: at });
        return [{ kind: "class", id: klass._id, formTeacherId: klass.formTeacherId, updatedAt: klass.updatedAt },
          { kind: "form", id, before: assignment ? { formTeacherId: assignment.formTeacherId, updatedAt: assignment.updatedAt, updatedBy: assignment.updatedBy } : undefined }];
      } };
    }

    const [subject, offerings, assignments, patterns] = await Promise.all([
      db.get(op.subjectId), offeringFor(classId, op.subjectId),
      boundedRows(db.query("teacherAssignments").withIndex("by_class", q => q.eq("classId", classId)), 150),
      db.query("weeklyTimetablePatterns").withIndex("by_school_and_class_id", q => q.eq("schoolId", schoolId).eq("classId", classId)).take(2),
    ]);
    const offering = offerings[0];
    if (!subject || subject.schoolId !== schoolId || subject.isArchived || offerings.length !== 1 || offering.schoolId !== schoolId)
      return { evidence: null, conflict: unavailable };
    const relatedAssignments = assignments.rows.filter(row => row.subjectId === op.subjectId);
    const scores = evidenceForSubject(scan.rows, op.subjectId);
    const evidence = [klass, subject, offering, relatedAssignments, scores, scan.complete, relatedSlots, scheduled.complete, patterns] as unknown[];
    const snapshot: UndoStep = { kind: "offering", id: offering._id, inactive: offering.inactive, teacherId: offering.teacherId, updatedAt: offering.updatedAt };
    if (relatedAssignments.length > 1 || relatedAssignments.some(row => row.schoolId !== schoolId))
      return { evidence, conflict: "This offering has inconsistent teacher assignments. Review them in Admin." };
    const previous = await Promise.all([...new Set([offering.teacherId, relatedAssignments[0]?.teacherId])]
      .flatMap(id => id ? [checkTeacher(ctx, schoolId, id, false)] : []));
    evidence.push(previous);
    if (op.kind === "assign_subject_teacher" || op.kind === "upsert_staff_subject_assignment") {
      const teacher = await checkTeacher(ctx, schoolId, op.teacherId, false);
      evidence.push(teacher);
      if (!teacher || offering.inactive) return { evidence, conflict: unavailable };
      if (incomplete || !assignments.complete || patterns.length > 1) return { evidence, incomplete: true, conflict: incompleteMessage };
      const assignment = relatedAssignments[0];
      if (offering.teacherId === op.teacherId && assignment?.teacherId === op.teacherId) return { evidence, skipped: true };
      if (previous.some(row => !row)) return { evidence, conflict: "The previous teacher is not available for Undo. Review this assignment in Admin." };
      return { evidence, apply: async ({ db: writer }, _userId, at) => {
        const patch = { teacherId: op.teacherId, updatedAt: at };
        await writer.patch(offering._id, patch);
        if (assignment) await writer.patch(assignment._id, patch);
        const id = assignment?._id ?? await writer.insert("teacherAssignments", { ...patch, schoolId, classId, subjectId: op.subjectId, createdAt: at });
        return [snapshot, { kind: "assignment", id, before: assignment ? { teacherId: assignment.teacherId, updatedAt: assignment.updatedAt } : undefined }];
      } };
    }

    const scoreWarning = { affectedStudentCount: new Set(scores.map(row => row.studentId)).size, complete: scan.complete };
    const result = { evidence, scoreWarning: op.kind === "deactivate_class_subject" ? scoreWarning : undefined,
      incomplete: incomplete || !assignments.complete || patterns.length > 1 };
    if (op.kind === "deactivate_class_subject" && op.scoreHandling === "skip") return { ...result, skipped: true };
    const deactivate = op.kind === "deactivate_class_subject";
    const isMove = op.kind === "deactivate_class_subject" && op.scoreHandling === "move_scores";
    const targetRows = isMove ? await offeringFor(classId, op.targetSubjectId) : [];
    const target = isMove ? await db.get(op.targetSubjectId) : null;
    const targetEvidence = isMove ? evidenceForSubject(scan.rows, op.targetSubjectId) : [];
    const calendar = isMove ? await (period ??= changeContext()) : null;
    const published = scan.rows.filter(row => "report" in row);
    const agg = await readAggregations(ctx, schoolId, classId, isMove ? [op.subjectId, op.targetSubjectId] : [op.subjectId]);
    const active = await activeSession();
    const reportPolicy = active ? await db.query("classSessionReportModes").withIndex("by_classId_and_sessionId", q =>
      q.eq("classId", classId).eq("sessionId", active._id)).unique() : null;
    // Include both sheets even after moving scores, when there are no longer any source rows.
    evidence.push(agg, targetRows, target, targetEvidence, calendar, published.map(row => [row._id, row.issuedAt]), reportPolicy);
    if (result.incomplete || !agg.complete) return { ...result, incomplete: true, conflict: incompleteMessage };
    if (Boolean(offering.inactive) === deactivate && !isMove) return { ...result, skipped: true };
    if (previous.some(row => !row)) return { ...result, conflict: "The previous teacher is not available for Undo. Review this offering in Admin." };
    if (agg.used || (deactivate && (relatedSlots.some(row => !row.cancelled) || patterns[0]?.allocations.some(row => row.classSubjectId === offering._id))))
      return { ...result, conflict: "This subject is used by a timetable or subject group. Update that setup in Admin first." };
    if (deactivate && reportPolicy) return { ...result, conflict: "Review this offering in Admin because the class uses narrative reports." };
    if (deactivate && scores.length && !op.scoreHandling)
      return { ...result, conflict: "Students already have scores. Choose whether to keep, move, or skip them." };
    if (!isMove) return { ...result, apply: async ({ db: writer }, _userId, at) => {
      await writer.patch(offering._id, { inactive: deactivate || undefined, updatedAt: at });
      return [snapshot];
    } };

    const term = calendar?.term;
    const selections = term ? await boundedRows(db.query("studentSubjectSelections").withIndex("by_class_and_session", q =>
      q.eq("classId", classId).eq("sessionId", term.sessionId)), 1_000) : { rows: [], complete: true };
    const issuedNarrative = term ? await db.query("issuedNarrativeReports").withIndex("by_classId_and_sessionId_and_termId", q =>
      q.eq("classId", classId).eq("sessionId", term.sessionId).eq("termId", term._id)).first() : null;
    const mayEdit = getAssessmentEditingState(calendar?.policy ? normalizeAssessmentEditingPolicy(calendar.policy) : null, now).canEdit;
    const termCanMove = !!term && !term.isArchived && !!calendar?.active && !calendar.active.isArchived && mayEdit && !reportPolicy && !issuedNarrative;
    evidence.push(selections, issuedNarrative?._id, termCanMove);
    if (!selections.complete) return { ...result, incomplete: true, conflict: incompleteMessage };
    const targetOffering = targetRows[0];
    if (!target || target.isArchived || target.schoolId !== schoolId || target._id === op.subjectId ||
        targetRows.length !== 1 || targetOffering.schoolId !== schoolId || targetOffering.inactive || offering.inactive)
      return { ...result, conflict: "Choose a different active subject in this class." };
    const draftRows = scores.filter(row => "examRawScore" in row);
    const students = new Set(draftRows.map(row => row.studentId));
    // Include both sheets' current pupils so a transfer after moving scores also blocks Undo.
    const enrolledIds = new Set([...draftRows, ...targetEvidence].filter(row => row.termId === term?._id).map(row => row.studentId));
    if (enrolledIds.size > 200) return { ...result, incomplete: true, conflict: incompleteMessage };
    const enrollment = new Map(await Promise.all([...enrolledIds].sort().map(async id => {
      const student = await db.get(id);
      return [id, student?.schoolId === schoolId && student.classId === classId && !student.isArchived &&
        (!student.enrollmentStatus || student.enrollmentStatus === "active")] as const;
    })));
    evidence.push([...enrollment]);
    if (targetEvidence.some(row => students.has(row.studentId))) return { ...result, conflict: "The destination subject already has scores for affected students." };
    const explicit = new Set(selections.rows.filter(row => row.schoolId === schoolId).map(row => row.studentId));
    const selectedTarget = new Set(selections.rows.filter(row => row.schoolId === schoolId && row.subjectId === target._id).map(row => row.studentId));
    if ([...students].some(id => explicit.has(id) && !selectedTarget.has(id)))
      return { ...result, conflict: "Some affected students have not selected the destination subject." };
    if (!termCanMove || draftRows.length !== scores.length || draftRows.length > 150 || students.size !== draftRows.length ||
        draftRows.some(row => row.termId !== term._id || row.sessionId !== term.sessionId || !enrollment.get(row.studentId)) ||
        published.some(row => row.sessionId === term.sessionId && students.has(row.studentId)))
      return { ...result, conflict: "Only unpublished draft scores in the active, editable term can be moved." };
    return { ...result, apply: async ({ db: writer }, userId, at) => {
      if (!userId) throw new ConvexError("A linked staff account is required to move scores.");
      await writer.patch(offering._id, { inactive: true, updatedAt: at });
      const steps: UndoStep[] = [snapshot];
      for (const row of draftRows) {
        await writer.patch(row._id, { subjectId: target._id, updatedAt: at, updatedBy: userId });
        steps.push({ kind: "score", id: row._id, subjectId: row.subjectId, updatedAt: row.updatedAt, updatedBy: row.updatedBy });
      }
      return steps;
    } };
  };
}

async function readAggregations(ctx: QueryCtx, schoolId: Id<"schools">, classId: Id<"classes">, subjects: Id<"subjects">[]) {
  const groups = await boundedRows(ctx.db.query("classSubjectAggregations").withIndex("by_class", q => q.eq("classId", classId)), 25);
  let complete = groups.complete;
  const active = groups.rows.filter(group => group.schoolId === schoolId && group.isActive);
  const components: Doc<"classSubjectAggregationComponents">[] = [];
  for (const group of active) {
    const members = await boundedRows(ctx.db.query("classSubjectAggregationComponents").withIndex("by_aggregation", q => q.eq("aggregationId", group._id)), 20);
    complete &&= members.complete;
    components.push(...members.rows);
  }
  return { complete, used: active.some(group => subjects.includes(group.umbrellaSubjectId)) ||
    components.some(row => subjects.includes(row.componentSubjectId)) };
}

export async function restoreAcademicSteps(ctx: MutationCtx, steps: UndoStep[]) {
  for (const step of steps) {
    switch (step.kind) {
      case "offering": await ctx.db.patch(step.id, { inactive: step.inactive, teacherId: step.teacherId, updatedAt: step.updatedAt }); break;
      case "class": await ctx.db.patch(step.id, { formTeacherId: step.formTeacherId, updatedAt: step.updatedAt }); break;
      case "score": await ctx.db.patch(step.id, { subjectId: step.subjectId, updatedAt: step.updatedAt, updatedBy: step.updatedBy }); break;
      case "form": if (step.before) await ctx.db.patch(step.id, step.before); else await ctx.db.delete(step.id); break;
      case "assignment": if (step.before) await ctx.db.patch(step.id, step.before); else await ctx.db.delete(step.id); break;
    }
  }
}

export async function previousTeachersAvailable(ctx: QueryCtx, schoolId: Id<"schools">, steps: UndoStep[]) {
  for (const step of steps) {
    const id = step.kind === "offering" ? step.teacherId : step.kind === "assignment" ? step.before?.teacherId
      : step.kind === "class" ? step.formTeacherId : step.kind === "form" ? step.before?.formTeacherId : undefined;
    if (id && !await checkTeacher(ctx, schoolId, id, step.kind === "class" || step.kind === "form")) return false;
  }
  return true;
}
