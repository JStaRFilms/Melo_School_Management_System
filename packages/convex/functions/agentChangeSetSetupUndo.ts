import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordStudentEnrollmentEvent } from "./academic/studentLifecycle";
import type { UndoStep } from "./agentChangeSetAcademics";
import { boundedRows } from "./agentMcpReadSupport";

type CreatedStep = Extract<UndoStep, { kind: `created_${string}` }>;
export const isCreatedStep = (step: UndoStep): step is CreatedStep => step.kind.startsWith("created_");

export async function createdState(ctx: QueryCtx, step: CreatedStep) {
  if (step.kind === "created_student") {
    const [student, user] = await Promise.all([ctx.db.get(step.id), ctx.db.get(step.userId)]);
    const period = student?.currentEnrollmentPeriodId ? await ctx.db.get(student.currentEnrollmentPeriodId) : null;
    return [student, user, period];
  }
  const row = await ctx.db.get(step.id);
  return step.kind === "created_class" ? [row, step.capacityId ? await ctx.db.get(step.capacityId) : null] : [row];
}

export function setupUndoReader(ctx: QueryCtx, schoolId: Id<"schools">) {
  const { db } = ctx;
  // Some references have no index by the specific record. Share bounded school scans
  // across the batch and refuse Undo when a scan cannot prove absence.
  const loadSlots = () => boundedRows(db.query("classTimetableSlots").withIndex("by_school", q => q.eq("schoolId", schoolId)), 1_000);
  const loadScores = () => boundedRows(db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", schoolId)), 1_000);
  const loadInvoices = () => boundedRows(db.query("studentInvoices").withIndex("by_school", q => q.eq("schoolId", schoolId)), 500);
  const loadGroups = () => boundedRows(db.query("classSubjectAggregations").withIndex("by_school", q => q.eq("schoolId", schoolId)), 500);
  const loadTeachers = () => boundedRows(db.query("teacherAssignments").withIndex("by_school", q => q.eq("schoolId", schoolId)), 800);
  const loadCapacities = () => boundedRows(db.query("classSeatCapacities").withIndex("by_school", q => q.eq("schoolId", schoolId)), 500);
  const loadWaitlist = () => boundedRows(db.query("admissionsWaitlist").withIndex("by_school", q => q.eq("schoolId", schoolId)), 500);
  const loadCards = () => boundedRows(db.query("issuedReportCards").withIndex("by_school", q => q.eq("schoolId", schoolId)), 200);
  const loadHistorical = () => boundedRows(db.query("historicalTermTotals").withIndex("by_school", q => q.eq("schoolId", schoolId)), 800);
  const loadNarratives = () => boundedRows(db.query("issuedNarrativeReports").withIndex("by_school", q => q.eq("schoolId", schoolId)), 200);
  let slots: ReturnType<typeof loadSlots> | undefined;
  let scores: ReturnType<typeof loadScores> | undefined;
  let invoices: ReturnType<typeof loadInvoices> | undefined;
  let groups: ReturnType<typeof loadGroups> | undefined;
  let teachers: ReturnType<typeof loadTeachers> | undefined;
  let capacities: ReturnType<typeof loadCapacities> | undefined;
  let waitlist: ReturnType<typeof loadWaitlist> | undefined;
  let cards: ReturnType<typeof loadCards> | undefined;
  let historical: ReturnType<typeof loadHistorical> | undefined;
  let narratives: ReturnType<typeof loadNarratives> | undefined;
  const unavailable = "A record created by this batch is no longer available.";
  const incomplete = "Melo couldn’t check all related records. Review the change in Admin.";
  const noReference = <T>(scan: { complete: boolean; rows: T[] }, matches: (row: T) => boolean, reason: string) =>
    scan.rows.some(matches) ? reason : !scan.complete ? incomplete : null;

  return async (step: CreatedStep): Promise<string | null> => {
    const { id } = step;
    if (step.kind === "created_fee_plan") {
      const plan = await db.get(step.id);
      if (!plan || plan.schoolId !== schoolId) return unavailable;
      if (plan.isActive) return "This fee plan is now active. Undo can only remove an inactive draft.";
      if (await db.query("feePlanApplications").withIndex("by_fee_plan", q => q.eq("feePlanId", step.id)).first())
        return "This fee plan has been applied. Undo can’t remove it.";
      return noReference(await (invoices ??= loadInvoices()), row => row.feePlanId === id, "A bill uses this fee plan. Undo can’t remove it.");
    }

    if (step.kind === "created_student") {
      const student = await db.get(step.id);
      if (!student || student.schoolId !== schoolId || student.userId !== step.userId) return unavailable;
      const studentId = step.id;
      const [profiles, ...dependencies] = await Promise.all([
        db.query("students").withIndex("by_school_and_user", q => q.eq("schoolId", schoolId).eq("userId", step.userId)).take(2),
        db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", studentId)).first(),
        db.query("assessmentRecords").withIndex("by_student_and_session", q => q.eq("schoolId", schoolId).eq("studentId", studentId)).first(),
        db.query("attendanceDaily").withIndex("by_school_and_student_and_date_key", q => q.eq("schoolId", schoolId).eq("studentId", studentId)).first(),
        db.query("reportCardAttendanceStudentValues").withIndex("by_student_session_term", q => q.eq("studentId", studentId)).first(),
        db.query("reportCardManualAdjustments").withIndex("by_student_and_report_term", q => q.eq("schoolId", schoolId).eq("studentId", studentId)).first(),
        db.query("reportCardComments").withIndex("by_student_session_term", q => q.eq("studentId", studentId)).first(),
        db.query("gateEvents").withIndex("by_school_and_student_and_captured_at", q => q.eq("schoolId", schoolId).eq("studentId", studentId)).first(),
        db.query("studentSubjectSelections").withIndex("by_student", q => q.eq("studentId", studentId)).first(),
        db.query("studentTransfers").withIndex("by_student", q => q.eq("studentId", studentId)).first(),
        db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", studentId)).first(),
        db.query("issuedNarrativeReports").withIndex("by_studentId_and_sessionId_and_termId", q => q.eq("studentId", studentId)).first(),
        db.query("historicalTermTotals").withIndex("by_student_and_session", q => q.eq("schoolId", schoolId).eq("studentId", studentId)).first(),
        db.query("branchMemberships").withIndex("by_legacy_user", q => q.eq("legacyUserId", step.userId)).first(),
        db.query("familyMembers").withIndex("by_parent_user", q => q.eq("parentUserId", step.userId)).first(),
      ]);
      return dependencies.some(Boolean) || profiles.length !== 1 ? "This student has linked records. Undo can’t remove the student." : null;
    }

    if (step.kind === "created_class") {
      const dependencies = await Promise.all([
        db.query("students").withIndex("by_class", q => q.eq("classId", step.id)).first(),
        db.query("classSubjects").withIndex("by_class", q => q.eq("classId", step.id)).first(),
        db.query("classSessionFormTeachers").withIndex("by_class_and_session", q => q.eq("classId", step.id)).first(),
        db.query("studentInvoices").withIndex("by_school_and_class", q => q.eq("schoolId", schoolId).eq("classId", step.id)).first(),
        db.query("feePlanApplications").withIndex("by_class_session_term", q => q.eq("classId", step.id)).first(),
        db.query("weeklyTimetablePatterns").withIndex("by_school_and_class_id", q => q.eq("schoolId", schoolId).eq("classId", step.id)).first(),
        db.query("studentSubjectSelections").withIndex("by_class", q => q.eq("classId", step.id)).first(),
        db.query("classSubjectAggregations").withIndex("by_class", q => q.eq("classId", step.id)).first(),
      ]);
      const reason = "This class has linked records. Undo can’t remove the class.";
      if (dependencies.some(Boolean)) return reason;
      return noReference(await (slots ??= loadSlots()), row => row.classId === id, reason) ??
        noReference(await (scores ??= loadScores()), row => row.classId === id, reason) ??
        noReference(await (teachers ??= loadTeachers()), row => row.classId === id, reason) ??
        noReference(await (capacities ??= loadCapacities()), row => row.classId === id && row._id !== step.capacityId, reason) ??
        noReference(await (waitlist ??= loadWaitlist()), row => row.classId === id, reason);
    }

    const offering = step.kind === "created_offering" ? await db.get(step.id) : null;
    if (step.kind === "created_offering" && (!offering || offering.schoolId !== schoolId)) return unavailable;
    const subjectId = offering?.subjectId ?? id;
    const classId = offering?.classId;
    const matches = (row: { classId: Id<"classes">; subjectId: Id<"subjects"> }) =>
      row.subjectId === subjectId && (!classId || row.classId === classId);
    const reason = offering ? "This offering has linked records. Undo can’t remove it." : "This subject has linked records. Undo can’t remove it.";
    if (step.kind === "created_subject") {
      const [link, component, selection] = await Promise.all([
        db.query("classSubjects").withIndex("by_subject", q => q.eq("subjectId", step.id)).first(),
        db.query("classSubjectAggregationComponents").withIndex("by_component_subject", q => q.eq("componentSubjectId", step.id)).first(),
        db.query("studentSubjectSelections").withIndex("by_subject", q => q.eq("subjectId", step.id)).first(),
      ]);
      if (link || component || selection) return reason;
    }
    if (offering) {
      const [patterns, selections] = await Promise.all([
        boundedRows(db.query("weeklyTimetablePatterns").withIndex("by_school_and_class_id", q =>
          q.eq("schoolId", schoolId).eq("classId", offering.classId)), 2),
        boundedRows(db.query("studentSubjectSelections").withIndex("by_class", q => q.eq("classId", offering.classId)), 1_000),
      ]);
      const used = noReference(patterns, row => row.allocations.some(item => item.classSubjectId === id), reason) ?? noReference(selections, matches, reason);
      if (used) return used;
    }
    const classMatches = (row: { classId: Id<"classes"> }) => !classId || row.classId === classId;
    return noReference(await (slots ??= loadSlots()), matches, reason) ?? noReference(await (scores ??= loadScores()), matches, reason) ??
      noReference(await (teachers ??= loadTeachers()), matches, reason) ?? noReference(await (historical ??= loadHistorical()), matches, reason) ??
      noReference(await (groups ??= loadGroups()), row => classMatches(row) && row.umbrellaSubjectId === subjectId, reason) ??
      noReference(await (cards ??= loadCards()), row => classMatches(row) && row.report.results.some(item => item.subjectId === subjectId), reason) ??
      noReference(await (narratives ??= loadNarratives()), row => classMatches(row) && row.snapshot.subjects.some(item => item.subjectId === subjectId), reason);
  };
}

export async function undoCreatedRecords(ctx: MutationCtx, steps: CreatedStep[], actorUserId?: Id<"users">) {
  for (const step of steps) {
    if (step.kind === "created_class" && step.capacityId) await ctx.db.delete(step.capacityId);
    if (step.kind === "created_student") {
      const student = await ctx.db.get(step.id);
      const period = student?.currentEnrollmentPeriodId ? await ctx.db.get(student.currentEnrollmentPeriodId) : null;
      if (!student || !period) throw new ConvexError("The student's enrollment history needs review before Undo.");
      // Remove the unused live records without erasing the admission event or reusing its number.
      // Closing the original period also applies the canonical headcount decrement.
      const { classId, className, sessionId, sessionName, termId, termName } = period;
      await recordStudentEnrollmentEvent(ctx, student, { type: "withdraw", afterStatus: "withdrawn", reason: "Agent Control enrollment undone",
        context: { classId, className, sessionId, sessionName, termId, termName }, actorUserId });
      await ctx.db.delete(step.userId);
    }
    await ctx.db.delete(step.id);
  }
}
