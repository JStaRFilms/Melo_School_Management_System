import { ConvexError, v, type ObjectType } from "convex/values";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import {
  blocker, changedRecordedGrade, classArgs, loadHistoricalClass, readHistoricalPolicy, readHistoricalStudent,
  MAX_HISTORICAL_SUBJECTS, recoveryDigest, subjectEvidenceMissing, type ClassPeriod, type HistoricalStudent, type StudentPeriod,
} from "./historicalRecoveryEvidence";
import { compareReportCardDrift } from "./reportCardDrift";
import { calculateLiveReportCard } from "./reportCardLive";
import { loadNarrativeReportGuards, loadReportCardClassPeriod } from "./reportCardLiveContext";
import { activePublicationFor, isActiveExclusion, MAX_ROSTER, readTupleExclusions, releaseControl, validIssued } from "./resultPublication";

const MAX_CLASS_SCORE_ROWS = 4096;
type Blocker = ReturnType<typeof blocker>;

async function candidatesForClass(ctx: QueryCtx, args: ClassPeriod) {
  const [scores, historicalTotals, issued, enrollment] = await Promise.all([
    ctx.db.query("assessmentRecords").withIndex("by_sheet", q => q.eq("schoolId", args.schoolId)
      .eq("sessionId", args.sessionId).eq("termId", args.termId).eq("classId", args.classId)).take(MAX_CLASS_SCORE_ROWS + 1),
    ctx.db.query("historicalTermTotals").withIndex("by_class_session_term", q => q.eq("classId", args.classId)
      .eq("sessionId", args.sessionId).eq("termId", args.termId)).take(MAX_CLASS_SCORE_ROWS + 1),
    ctx.db.query("issuedReportCards").withIndex("by_class_and_session_and_term", q => q.eq("classId", args.classId)
      .eq("sessionId", args.sessionId).eq("termId", args.termId)).take(MAX_CLASS_SCORE_ROWS + 1),
    ctx.db.query("historicalReportEnrollments").withIndex("by_school_and_class_and_session_and_term", q =>
      q.eq("schoolId", args.schoolId).eq("classId", args.classId).eq("sessionId", args.sessionId).eq("termId", args.termId))
      .take(MAX_ROSTER + 1),
  ]);
  const ids = [...new Set([...scores, ...historicalTotals, ...issued.filter(row => row.releaseKind !== "midterm_ca"), ...enrollment]
    .map(row => row.studentId))].sort();
  if (historicalTotals.some(row => row.schoolId !== args.schoolId)) throw new ConvexError(blocker("enrollment_conflict").message);
  if (ids.length > MAX_ROSTER || [scores, historicalTotals, issued].some(rows => rows.length > MAX_CLASS_SCORE_ROWS)) {
    throw new ConvexError("This class is too large to release in one review. Ask the school to reconcile the register before proceeding.");
  }
  return ids;
}

async function studentBlockers(ctx: QueryCtx, args: StudentPeriod, evidence: HistoricalStudent) {
  if (evidence.conflict) return [blocker("enrollment_conflict")];
  if (!evidence.prior) return [blocker("enrollment_missing"), blocker("subjects_missing")];
  const blockers: Blocker[] = [];
  if (await subjectEvidenceMissing(ctx, args, evidence.prior.subjectIds, evidence)) blockers.push(blocker("subjects_missing"));
  if (changedRecordedGrade(evidence.prior, evidence.scores)) blockers.push(blocker("recorded_grade_changed"));
  if (evidence.prior.subjectIds.some(id => !evidence.scores.some(score => score.subjectId === id &&
    score.examScoreEntered !== false && [score.ca1, score.ca2, score.ca3, score.examRawScore, score.examScaledScore, score.total]
      .every(Number.isFinite) && score.total >= 0 && score.total <= 100))) blockers.push(blocker("scores_incomplete"));
  return blockers;
}

function countBlockers(classBlockers: Blocker[], students: Array<{ blockers: Blocker[] }>) {
  const byCode: Partial<Record<Blocker["code"], number>> = {};
  for (const { code } of [...classBlockers, ...students.flatMap(row => row.blockers)]) byCode[code] = (byCode[code] ?? 0) + 1;
  return { candidates: students.length, blockedStudents: students.filter(row => row.blockers.length > 0).length, byCode };
}

export async function historicalDiagnostics(ctx: QueryCtx, args: ClassPeriod) {
  await loadHistoricalClass(ctx, args);
  const [policy, ids] = await Promise.all([readHistoricalPolicy(ctx, args), candidatesForClass(ctx, args)]);
  const classBlockers = [blocker("confirmation_required"), ...(!policy ? [blocker("policy_missing")] : [])];
  const students = await Promise.all(ids.map(async studentId => {
    const scope = { ...args, studentId };
    const evidence = await readHistoricalStudent(ctx, scope);
    const blockers = await studentBlockers(ctx, scope, evidence);
    if (!blockers.length && evidence.issued.status === "none") blockers.push(blocker("report_not_certified"));
    // Do not return a foreign or missing student's identifier from malformed evidence.
    return { studentId: evidence.student ? studentId : null, blockers };
  }));
  return { classBlockers, students, counts: countBlockers(classBlockers, students) };
}

async function calculateHistoricalReport(ctx: QueryCtx, args: StudentPeriod,
  evidence: HistoricalStudent, policy: Doc<"historicalReportGradingPolicies">,
  loadContext: () => Promise<Awaited<ReturnType<typeof loadReportCardClassPeriod>>>): Promise<
    { denial: Blocker } | { calculation: Awaited<ReturnType<typeof calculateLiveReportCard>>; evidenceDigest: string }
  > {
  if (!evidence.student || !evidence.prior) return { denial: blocker("enrollment_missing") };
  const [narrativeMode, issuedNarrative] = await loadNarrativeReportGuards(ctx, args);
  if (narrativeMode || issuedNarrative) return { denial: blocker("report_mode_conflict") };
  const context = await loadContext();
  const scoring = context.settings.policy;
  if (evidence.scores.some(score => {
    const { assessmentPolicySnapshot: saved } = score;
    return score.examRawMaxSnapshot !== scoring.examRawMax ||
      (saved && (saved.ca1Max !== scoring.ca1Max || saved.ca2Max !== scoring.ca2Max ||
        saved.ca3Max !== scoring.ca3Max || saved.examContributionMax !== scoring.examContributionMax)) ||
      [[score.ca1, scoring.ca1Max], [score.ca2, scoring.ca2Max], [score.ca3, scoring.ca3Max],
        [score.examRawScore, scoring.examRawMax], [score.examScaledScore, scoring.examContributionMax]]
        .some(([value, max]) => value < 0 || value > max);
  })) {
    return { denial: blocker("scoring_rules_conflict") };
  }
  // An old report may depend on component rules which are not part of a reviewed grading band set.
  const subjects = new Set(evidence.prior.subjectIds);
  if (context.aggregations.some(row => subjects.has(row.umbrellaSubjectId) ||
    row.components.some(component => subjects.has(component.componentSubjectId)))) {
    return { denial: { ...blocker("report_mode_conflict"), message: "This report uses grouped subjects. Verify the original grouping rules before issuing it." } };
  }
  if (context.useCumulativeAnnualMode && evidence.prior.recordedGrades.length) {
    return { denial: { ...blocker("recorded_grade_changed"), message: "A term grade cannot replace a cumulative annual grade. Review the original annual results." } };
  }
  const records = context.useCumulativeAnnualMode ? await Promise.all(context.sessionTerms.slice(0, 2).map(term =>
    ctx.db.query("assessmentRecords").withIndex("by_student_and_term", q => q.eq("schoolId", args.schoolId)
      .eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", term._id))
      .take(MAX_HISTORICAL_SUBJECTS + 1))) : [];
  if (records.some(rows => {
    const inClass = rows.filter(row => row.classId === args.classId);
    return rows.length > MAX_HISTORICAL_SUBJECTS || new Set(inClass.map(row => row.subjectId)).size !== inClass.length;
  })) {
    return { denial: blocker("scores_incomplete") };
  }
  const calculation = await calculateLiveReportCard(ctx, context, evidence.student, {
    allSessionRecords: [...evidence.scores, ...records.flat().filter(row => row.examScoreEntered !== false)],
    sessionSelectionDocs: [], studentUser: evidence.user,
    historicalEnrollment: evidence.prior,
  });
  const { report } = calculation;
  if (report.summary.pendingSubjects || report.results.some(row => !row.isRecorded ||
    row.calculationMode === "cumulative_annual" && !row.isCumulativeComplete)) return { denial: blocker("scores_incomplete") };
  const reviewKey = reportCardReviewKey({ ...report, student: { ...report.student, photoUrl: null } });
  return { calculation, evidenceDigest: await recoveryDigest([policy._id, evidence.prior._id, evidence.scores, records, reviewKey]) };
}

export async function reviewHistoricalReport(ctx: QueryCtx, args: StudentPeriod) {
  const period = await loadHistoricalClass(ctx, args);
  const [policy, evidence, publication] = await Promise.all([
    readHistoricalPolicy(ctx, args), readHistoricalStudent(ctx, args), activePublicationFor(ctx, args),
  ]);
  const blockers = await studentBlockers(ctx, args, evidence);
  if (publication) blockers.unshift(blocker("already_released"));
  if (!policy) blockers.unshift(blocker("policy_missing"));
  const certified = evidence.issued.status === "active";
  const blocked = () => ({ decision: { reviewedDigest: null, blockers, alreadyCertified: certified, confirmationRequired: true }, ready: null });
  if (!policy || !evidence.student || blockers.length || certified) return blocked();
  const result = await calculateHistoricalReport(ctx, args, evidence, policy,
    () => loadReportCardClassPeriod(ctx, period, args.classId, { recoveredPolicy: policy }));
  if ("denial" in result) {
    blockers.push(result.denial);
    return blocked();
  }
  const { report, classTeacherSignatureStorageId } = result.calculation;
  const assets = {
    classTeacherSignatureStorageId, schoolLogoStorageId: period.school.logoStorageId,
    headTeacherSignatureStorageId: period.school.headTeacherSignatureStorageId,
    schoolStampStorageId: period.school.schoolStampStorageId, studentPhotoStorageId: evidence.student.photoStorageId,
  };
  const reviewedDigest = await recoveryDigest([args.schoolId, args.classId, args.sessionId, args.termId,
    args.studentId, period.session.isActive, period.term.isActive, result.evidenceDigest, assets]);
  return {
    decision: { reviewedDigest, blockers, alreadyCertified: false, confirmationRequired: true },
    ready: { student: evidence.student, report, assets },
  };
}

export const releaseArgs = { ...classArgs, reviewedRoster: v.array(v.id("students")) };

export async function reviewHistoricalRelease(ctx: QueryCtx, args: ObjectType<typeof releaseArgs>) {
  const period = await loadHistoricalClass(ctx, args);
  if (args.reviewedRoster.length > MAX_ROSTER) throw new ConvexError(`Review at most ${MAX_ROSTER} students in one class register.`);
  const [ids, policy, control, active, exclusions] = await Promise.all([
    candidatesForClass(ctx, args), readHistoricalPolicy(ctx, args), releaseControl(ctx, args.schoolId),
    activePublicationFor(ctx, args), readTupleExclusions(ctx, args),
  ]);
  const roster = args.reviewedRoster.slice().sort();
  const classBlockers: Blocker[] = [];
  if (!policy) classBlockers.push(blocker("policy_missing"));
  if (control?.releasesPaused) classBlockers.push(blocker("releases_paused"));
  if (active) classBlockers.push(blocker("already_released"));
  if (exclusions.some(isActiveExclusion)) classBlockers.push(blocker("exclusions_need_review"));
  if (!ids.length || JSON.stringify(ids) !== JSON.stringify(roster)) classBlockers.push(blocker("roster_not_confirmed"));
  let context: Promise<Awaited<ReturnType<typeof loadReportCardClassPeriod>>> | undefined;
  const rows = await Promise.all(ids.map(async studentId => {
    const scope = { ...args, studentId };
    const evidence = await readHistoricalStudent(ctx, scope);
    const blockers = await studentBlockers(ctx, scope, evidence);
    let pin: { studentId: Id<"students">; issuedReportCardId: Id<"issuedReportCards">; evidenceDigest: string } | null = null;
    if (!blockers.length && evidence.issued.status === "none") blockers.push(blocker("report_not_certified"));
    if (!classBlockers.length && !blockers.length && policy && evidence.issued.status === "active") {
      const verified = await calculateHistoricalReport(ctx, scope, evidence, policy, () =>
        context ??= loadReportCardClassPeriod(ctx, period, args.classId, { recoveredPolicy: policy }));
      if ("denial" in verified) blockers.push(verified.denial);
      else if (!validIssued(evidence.issued.active, args, studentId) ||
        (await compareReportCardDrift(evidence.issued.active.report, verified.calculation.report,
          { extraSystemKeys: verified.calculation.extraSystemKeys })).drift !== "current") {
        blockers.push(blocker("issued_report_conflict"));
      } else pin = { studentId, issuedReportCardId: evidence.issued.active._id, evidenceDigest: verified.evidenceDigest };
    }
    return { studentId: evidence.student ? studentId : null, blockers, pin };
  }));
  const students = rows.map(({ studentId, blockers }) => ({ studentId, blockers }));
  const pins = rows.flatMap(row => row.pin ? [row.pin] : []);
  const ready = !classBlockers.length && pins.length === ids.length;
  const reviewedDigest = ready ? await recoveryDigest([period.session, period.term, period.klass, policy?._id, pins]) : null;
  return { classBlockers, students, counts: countBlockers(classBlockers, students), pins, reviewedDigest, confirmationRequired: true };
}
