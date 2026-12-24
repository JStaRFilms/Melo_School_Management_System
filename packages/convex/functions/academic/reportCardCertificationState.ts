import { ConvexError, v, type Infer } from "convex/values";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { reportCardResultValidator } from "../foundation/reportCardContract";
import { resolveActiveMembership } from "./auth";
import { getContextCapabilities, isPermissionManaged } from "./rbac";
import { MAX_REVISIONS_PER_PERIOD, resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { frozenManualExclusionFor, publicationFor, publicationInclusionFor, releaseControl, releasedInclusionsForStudent } from "./resultPublication";
import { isSessionScoringLocked } from "./sessionScoring";
import { getReadableUserName } from "./studentNameCompat";
import { isReportCardCorrectionWindow, loadNarrativeReportGuards, loadReportCardClassPeriod, type ReportCardPeriod } from "./reportCardLiveContext";
import { calculateLiveReportCard, hydrateReportCard, usesGradingBands } from "./reportCardLive";
import { changedAreaValidator, compareReportCardDrift } from "./reportCardDrift";

const blockerValidator = v.union(
  v.literal("pending_scores"), v.literal("cumulative_incomplete"), v.literal("grading_policy_unversioned"),
  v.literal("historical_period"), v.literal("regrade_locked"), v.literal("releases_paused"),
  v.literal("already_current"), v.literal("revision_limit_reached"), v.literal("post_release_admin_required"),
  v.literal("not_included_in_release"), v.literal("narrative_mode"), v.literal("report_conflict"),
);

export const reportCardCertificationStateValidator = v.object({
  issued: v.union(v.null(), v.object({
    id: v.id("issuedReportCards"), revision: v.number(), issuedAt: v.number(),
    issuedByName: v.string(), amendmentReason: v.union(v.string(), v.null()),
  })),
  publication: v.union(v.null(), v.object({
    publicationId: v.id("classResultPublications"), releasedAt: v.number(), amendmentCount: v.number(),
    originalIssuedReportCardId: v.union(v.id("issuedReportCards"), v.null()), isIncluded: v.boolean(),
  })),
  livePreview: v.union(v.null(), reportCardResultValidator),
  liveReviewedKey: v.union(v.null(), v.string()),
  drift: v.union(v.literal("not_certified"), v.literal("current"), v.literal("outdated"), v.literal("unavailable")),
  driftUnavailableReason: v.union(v.string(), v.null()),
  changedAreas: v.array(changedAreaValidator),
  liveReadinessBlockers: v.array(blockerValidator),
  canSaveDraftComments: v.boolean(),
  canRecertify: v.boolean(),
  requiresFamilyVisibilityAck: v.boolean(),
  releasesPaused: v.boolean(),
});
export type ReportCardCertificationState = Infer<typeof reportCardCertificationStateValidator>;

// The entry point must check staff preview permission and class access first.
export async function buildReportCardCertificationState(
  ctx: QueryCtx, period: ReportCardPeriod, classDoc: Doc<"classes">, studentId: Id<"students">,
  isSchoolAdmin: boolean,
  releaseKind?: ReportReleaseKind,
): Promise<ReportCardCertificationState> {
  const { school, session, term } = period;
  const tuple = { schoolId: school._id, sessionId: session._id, termId: term._id, classId: classDoc._id, releaseKind };
  const student = await ctx.db.get(studentId);
  if (!student || student.schoolId !== school._id) throw new ConvexError("Student not found");
  const [reports, locked, [narrativeMode, narrativeIssue], viewer] = await Promise.all([
    resolveStudentTermIssuedReports(ctx, { ...tuple, studentId, expectedSchoolId: school._id, expectedClassId: classDoc._id }),
    isSessionScoringLocked(ctx, school._id, session._id),
    loadNarrativeReportGuards(ctx, { ...tuple, studentId }),
    resolveActiveMembership(ctx, school._id),
  ]);
  const active = reports.status === "active" ? reports.active : null;
  const [issuer, capabilities, permissionManaged] = await Promise.all([
    active ? ctx.db.get(active.issuedBy) : null,
    getContextCapabilities(ctx, viewer), isPermissionManaged(ctx, viewer),
  ]);
  const issued = active ? {
    id: active._id, revision: active.revision ?? 1, issuedAt: active.issuedAt,
    issuedByName: issuer?.schoolId === school._id ? getReadableUserName(issuer).displayName || "Unknown staff" : "Unknown staff",
    amendmentReason: active.amendmentReason ?? null,
  } : null;
  const narrative = Boolean(narrativeMode || narrativeIssue);
  const historical = !isReportCardCorrectionWindow(session, term, classDoc, student);
  const reportConflict = reports.status === "conflict" || Boolean(active &&
    (active.report.student._id !== studentId || active.report.classId !== classDoc._id || narrativeIssue));
  let conflict = reportConflict;
  let publication: ReportCardCertificationState["publication"] = null;
  let releasesPaused = true;
  let canPrepareExcludedReport = false;
  try {
    const [control, release, periodInclusions] = await Promise.all([
      releaseControl(ctx, school._id),
      publicationFor(ctx, tuple),
      releasedInclusionsForStudent(ctx, { ...tuple, studentId }),
    ]);
    releasesPaused = control?.releasesPaused ?? false;
    if (release) {
      const inclusion = await publicationInclusionFor(ctx, release, studentId);
      const isIncluded = Boolean(inclusion && inclusion.issuedReportCardId === active?._id &&
        periodInclusions.length === 1 && periodInclusions[0]._id === inclusion._id);
      // A pending student in a partial release is still corrected before its own wave.
      canPrepareExcludedReport = !inclusion && !periodInclusions.length &&
        (release.releaseMode === "partial" || Boolean(await frozenManualExclusionFor(ctx, release, studentId)));
      publication = {
        publicationId: release._id, releasedAt: inclusion?.releasedAt ?? release.releasedAt, isIncluded,
        amendmentCount: inclusion?.amendmentCount ?? 0,
        originalIssuedReportCardId: inclusion?.originalIssuedReportCardId ?? null,
      };
    }
    conflict ||= periodInclusions.length > 0 && !publication?.isIncluded;
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    conflict = true;
  }

  const liveReadinessBlockers: ReportCardCertificationState["liveReadinessBlockers"] = [];
  if (conflict) liveReadinessBlockers.push("report_conflict");
  if (narrative) liveReadinessBlockers.push("narrative_mode");
  if (historical) liveReadinessBlockers.push("historical_period");
  if (locked) liveReadinessBlockers.push("regrade_locked");
  if (publication) {
    if (!publication.isIncluded && !canPrepareExcludedReport) liveReadinessBlockers.push("not_included_in_release");
    if (publication.isIncluded && releasesPaused) liveReadinessBlockers.push("releases_paused");
    if (!isSchoolAdmin) liveReadinessBlockers.push("post_release_admin_required");
  }
  if ((reports.status === "active" && reports.all.length >= MAX_REVISIONS_PER_PERIOD) ||
      (reports.status === "conflict" && reports.reason === "revision_limit_exceeded"))
    liveReadinessBlockers.push("revision_limit_reached");

  const canSaveDraftComments = !reportConflict && !narrative && !historical && !locked &&
    (!permissionManaged || capabilities.includes("academic.assessments.enter"));
  const unavailable = conflict ? "Conflicting report or release records need review."
    : narrative ? "This period uses narrative reports."
      : historical ? "The class, session or term is outside the correction window."
        : locked ? "A session scoring regrade is pending or in progress." : null;
  const state: ReportCardCertificationState = {
    issued, publication, releasesPaused, liveReadinessBlockers, canSaveDraftComments,
    livePreview: null, liveReviewedKey: null, changedAreas: [], canRecertify: false,
    requiresFamilyVisibilityAck: publication?.isIncluded ?? false,
    drift: active || conflict ? "unavailable" : "not_certified",
    driftUnavailableReason: active || conflict ? unavailable : null,
  };
  if (!active || unavailable) return state;

  try {
    const context = await loadReportCardClassPeriod(ctx, period, classDoc._id, { forceActiveGradingPolicy: true, releaseKind });
    const { report, extraSystemKeys, classTeacherSignatureStorageId } = await calculateLiveReportCard(ctx, context, student, undefined, releaseKind);
    const liveAssets = {
      classTeacherSignatureStorageId,
      schoolLogoStorageId: school.logoStorageId,
      headTeacherSignatureStorageId: school.headTeacherSignatureStorageId,
      schoolStampStorageId: school.schoolStampStorageId,
      studentPhotoStorageId: student.photoStorageId,
    };
    const livePreview = await hydrateReportCard(ctx, school._id, report, liveAssets);
    const drift = await compareReportCardDrift(active.report, report, { extraSystemKeys });
    if (report.summary.pendingSubjects > 0) liveReadinessBlockers.push("pending_scores");
    if (report.results.some(row => row.calculationMode === "cumulative_annual" && !row.isCumulativeComplete))
      liveReadinessBlockers.push("cumulative_incomplete");
    if (usesGradingBands(report) && (report.gradingPolicy?.source !== "current" || report.gradingPolicy.version < 1 || !report.gradingPolicy.bands.length))
      liveReadinessBlockers.push("grading_policy_unversioned");
    if (drift.drift === "current") liveReadinessBlockers.push("already_current");
    return {
      ...state, ...drift, livePreview,
      canRecertify: liveReadinessBlockers.length === 0 && capabilities.includes("academic.report_cards.publish_final"),
    };
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return { ...state, driftUnavailableReason: typeof error.data === "string" ? error.data : "The live report could not be calculated." };
  }
}
