import { ConvexError, v, type ObjectType } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { loadReportCardPeriod } from "./reportCardLiveContext";
import { getActiveSession, getActiveTerm } from "./sessionScope";
import { studentPeriodClasses } from "./studentClassMembership";

export const periodArgs = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
};
export const classArgs = { ...periodArgs, classId: v.id("classes") };
export const studentArgs = { ...classArgs, studentId: v.id("students") };
export const MAX_HISTORICAL_SUBJECTS = 100;
export type Period = ObjectType<typeof periodArgs>;
export type ClassPeriod = ObjectType<typeof classArgs>;
export type StudentPeriod = ObjectType<typeof studentArgs>;

export const recoverySteps = {
  policy_missing: { message: "No grading rules have been saved for this term.", nextStep: "previewHistoricalGradingPolicyRecovery" },
  enrollment_missing: { message: "Confirm this student's class and term against the school's original register.", nextStep: "previewHistoricalEnrollmentRecovery" },
  subjects_missing: { message: "Confirm the subjects this student took in this class and term.", nextStep: "previewHistoricalEnrollmentRecovery" },
  enrollment_conflict: { message: "The student's class, school, or subject records disagree. Check the original records before proceeding.", nextStep: "review_original_enrollment_records" },
  enrollment_already_confirmed: { message: "Historical enrollment was already confirmed. Recovery will not replace it.", nextStep: "review_confirmed_enrollment" },
  recorded_grade_changed: { message: "A recorded grade no longer matches the grade that was reviewed. Check the original marks and grade records.", nextStep: "review_original_grade_records" },
  confirmation_required: { message: "This term is no longer active. Confirm historical recovery before certifying or releasing reports.", nextStep: "confirm_inactive_period_recovery" },
  scores_incomplete: { message: "Some confirmed subjects do not have complete scores. Find and reconcile the original marks before certifying.", nextStep: "review_original_scores" },
  report_mode_conflict: { message: "This class or student has a narrative report for this period. Review the report type before proceeding.", nextStep: "review_report_type" },
  scoring_rules_conflict: { message: "The saved marks use different scoring limits. Verify the original scoring rules before issuing this report.", nextStep: "review_original_scores" },
  report_not_certified: { message: "Review and certify this student's report before release.", nextStep: "previewHistoricalCertification" },
  issued_report_conflict: { message: "The issued report does not match the reviewed historical records. Review the original report with the school. The issued copy has not changed.", nextStep: "review_issued_report" },
  exclusions_need_review: { message: "Existing release exclusions must be resolved before releasing the complete historical register.", nextStep: "review_existing_exclusions" },
  roster_not_confirmed: { message: "Check the complete class register, including students with no scores, and confirm the exact student list.", nextStep: "review_complete_class_register" },
  releases_paused: { message: "This school has paused report releases.", nextStep: "review_release_controls" },
  already_released: { message: "This class already has a release or a scheduled release for this term.", nextStep: "review_existing_release" },
} as const;
export type RecoveryCode = keyof typeof recoverySteps;
export const blocker = (code: RecoveryCode): {
  code: RecoveryCode; message: string; nextStep: (typeof recoverySteps)[RecoveryCode]["nextStep"];
} => ({ code, ...recoverySteps[code] });

export async function recoveryDigest(content: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function loadHistoricalPeriod(ctx: QueryCtx, args: Period) {
  const period = await loadReportCardPeriod(ctx, args);
  if (period.school.status !== "active" || !period.historicalWithoutPolicy) {
    throw new ConvexError("Choose an inactive or completed term in an active school.");
  }
  const [activeSession, activeTerm] = await Promise.all([
    getActiveSession(ctx, args.schoolId),
    period.session.isActive ? getActiveTerm(ctx, args.schoolId, args.sessionId) : null,
  ]);
  if (!period.session.isArchived && !period.term.isArchived && (
    activeSession && activeSession.startDate < period.session.startDate ||
    activeTerm && activeTerm.startDate < period.term.startDate
  )) throw new ConvexError("Upcoming terms are not eligible for historical recovery.");
  return period;
}

export async function loadHistoricalClass(ctx: QueryCtx, args: ClassPeriod) {
  const [period, klass] = await Promise.all([loadHistoricalPeriod(ctx, args), ctx.db.get(args.classId)]);
  if (!klass || klass.schoolId !== args.schoolId) throw new ConvexError("Class not found in this school.");
  return { ...period, klass };
}

export function readHistoricalPolicy(ctx: QueryCtx, args: Period) {
  return ctx.db.query("historicalReportGradingPolicies").withIndex("by_school_and_session_and_term", q =>
    q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId).eq("termId", args.termId)).unique();
}

export async function readHistoricalStudent(ctx: QueryCtx, args: StudentPeriod) {
  const [student, enrollment, scores, historicalTotals, issued] = await Promise.all([
    ctx.db.get(args.studentId),
    ctx.db.query("historicalReportEnrollments").withIndex("by_school_and_student_and_session_and_term", q =>
      q.eq("schoolId", args.schoolId).eq("studentId", args.studentId)
        .eq("sessionId", args.sessionId).eq("termId", args.termId)).take(2),
    ctx.db.query("assessmentRecords").withIndex("by_student_and_term", q => q.eq("schoolId", args.schoolId)
      .eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", args.termId))
      .take(MAX_HISTORICAL_SUBJECTS + 1),
    ctx.db.query("historicalTermTotals").withIndex("by_student_and_session", q => q.eq("schoolId", args.schoolId)
      .eq("studentId", args.studentId).eq("sessionId", args.sessionId)).take(3 * MAX_HISTORICAL_SUBJECTS + 1),
    resolveStudentTermIssuedReports(ctx, { ...args, expectedSchoolId: args.schoolId, expectedClassId: args.classId }),
  ]);
  const user = student?.schoolId === args.schoolId ? await ctx.db.get(student.userId) : null;
  const owned = student?.schoolId === args.schoolId && user?.schoolId === args.schoolId && user.role === "student";
  const historicalClasses = owned && student ? await studentPeriodClasses(ctx, { ...args, student }) : [];
  const prior = enrollment[0] ?? null;
  const termTotals = historicalTotals.filter(row => row.termId === args.termId);
  const conflict = !owned || enrollment.length > 1 || (prior !== null && prior.classId !== args.classId) ||
    scores.length > MAX_HISTORICAL_SUBJECTS || scores.some(score => score.classId !== args.classId) ||
    new Set(scores.map(score => score.subjectId)).size !== scores.length ||
    historicalTotals.length > 3 * MAX_HISTORICAL_SUBJECTS || termTotals.some(total => total.classId !== args.classId) ||
    historicalClasses.some(classId => classId !== args.classId) || issued.status === "conflict";
  return {
    student: owned ? student : null, user: owned ? user : null, prior,
    scores: scores.sort((a, b) => a.subjectId.localeCompare(b.subjectId)), termTotals, issued, historicalClasses, conflict,
  };
}

export type HistoricalStudent = Awaited<ReturnType<typeof readHistoricalStudent>>;

export async function subjectEvidenceMissing(ctx: QueryCtx, args: ClassPeriod, ids: Id<"subjects">[],
  { scores, termTotals, issued }: HistoricalStudent) {
  if (!ids.length || ids.length > MAX_HISTORICAL_SUBJECTS) return true;
  const selected = new Set(ids);
  if (selected.size !== ids.length || [...scores, ...termTotals].some(row => !selected.has(row.subjectId)) ||
      (issued.status === "active" && issued.active.report.results.some(row => !selected.has(row.subjectId)))) return true;
  const subjects = await Promise.all(ids.map(id => ctx.db.get(id)));
  return subjects.some(subject => subject?.schoolId !== args.schoolId);
}

export function changedRecordedGrade(prior: Doc<"historicalReportEnrollments">, scores: Doc<"assessmentRecords">[]) {
  return prior.recordedGrades.some(grade => !scores.some(score => score._id === grade.scoreId &&
    score.subjectId === grade.subjectId && score.total === grade.total &&
    score.gradeLetter === grade.gradeLetter && score.remark === grade.remark));
}
