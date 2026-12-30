import { ConvexError, v, type Infer } from "convex/values";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../../_generated/server";
import { releaseKindValidator } from "../../schema/v2MidtermReports";
import { usesGradingBands } from "./reportCardLive";
import { bulkCertificationBlocker, bulkCertificationOutcome } from "../../schema/v2BulkCertification";
import { requiredText } from "../admissionsOpsSupport";
import { requireSchoolModule } from "../foundation/moduleAccess";
import { requireClassReportAuthority, sectionAuthoritySummary } from "./academicLeadershipAccess";
import { recordAuditEventHelper } from "./audit";
import { buildStudentReportCardWithSignature, insertInitialCertification } from "./reportCards";
import type { ReportImageUrlCache } from "./assetStorageBoundary";
import { resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { isReportCardCorrectionWindow, loadNarrativeReportGuards, loadReportCardClassPeriod, loadReportCardPeriod, type ReportCardClassPeriod } from "./reportCardLiveContext";
import { getReadableUserName } from "./studentNameCompat";
import { isStudentEnrolledInClassForSession, studentPromotionContext } from "./studentClassMembership";
import { isActiveStudentUser, isCurrentEnrollment } from "./studentEnrollmentCounts";
import { validIssued } from "./resultPublication";
import { assertSessionScoringAvailable } from "./sessionScoring";
import { teacherHasClassAccess } from "./teacherAccess";
import { ClassResultReadBudgetExceeded, withClassResultReadBudget } from "./resultReadBudget";

const MAX_BATCH = 8;
const capability = "academic.report_cards.publish_final";
const tupleValidator = v.object({
  schoolId: v.id("schools"), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  releaseKind: v.optional(releaseKindValidator),
});
type Tuple = Infer<typeof tupleValidator>;
type Blocker = Infer<typeof bulkCertificationBlocker>;
type Outcome = Infer<typeof bulkCertificationOutcome>;

async function digest(content: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function requireCertificationClass(ctx: QueryCtx, tuple: Tuple, preview = false) {
  const { viewer, authority } = await requireClassReportAuthority(ctx, tuple, capability, "canCertifyReports", {
    allowTeacherClassOverride: true, preview,
  });
  if (viewer.role !== "admin" && viewer.role !== "staff" && viewer.role !== "teacher") {
    throw new ConvexError("School staff access is required for certification");
  }
  await requireSchoolModule(ctx, tuple.schoolId, "bulkCertification");
  const [period, classDoc] = await Promise.all([loadReportCardPeriod(ctx, tuple), ctx.db.get(tuple.classId)]);
  if (!classDoc || classDoc.schoolId !== tuple.schoolId) throw new ConvexError("Class not found in this school");
  if (!authority.sectionId && viewer.role === "teacher" && !viewer.isSchoolAdmin && !await teacherHasClassAccess(ctx, viewer.userId, tuple.schoolId, tuple.classId)) {
    throw new ConvexError("Not assigned to this class");
  }
  return { viewer, authority, period, classDoc };
}

type CertificationClass = Awaited<ReturnType<typeof requireCertificationClass>>;

async function requireOpenPeriod(ctx: QueryCtx, { period, classDoc }: CertificationClass) {
  if (!isReportCardCorrectionWindow(period.session, period.term, classDoc)) throw new ConvexError("Choose an active class, session and term");
  await assertSessionScoringAvailable(ctx, period.school._id, period.session._id);
}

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
        if (issuedNarrative || !validIssued(issued.active, tuple, studentId)) {
          return blocked("report_conflict");
        }
        return { status: "already_certified" as const, issued: issued.active };
      }
      if (narrative || issuedNarrative) return blocked("narrative_report");
      const { report, classTeacherSignatureStorageId } = await buildStudentReportCardWithSignature(ctx, {
        ...scope.viewer, ...tuple, studentId, preferredClassId: tuple.classId, skipRoleCheck: true, imageUrlCache,
        loadClassPeriod: () => classPeriod ??= loadReportCardClassPeriod(ctx, scope.period, tuple.classId, { releaseKind: tuple.releaseKind }),
      });
      const blockers: Blocker[] = [];
      const policy = report.gradingPolicy;
      if (usesGradingBands(report) && (policy?.source !== "current" || !policy.bands.length || policy.version < 1)) blockers.push("grading_policy");
      const missingScores = report.results.flatMap(({ isRecorded, subjectId, subjectName, pendingComponentSubjects }) =>
        isRecorded ? [] : pendingComponentSubjects?.length ? pendingComponentSubjects : [{ subjectId, subjectName }]);
      const incomplete = report.results.filter((item) => item.calculationMode === "cumulative_annual" && !item.isCumulativeComplete);
      const missingPrior = incomplete.flatMap(({ subjectId, subjectName, missingHistoricalTerms }) => {
        const prior = missingHistoricalTerms.filter((term) => term === "first" || term === "second");
        return prior.length ? [{ subjectId, subjectName, missingHistoricalTerms: prior }] : [];
      });
      if (report.summary.pendingSubjects > 0 || missingScores.length) blockers.push("missing_scores");
      if (missingPrior.length) blockers.push("missing_prior_scores");
      if (incomplete.length && !missingPrior.length && !missingScores.length) blockers.push("cumulative_incomplete");
      if (blockers.length) return { ...blocked(...blockers), missingScores, missingPrior };
      // Signed URLs change. The stable IDs of media that would enter the snapshot do not.
      const reviewedKey = await digest(JSON.stringify([tuple.schoolId, tuple.classId, tuple.sessionId, tuple.termId, studentId,
        reportCardReviewKey(report), report.schoolLogoUrl ? scope.period.school.logoStorageId : null,
        report.headTeacherSignatureUrl ? scope.period.school.headTeacherSignatureStorageId : null,
        report.schoolStampUrl ? scope.period.school.schoolStampStorageId : null, report.student.photoUrl ? student.photoStorageId : null,
        ...(classTeacherSignatureStorageId ? [classTeacherSignatureStorageId] : [])]));
      return { status: "ready" as const, reviewedKey, student, report, classTeacherSignatureStorageId };
    } catch (error) {
      if (error instanceof ClassResultReadBudgetExceeded || !(error instanceof ConvexError)) throw error;
      return blocked("report_unavailable");
    }
  };
}

const rosterCursor = v.object({ source: v.union(v.literal("students"), v.literal("promotions")), cursor: v.union(v.string(), v.null()) });

export const previewClassCertification = query({
  args: { ...tupleValidator.fields, page: v.optional(rosterCursor), pageSize: v.optional(v.number()) },
  handler: async (ctx, { page, pageSize = MAX_BATCH, ...tuple }) => {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_BATCH) throw new ConvexError(`Choose a page size from 1 to ${MAX_BATCH}`);
    const reader = withClassResultReadBudget(ctx, "This page exceeds the report review read budget. Retry with a smaller page.");
    const scope = await requireCertificationClass(reader, tuple, true);
    await requireOpenPeriod(reader, scope);
    const prepare = buildClassReview(reader, tuple, scope);
    const source = page?.source ?? "students";
    const pagination = { cursor: page?.cursor ?? null, numItems: pageSize, maximumRowsRead: pageSize };
    const candidates = source === "students"
      ? await ctx.db.query("students").withIndex("by_school_and_class", (q) => q.eq("schoolId", tuple.schoolId).eq("classId", tuple.classId)).paginate(pagination)
      : await ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", (q) => q.eq("toClassId", tuple.classId).eq("toSessionId", tuple.sessionId)).paginate(pagination);
    const rows = [];
    for (const candidate of candidates.page) {
      let student: Doc<"students">;
      if ("studentId" in candidate) {
        if (candidate.schoolId !== tuple.schoolId) continue;
        const promoted = await reader.db.get(candidate.studentId);
        if (!promoted || promoted.classId === tuple.classId || promoted.schoolId !== tuple.schoolId || !isCurrentEnrollment(promoted)) continue;
        const placement = await studentPromotionContext(reader, { ...tuple, student: promoted });
        if (placement?._id !== candidate._id) continue;
        student = promoted;
      } else {
        student = candidate;
      }
      const user = await reader.db.get(student.userId);
      if (!user || !isActiveStudentUser(user, tuple.schoolId)) continue;
      const result = await prepare(student._id);
      if (result.status === "blocked" && result.blockers.includes("not_enrolled")) continue;
      const identity = { studentId: student._id, studentName: getReadableUserName(user).displayName, admissionNumber: student.admissionNumber };
      if (result.status === "blocked") rows.push({ ...identity, ...result });
      else if (result.status === "ready") rows.push({ ...identity, status: result.status, reviewedKey: result.reviewedKey });
      else {
        const issuer = await reader.db.get(result.issued.issuedBy);
        rows.push({ ...identity, status: result.status, issuedAt: result.issued.issuedAt,
          issuedByName: issuer?.schoolId === tuple.schoolId ? getReadableUserName(issuer).displayName : null });
      }
    }
    const nextPage: Infer<typeof rosterCursor> | null = !candidates.isDone ? { source, cursor: candidates.continueCursor }
      : source === "students" ? { source: "promotions", cursor: null } : null;
    return { rows, nextPage, maxBatchSize: MAX_BATCH };
  },
});

export const certifyClassReports = mutation({
  args: { ...tupleValidator.fields, idempotencyKey: v.string(),
    selected: v.array(v.object({ studentId: v.id("students"), reviewedKey: v.string() })) },
  returns: v.object({ replayed: v.boolean(), outcomes: v.array(bulkCertificationOutcome) }),
  handler: async (ctx, { selected, idempotencyKey, ...tuple }) => {
    const reader = withClassResultReadBudget(ctx, "This selection exceeds the report certification read budget. Retry with fewer reports.");
    const scope = await requireCertificationClass(reader, tuple);
    const key = requiredText(idempotencyKey, "Request key", 128);
    if (selected.length < 1 || selected.length > MAX_BATCH || new Set(selected.map(({ studentId }) => studentId)).size !== selected.length ||
        selected.some(({ reviewedKey }) => !/^[0-9a-f]{64}$/.test(reviewedKey))) {
      throw new ConvexError(`Choose 1 to ${MAX_BATCH} distinct reports from the preview`);
    }
    const intentDigest = await digest(JSON.stringify([tuple.schoolId, tuple.classId, tuple.sessionId, tuple.termId,
      selected.map(({ studentId, reviewedKey }) => [studentId, reviewedKey]), ...(tuple.releaseKind === "midterm_ca" ? ["midterm_ca"] : [])]));
    const prior = await ctx.db.query("reportCardCertificationBatches").withIndex("by_school_and_idempotency_key", (q) =>
      q.eq("schoolId", tuple.schoolId).eq("idempotencyKey", key)).unique();
    if (prior) {
      if (prior.actorUserId !== scope.viewer.userId || prior.intentDigest !== intentDigest) throw new ConvexError("This request key has already been used for a different request");
      return { replayed: true, outcomes: prior.outcomes };
    }
    await requireOpenPeriod(reader, scope);
    const prepare = buildClassReview(reader, tuple, scope);
    const outcomes: Outcome[] = [];
    for (const { studentId, reviewedKey } of selected) {
      const result = await prepare(studentId);
      if (result.status === "blocked") outcomes.push({ studentId, status: result.status, blockers: result.blockers });
      else if (result.status === "already_certified") outcomes.push({ studentId, status: result.status, issuedAt: result.issued.issuedAt });
      else if (result.reviewedKey !== reviewedKey) outcomes.push({ studentId, status: "changed" });
      else {
        const issuedAt = await insertInitialCertification(ctx, { ...scope.viewer, ...tuple, student: result.student, report: result.report,
          classTeacherSignatureStorageId: result.classTeacherSignatureStorageId,
          personId: scope.authority.personId, membershipId: scope.authority.membershipId, sectionId: scope.authority.sectionId });
        outcomes.push({ studentId, status: "certified", issuedAt });
      }
    }
    const batchId = await ctx.db.insert("reportCardCertificationBatches", { schoolId: tuple.schoolId, actorUserId: scope.viewer.userId,
      idempotencyKey: key, intentDigest, outcomes });
    const certified = outcomes.filter(({ status }) => status === "certified").length;
    await recordAuditEventHelper(ctx, { schoolId: tuple.schoolId, actorKind: "user", actorPersonId: scope.authority.personId,
      actorMembershipId: scope.authority.membershipId, actorEmailSnapshot: scope.viewer.role, module: "academic",
      action: "report_card.certify_batch", targetType: "reportCardCertificationBatches", targetId: batchId, outcome: "success",
      safeSummary: `Bulk certification: ${certified} of ${outcomes.length} selected reports certified. Nothing was published to families.`,
      afterSummary: sectionAuthoritySummary(scope.authority.sectionId) });
    return { replayed: false, outcomes };
  },
});
