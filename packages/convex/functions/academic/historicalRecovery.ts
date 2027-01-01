import { ConvexError, v, type ObjectType } from "convex/values";
import { isGradeHex } from "@school/shared/exam-recording";
import { mutation, query, type QueryCtx } from "../../_generated/server";
import { historicalGradeBand } from "../../schema/v2HistoricalReportRecovery";
import { requireClassReportAuthority } from "./academicLeadershipAccess";
import { validateContiguousScoreRanges } from "./gradingBands";
import {
  blocker, changedRecordedGrade, classArgs, loadHistoricalClass, loadHistoricalPeriod,
  MAX_HISTORICAL_SUBJECTS, periodArgs, readHistoricalPolicy, readHistoricalStudent,
  recoveryDigest, studentArgs, subjectEvidenceMissing,
} from "./historicalRecoveryEvidence";
import { inactiveRecoveryArgs, provenanceArgs, recoveryNote, requireRecoveryAdmin,
  requireReviewedDigest, reviewArgs, runHistoricalRecovery } from "./historicalRecoveryWrites";
import { historicalDiagnostics, reviewHistoricalReport, reviewHistoricalRelease, releaseArgs } from "./historicalRecoveryReview";
import { hydrateReportCard } from "./reportCardLive";
import { assertStaffReportClassAccess, insertInitialCertification } from "./reportCards";
import { pinClassReleaseReports } from "./resultPublication";
import { withClassResultReadBudget } from "./resultReadBudget";

const previewCapability = "academic.report_cards.preview";
const publishCapability = "academic.report_cards.publish_final";
const policiesCapability = "academic.grading_bands.manage";

export const getHistoricalRecoveryDiagnostics = query({
  args: classArgs,
  handler: async (ctx, args) => {
    await requireClassReportAuthority(ctx, args, previewCapability, "canCertifyReports", { preview: true })
      .catch(async error => {
        // A section may grant release without granting certification.
        try { await requireClassReportAuthority(ctx, args, previewCapability, "canPublishReports", { preview: true }); }
        catch { throw error; }
      });
    return historicalDiagnostics(withClassResultReadBudget(ctx), args);
  },
});

const policyArgs = { ...periodArgs, ...provenanceArgs, bands: v.array(historicalGradeBand) };
async function reviewPolicy(ctx: QueryCtx, args: ObjectType<typeof policyArgs>) {
  const { session, term } = await loadHistoricalPeriod(ctx, args);
  const note = recoveryNote(args.provenanceNote);
  validateContiguousScoreRanges(args.bands);
  const bands = args.bands.map(band => ({ ...band, gradeLetter: band.gradeLetter.trim(), remark: band.remark.trim() }))
    .sort((a, b) => a.minScore - b.minScore);
  if (bands.some(band => band.gradeLetter.length > 32 || band.remark.length > 500 ||
    band.colorHex !== undefined && !isGradeHex(band.colorHex))) {
    throw new ConvexError("Use a grade label up to 32 characters, a remark up to 500 characters, and a valid colour if supplied.");
  }
  const current = await readHistoricalPolicy(ctx, args);
  return {
    bands, note, reviewedDigest: current ? null : await recoveryDigest([session, term, bands, note]),
    blockedReason: current ? "This term already has saved historical rules. Recovery will not replace them." : null,
  };
}

export const previewHistoricalGradingPolicyRecovery = query({
  args: policyArgs,
  handler: async (ctx, args) => {
    await requireRecoveryAdmin(ctx, args.schoolId, policiesCapability);
    const { note: _note, ...review } = await reviewPolicy(ctx, args);
    return review;
  },
});

export const recordHistoricalGradingPolicyRecovery = mutation({
  args: { ...policyArgs, ...reviewArgs },
  handler: async (ctx, args) => {
    const actor = await requireRecoveryAdmin(ctx, args.schoolId, policiesCapability);
    return runHistoricalRecovery(ctx, args, actor, "policy", recoveryNote(args.provenanceNote), async () => {
      const review = await reviewPolicy(ctx, args);
      if (review.blockedReason) throw new ConvexError(review.blockedReason);
      requireReviewedDigest(review.reviewedDigest, args.reviewedDigest);
      const { schoolId, sessionId, termId } = args;
      const policyId = await ctx.db.insert("historicalReportGradingPolicies", { schoolId, sessionId, termId, bands: review.bands });
      return { outcome: { kind: "policy", policyId }, targetType: "academicTerms", targetId: termId };
    });
  },
});

const enrollmentArgs = {
  ...studentArgs, ...provenanceArgs, subjectIds: v.array(v.id("subjects")),
  useRecordedGradeFor: v.optional(v.array(v.id("subjects"))),
};
async function reviewEnrollment(ctx: QueryCtx, args: ObjectType<typeof enrollmentArgs>) {
  const { session, term, klass } = await loadHistoricalClass(ctx, args);
  const note = recoveryNote(args.provenanceNote);
  const evidence = await readHistoricalStudent(ctx, args);
  const subjectIds = args.subjectIds.slice().sort();
  const requestedGrades = args.useRecordedGradeFor ?? [];
  const recordedGradeIds = new Set(requestedGrades);
  const recordedGrades = evidence.scores.filter(score => recordedGradeIds.has(score.subjectId)).map(score => ({
    scoreId: score._id, subjectId: score.subjectId, total: score.total, gradeLetter: score.gradeLetter, remark: score.remark,
  }));
  const invalidGrade = requestedGrades.length > MAX_HISTORICAL_SUBJECTS || recordedGradeIds.size !== requestedGrades.length ||
    recordedGrades.length !== recordedGradeIds.size || recordedGrades.some(grade => !grade.gradeLetter.trim() ||
      grade.gradeLetter.trim() === "-" || grade.gradeLetter.length > 32 || grade.remark.length > 500);
  const blockers = evidence.conflict ? [blocker("enrollment_conflict")] : evidence.prior
    ? [blocker(changedRecordedGrade(evidence.prior, evidence.scores) ? "recorded_grade_changed" : "enrollment_already_confirmed")]
    : await subjectEvidenceMissing(ctx, args, subjectIds, evidence) ? [blocker("subjects_missing")]
    : invalidGrade ? [blocker("recorded_grade_changed")] : [];
  const reviewedDigest = blockers.length ? null : await recoveryDigest([
    session, term, klass, evidence.student?._id, evidence.historicalClasses, evidence.scores, evidence.termTotals,
    evidence.issued.status === "active" ? evidence.issued.active._id : null, subjectIds, recordedGrades, note,
  ]);
  return { reviewedDigest, blockers, subjectIds, recordedGrades,
    scoreSubjectIds: evidence.student && !evidence.conflict
      ? [...new Set([...evidence.scores, ...evidence.termTotals].map(score => score.subjectId))].sort() : [],
    alreadyConfirmed: evidence.prior !== null && !evidence.conflict,
  };
}

export const previewHistoricalEnrollmentRecovery = query({
  args: enrollmentArgs,
  handler: async (ctx, args) => {
    await requireRecoveryAdmin(ctx, args.schoolId, publishCapability);
    const { recordedGrades, subjectIds, ...review } = await reviewEnrollment(withClassResultReadBudget(ctx), args);
    return { ...review, subjectIds, recordedGrades: review.blockers.length ? [] : recordedGrades };
  },
});

export const confirmHistoricalEnrollmentEvidence = mutation({
  args: { ...enrollmentArgs, ...reviewArgs },
  handler: async (ctx, args) => {
    const actor = await requireRecoveryAdmin(ctx, args.schoolId, publishCapability);
    return runHistoricalRecovery(ctx, args, actor, "enrollment", recoveryNote(args.provenanceNote), async () => {
      const review = await reviewEnrollment(withClassResultReadBudget(ctx), args);
      if (review.blockers.length) throw new ConvexError(review.blockers[0].message);
      requireReviewedDigest(review.reviewedDigest, args.reviewedDigest);
      const { schoolId, sessionId, termId, classId, studentId } = args;
      const enrollmentId = await ctx.db.insert("historicalReportEnrollments", {
        schoolId, sessionId, termId, classId, studentId, subjectIds: review.subjectIds, recordedGrades: review.recordedGrades,
      });
      return { outcome: { kind: "enrollment", enrollmentId }, targetType: "students", targetId: studentId };
    });
  },
});

export const previewHistoricalCertification = query({
  args: studentArgs,
  handler: async (ctx, args) => {
    const { viewer, authority } = await requireClassReportAuthority(ctx, args, publishCapability,
      "canCertifyReports", { allowTeacherClassOverride: true, preview: true });
    if (!authority.sectionId) await assertStaffReportClassAccess(ctx, { ...args, ...viewer, scopedStaff: true });
    const reader = withClassResultReadBudget(ctx);
    const review = await reviewHistoricalReport(reader, args);
    return { ...review.decision, report: review.ready ? await hydrateReportCard(reader, args.schoolId, review.ready.report, review.ready.assets) : null };
  },
});

export const certifyHistoricalReport = mutation({
  args: { ...studentArgs, ...inactiveRecoveryArgs, ...reviewArgs },
  handler: async (ctx, args) => {
    const { viewer, authority } = await requireClassReportAuthority(ctx, args, publishCapability,
      "canCertifyReports", { allowTeacherClassOverride: true });
    if (!authority.sectionId) await assertStaffReportClassAccess(ctx, { ...args, ...viewer, scopedStaff: true });
    if (!args.allowInactivePeriodRecovery) throw new ConvexError(blocker("confirmation_required").message);
    return runHistoricalRecovery(ctx, args, { ...authority, ...viewer }, "certification", recoveryNote(args.reason), async () => {
      const reader = withClassResultReadBudget(ctx);
      const review = await reviewHistoricalReport(reader, args);
      if (!review.ready) throw new ConvexError(review.decision.blockers[0]?.message ?? "This report is already certified.");
      requireReviewedDigest(review.decision.reviewedDigest, args.reviewedDigest);
      const { student, assets } = review.ready;
      const report = await hydrateReportCard(reader, args.schoolId, review.ready.report, assets);
      const certifiedAt = await insertInitialCertification(ctx, {
        ...args, userId: viewer.userId, role: viewer.role, personId: authority.personId,
        membershipId: authority.membershipId, sectionId: authority.sectionId, student, report,
        historicalRecovery: true, classTeacherSignatureStorageId: report.classTeacherSignatureUrl ? assets.classTeacherSignatureStorageId : undefined,
      });
      return { outcome: { kind: "certification", certifiedAt }, targetType: "students", targetId: args.studentId };
    });
  },
});

export const previewHistoricalRelease = query({
  args: releaseArgs,
  handler: async (ctx, args) => {
    await requireClassReportAuthority(ctx, args, publishCapability, "canPublishReports", { preview: true });
    const { pins: _pins, ...review } = await reviewHistoricalRelease(withClassResultReadBudget(ctx), args);
    return review;
  },
});

export const releaseHistoricalClassResults = mutation({
  args: { ...releaseArgs, ...inactiveRecoveryArgs, ...reviewArgs },
  handler: async (ctx, args) => {
    const { viewer, authority } = await requireClassReportAuthority(ctx, args, publishCapability, "canPublishReports");
    if (!args.allowInactivePeriodRecovery) throw new ConvexError(blocker("confirmation_required").message);
    return runHistoricalRecovery(ctx, args, { ...authority, ...viewer }, "release", recoveryNote(args.reason), async () => {
      const { pins, reviewedDigest, classBlockers, students } = await reviewHistoricalRelease(withClassResultReadBudget(ctx), args);
      const denial = classBlockers[0] ?? students.find(row => row.blockers.length)?.blockers[0];
      if (denial) throw new ConvexError(denial.message);
      requireReviewedDigest(reviewedDigest, args.reviewedDigest);
      const tuple = { schoolId: args.schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId };
      const releasedAt = Date.now();
      const publicationId = await ctx.db.insert("classResultPublications", {
        ...tuple, releasedAt, releasedBy: viewer.userId, status: "released", reviewKey: args.reviewedDigest,
        releasedByPersonId: authority.personId, releasedByMembershipId: authority.membershipId,
        eligibleCount: pins.length, certifiedCount: pins.length, excludedCount: 0,
      });
      await pinClassReleaseReports(ctx, tuple, publicationId, releasedAt, pins);
      return { outcome: { kind: "release", publicationId }, targetType: "classResultPublications", targetId: publicationId };
    });
  },
});
