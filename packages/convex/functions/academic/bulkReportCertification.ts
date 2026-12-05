import { ConvexError, v, type Infer } from "convex/values";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import type { Id } from "../../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../../_generated/server";
import { bulkCertificationBlocker, bulkCertificationOutcome } from "../../schema/v2BulkCertification";
import { requiredText } from "../admissionsOpsSupport";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { buildStudentReportCard, insertInitialCertification } from "./reportCards";
import type { ReportImageUrlCache } from "./assetStorageBoundary";
import { resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { isReportCardCorrectionWindow, loadNarrativeReportGuards, loadReportCardClassPeriod, loadReportCardPeriod, type ReportCardClassPeriod } from "./reportCardLiveContext";
import { getReadableUserName } from "./studentNameCompat";
import { isStudentEnrolledInClassForSession, listActiveStudentsInClassForSession } from "./studentClassMembership";
import { assertSessionScoringAvailable } from "./sessionScoring";
import { teacherHasClassAccess } from "./teacherAccess";
import { withClassResultReadBudget } from "./resultReadBudget";

const MAX_BATCH = 8;
const capability = "academic.report_cards.publish_final";
const tupleValidator = v.object({
  schoolId: v.id("schools"), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
});
type Tuple = Infer<typeof tupleValidator>;
type Blocker = Infer<typeof bulkCertificationBlocker>;
type Outcome = Infer<typeof bulkCertificationOutcome>;

async function digest(content: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function requireCertificationClass(ctx: QueryCtx, tuple: Tuple) {
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: tuple.schoolId, capability });
  const authority = await requireCapability(ctx, tuple.schoolId, capability);
  const [period, classDoc] = await Promise.all([loadReportCardPeriod(ctx, tuple), ctx.db.get(tuple.classId)]);
  if (!classDoc || classDoc.schoolId !== tuple.schoolId) throw new ConvexError("Class not found in this school");
  if (!isReportCardCorrectionWindow(period.session, period.term, classDoc)) throw new ConvexError("Choose an active class, session and term");
  if (viewer.role === "teacher" && !viewer.isSchoolAdmin && !await teacherHasClassAccess(ctx, viewer.userId, tuple.schoolId, tuple.classId)) {
    throw new ConvexError("Not assigned to this class");
  }
  await assertSessionScoringAvailable(ctx, tuple.schoolId, tuple.sessionId);
  return { viewer, authority, period };
}

type CertificationClass = Awaited<ReturnType<typeof requireCertificationClass>>;

function buildClassReview(ctx: QueryCtx, tuple: Tuple, scope: CertificationClass) {
  const imageUrlCache: ReportImageUrlCache = new Map();
  let classPeriod: Promise<ReportCardClassPeriod> | undefined;
  return async (studentId: Id<"students">) => {
    const blocked = (...blockers: Blocker[]) => ({ status: "blocked" as const, blockers });
    const student = await ctx.db.get(studentId);
    if (!student || student.schoolId !== tuple.schoolId) return blocked("not_enrolled");
    try {
      if (!await isStudentEnrolledInClassForSession(ctx, { ...tuple, student, session: scope.period.session, activeSession: scope.period.session })) {
        return blocked("not_enrolled");
      }
      const [issued, [narrative, issuedNarrative]] = await Promise.all([
        resolveStudentTermIssuedReports(ctx, { ...tuple, studentId, expectedSchoolId: tuple.schoolId, expectedClassId: tuple.classId }),
        loadNarrativeReportGuards(ctx, { ...tuple, studentId }),
      ]);
      if (issued.status === "conflict") return blocked("report_conflict");
      if (issued.status === "active") {
        if (issuedNarrative || issued.active.report.student._id !== studentId || issued.active.report.classId !== tuple.classId) {
          return blocked("report_conflict");
        }
        return { status: "already_certified" as const, issued: issued.active };
      }
      if (narrative || issuedNarrative) return blocked("narrative_report");
      const report = await buildStudentReportCard(ctx, {
        ...scope.viewer, ...tuple, studentId, preferredClassId: tuple.classId, skipRoleCheck: true, imageUrlCache,
        loadClassPeriod: () => classPeriod ??= loadReportCardClassPeriod(ctx, scope.period, tuple.classId),
      });
      const blockers: Blocker[] = [];
      const policy = report.gradingPolicy;
      if (policy?.source !== "current" || !policy.bands.length || policy.version < 1) blockers.push("grading_policy");
      const missingScores = report.results.filter((item) => !item.isRecorded).map(({ subjectId, subjectName }) => ({ subjectId, subjectName }));
      const missingPrior = report.results.filter((item) => item.calculationMode === "cumulative_annual" && item.isCumulativeComplete === false)
        .map(({ subjectId, subjectName, missingHistoricalTerms }) => ({ subjectId, subjectName, missingHistoricalTerms }));
      if (report.summary.pendingSubjects > 0 || missingScores.length) blockers.push("missing_scores");
      if (missingPrior.length) blockers.push("missing_prior_scores");
      if (blockers.length) return { ...blocked(...blockers), missingScores, missingPrior };
      // Signed URLs change. The stable IDs of media that would enter the snapshot do not.
      const reviewedKey = await digest(JSON.stringify([tuple.schoolId, tuple.classId, tuple.sessionId, tuple.termId, studentId,
        reportCardReviewKey(report), report.schoolLogoUrl ? scope.period.school.logoStorageId : null,
        report.headTeacherSignatureUrl ? scope.period.school.headTeacherSignatureStorageId : null,
        report.schoolStampUrl ? scope.period.school.schoolStampStorageId : null, report.student.photoUrl ? student.photoStorageId : null]));
      return { status: "ready" as const, reviewedKey, student, report };
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return blocked("report_unavailable");
    }
  };
}

export const previewClassCertification = query({
  args: { ...tupleValidator.fields, afterStudentId: v.optional(v.id("students")) },
  handler: async (ctx, { afterStudentId, ...tuple }) => {
    const reader = withClassResultReadBudget(ctx);
    const scope = await requireCertificationClass(reader, tuple);
    const roster = await listActiveStudentsInClassForSession(reader, { ...tuple, session: scope.period.session, activeSession: scope.period.session });
    const selected = roster.filter(({ student }) => afterStudentId === undefined || student._id > afterStudentId)
      .sort((a, b) => a.student._id < b.student._id ? -1 : 1).slice(0, MAX_BATCH + 1);
    const prepare = buildClassReview(reader, tuple, scope);
    const rows = [];
    for (const { student, user } of selected.slice(0, MAX_BATCH)) {
      const result = await prepare(student._id);
      const identity = { studentId: student._id, studentName: getReadableUserName(user).displayName, admissionNumber: student.admissionNumber };
      if (result.status === "blocked") rows.push({ ...identity, ...result });
      else if (result.status === "ready") rows.push({ ...identity, status: result.status, reviewedKey: result.reviewedKey });
      else {
        const issuer = await reader.db.get(result.issued.issuedBy);
        rows.push({ ...identity, status: result.status, issuedAt: result.issued.issuedAt,
          issuedByName: issuer?.schoolId === tuple.schoolId ? getReadableUserName(issuer).displayName : null });
      }
    }
    return { rows, nextAfterStudentId: selected.length > MAX_BATCH ? selected[MAX_BATCH - 1].student._id : null, maxBatchSize: MAX_BATCH };
  },
});

export const certifyClassReports = mutation({
  args: { ...tupleValidator.fields, idempotencyKey: v.string(),
    selected: v.array(v.object({ studentId: v.id("students"), reviewedKey: v.string() })) },
  returns: v.object({ replayed: v.boolean(), outcomes: v.array(bulkCertificationOutcome) }),
  handler: async (ctx, { selected, idempotencyKey, ...tuple }) => {
    const reader = withClassResultReadBudget(ctx);
    const scope = await requireCertificationClass(reader, tuple);
    const key = requiredText(idempotencyKey, "Request key", 128);
    if (selected.length < 1 || selected.length > MAX_BATCH || new Set(selected.map(({ studentId }) => studentId)).size !== selected.length ||
        selected.some(({ reviewedKey }) => !/^[0-9a-f]{64}$/.test(reviewedKey))) {
      throw new ConvexError(`Choose 1 to ${MAX_BATCH} distinct reports from the preview`);
    }
    const intentDigest = await digest(JSON.stringify([tuple.schoolId, tuple.classId, tuple.sessionId, tuple.termId,
      selected.map(({ studentId, reviewedKey }) => [studentId, reviewedKey])]));
    const prior = await ctx.db.query("reportCardCertificationBatches").withIndex("by_school_and_idempotency_key", (q) =>
      q.eq("schoolId", tuple.schoolId).eq("idempotencyKey", key)).unique();
    if (prior) {
      if (prior.actorUserId !== scope.viewer.userId || prior.intentDigest !== intentDigest) throw new ConvexError("This request key has already been used for a different request");
      return { replayed: true, outcomes: prior.outcomes };
    }
    const prepare = buildClassReview(reader, tuple, scope);
    const outcomes: Outcome[] = [];
    for (const { studentId, reviewedKey } of selected) {
      const result = await prepare(studentId);
      if (result.status === "blocked") outcomes.push({ studentId, status: result.status, blockers: result.blockers });
      else if (result.status === "already_certified") outcomes.push({ studentId, status: result.status, issuedAt: result.issued.issuedAt });
      else if (result.reviewedKey !== reviewedKey) outcomes.push({ studentId, status: "changed" });
      else {
        const issuedAt = await insertInitialCertification(ctx, { ...scope.viewer, ...tuple, student: result.student, report: result.report,
          personId: scope.authority.personId, membershipId: scope.authority.membershipId });
        outcomes.push({ studentId, status: "certified", issuedAt });
      }
    }
    await ctx.db.insert("reportCardCertificationBatches", { schoolId: tuple.schoolId, actorUserId: scope.viewer.userId,
      idempotencyKey: key, intentDigest, outcomes });
    return { replayed: false, outcomes };
  },
});
