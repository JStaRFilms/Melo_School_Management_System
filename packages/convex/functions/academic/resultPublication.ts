import { ConvexError, v } from "convex/values";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { releaseKindValidator } from "../../schema/v2MidtermReports";
import { buildExamCoverageSummary, type ExamCoverageStudent } from "./examCoverage";
import { isActiveEnrolledStudent } from "./studentEnrollmentCounts";
import { paginationOptsValidator } from "convex/server";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { getAuthenticatedSchoolMembership, assertAdminForSchool, resolveActiveMembership } from "./auth";
import { requireCapability } from "./rbac";
import { requireClassReportAuthority, sectionAuthoritySummary } from "./academicLeadershipAccess";
import { recordAuditEventHelper } from "./audit";
import { resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { compareReportCardDrift, type ChangedArea } from "./reportCardDrift";
import { calculateLiveReportCard, usesGradingBands } from "./reportCardLive";
import { isReportCardCorrectionWindow, loadNarrativeReportGuards, loadReportCardClassPeriod } from "./reportCardLiveContext";
import { withClassResultReadBudget } from "./resultReadBudget";
import {
  isCurrentPlacementPromotion,
  isStudentPromotionSupersededByDeparture,
  type AcademicSessionCache,
} from "./studentClassMembership";
import { enqueueParentCampaignHelper } from "./comms";
import { cancelCampaignBySourceOrIdHelper } from "./commsQueue";
import { DEFAULT_SCHOOL_TIMEZONE, DEFAULT_RELEASE_TIME } from "./emailSender";

// Deliberately smaller than the transaction limit: a release must freeze every row
// in one transaction. Oversized or uncertain rosters need reviewed reconciliation.
export const MAX_ROSTER = 80;
const MAX_EVIDENCE = 512;
// Subject-level rows are not students. Keep an independent transaction budget
// while checking the unique roster across the complete indexed evidence range.
const MAX_CLASS_SUBJECT_EVIDENCE = 4096;
const HISTORICAL_RECONCILIATION = "Historical roster needs authoritative reconciliation before release";
const RESTORE_EXCLUSION_CONFIRMATION =
  "I reviewed this student and want to restore them to the class release roster.";
type Ctx = QueryCtx | MutationCtx;
type Tuple = {
  schoolId: Id<"schools">;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  classId: Id<"classes">;
  releaseKind?: ReportReleaseKind;
};

function sameReleaseKind(a: { releaseKind?: ReportReleaseKind }, b: { releaseKind?: ReportReleaseKind }) {
  return (a.releaseKind ?? "full_term") === (b.releaseKind ?? "full_term");
}

type ArchivePolicy = {
  source: "archived_before_term";
  archivedAt: number;
  archivedBy: Id<"users">;
  archivedUserId: Id<"users">;
  termStartDate: number;
};
type DepartureStatus = "withdrawn" | "suspended";
type DeparturePolicy = {
  source: "departed_before_term";
  departureStatus: DepartureStatus;
  departureDay: string;
  departurePeriodId: Id<"studentEnrollmentPeriods">;
  departureEventId: Id<"studentEnrollmentEvents">;
  termStartDate: number;
};
const ARCHIVE_POLICY_REASON = "Archived before this term began.";
const departureReason = (status: DepartureStatus) => status === "withdrawn"
  ? "Withdrawn before this term began." : "Suspended before this term began.";
type Row = {
  studentId: Id<"students">;
  name: string;
  admissionNumber: string;
  status: "certified" | "blocked" | "excluded";
  reason: string | null;
  reasonCode: string | null;
  canExclude: boolean;
  canRestore: boolean;
  activeExclusionId: Id<"classResultExclusions"> | null;
  approvedBy: Id<"users"> | null;
  exclusionSource: "manual" | ArchivePolicy["source"] | DeparturePolicy["source"] | null;
  archivedAt: number | null;
  departureStatus: DepartureStatus | null;
  departureDay: string | null;
  termStartDate: number | null;
  policy: ArchivePolicy | DeparturePolicy | null;
  issuedReportCardId: Id<"issuedReportCards"> | null;
  issuedRevision: number | null;
  issuedAt: number | null;
  changedAreas: ChangedArea[];
  // Changes to any evidence, including an ambiguous second class, invalidate review.
  evidence: string;
};

async function assertReadTuple(ctx: Ctx, tuple: Tuple) {
  const [school, session, term, klass] = await Promise.all([
    ctx.db.get(tuple.schoolId), ctx.db.get(tuple.sessionId), ctx.db.get(tuple.termId), ctx.db.get(tuple.classId),
  ]);
  if (!school || school.status !== "active" || !session || !term || !klass ||
      session.schoolId !== tuple.schoolId || term.schoolId !== tuple.schoolId ||
      klass.schoolId !== tuple.schoolId || term.sessionId !== session._id) {
    throw new ConvexError("Invalid class, session or term");
  }
  return { school, session, term, klass };
}

async function assertTuple(ctx: Ctx, tuple: Tuple) {
  const docs = await assertReadTuple(ctx, tuple);
  if (docs.session.isArchived || docs.term.isArchived || docs.klass.isArchived) {
    throw new ConvexError("Archived class, session or term");
  }
  return docs;
}

function tupleMatches(a: Tuple, b: Tuple) {
  return a.schoolId === b.schoolId && a.sessionId === b.sessionId && a.termId === b.termId && a.classId === b.classId;
}

function publicationsByStatus(ctx: Ctx, tuple: Tuple, status: Doc<"classResultPublications">["status"]) {
  return ctx.db.query("classResultPublications")
    .withIndex("by_school_and_session_and_term_and_class_and_status", q => q.eq("schoolId", tuple.schoolId)
      .eq("sessionId", tuple.sessionId).eq("termId", tuple.termId).eq("classId", tuple.classId).eq("status", status));
}

export function isReleasedPublication(publication: Doc<"classResultPublications"> | null) {
  return publication !== null && (publication.status === undefined || publication.status === "released");
}

export async function activePublicationFor(ctx: Ctx, tuple: Tuple) {
  const byStatus = await Promise.all(([undefined, "released", "scheduled"] as const)
    .map(status => publicationsByStatus(ctx, tuple, status).take(5)));
  if (byStatus.some(rows => rows.length === 5)) throw new ConvexError("Conflicting releases require reconciliation");
  const rows = byStatus.flat().filter(row => sameReleaseKind(row, tuple));
  if (rows.length > 1) throw new ConvexError("Conflicting releases require reconciliation");
  return rows[0] ?? null;
}

export async function publicationFor(ctx: Ctx, tuple: Tuple) {
  const active = await activePublicationFor(ctx, tuple);
  return active?.status === "scheduled" ? null : active;
}

async function latestPublicationByStatus(ctx: Ctx, tuple: Tuple, status: "revoked" | "cancelled") {
  let scanned = 0;
  for await (const row of publicationsByStatus(ctx, tuple, status).order("desc")) {
    if (++scanned > MAX_EVIDENCE) throw new ConvexError("Release history needs reconciliation");
    if (sameReleaseKind(row, tuple)) return row;
  }
  return null;
}

export function latestRevokedPublicationFor(ctx: Ctx, tuple: Tuple) {
  return latestPublicationByStatus(ctx, tuple, "revoked");
}

export function isPolicyExclusion(exclusion: Doc<"classResultExclusions">) {
  return exclusion.source === "archived_before_term" || exclusion.source === "departed_before_term";
}

export function isRevokedPolicyExclusion(exclusion: Doc<"classResultExclusions">, publication: Doc<"classResultPublications"> | null) {
  return isPolicyExclusion(exclusion) && publication?.status === "revoked" && exclusionFrozenFor(exclusion, publication);
}

// Call with the class read budget. Keep malformed policy rows visible to the
// existing reconciliation checks, but don't count a revoked release's valid history.
export async function readTupleExclusions(ctx: QueryCtx, tuple: Tuple) {
  const rows: Doc<"classResultExclusions">[] = [];
  const publications = new Map<Id<"classResultPublications">, Doc<"classResultPublications"> | null>();
  const query = ctx.db.query("classResultExclusions").withIndex("by_school_and_session_and_term_and_class", q =>
    q.eq("schoolId", tuple.schoolId).eq("sessionId", tuple.sessionId).eq("termId", tuple.termId).eq("classId", tuple.classId));
  for await (const row of query) {
    if (!sameReleaseKind(row, tuple)) continue;
    if (isPolicyExclusion(row)) {
      if (!publications.has(row.publicationId)) publications.set(row.publicationId, await ctx.db.get(row.publicationId));
      if (isRevokedPolicyExclusion(row, publications.get(row.publicationId) ?? null)) continue;
    }
    rows.push(row);
    bounded(rows, MAX_EVIDENCE);
  }
  return rows;
}

function bounded<T>(rows: T[], limit: number): T[] {
  if (rows.length > limit) throw new ConvexError("Roster exceeds atomic review limit; reconcile before release");
  return rows;
}

async function readClassSubjectEvidence<T extends { studentId: Id<"students"> }>(
  source: AsyncIterable<T>,
  candidates: Set<Id<"students">>,
  budget: { remaining: number },
  shouldSkip?: (studentId: Id<"students">) => Promise<boolean>,
  include?: (row: T) => boolean,
): Promise<void> {
  const skipped = new Set<Id<"students">>();
  for await (const row of source) {
    if (budget.remaining-- <= 0) {
      throw new ConvexError("Class subject evidence exceeds the atomic read budget; reconcile before release");
    }
    if ((include && !include(row)) || candidates.has(row.studentId) || skipped.has(row.studentId)) continue;
    if (shouldSkip && await shouldSkip(row.studentId)) {
      skipped.add(row.studentId);
      continue;
    }
    candidates.add(row.studentId);
    if (candidates.size > MAX_ROSTER) {
      throw new ConvexError("Roster exceeds atomic review limit; reconcile before release");
    }
  }
}

export function validIssued(report: Doc<"issuedReportCards">, tuple: Tuple, studentId: Id<"students">) {
  const r = report.report;
  return report.supersededByReportCardId === undefined && sameReleaseKind(report, tuple) && sameReleaseKind(r, tuple) &&
    (tuple.releaseKind !== "midterm_ca" || (r.excludesFinalExam === true && !!r.includedCaSlots?.length &&
      r.midtermGradingMode !== undefined && r.results.every(row => row.examScore === null))) &&
    report.schoolId === tuple.schoolId && report.studentId === studentId &&
    report.sessionId === tuple.sessionId && report.termId === tuple.termId && report.classId === tuple.classId &&
    r.student._id === studentId && r.classId === tuple.classId && r.certifiedAt === report.issuedAt &&
    (!usesGradingBands(r) || (r.gradingPolicy?.source === "snapshot" && r.gradingPolicy.version >= 1 && r.gradingPolicy.bands.length > 0)) &&
    r.results.length > 0 && r.summary.totalSubjects > 0 && r.summary.pendingSubjects === 0 &&
    r.results.every(result => result.isRecorded &&
      (result.calculationMode !== "cumulative_annual" || result.isCumulativeComplete));
}

function unambiguousPromotedClassFrom(
  promotions: Array<Doc<"studentPromotions">>,
  schoolId: Id<"schools">,
  sessionId: Id<"academicSessions">,
): Id<"classes"> | null {
  if (promotions.some(p => p.schoolId !== schoolId)) return null;
  if (promotions.some(p => p.fromSessionId === sessionId && p.toSessionId === sessionId)) return null;
  const incomingToClasses = new Set(
    promotions
      .filter(p => p.toSessionId === sessionId && p.fromSessionId !== sessionId)
      .map(p => p.toClassId),
  );
  if (incomingToClasses.size !== 1) return null;
  const targetClassId = [...incomingToClasses][0];
  const outgoingConflict = promotions.some(
    p => p.fromSessionId === sessionId && p.toSessionId !== sessionId && p.fromClassId !== targetClassId,
  );
  return outgoingConflict ? null : targetClassId;
}

async function loadStudentSessionPromotions(
  ctx: Ctx,
  studentId: Id<"students">,
  sessionId: Id<"academicSessions">,
): Promise<Array<Doc<"studentPromotions">>> {
  const [toPromotions, fromPromotions] = await Promise.all([
    ctx.db
      .query("studentPromotions")
      .withIndex("by_student_and_to_session", q => q.eq("studentId", studentId).eq("toSessionId", sessionId))
      .take(MAX_EVIDENCE + 1),
    ctx.db
      .query("studentPromotions")
      .withIndex("by_student_and_from_session", q => q.eq("studentId", studentId).eq("fromSessionId", sessionId))
      .take(MAX_EVIDENCE + 1),
  ]);
  bounded(toPromotions, MAX_EVIDENCE);
  bounded(fromPromotions, MAX_EVIDENCE);
  const byId = new Map<Id<"studentPromotions">, Doc<"studentPromotions">>();
  for (const promo of [...toPromotions, ...fromPromotions]) byId.set(promo._id, promo);
  const combined = [...byId.values()];
  bounded(combined, MAX_EVIDENCE);
  return combined;
}

async function loadEffectiveSessionPromotions(
  ctx: Ctx,
  schoolId: Id<"schools">,
  studentId: Id<"students">,
  sessionId: Id<"academicSessions">,
  preloadedStudent?: Doc<"students"> | null,
  sessionOptions?: {
    targetSession?: Doc<"academicSessions"> | null;
    sessionCache?: AcademicSessionCache;
  },
): Promise<{
  effective: Array<Doc<"studentPromotions">>;
  supersededToClassIds: Set<Id<"classes">>;
}> {
  const [rawPromotions, student] = await Promise.all([
    loadStudentSessionPromotions(ctx, studentId, sessionId),
    preloadedStudent !== undefined ? Promise.resolve(preloadedStudent) : ctx.db.get(studentId),
  ]);
  const effective: Array<Doc<"studentPromotions">> = [];
  const supersededToClassIds = new Set<Id<"classes">>();
  const checks = await Promise.all(
    rawPromotions.map(async (promotion) => {
      if (promotion.schoolId === schoolId && promotion.toSessionId === sessionId) {
        const superseded =
          (await isStudentPromotionSupersededByDeparture(ctx, promotion, sessionOptions)) ||
          (student !== null &&
            !(await isCurrentPlacementPromotion(ctx, student, promotion, sessionOptions)));
        return { promotion, superseded };
      }
      return { promotion, superseded: false };
    }),
  );
  for (const { promotion, superseded } of checks) {
    if (superseded) {
      supersededToClassIds.add(promotion.toClassId);
    } else {
      effective.push(promotion);
    }
  }
  return { effective, supersededToClassIds };
}

export async function resolvePromotedClassForSession(
  ctx: Ctx,
  schoolId: Id<"schools">,
  studentId: Id<"students">,
  sessionId: Id<"academicSessions">,
): Promise<Id<"classes"> | null> {
  const { effective } = await loadEffectiveSessionPromotions(ctx, schoolId, studentId, sessionId);
  if (effective.length === 0) return null;
  return unambiguousPromotedClassFrom(effective, schoolId, sessionId);
}

type ClassPeriodDocs = Awaited<ReturnType<typeof assertReadTuple>>;
type LiveEvidence = {
  ownRecords: Doc<"assessmentRecords">[];
  ownSelections: Doc<"studentSubjectSelections">[];
};

function classDriftEvaluator(ctx: QueryCtx, { school, session, term, klass }: ClassPeriodDocs, releaseKind?: ReportReleaseKind) {
  const activePeriod = isReportCardCorrectionWindow(session, term, klass);
  const unavailable = { drift: "unavailable" as const, changedAreas: [], liveReviewedKey: null };
  const loadContext = async () => {
    const mode = await ctx.db.query("classSessionReportModes").withIndex("by_classId_and_sessionId", q =>
      q.eq("classId", klass._id).eq("sessionId", session._id)).first();
    // Resolving the session scoring policy also rejects a locked scoring session.
    return mode ? null : loadReportCardClassPeriod(ctx, { school, session, term, historicalWithoutPolicy: false },
      klass._id, { forceActiveGradingPolicy: true, releaseKind });
  };
  let shared: ReturnType<typeof loadContext> | undefined;
  return async (issued: Doc<"issuedReportCards"> | null, student: Doc<"students"> | null,
    studentUser: Doc<"users"> | null, evidence?: LiveEvidence) => {
    if (!activePeriod) return { ...unavailable, drift: null };
    if (!issued || !student || student.isArchived || student.schoolId !== school._id ||
        !studentUser || studentUser.isArchived || studentUser.schoolId !== school._id) return unavailable;
    try {
      const context = await (shared ??= loadContext());
      if (!context) return unavailable;
      const narrative = await ctx.db.query("issuedNarrativeReports")
        .withIndex("by_studentId_and_sessionId_and_termId", q => q.eq("studentId", student._id)
          .eq("sessionId", session._id).eq("termId", term._id)).first();
      if (narrative) return unavailable;
      const { sessionTerms, useCumulativeAnnualMode } = context;
      const readTermRecords = (termId: Id<"academicTerms">) => ctx.db.query("assessmentRecords")
        .withIndex("by_student_and_term", q => q.eq("schoolId", school._id).eq("studentId", student._id)
          .eq("sessionId", session._id).eq("termId", termId)).collect();
      const [ownRecords, sessionSelectionDocs, earlier] = await Promise.all([
        evidence?.ownRecords ?? readTermRecords(term._id),
        evidence?.ownSelections ?? ctx.db.query("studentSubjectSelections").withIndex("by_student_and_session", q =>
          q.eq("studentId", student._id).eq("sessionId", session._id)).collect(),
        useCumulativeAnnualMode && issued.releaseKind !== "midterm_ca" ? Promise.all(sessionTerms.slice(0, 2).map(candidate => readTermRecords(candidate._id))) : [],
      ]);
      const { report, extraSystemKeys } = await calculateLiveReportCard(ctx, context, student, {
        allSessionRecords: [...ownRecords, ...earlier.flat()], sessionSelectionDocs, studentUser,
      }, issued.releaseKind);
      return await compareReportCardDrift(issued.report, report, { extraSystemKeys });
    } catch {
      // A broken or oversized live calculation must never turn into a release approval.
      return unavailable;
    }
  };
}

function isDayBeforeTerm(day: string, termStartDate: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(termStartDate)) return false;
  const endOfDay = new Date(`${day}T23:59:59.999Z`);
  return Number.isFinite(endOfDay.getTime()) && endOfDay.toISOString().slice(0, 10) === day && endOfDay.getTime() < termStartDate;
}

async function readDeparturePolicy(ctx: QueryCtx, tuple: Tuple, student: Doc<"students">,
  departureStatus: DepartureStatus, term: Doc<"academicTerms">): Promise<DeparturePolicy | null> {
  if (!Number.isFinite(term.endDate) || term.startDate > term.endDate) return null;
  const period = await ctx.db.query("studentEnrollmentPeriods").withIndex("by_student", q =>
    q.eq("studentId", student._id)).order("desc").first();
  if (!period || period.schoolId !== tuple.schoolId ||
      (student.currentEnrollmentPeriodId && student.currentEnrollmentPeriodId !== period._id) ||
      !period.endDay || !period.closedByEventId || !isDayBeforeTerm(period.endDay, term.startDate) ||
      (period.startDay !== undefined && period.startDay > period.endDay)) return null;
  const closed = await ctx.db.get(period.closedByEventId);
  const revision = student.enrollmentRevision;
  if (!closed || closed.schoolId !== tuple.schoolId || closed.studentId !== student._id || closed.classId !== tuple.classId ||
      closed.periodId !== period._id || closed.beforeStatus !== "active" || closed.effectiveDay !== period.endDay ||
      revision === undefined || closed.revision > revision) return null;
  const isDeparture = (closed.type === "withdraw" && closed.afterStatus === "withdrawn") ||
    (closed.type === "suspend" && closed.afterStatus === "suspended");
  if (!isDeparture) return null;
  const day = student.enrollmentEffectiveDay ?? period.endDay;
  if (day < period.endDay || !isDayBeforeTerm(day, term.startDate)) return null;
  // Withdrawal after suspension records a new effective day without closing a second period.
  let event = closed;
  if (closed.afterStatus !== departureStatus || day !== period.endDay) {
    const laterEvents = await ctx.db.query("studentEnrollmentEvents").withIndex("by_student_revision", q =>
      q.eq("studentId", student._id).gt("revision", closed.revision).lte("revision", revision)).order("desc").take(17);
    if (laterEvents.length > 16) return null;
    const transition = laterEvents.find(row => row.type !== "archive" && row.type !== "restore");
    if (!transition) return null;
    event = transition;
  }
  if (event.schoolId !== tuple.schoolId || event.classId !== tuple.classId ||
      event.afterStatus !== departureStatus || event.effectiveDay !== day || (event !== closed &&
        (closed.afterStatus !== "suspended" || event.beforeStatus !== "suspended" || event.type !== "withdraw" ||
         departureStatus !== "withdrawn" || event.revision <= closed.revision))) return null;
  return { source: "departed_before_term", departureStatus, departureDay: day, departurePeriodId: period._id,
    departureEventId: event._id, termStartDate: term.startDate };
}

export async function buildReadiness(ctx: QueryCtx, tuple: Tuple, proposedArchiveStudentId?: Id<"students">) {
  const { school, session, term, klass } = await assertTuple(ctx, tuple);
  // Legacy rows have no authoritative historical denominator. A zero-evidence
  // former student cannot be discovered from assessments or promotions alone.
  if (!session.isActive || !term.isActive) throw new ConvexError(HISTORICAL_RECONCILIATION);
  const [students, promotedTo, promotedFrom, exclusions] = await Promise.all([
    ctx.db.query("students").withIndex("by_class", q => q.eq("classId", tuple.classId)).take(MAX_EVIDENCE + 1),
    ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", q => q.eq("toClassId", tuple.classId).eq("toSessionId", tuple.sessionId)).take(MAX_EVIDENCE + 1),
    ctx.db.query("studentPromotions").withIndex("by_from_class_and_from_session", q => q.eq("fromClassId", tuple.classId).eq("fromSessionId", tuple.sessionId)).take(MAX_EVIDENCE + 1),
    readTupleExclusions(ctx, tuple),
  ]);
  bounded(students, MAX_EVIDENCE);
  bounded(promotedTo, MAX_EVIDENCE);
  bounded(promotedFrom, MAX_EVIDENCE);
  const activeExclusions = exclusions.filter(isActiveExclusion);

  const studentCache = new Map<Id<"students">, Doc<"students"> | null>();
  for (const student of students) studentCache.set(student._id, student);
  const loadStudent = async (studentId: Id<"students">) => {
    if (!studentCache.has(studentId)) {
      studentCache.set(studentId, await ctx.db.get(studentId));
    }
    return studentCache.get(studentId) ?? null;
  };
  const preloadStudents = async (studentIds: Iterable<Id<"students">>) => {
    const missing: Id<"students">[] = [];
    for (const studentId of studentIds) {
      if (!studentCache.has(studentId)) {
        studentCache.set(studentId, null);
        missing.push(studentId);
      }
    }
    if (missing.length === 0) return;
    const docs = await Promise.all(missing.map((id) => ctx.db.get(id)));
    for (let i = 0; i < missing.length; i += 1) {
      studentCache.set(missing[i], docs[i]);
    }
  };
  const sessionCache: AcademicSessionCache = new Map([
    [String(session._id), Promise.resolve(session)],
  ]);
  const sessionOptions = { targetSession: session, sessionCache };
  const gradSessionCache = new Map<Id<"academicSessions">, Promise<Doc<"academicSessions"> | null>>();
  const isGraduatedBeforeSession = async (student: Doc<"students">) => {
    if (student.schoolId !== tuple.schoolId || student.enrollmentStatus !== "graduated") return false;
    if (student.graduatingSessionId !== undefined) {
      if (student.graduatingSessionId === tuple.sessionId) return false;
      let pending = gradSessionCache.get(student.graduatingSessionId);
      if (!pending) {
        pending = ctx.db.get(student.graduatingSessionId);
        gradSessionCache.set(student.graduatingSessionId, pending);
      }
      const gradSession = await pending;
      return gradSession !== null &&
        gradSession.schoolId === tuple.schoolId &&
        Number.isFinite(gradSession.startDate) &&
        Number.isFinite(session.startDate) &&
        gradSession.startDate < session.startDate;
    }
    return student.graduatedAt !== undefined &&
      Number.isFinite(student.graduatedAt) &&
      Number.isFinite(session.startDate) &&
      student.graduatedAt < session.startDate;
  };
  const transferCutoffCache = new Map<Id<"students">, Promise<boolean>>();
  const isTransferredOutBeforeTerm = (student: Doc<"students"> | null): Promise<boolean> => {
    if (!student || student.schoolId !== tuple.schoolId || student.enrollmentStatus !== "transferred_out") {
      return Promise.resolve(false);
    }
    let cached = transferCutoffCache.get(student._id);
    if (!cached) {
      cached = ctx.db
        .query("studentTransfers")
        .withIndex("by_student_and_status", q => q.eq("studentId", student._id).eq("status", "completed"))
        .take(2)
        .then((completedTransfers) =>
          completedTransfers.length === 1 &&
          completedTransfers[0].sourceSchoolId === tuple.schoolId &&
          completedTransfers[0].destinationAcceptedAt !== undefined &&
          Number.isFinite(completedTransfers[0].destinationAcceptedAt) &&
          Number.isFinite(term.startDate) &&
          completedTransfers[0].destinationAcceptedAt < term.startDate
        );
      transferCutoffCache.set(student._id, cached);
    }
    return cached;
  };
  const sessionPromotionsCache = new Map<
    Id<"students">,
    Promise<{ effective: Array<Doc<"studentPromotions">>; supersededToClassIds: Set<Id<"classes">> }>
  >();
  const getOwnSessionPromotions = (studentId: Id<"students">) => {
    let cached = sessionPromotionsCache.get(studentId);
    if (!cached) {
      cached = (async () => {
        const student = await loadStudent(studentId);
        return loadEffectiveSessionPromotions(
          ctx,
          tuple.schoolId,
          studentId,
          tuple.sessionId,
          student,
          sessionOptions,
        );
      })();
      sessionPromotionsCache.set(studentId, cached);
    }
    return cached;
  };

  // Term-level evidence (issued reports, explicit exclusions, and term marks)
  // always enters the reviewed roster so departing students with term records
  // can never disappear silently.
  const candidates = new Set<Id<"students">>();
  const addCandidate = (studentId: Id<"students">) => {
    candidates.add(studentId);
    if (candidates.size > MAX_ROSTER) {
      throw new ConvexError("Roster exceeds atomic review limit; reconcile before release");
    }
  };
  for (const exclusion of activeExclusions) addCandidate(exclusion.studentId);
  const budget = { remaining: MAX_CLASS_SUBJECT_EVIDENCE };
  await readClassSubjectEvidence(
    ctx.db.query("issuedReportCards").withIndex("by_class_and_session_and_term", q =>
      q.eq("classId", tuple.classId).eq("sessionId", tuple.sessionId).eq("termId", tuple.termId)),
    candidates, budget, undefined, row => sameReleaseKind(row, tuple),
  );
  await readClassSubjectEvidence(
    ctx.db.query("assessmentRecords").withIndex("by_sheet", q =>
      q.eq("schoolId", tuple.schoolId).eq("sessionId", tuple.sessionId)
        .eq("termId", tuple.termId).eq("classId", tuple.classId)),
    candidates, budget,
  );

  // Session-level candidate sources omit students who completed a branch transfer
  // strictly before this term or whose staged promotion into this session never took
  // effect (unless already added by term-level evidence above).
  const allClassPromotions = [...promotedTo, ...promotedFrom];
  await preloadStudents(
    allClassPromotions
      .filter((promotion) => !candidates.has(promotion.studentId))
      .map((promotion) => promotion.studentId),
  );
  const promoQualification = await Promise.all(
    allClassPromotions.map(async (promotion) => {
      if (candidates.has(promotion.studentId)) return false;
      const student = await loadStudent(promotion.studentId);
      if (await isTransferredOutBeforeTerm(student)) return false;
      if (promotion.schoolId === tuple.schoolId && promotion.toSessionId === tuple.sessionId) {
        const { effective } = await getOwnSessionPromotions(promotion.studentId);
        if (!effective.some(p => p._id === promotion._id)) return false;
      }
      return true;
    }),
  );
  for (let i = 0; i < allClassPromotions.length; i += 1) {
    if (promoQualification[i] && !candidates.has(allClassPromotions[i].studentId)) {
      addCandidate(allClassPromotions[i].studentId);
    }
  }
  await readClassSubjectEvidence(
    ctx.db.query("studentSubjectSelections").withIndex("by_class_and_session", q =>
      q.eq("classId", tuple.classId).eq("sessionId", tuple.sessionId)),
    candidates,
    budget,
    async (studentId) => {
      const student = await loadStudent(studentId);
      if (await isTransferredOutBeforeTerm(student)) return true;
      if (!student || student.schoolId !== tuple.schoolId) return false;
      const { effective, supersededToClassIds } = await getOwnSessionPromotions(studentId);
      if (!supersededToClassIds.has(tuple.classId)) return false;
      const hasEffectiveInClass = effective.some(
        p => p.schoolId === tuple.schoolId &&
          ((p.toSessionId === tuple.sessionId && p.toClassId === tuple.classId) ||
           (p.fromSessionId === tuple.sessionId && p.fromClassId === tuple.classId)),
      );
      return !hasEffectiveInClass && student.classId !== tuple.classId;
    },
  );

  // Stored-class fallback omits prior-session graduates, prior-term completed
  // branch transfers, and students promoted unambiguously to another class for
  // this session. Promotion lookups are cached and reused in the evaluation loop.
  const studentQualification = await Promise.all(
    students.map(async (student) => {
      if (candidates.has(student._id)) return false;
      if (student.schoolId === tuple.schoolId) {
        if (await isGraduatedBeforeSession(student)) return false;
        if (await isTransferredOutBeforeTerm(student)) return false;
        const { effective: ownSessionPromotions } = await getOwnSessionPromotions(student._id);
        const promotedClassId = unambiguousPromotedClassFrom(ownSessionPromotions, tuple.schoolId, tuple.sessionId);
        if (promotedClassId !== null && promotedClassId !== tuple.classId) {
          return false;
        }
      }
      return true;
    }),
  );
  for (let i = 0; i < students.length; i += 1) {
    if (studentQualification[i] && !candidates.has(students[i]._id)) {
      addCandidate(students[i]._id);
    }
  }

  const sortedCandidateIds = [...candidates].sort();
  await preloadStudents(sortedCandidateIds);
  const uniqueUserIds = [
    ...new Set(
      sortedCandidateIds
        .map((studentId) => studentCache.get(studentId)?.userId)
        .filter((userId): userId is Id<"users"> => userId !== undefined),
    ),
  ];
  const userDocs = await Promise.all(uniqueUserIds.map((userId) => ctx.db.get(userId)));
  const userCache = new Map<Id<"users">, Doc<"users"> | null>(
    uniqueUserIds.map((userId, index) => [userId, userDocs[index]]),
  );
  const exclusionsByStudent = new Map<Id<"students">, Doc<"classResultExclusions">[]>();
  for (const exclusion of exclusions) {
    const list = exclusionsByStudent.get(exclusion.studentId);
    if (list) list.push(exclusion);
    else exclusionsByStudent.set(exclusion.studentId, [exclusion]);
  }

  const reasonCodes: Record<string, string> = {
    "Student enrollment needs review": "student_missing",
    "Conflicting within-term class history": "class_conflict",
    "Historical enrollment needs review": "enrollment_unverified",
    "Missing term or subject enrollment evidence": "evidence_missing",
    "Enrollment status needs review": "enrollment_status",
    "Conflicting report records": "report_conflict",
    "Report not certified": "not_certified",
    "Certified report or historical grading policy needs review": "snapshot_invalid",
    "Conflicting exclusions require review": "exclusion_conflict",
    "Enrollment or exclusion needs review": "exclusion_unverified",
  };

  const evaluated = await Promise.all(
    sortedCandidateIds.map(async (studentId) => {
      const student = studentCache.get(studentId) ?? null;
      // Never omit missing, archived, withdrawn or cross-school candidate evidence.
      const [{ effective: ownPromotions, supersededToClassIds }, rawSelectionsRaw, ownRecordsRaw, reports] =
        await Promise.all([
          getOwnSessionPromotions(studentId),
          ctx.db
            .query("studentSubjectSelections")
            .withIndex("by_student_and_session", q => q.eq("studentId", studentId).eq("sessionId", tuple.sessionId))
            .take(MAX_EVIDENCE + 1),
          ctx.db
            .query("assessmentRecords")
            .withIndex("by_student_and_term", q => q.eq("schoolId", tuple.schoolId).eq("studentId", studentId).eq("sessionId", tuple.sessionId).eq("termId", tuple.termId))
            .take(MAX_EVIDENCE + 1),
          resolveStudentTermIssuedReports(ctx, {
            studentId, sessionId: tuple.sessionId, termId: tuple.termId,
            expectedSchoolId: tuple.schoolId, expectedClassId: tuple.classId, releaseKind: tuple.releaseKind,
          }),
        ]);
      const rawSelections = bounded(rawSelectionsRaw, MAX_EVIDENCE);
      const ownRecords = bounded(ownRecordsRaw, MAX_EVIDENCE);
      const ownSelections = supersededToClassIds.size === 0
        ? rawSelections
        : rawSelections.filter(s => {
            if (s.schoolId !== tuple.schoolId || !supersededToClassIds.has(s.classId)) return true;
            if (student?.classId === s.classId) return true;
            return ownPromotions.some(
              p => p.schoolId === tuple.schoolId &&
                ((p.toSessionId === tuple.sessionId && p.toClassId === s.classId) ||
                 (p.fromSessionId === tuple.sessionId && p.fromClassId === s.classId)),
            );
          });
      const issued = reports.status === "active" ? reports.active : null;
      const issuedClassConflict = reports.status === "conflict" &&
        (reports.reason === "school_mismatch" || reports.reason === "class_mismatch");
      const ownExclusions = exclusionsByStudent.get(studentId) ?? [];
      const activeOwnExclusions = ownExclusions.filter(isActiveExclusion);
      const user = student ? (userCache.get(student.userId) ?? null) : null;
      const classEvidence = new Set<string>([
        ...ownPromotions.filter(p => p.toSessionId === tuple.sessionId).map(p => String(p.toClassId)),
        ...ownPromotions.filter(p => p.fromSessionId === tuple.sessionId).map(p => String(p.fromClassId)),
        ...ownSelections.map(s => String(s.classId)),
        ...ownRecords.map(r => String(r.classId)),
        ...(issued ? [String(issued.classId)] : []),
      ]);
      // For an active session, an unpromoted current student with both session
      // enrollment and term assessment evidence can be proved for this class.
      const promotionProof = ownPromotions.some(p => p.schoolId === tuple.schoolId &&
        (p.toSessionId === tuple.sessionId && p.toClassId === tuple.classId ||
         p.fromSessionId === tuple.sessionId && p.fromClassId === tuple.classId));
      const enrollmentProof = ownSelections.some(s => s.schoolId === tuple.schoolId && s.classId === tuple.classId);
      const termProof = ownRecords.some(r => r.classId === tuple.classId);
      const unambiguousPromotedClassId = unambiguousPromotedClassFrom(ownPromotions, tuple.schoolId, tuple.sessionId);
      const belongsToCurrentClass =
        unambiguousPromotedClassId !== null
          ? unambiguousPromotedClassId === tuple.classId
          : student?.classId === tuple.classId;
      const coverageEntry: ExamCoverageStudent | null =
        tuple.releaseKind !== "midterm_ca" && belongsToCurrentClass && user?.role === "student" && student &&
        student.createdAt <= term.endDate && isActiveEnrolledStudent(student, user, tuple.schoolId)
          ? {
              selections: ownSelections.filter(row => row.schoolId === tuple.schoolId && row.classId === tuple.classId),
              records: ownRecords.filter(row => row.classId === tuple.classId),
            }
          : null;
      const currentProof = belongsToCurrentClass &&
        student !== null && student.createdAt <= term.endDate && enrollmentProof;
      // Current class membership (including an unambiguous cross-session promotion into
      // this class) can support an archived student's exclusion without invented subjects
      // or marks. It cannot certify a report or override conflicting class evidence.
      const archivedCurrentProof = (student?.isArchived || studentId === proposedArchiveStudentId) &&
        belongsToCurrentClass && student !== null &&
        student.createdAt <= term.endDate && [...classEvidence].every(id => id === tuple.classId);
      const enrollmentStatus = student?.enrollmentStatus;
      const departureStatus = enrollmentStatus === "withdrawn" || enrollmentStatus === "suspended" ? enrollmentStatus : null;
      const departedCurrentProof = departureStatus !== null && student !== null && !student.isArchived &&
        belongsToCurrentClass && Number.isFinite(student.createdAt) && student.createdAt <= term.endDate &&
        [...classEvidence].every(id => id === tuple.classId);
      let reason: string | null = null;
      if (!student || student.schoolId !== tuple.schoolId) reason = "Student enrollment needs review";
      else if (classEvidence.size > 1 || ownPromotions.some(p => p.schoolId !== tuple.schoolId) ||
        ownSelections.some(s => s.schoolId !== tuple.schoolId) || issuedClassConflict) reason = "Conflicting within-term class history";
      else if (departureStatus !== null) reason = "Enrollment status needs review";
      else if (!promotionProof && !currentProof && !archivedCurrentProof) reason = "Historical enrollment needs review";
      else if (!termProof || !enrollmentProof) reason = "Missing term or subject enrollment evidence";
      else if (student.isArchived || student.enrollmentStatus === "transferred_out" ||
        student.enrollmentStatus === "graduated") reason = "Enrollment status needs review";
      if (!reason) {
        if (reports.status === "conflict") reason = "Conflicting report records";
        else if (!issued) reason = "Report not certified";
        else if (!validIssued(issued, tuple, studentId)) reason = "Certified report or historical grading policy needs review";
      }
      if (activeOwnExclusions.length > 1) reason = "Conflicting exclusions require review";
      // Verified current placement allows archive/departure review without invented academic proof.
      const unexcludable = !student || student.schoolId !== tuple.schoolId ||
        !user || user.schoolId !== tuple.schoolId || user.role !== "student" ||
        classEvidence.size > 1 ||
        ((student.isArchived || studentId === proposedArchiveStudentId || departureStatus !== null) && [...classEvidence].some(id => id !== tuple.classId)) ||
        ownPromotions.some(p => p.schoolId !== tuple.schoolId) || ownSelections.some(s => s.schoolId !== tuple.schoolId) ||
        reports.status === "conflict" ||
        ((!promotionProof && !currentProof || !enrollmentProof) && !archivedCurrentProof && !departedCurrentProof) || activeOwnExclusions.length > 1;
      const exclusion = activeOwnExclusions.length === 1 ? activeOwnExclusions[0] : null;
      // A policy row belongs only to its frozen publication, never to a live roster.
      const policyConflict = ownExclusions.some(isPolicyExclusion);
      if (exclusion && (unexcludable || policyConflict)) reason = "Enrollment or exclusion needs review";
      const archivedAt = student?.archivedAt;
      const archivedBy = student?.archivedBy;
      const canApplyPolicy = !activeOwnExclusions.length && !policyConflict && !unexcludable &&
        !ownRecords.length && reports.status === "none";
      const archivePolicy: ArchivePolicy | null = canApplyPolicy && student?.isArchived && user?.isArchived && belongsToCurrentClass &&
        [...classEvidence].every(id => id === tuple.classId) &&
        Number.isFinite(term.startDate) && Number.isFinite(term.endDate) && term.startDate <= term.endDate &&
        Number.isFinite(student.createdAt) && student.createdAt <= term.endDate &&
        archivedAt !== undefined && Number.isFinite(archivedAt) && archivedAt >= student.createdAt &&
        archivedBy !== undefined && user.archivedAt === archivedAt && user.archivedBy === archivedBy &&
        term.startDate > archivedAt
        ? { source: "archived_before_term", archivedAt, archivedBy, archivedUserId: user._id, termStartDate: term.startDate } : null;
      let policy: Row["policy"] = archivePolicy;
      if (canApplyPolicy && departedCurrentProof && student && departureStatus && !user?.isArchived &&
          studentId !== proposedArchiveStudentId) {
        const issuedNarrative = await ctx.db.query("issuedNarrativeReports")
          .withIndex("by_studentId_and_sessionId_and_termId", q =>
            q.eq("studentId", studentId).eq("sessionId", tuple.sessionId).eq("termId", tuple.termId)).first();
        if (!issuedNarrative) policy = await readDeparturePolicy(ctx, tuple, student, departureStatus, term);
      }
      const activeManual = exclusion && !isPolicyExclusion(exclusion) ? exclusion : null;
      const manual = activeManual && !unexcludable ? activeManual : null;
      const status: Row["status"] = manual || policy ? "excluded" : reason ? "blocked" : "certified";
      const reasonCode = policy?.source ?? (status === "excluded" ? "excluded" : reason ? reasonCodes[reason] : null);
      const row: Row = { studentId, name: user?.name ?? student?.admissionNumber ?? "Unknown student", admissionNumber: student?.admissionNumber ?? "Unknown",
        status, reason: policy?.source === "departed_before_term" ? departureReason(policy.departureStatus) :
          policy ? ARCHIVE_POLICY_REASON : manual ? manual.reason : reason, reasonCode,
        canExclude: status !== "excluded" && !unexcludable && !policyConflict,
        canRestore: activeManual !== null,
        activeExclusionId: activeManual ? activeManual._id : null,
        approvedBy: manual?.approvedBy ?? null,
        exclusionSource: policy?.source ?? (manual ? "manual" : null),
        archivedAt: archivePolicy?.archivedAt ?? null, termStartDate: policy?.termStartDate ?? null,
        departureStatus: policy?.source === "departed_before_term" ? policy.departureStatus : null,
        departureDay: policy?.source === "departed_before_term" ? policy.departureDay : null, policy,
        issuedReportCardId: status === "certified" ? issued?._id ?? null : null,
        issuedRevision: issued ? issued.revision ?? 1 : null,
        issuedAt: issued?.issuedAt ?? null,
        changedAreas: [],
        evidence: JSON.stringify([student, user && { id: user._id, schoolId: user.schoolId, role: user.role,
          isArchived: user.isArchived, archivedAt: user.archivedAt, archivedBy: user.archivedBy, updatedAt: user.updatedAt },
          ownPromotions, ownSelections, tuple.releaseKind === "midterm_ca"
            ? ownRecords.map(({ classId, subjectId }) => [classId, subjectId]) : ownRecords, issued ? [issued] : [], ownExclusions]),
      };
      const liveEntry = status === "certified" && issued
        ? { row, issued, student, user, evidence: { ownRecords, ownSelections } }
        : null;
      return { row, coverageEntry, liveEntry };
    }),
  );

  const rows: Row[] = [];
  const coverageStudents: ExamCoverageStudent[] = [];
  const liveRows: Array<{ row: Row; issued: Doc<"issuedReportCards">; student: Doc<"students"> | null;
    user: Doc<"users"> | null; evidence: LiveEvidence }> = [];
  for (const item of evaluated) {
    rows.push(item.row);
    if (item.coverageEntry) coverageStudents.push(item.coverageEntry);
    if (item.liveEntry) liveRows.push(item.liveEntry);
  }
  const examCoverageSummary = tuple.releaseKind === "midterm_ca" ? null : await buildExamCoverageSummary(ctx, tuple.schoolId, tuple.classId, coverageStudents);
  // Finish the roster before spending its remaining budget on live calculations.
  const evaluateDrift = classDriftEvaluator(ctx, { school, session, term, klass }, tuple.releaseKind);
  await Promise.all(
    liveRows.map(async ({ row, issued, student, user, evidence }) => {
      const { drift, changedAreas, liveReviewedKey } = await evaluateDrift(issued, student, user, evidence);
      row.evidence = JSON.stringify([row.evidence, drift, liveReviewedKey]);
      if (drift === "current") return;
      row.status = "blocked";
      row.issuedReportCardId = null;
      row.changedAreas = changedAreas;
      if (drift === "outdated") {
        row.reasonCode = "certification_outdated";
        row.reason = "Report changed after certification — review and re-certify";
      } else {
        row.reasonCode = "freshness_unverified";
        row.reason = "Live changes could not be verified; review student report card";
      }
    }),
  );
  const eligibleCount = rows.filter(row => row.status !== "excluded").length;
  const certifiedCount = rows.filter(row => row.status === "certified").length;
  const excludedCount = rows.filter(row => row.status === "excluded").length;
  const ready = rows.length > 0 && certifiedCount > 0 && eligibleCount === certifiedCount;
  // This is an opaque equality token, not a secret: server recomputes inside release.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    school, session, tuple.releaseKind === "midterm_ca" ? term : { ...term, midtermReportSettings: undefined }, klass, rows,
    ...(tuple.releaseKind === "midterm_ca" ? ["midterm_ca"] : []),
  ])));
  const reviewKey = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  return { rows, eligibleCount, certifiedCount, excludedCount, ready, reviewKey, examCoverageSummary, exclusionHistoryCount: exclusions.length };
}

export function isActiveExclusion(exclusion: Doc<"classResultExclusions">) {
  return isPolicyExclusion(exclusion) || exclusion.restoredAt === undefined;
}

export function exclusionFrozenFor(exclusion: Doc<"classResultExclusions">, release: Doc<"classResultPublications">) {
  if (exclusion.schoolId !== release.schoolId || exclusion.sessionId !== release.sessionId ||
      exclusion.termId !== release.termId || exclusion.classId !== release.classId || !sameReleaseKind(exclusion, release)) return false;
  if (!isPolicyExclusion(exclusion))
    return exclusion.restoredAt === undefined && Number.isFinite(exclusion.approvedAt) && exclusion.approvedAt <= release.releasedAt;
  if (exclusion.publicationId !== release._id || exclusion.frozenAt !== release.releasedAt || exclusion.policyVersion !== 1) return false;
  return exclusion.source === "departed_before_term"
    ? isDayBeforeTerm(exclusion.departureDay, exclusion.termStartDate)
    : Number.isFinite(exclusion.archivedAt) && Number.isFinite(exclusion.termStartDate) && exclusion.termStartDate > exclusion.archivedAt;
}

export async function frozenManualExclusionFor(ctx: Ctx, release: Doc<"classResultPublications">, studentId: Id<"students">) {
  const rows = await ctx.db.query("classResultExclusions")
    .withIndex("by_school_and_student_and_session_and_term", q => q.eq("schoolId", release.schoolId)
      .eq("studentId", studentId).eq("sessionId", release.sessionId).eq("termId", release.termId))
    .take(MAX_EVIDENCE + 1);
  if (rows.length > MAX_EVIDENCE || release.excludedCount < 1) return null;
  let manual: Doc<"classResultExclusions"> | null = null;
  for (const row of rows.filter(row => sameReleaseKind(row, release) && isActiveExclusion(row))) {
    if (isPolicyExclusion(row) && isRevokedPolicyExclusion(row, await ctx.db.get(row.publicationId))) continue;
    if (manual || isPolicyExclusion(row) || !exclusionFrozenFor(row, release)) return null;
    manual = row;
  }
  return manual;
}

function matchesIndividualRelease(
  inclusion: Doc<"classResultPublicationStudents">,
  release: Doc<"classResultPublications">,
  exclusion: Doc<"classResultExclusions"> | null | undefined,
) {
  return !!exclusion && inclusion.individualRelease?.exclusionId === exclusion._id &&
    exclusion.studentId === inclusion.studentId && !isPolicyExclusion(exclusion) &&
    release.excludedCount > 0 && exclusionFrozenFor(exclusion, release) &&
    Number.isFinite(inclusion.releasedAt) && inclusion.releasedAt >= release.releasedAt;
}

export function validateExclusionReason(value: string) {
  const reason = value.trim();
  if (reason.length < 10 || reason.length > 500) throw new ConvexError("Provide a specific reason (10-500 characters)");
  return reason;
}

// Caller authenticates the admin and validates a fresh readiness row in this transaction.
export async function insertManualResultExclusion(ctx: MutationCtx, tuple: Tuple,
  studentId: Id<"students">, reason: string, approvedBy: Id<"users">, role: string) {
  const actor = await resolveActiveMembership(ctx, tuple.schoolId);
  const approvedAt = Date.now();
  await ctx.db.insert("classResultExclusions", { ...tuple, studentId, reason, source: "manual", approvedBy, approvedAt });
  await recordAuditEventHelper(ctx, { schoolId: tuple.schoolId, actorKind: "user", actorPersonId: actor.personId,
    actorMembershipId: actor.membershipId, actorEmailSnapshot: role, module: "academic",
    action: "result_release.exclude", targetType: "students", targetId: studentId,
    outcome: "success", safeSummary: `Reasoned class result exclusion approved for ${tuple.sessionId} / ${tuple.termId} / ${tuple.classId} (reason stored on exclusion record)`,
    alertTier: "tier1_critical" });
  return approvedAt;
}

export async function reviewArchiveResultExclusion(ctx: Ctx, tuple: Tuple, studentId: Id<"students">) {
  await assertTuple(ctx, tuple);
  const active = await activePublicationFor(ctx, tuple);
  if (active) return {
    canArchiveAndExclude: false, reviewedKey: null,
    unavailableReason: active.status === "scheduled" ? "Current class results are scheduled for release" : "Current class results are already released",
  };
  const readiness = await buildReadiness(withClassResultReadBudget(ctx), tuple, studentId);
  if (readiness.exclusionHistoryCount >= MAX_EVIDENCE) return {
    canArchiveAndExclude: false,
    unavailableReason: "Exclusion history limit reached; reconcile before adding another exclusion",
    reviewedKey: readiness.reviewKey,
  };
  const row = readiness.rows.find(r => r.studentId === studentId);
  const unavailableReason = !row ? "Student is not on this term's class release roster" :
    row.status === "excluded" ? "Student is already excluded from this term" :
    row.canExclude ? null : row.reason ?? "Student enrollment needs review before exclusion";
  return { canArchiveAndExclude: !!row?.canExclude, unavailableReason, reviewedKey: readiness.reviewKey };
}

// Omitted schoolId is retained for older default-branch callers. The Admin
// workspace passes its selected branch explicitly on every operation.
const schoolArg = { schoolId: v.optional(v.id("schools")) };
const tupleArgs = { ...schoolArg, sessionId: v.id("academicSessions"), termId: v.id("academicTerms"), classId: v.id("classes"), releaseKind: v.optional(releaseKindValidator) };

export async function releaseControl(ctx: Ctx, schoolId: Id<"schools">) {
  const rows = await ctx.db.query("resultReleaseControls")
    .withIndex("by_school", q => q.eq("schoolId", schoolId)).take(2);
  if (rows.length > 1) throw new ConvexError("Conflicting release controls require reconciliation");
  return rows[0] ?? null;
}

// School administrators can stop new publications without exposing draft marks
// or revoking issued copies already visible to families.
export const setReleasesPaused = mutation({
  args: { ...schoolArg, releasesPaused: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    const reason = args.reason.trim();
    if (reason.length < 10 || reason.length > 500) throw new ConvexError("Provide a specific reason (10-500 characters)");
    const existing = await releaseControl(ctx, schoolId);
    if (existing?.releasesPaused === args.releasesPaused) return existing;
    const actor = await resolveActiveMembership(ctx, schoolId);
    const updatedAt = Date.now();
    const change = { schoolId, releasesPaused: args.releasesPaused, reason, updatedAt, updatedBy: userId };
    if (existing) await ctx.db.replace(existing._id, change);
    else await ctx.db.insert("resultReleaseControls", change);
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: actor.personId,
      actorMembershipId: actor.membershipId, actorEmailSnapshot: role, module: "academic",
      action: args.releasesPaused ? "result_release.pause" : "result_release.resume",
      targetType: "schools", targetId: schoolId, outcome: "success",
      safeSummary: `Class result releases ${args.releasesPaused ? "paused" : "resumed"} (reason stored on control record)`,
      alertTier: "tier1_critical" });
    return (await releaseControl(ctx, schoolId))!;
  },
});

// The Admin screen uses server-derived authority and selectors. Admin-only
// selectors elsewhere cannot serve exam officers with publish-final access.
export const getReleaseContext = query({
  args: schoolArg,
  handler: async (ctx, args) => {
    const { schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId, capability: "academic.report_cards.preview",
    });
    const { effectiveCapabilities } = await requireCapability(ctx, schoolId, "academic.report_cards.preview");
    const canRelease = effectiveCapabilities.includes("academic.report_cards.publish_final");
    const [school, control] = await Promise.all([ctx.db.get(schoolId), releaseControl(ctx, schoolId)]);
    if (!school) throw new ConvexError("School not found");
    return {
      schoolId, schoolName: school.name, canRelease: canRelease && !control?.releasesPaused,
      canPublishFinal: canRelease,
      releasesPaused: control?.releasesPaused ?? false,
      releasePauseReason: control?.reason ?? null, releasePauseUpdatedAt: control?.updatedAt ?? null,
      canExclude: role === "admin" || isSchoolAdmin,
      schoolTimezone: school.timezone ?? DEFAULT_SCHOOL_TIMEZONE,
      defaultReleaseTime: school.defaultReleaseTime ?? DEFAULT_RELEASE_TIME,
      canRevokeRelease: effectiveCapabilities.includes("academic.report_cards.revoke_release"),
      canSendParentEmails: canRelease || effectiveCapabilities.includes("comms.parents.send"),
    };
  },
});

const selectorArgs = { ...schoolArg, paginationOpts: paginationOptsValidator };
function assertSelectorPage(opts: { numItems: number; maximumRowsRead?: number }) {
  if (opts.numItems < 1 || opts.numItems > 32 || (opts.maximumRowsRead !== undefined && opts.maximumRowsRead > 64))
    throw new ConvexError("Select up to 32 options at a time");
}
async function selectorSchool(ctx: QueryCtx, selectedSchoolId?: Id<"schools">) {
  const { schoolId } = await getAuthenticatedSchoolMembership(ctx, { schoolId: selectedSchoolId, capability: "academic.report_cards.preview" });
  await requireCapability(ctx, schoolId, "academic.report_cards.preview");
  return schoolId;
}

export const listReleaseSessions = query({
  args: selectorArgs,
  handler: async (ctx, args) => {
    const schoolId = await selectorSchool(ctx, args.schoolId);
    assertSelectorPage(args.paginationOpts);
    const page = await ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .order("desc").paginate(args.paginationOpts);
    return { ...page, page: page.page.map(s => ({ id: s._id, name: s.name, isActive: s.isActive, isArchived: !!s.isArchived })) };
  },
});

export const listReleaseTerms = query({
  args: { ...selectorArgs, sessionId: v.id("academicSessions") },
  handler: async (ctx, args) => {
    const schoolId = await selectorSchool(ctx, args.schoolId);
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.schoolId !== schoolId) throw new ConvexError("Invalid session");
    assertSelectorPage(args.paginationOpts);
    const page = await ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", args.sessionId))
      .order("desc").paginate(args.paginationOpts);
    // Never trust an unscoped legacy row in the by_session index.
    if (page.page.some(t => t.schoolId !== schoolId)) throw new ConvexError("Term needs reconciliation");
    return { ...page, page: page.page.map(t => ({ id: t._id, name: t.name, sessionId: t.sessionId,
      isActive: t.isActive, isArchived: !!t.isArchived })) };
  },
});

export const listReleaseClasses = query({
  args: selectorArgs,
  handler: async (ctx, args) => {
    const schoolId = await selectorSchool(ctx, args.schoolId);
    assertSelectorPage(args.paginationOpts);
    const page = await ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .order("desc").paginate(args.paginationOpts);
    return { ...page, page: page.page.map(c => ({ id: c._id, name: c.name, isArchived: !!c.isArchived })) };
  },
});

export const listReleasedClasses = query({
  args: { ...selectorArgs, releaseKind: v.optional(releaseKindValidator) },
  handler: async (ctx, args) => {
    const schoolId = await selectorSchool(ctx, args.schoolId);
    assertSelectorPage(args.paginationOpts);
    const page = await ctx.db.query("classResultPublications").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .order("desc").paginate(args.paginationOpts);
    const active = page.page.filter(p => sameReleaseKind(p, args) && (p.status === "scheduled" || isReleasedPublication(p)));
    return { ...page, page: await Promise.all(active.map(async p => {
      const [session, term, klass] = await Promise.all([ctx.db.get(p.sessionId), ctx.db.get(p.termId), ctx.db.get(p.classId)]);
      if (!session || !term || !klass || session.schoolId !== schoolId || term.schoolId !== schoolId ||
        klass.schoolId !== schoolId || term.sessionId !== session._id) throw new ConvexError("Released tuple needs reconciliation");
      return { id: p._id, sessionId: p.sessionId, termId: p.termId, classId: p.classId,
        label: `${klass.name} / ${session.name} / ${term.name}`, releasedAt: p.releasedAt,
        status: p.status === "scheduled" ? "scheduled" as const : "released" as const, scheduledFor: p.scheduledFor };
    })) };
  },
});

// Hydrate a deep link or paginated release without trusting IDs from the browser.
export const getReleaseSelection = query({
  args: tupleArgs,
  handler: async (ctx, args) => {
    const schoolId = await selectorSchool(ctx, args.schoolId);
    const [session, term, klass] = await Promise.all([ctx.db.get(args.sessionId), ctx.db.get(args.termId), ctx.db.get(args.classId)]);
    if (!session || !term || !klass || session.schoolId !== schoolId || term.schoolId !== schoolId ||
      klass.schoolId !== schoolId || term.sessionId !== session._id) return null;
    const released = await publicationFor(ctx, { ...args, schoolId });
    return { session: { id: session._id, name: session.name, isActive: session.isActive, isArchived: !!session.isArchived },
      term: { id: term._id, name: term.name, sessionId: term.sessionId, isActive: term.isActive, isArchived: !!term.isArchived },
      klass: { id: klass._id, name: klass.name, isArchived: !!klass.isArchived }, released: !!released };
  },
});

async function staffDisplayName(ctx: QueryCtx, schoolId: Id<"schools">, userId: Id<"users"> | null) {
  if (!userId) return "Staff member";
  const user = await ctx.db.get(userId);
  return user?.schoolId === schoolId && user.role !== "student" && user.role !== "parent" && user.name.trim()
    ? user.name.trim() : "Staff member";
}

export const getClassReadiness = query({
  args: tupleArgs,
  handler: async (ctx, args) => {
    const { viewer: { schoolId }, authority: { effectiveCapabilities } } = await requireClassReportAuthority(
      ctx, args, "academic.report_cards.preview", "canPublishReports",
    );
    const tuple = { schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId, releaseKind: args.releaseKind };
    const reader = withClassResultReadBudget(ctx);
    const period = await assertReadTuple(reader, tuple);
    const [active, cancelled, revoked] = await Promise.all([
      activePublicationFor(reader, tuple),
      latestPublicationByStatus(reader, tuple, "cancelled"),
      latestRevokedPublicationFor(reader, tuple),
    ]);
    const activePublication = active && { ...active, status: active.status === "scheduled" ? "scheduled" as const : "released" as const };
    const isNewerThanActive = (row: Doc<"classResultPublications">) => !active || row._creationTime > active._creationTime;
    const lifecycle = {
      activePublication, examCoverageSummary: active?.examCoverageSummary ?? null,
      latestBlockedScheduledRelease: cancelled?.autoReleaseBlockedReason && isNewerThanActive(cancelled) ? cancelled : null,
      latestRevokedRelease: revoked && isNewerThanActive(revoked) ? revoked : null,
      canRevokeRelease: effectiveCapabilities.includes("academic.report_cards.revoke_release"),
    };
    const released = active?.status === "scheduled" ? null : active;
    if (released) {
      const [included, allExclusions] = await Promise.all([
        reader.db.query("classResultPublicationStudents").withIndex("by_publication_and_student", q =>
          q.eq("publicationId", released._id)).take(MAX_ROSTER + 1),
        readTupleExclusions(reader, tuple),
      ]);
      bounded(included, MAX_ROSTER);
      const excluded = bounded(allExclusions.filter(isActiveExclusion), MAX_ROSTER);
      const isPartial = released.releaseMode === "partial";
      // Partial releases have no all-class inclusion set. Their reviewed waves are shown as released rows.
      const originalInclusions = included.filter(i => !i.individualRelease);
      const exclusionsByStudent = new Map(excluded.map(e => [e.studentId, e]));
      const ids = [...originalInclusions, ...excluded].map(row => row.studentId);
      const validWaves = await Promise.all(originalInclusions.map(i => !i.releaseWaveId || validPublicationInclusion(reader, released, i)));
      if (new Set(ids).size !== ids.length || new Set(included.map(i => i.studentId)).size !== included.length ||
          validWaves.includes(false) || originalInclusions.some(i => isPartial !== Boolean(i.releaseWaveId)) ||
          included.some(i => !tupleMatches(i, released) || (i.individualRelease
            ? !matchesIndividualRelease(i, released, exclusionsByStudent.get(i.studentId))
            : !isPartial && i.releasedAt !== released.releasedAt)) || excluded.some(e => !exclusionFrozenFor(e, released)))
        throw new ConvexError("Frozen roster requires reconciliation");
      const frozenRows: Array<Pick<Row, "studentId" | "status" | "reason" | "reasonCode" | "canExclude" |
        "canRestore" | "activeExclusionId" | "approvedBy" | "exclusionSource" | "archivedAt" | "termStartDate" |
        "departureDay" | "departureStatus">> = [
        ...originalInclusions.map(i => ({ studentId: i.studentId, status: "certified" as const,
          reason: null, reasonCode: null, canExclude: false, canRestore: false, activeExclusionId: null,
          approvedBy: null, exclusionSource: null, archivedAt: null, termStartDate: null,
          departureDay: null, departureStatus: null })),
        ...excluded.map(e => ({ studentId: e.studentId, status: "excluded" as const,
          reason: e.reason, reasonCode: isPolicyExclusion(e) ? e.source : "excluded",
          canExclude: false, canRestore: false, activeExclusionId: isPolicyExclusion(e) ? null : e._id,
          approvedBy: isPolicyExclusion(e) ? null : e.approvedBy,
          exclusionSource: e.source ?? "manual", archivedAt: e.source === "archived_before_term" ? e.archivedAt : null,
          departureDay: e.source === "departed_before_term" ? e.departureDay : null,
          departureStatus: e.source === "departed_before_term" ? e.departureStatus : null,
          termStartDate: isPolicyExclusion(e) ? e.termStartDate : null })),
      ];
      let expectedPartialCertifiedCount: number | null = null;
      if (isPartial) {
        const waves = await reader.db.query("classResultReleaseWaves")
          .withIndex("by_publication_and_wave_number", q => q.eq("publicationId", released._id))
          .take(MAX_ROSTER + 1);
        if (waves.length === 0 || waves.length > MAX_ROSTER) throw new ConvexError("Frozen roster requires reconciliation");
        const waveStudentIds = waves.flatMap(wave => wave.studentIds);
        if (new Set(waveStudentIds).size !== waveStudentIds.length) throw new ConvexError("Frozen roster requires reconciliation");
        expectedPartialCertifiedCount = waveStudentIds.length;
      }
      if ((isPartial ? originalInclusions.length !== expectedPartialCertifiedCount
        : originalInclusions.length !== released.eligibleCount || originalInclusions.length !== released.certifiedCount) ||
          excluded.length !== released.excludedCount)
        throw new ConvexError("Frozen roster requires reconciliation");
      const releasedByName = await staffDisplayName(reader, schoolId, released.releasedBy);
      const roster = await Promise.all(frozenRows.map(async ({ approvedBy, ...row }) => {
        const student = await reader.db.get(row.studentId);
        const [user, approvedByName] = await Promise.all([
          student ? reader.db.get(student.userId) : null,
          approvedBy ? staffDisplayName(reader, schoolId, approvedBy) : null,
        ]);
        return { row: { ...row, approvedByName, name: user?.name ?? student?.admissionNumber ?? "Unknown student",
          admissionNumber: student?.admissionNumber ?? "Unknown" }, student, user };
      }));
      const byStudent = new Map(included.map(inclusion => [inclusion.studentId, inclusion]));
      const pins = new Map<Id<"students">, Doc<"issuedReportCards">>();
      for (const inclusion of included) {
        try {
          const pinned = await reader.db.get(inclusion.issuedReportCardId);
          if (pinned && validIssued(pinned, tuple, inclusion.studentId)) pins.set(inclusion.studentId, pinned);
        } catch {
          // Revision metadata is optional. Exhausting the live budget cannot hide a frozen row.
          break;
        }
      }
      const evaluateDrift = classDriftEvaluator(reader, period, tuple.releaseKind);
      const rows = [];
      for (const { row, student, user } of roster) {
        const inclusion = byStudent.get(row.studentId);
        const issued = pins.get(row.studentId) ?? null;
        const amendmentCount = inclusion?.amendmentCount ?? 0;
        const drift = inclusion ? await evaluateDrift(issued, student, user) : null;
        rows.push({ ...row, issuedRevision: issued ? issued.revision ?? 1 : null,
          issuedAt: issued?.issuedAt ?? null, amendmentCount,
          individuallyReleasedAt: inclusion?.individualRelease ? inclusion.releasedAt : null,
          amendedAt: amendmentCount > 0 ? issued?.issuedAt ?? null : null,
          liveDrift: drift?.drift ?? null, changedAreas: drift?.changedAreas ?? [] });
      }
      return { ...lifecycle, released: { ...released, releasedByName }, rows,
        eligibleCount: released.eligibleCount,
        certifiedCount: expectedPartialCertifiedCount ?? released.certifiedCount, excludedCount: released.excludedCount,
        ready: false, reviewKey: null };
    }
    const scheduled = active?.status === "scheduled" ? active : null;
    if (scheduled) return { ...lifecycle, released: null, rows: [], ready: false, reviewKey: null,
      eligibleCount: scheduled.eligibleCount, certifiedCount: scheduled.certifiedCount, excludedCount: scheduled.excludedCount };
    const previous = lifecycle.latestBlockedScheduledRelease ?? lifecycle.latestRevokedRelease;
    if (previous && (!period.session.isActive || !period.term.isActive || period.session.isArchived ||
        period.term.isArchived || period.klass.isArchived)) {
      return { ...lifecycle, released: null, rows: [], ready: false, reviewKey: null,
        eligibleCount: previous.eligibleCount, certifiedCount: previous.certifiedCount, excludedCount: previous.excludedCount };
    }
    const { rows, exclusionHistoryCount: _exclusionHistoryCount, ...readiness } = await buildReadiness(reader, tuple);
    // The digest includes assessment and issued documents. Do not return that evidence.
    return { ...lifecycle, released, ...readiness, rows: await Promise.all(rows.map(async ({ evidence, issuedReportCardId, approvedBy, policy, ...row }) => ({
      ...row, approvedByName: approvedBy ? await staffDisplayName(ctx, schoolId, approvedBy) : null,
      amendmentCount: 0, amendedAt: null, liveDrift: null, individuallyReleasedAt: null,
    }))) };
  },
});

export const excludeStudent = mutation({
  args: { ...tupleArgs, studentId: v.id("students"), reason: v.string() },
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    const tuple = { schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId, releaseKind: args.releaseKind };
    await assertTuple(ctx, tuple);
    if (await activePublicationFor(ctx, tuple)) throw new ConvexError("Released roster cannot be changed while released or scheduled");
    const reason = validateExclusionReason(args.reason);
    const readiness = await buildReadiness(withClassResultReadBudget(ctx), tuple);
    const row = readiness.rows.find(r => r.studentId === args.studentId);
    if (!row?.canExclude) {
      throw new ConvexError("Student enrollment needs review before exclusion");
    }
    if (readiness.exclusionHistoryCount >= MAX_EVIDENCE) {
      throw new ConvexError("Exclusion history limit reached; reconcile before adding another exclusion");
    }
    return insertManualResultExclusion(ctx, tuple, args.studentId, reason, userId, role);
  },
});

export const restoreExcludedStudent = mutation({
  args: {
    ...tupleArgs,
    studentId: v.id("students"),
    exclusionId: v.id("classResultExclusions"),
    reason: v.string(),
    confirmation: v.string(),
  },
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    const tuple = { schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId, releaseKind: args.releaseKind };
    await assertTuple(ctx, tuple);
    if (await activePublicationFor(ctx, tuple)) throw new ConvexError("Released roster cannot be changed while released or scheduled");
    if (args.confirmation !== RESTORE_EXCLUSION_CONFIRMATION) {
      throw new ConvexError("Confirm restoring this student to the class release roster");
    }
    const reason = args.reason.trim();
    if (reason.length < 10 || reason.length > 500) {
      throw new ConvexError("Provide a specific reason (10-500 characters)");
    }
    const student = await ctx.db.get(args.studentId);
    if (!student || student.schoolId !== schoolId) {
      throw new ConvexError("Student enrollment needs review");
    }
    // Reading the same tuple exclusion index range as releaseClassResults serializes
    // pre-release restoration against concurrent class publication under Convex OCC.
    const exclusions = await readTupleExclusions(withClassResultReadBudget(ctx), tuple);
    const requested = await ctx.db.get(args.exclusionId);
    if (requested && requested.studentId === args.studentId && tupleMatches(requested, tuple) && sameReleaseKind(requested, tuple) && isPolicyExclusion(requested)) {
      throw new ConvexError("Policy exclusions cannot be restored");
    }
    const activeForStudent = exclusions.filter(
      e => e.studentId === args.studentId && isActiveExclusion(e),
    );
    if (activeForStudent.length === 0) {
      throw new ConvexError("Student does not have an active exclusion for this class release");
    }
    if (activeForStudent.length > 1) {
      throw new ConvexError("Conflicting exclusions require review");
    }
    const activeExclusion = activeForStudent[0];
    if (activeExclusion._id !== args.exclusionId) {
      throw new ConvexError("Exclusion changed since review; reload and review the latest exclusion");
    }
    if (isPolicyExclusion(activeExclusion)) {
      throw new ConvexError("Policy exclusions cannot be restored");
    }
    const actor = await resolveActiveMembership(ctx, schoolId);
    const restoredAt = Date.now();
    await ctx.db.patch(activeExclusion._id, {
      restoredAt,
      restoredBy: userId,
      restorationReason: reason,
    });
    await recordAuditEventHelper(ctx, {
      schoolId,
      actorKind: "user",
      actorPersonId: actor.personId,
      actorMembershipId: actor.membershipId,
      actorEmailSnapshot: role,
      module: "academic",
      action: "result_release.restore_exclusion",
      targetType: "students",
      targetId: args.studentId,
      outcome: "success",
      safeSummary: "Pre-release class result exclusion reversed (original exclusion and reversal reasons stored on exclusion record)",
      beforeSummary: `exclusionId=${activeExclusion._id} approvedAt=${activeExclusion.approvedAt}`,
      afterSummary: `exclusionId=${activeExclusion._id} restoredAt=${restoredAt}`,
      alertTier: "tier1_critical",
    });
    return restoredAt;
  },
});

const individualReleaseArgs = { ...tupleArgs, exclusionId: v.id("classResultExclusions") };

async function reviewIndividualRelease(ctx: Ctx, tuple: Tuple, exclusionId: Id<"classResultExclusions">) {
  const reader = withClassResultReadBudget(ctx);
  const period = await assertReadTuple(reader, tuple);
  if (period.session.isArchived || period.term.isArchived || period.klass.isArchived) {
    return { error: "Archived class, session or term." };
  }
  if ((await releaseControl(reader, tuple.schoolId))?.releasesPaused) return { error: "Result releases are paused for this school." };
  const [publication, exclusion] = await Promise.all([publicationFor(reader, tuple), reader.db.get(exclusionId)]);
  if (!publication || !exclusion || isPolicyExclusion(exclusion) ||
      publication.excludedCount < 1 || !exclusionFrozenFor(exclusion, publication)) {
    return { error: "Only students manually excluded from this live class release can be released individually." };
  }
  const { studentId } = exclusion;
  const [student, inclusions, manual, reports, [narrativeMode, narrativeIssue]] = await Promise.all([
    reader.db.get(studentId),
    releasedInclusionsForStudent(reader, { ...tuple, studentId }),
    frozenManualExclusionFor(reader, publication, studentId),
    resolveStudentTermIssuedReports(reader, { ...tuple, studentId, expectedSchoolId: tuple.schoolId, expectedClassId: tuple.classId }),
    loadNarrativeReportGuards(reader, { ...tuple, studentId }),
  ]);
  if (inclusions.length) return { error: "This student already has a release for this term." };
  if (manual?._id !== exclusionId) return { error: "Conflicting exclusions require review." };
  const user = student && await reader.db.get(student.userId);
  if (!student || student.schoolId !== tuple.schoolId || student.isArchived ||
      !user || user.schoolId !== tuple.schoolId || user.role !== "student" || user.isArchived) {
    return { error: "The student or their account is archived or needs review." };
  }
  if (narrativeMode || narrativeIssue || reports.status === "conflict" ||
      (reports.status === "active" && !validIssued(reports.active, tuple, studentId))) {
    return { error: "The certified graded report for this class and term needs review." };
  }
  if (reports.status === "none") return { error: "Certify this student's report card before releasing it." };
  const report = reports.active;
  const { drift, liveReviewedKey } = await classDriftEvaluator(reader, period, tuple.releaseKind)(report, student, user);
  if (drift === "outdated") return { error: "Scores or report details changed after certification. Re-certify the report before releasing it." };
  if (drift === "unavailable") return { error: "The report could not be checked against the current records." };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    publication._id, exclusion, user._id, report, liveReviewedKey,
  ])));
  const reviewedKey = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  return { reviewedKey, publicationId: publication._id, studentId, issuedReportCardId: report._id, certifiedAt: report.issuedAt };
}

export const getIndividualReleaseReview = query({
  args: individualReleaseArgs,
  handler: async (ctx, { schoolId: selectedSchool, exclusionId, ...period }) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: selectedSchool });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    await requireCapability(ctx, schoolId, "academic.report_cards.publish_final");
    const review = await reviewIndividualRelease(ctx, { ...period, schoolId }, exclusionId);
    return review.error !== undefined ? { unavailableReason: review.error } :
      { reviewedKey: review.reviewedKey, certifiedAt: review.certifiedAt };
  },
});

export const releaseExcludedStudent = mutation({
  args: { ...individualReleaseArgs, reviewedKey: v.string(), reason: v.string(), notifyFamily: v.boolean(), confirmation: v.boolean() },
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    await assertAdminForSchool(ctx, userId, schoolId, role);
    const actor = await requireCapability(ctx, schoolId, "academic.report_cards.publish_final");
    if (!args.confirmation) throw new ConvexError("Confirm that this student is cleared for release.");
    const reason = validateExclusionReason(args.reason);
    const tuple = { schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId, releaseKind: args.releaseKind };
    const review = await reviewIndividualRelease(ctx, tuple, args.exclusionId);
    if (review.error !== undefined) throw new ConvexError(review.error);
    if (review.reviewedKey !== args.reviewedKey) throw new ConvexError("The report or exclusion changed. Review it again before releasing.");
    const releasedAt = Date.now();
    const { releaseKind: _releaseKind, ...period } = tuple;
    const id = await ctx.db.insert("classResultPublicationStudents", {
      ...period, publicationId: review.publicationId, studentId: review.studentId,
      issuedReportCardId: review.issuedReportCardId, releasedAt,
      individualRelease: { exclusionId: args.exclusionId, releasedBy: userId, reason, notifyFamily: args.notifyFamily },
    });
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: actor.personId,
      actorMembershipId: actor.membershipId, actorEmailSnapshot: role, module: "academic",
      action: "result_release.publish_student", targetType: "classResultPublicationStudents", targetId: id,
      outcome: "success", safeSummary: "Released one previously excluded student's report. The clearance reason is stored on the release record.",
      afterSummary: `publicationId=${review.publicationId} exclusionId=${args.exclusionId} portalNotice=${args.notifyFamily}` });
    return releasedAt;
  },
});

const RELEASE_RECOVERY_BATCH = 50;
const REVOKE_RELEASE_CONFIRMATION =
  "I understand that revoking this release hides these reports from families and cancels unsent parent emails.";

type Readiness = Awaited<ReturnType<typeof buildReadiness>>;

function releaseCounts({ eligibleCount, certifiedCount, excludedCount }: Readiness) {
  return { eligibleCount, certifiedCount, excludedCount };
}

function assertFreezable(readiness: Readiness, reviewedKey: string) {
  if (!readiness.ready || readiness.reviewKey !== reviewedKey) {
    throw new ConvexError("Roster changed or is not ready; review again");
  }
  if (readiness.exclusionHistoryCount + readiness.rows.filter(row => row.policy).length > MAX_EVIDENCE) {
    throw new ConvexError("Exclusion history limit reached; reconcile before release");
  }
}

// Policy exclusions belong to the publication that first freezes the roster.
export function insertFrozenPolicyExclusions(ctx: MutationCtx, tuple: Tuple, publicationId: Id<"classResultPublications">,
  rows: Readiness["rows"], releasedAt: number) {
  return Promise.all(rows.flatMap(row => row.policy ? [ctx.db.insert("classResultExclusions", {
    ...tuple, studentId: row.studentId,
    reason: row.policy.source === "departed_before_term" ? departureReason(row.policy.departureStatus) : ARCHIVE_POLICY_REASON,
    policyVersion: 1 as const, publicationId, frozenAt: releasedAt, ...row.policy,
  })] : []));
}

export function pinClassReleaseReports(ctx: MutationCtx, tuple: Tuple, publicationId: Id<"classResultPublications">,
  releasedAt: number, rows: Array<{ studentId: Id<"students">; issuedReportCardId: Id<"issuedReportCards"> }>) {
  const { releaseKind: _releaseKind, ...period } = tuple;
  return Promise.all(rows.map(({ studentId, issuedReportCardId }) => ctx.db.insert("classResultPublicationStudents", {
    ...period, publicationId, studentId, releasedAt, issuedReportCardId,
  })));
}

async function freezeClassRelease(ctx: MutationCtx, tuple: Tuple, publicationId: Id<"classResultPublications">,
  readiness: Readiness, releasedAt: number, releasedBy: Id<"users">, notifyParents: boolean) {
  const reports = readiness.rows.flatMap(row => row.status === "certified" && row.issuedReportCardId
    ? [{ studentId: row.studentId, issuedReportCardId: row.issuedReportCardId }] : []);
  await Promise.all([
    insertFrozenPolicyExclusions(ctx, tuple, publicationId, readiness.rows, releasedAt),
    pinClassReleaseReports(ctx, tuple, publicationId, releasedAt, reports),
  ]);
  const studentIds = reports.map(row => row.studentId);
  const emailCampaignId = notifyParents ? await enqueueParentCampaignHelper(ctx, {
    schoolId: tuple.schoolId, createdBy: releasedBy, triggerKind: "result_release",
    sourceType: "classResultPublications", sourceId: String(publicationId), studentIds, scheduledFor: releasedAt,
  }) : undefined;
  await ctx.db.patch(publicationId, {
    status: "released", releasedAt, scheduledJobId: undefined, autoReleaseBlockedReason: undefined,
    ...releaseCounts(readiness), emailCampaignId, examCoverageSummary: readiness.examCoverageSummary ?? undefined,
  });
}

async function cancelReleaseCampaign(ctx: MutationCtx, publication: Doc<"classResultPublications">, userId: Id<"users">) {
  await cancelCampaignBySourceOrIdHelper(ctx, {
    schoolId: publication.schoolId, cancelledBy: userId,
    sourceType: "classResultPublications", sourceId: String(publication._id),
  });
  if (publication.emailCampaignId) {
    const campaign = await ctx.db.get(publication.emailCampaignId);
    if (campaign?.schoolId === publication.schoolId && campaign.status !== "cancelled") {
      await cancelCampaignBySourceOrIdHelper(ctx, {
        schoolId: publication.schoolId, cancelledBy: userId, campaignId: campaign._id,
      });
    }
  }
}

export const releaseClassResults = mutation({
  args: {
    ...tupleArgs, reviewedKey: v.string(), confirmation: v.string(),
    mode: v.optional(v.union(v.literal("immediate"), v.literal("cooldown"), v.literal("scheduled"))),
    scheduledFor: v.optional(v.number()), notifyParents: v.optional(v.boolean()),
    acknowledgeIncompleteExams: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { viewer: { schoolId, userId, role }, authority: auth } = await requireClassReportAuthority(
      ctx, args, "academic.report_cards.publish_final", "canPublishReports",
    );
    const tuple = { schoolId, sessionId: args.sessionId, termId: args.termId, classId: args.classId, releaseKind: args.releaseKind };
    const mode = args.mode ?? "immediate";
    // Older clients never opted in. New clients send the checkbox value explicitly.
    const notifyParents = args.notifyParents ?? false;
    if (auth.sectionId && (mode !== "immediate" || notifyParents)) {
      throw new ConvexError("Section Heads can release reports now without sending parent emails. Ask an administrator to schedule a release or send emails.");
    }
    const reader = withClassResultReadBudget(ctx);
    const { school, session, term, klass } = await assertReadTuple(reader, tuple);
    const existing = await activePublicationFor(reader, tuple);
    if (existing) {
      if (existing.status === "scheduled" &&
          (mode === "immediate" || (mode === "cooldown") !== (existing.cooldownEndsAt !== undefined) ||
            (mode === "scheduled" && existing.scheduledFor !== args.scheduledFor) ||
            existing.notifyParentsOnRelease !== notifyParents || existing.reviewKey !== args.reviewedKey)) {
        throw new ConvexError("Cancel the existing scheduled release before changing it");
      }
      if (existing.reviewKey !== args.reviewedKey || (existing.status !== "scheduled" && mode !== "immediate")) {
        throw new ConvexError("Already released with a different review");
      }
      return existing;
    }
    if ((await releaseControl(reader, schoolId))?.releasesPaused) throw new ConvexError("Class result releases are paused for this school");
    if (args.confirmation !== "I reviewed this roster and understand that releasing it makes these reports visible to families.")
      throw new ConvexError("Confirm the reviewed release");
    const now = Date.now();
    const scheduledFor = mode === "cooldown" ? now + 10 * 60_000 : mode === "scheduled" ? args.scheduledFor : undefined;
    if (mode === "scheduled" && (scheduledFor === undefined || !Number.isFinite(scheduledFor) ||
      scheduledFor <= now || scheduledFor > now + 365 * 24 * 60 * 60_000)) {
      throw new ConvexError("Choose a release time in the future, within 365 days");
    }
    const readiness = await buildReadiness(reader, tuple);
    assertFreezable(readiness, args.reviewedKey);
    const publicationId = await ctx.db.insert("classResultPublications", {
      ...tuple, releasedAt: scheduledFor ?? now, releasedBy: userId,
      releasedByPersonId: auth.personId, releasedByMembershipId: auth.membershipId,
      reviewKey: readiness.reviewKey, ...releaseCounts(readiness),
      status: scheduledFor === undefined ? "released" : "scheduled",
      scheduledFor, scheduledBy: scheduledFor === undefined ? undefined : userId,
      cooldownEndsAt: mode === "cooldown" ? scheduledFor : undefined,
      notifyParentsOnRelease: notifyParents,
      examCoverageSummary: readiness.examCoverageSummary ?? undefined,
      acknowledgeIncompleteExams: tuple.releaseKind !== "midterm_ca" ? args.acknowledgeIncompleteExams : undefined,
    });
    if (scheduledFor !== undefined) {
      const scheduledJobId = await ctx.scheduler.runAt(scheduledFor,
        internal.functions.academic.resultPublication.executeScheduledClassRelease, { publicationId });
      await ctx.db.patch(publicationId, { scheduledJobId });
    } else {
      await freezeClassRelease(ctx, tuple, publicationId, readiness, now, userId, notifyParents);
    }
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: auth.personId,
      actorMembershipId: auth.membershipId, actorEmailSnapshot: role, module: "academic",
      action: scheduledFor === undefined ? "result_release.publish" : "result_release.schedule",
      targetType: "classResultPublications", targetId: publicationId, outcome: "success",
      safeSummary: `${scheduledFor === undefined ? "Released" : "Scheduled"}${tuple.releaseKind === "midterm_ca" ? " midterm reports for" : ""} ${school.name} / ${session.name} / ${term.name} / ${klass.name}: ${readiness.certifiedCount} certified, ${readiness.excludedCount} excluded`,
      afterSummary: [sectionAuthoritySummary(auth.sectionId),
        readiness.examCoverageSummary && args.acknowledgeIncompleteExams !== undefined
          ? `acknowledgeIncompleteExams=${args.acknowledgeIncompleteExams}; ${readiness.examCoverageSummary.examsEnteredCount} of ${readiness.examCoverageSummary.totalExams} exams entered`
          : undefined,
      ].filter(Boolean).join("; ") || undefined,
      alertTier: "tier1_critical" });
    return (await ctx.db.get(publicationId))!;
  },
});

export const executeScheduledClassRelease = internalMutation({
  args: { publicationId: v.id("classResultPublications") },
  returns: v.null(),
  handler: async (ctx, { publicationId }) => {
    const publication = await ctx.db.get(publicationId);
    const now = Date.now();
    if (publication?.status !== "scheduled" || publication.scheduledFor === undefined || publication.scheduledFor > now) return null;
    const { schoolId, sessionId, termId, classId, releasedBy, notifyParentsOnRelease } = publication;
    const tuple = { schoolId, sessionId, termId, classId, releaseKind: publication.releaseKind };
    const reader = withClassResultReadBudget(ctx);
    const audit = { schoolId, actorKind: "system" as const, actorEmailSnapshot: "system",
      module: "academic", targetType: "classResultPublications", targetId: publicationId, alertTier: "tier1_critical" as const };
    let blockedReason = "The roster or report cards changed or are no longer ready. Review the class and schedule it again.";
    let readiness: Readiness | null = null;
    try {
      if ((await releaseControl(reader, schoolId))?.releasesPaused) {
        blockedReason = "Class result releases are paused for this school.";
      } else {
        const active = await activePublicationFor(reader, tuple);
        if (active?._id !== publicationId) throw new ConvexError("The scheduled release changed");
        // buildReadiness also validates the tuple and recomputes live report drift.
        const current = await buildReadiness(reader, tuple);
        assertFreezable(current, publication.reviewKey);
        const issuer = notifyParentsOnRelease ? await reader.db.get(releasedBy) : null;
        if (notifyParentsOnRelease && (!issuer || issuer.schoolId !== schoolId || issuer.isArchived)) {
          blockedReason = "The staff account that scheduled this release is no longer available. Review and schedule it again.";
        } else {
          readiness = current;
        }
      }
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
    }
    if (!readiness) {
      await ctx.db.patch(publicationId, { status: "cancelled", scheduledJobId: undefined, autoReleaseBlockedReason: blockedReason });
      await recordAuditEventHelper(ctx, { ...audit, action: "result_release.auto_release_blocked", outcome: "failed", safeSummary: blockedReason });
      return null;
    }
    await freezeClassRelease(ctx, tuple, publicationId, readiness, now, releasedBy, notifyParentsOnRelease === true);
    await recordAuditEventHelper(ctx, { ...audit, action: "result_release.publish", outcome: "success",
      safeSummary: `Released scheduled class reports: ${readiness.certifiedCount} certified, ${readiness.excludedCount} excluded` });
    return null;
  },
});

export const cancelScheduledClassRelease = mutation({
  args: tupleArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    const auth = await requireCapability(ctx, schoolId, "academic.report_cards.publish_final");
    const publication = await activePublicationFor(ctx, { ...args, schoolId });
    if (publication?.status !== "scheduled") throw new ConvexError("No scheduled class release to cancel");
    if (publication.scheduledJobId) {
      const job = await ctx.db.system.get(publication.scheduledJobId);
      if (job?.state.kind === "pending") await ctx.scheduler.cancel(publication.scheduledJobId);
    }
    await ctx.db.patch(publication._id, { status: "cancelled", scheduledJobId: undefined });
    await cancelReleaseCampaign(ctx, publication, userId);
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: auth.personId,
      actorMembershipId: auth.membershipId, actorEmailSnapshot: role, module: "academic",
      action: "result_release.cancel_schedule", targetType: "classResultPublications", targetId: publication._id,
      outcome: "success", safeSummary: "Cancelled scheduled class result release", alertTier: "tier1_critical" });
    return null;
  },
});

export const revokeClassRelease = mutation({
  args: { ...tupleArgs, reason: v.string(), confirmation: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { schoolId, userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    const auth = await requireCapability(ctx, schoolId, "academic.report_cards.revoke_release");
    const reason = validateExclusionReason(args.reason);
    if (args.confirmation !== REVOKE_RELEASE_CONFIRMATION) throw new ConvexError("Confirm revoking this class release");
    const publication = await publicationFor(ctx, { ...args, schoolId });
    if (!publication) throw new ConvexError("No published class release to revoke");
    await ctx.db.patch(publication._id, { status: "revoked", revokedAt: Date.now(), revokedBy: userId, revocationReason: reason });
    await cancelReleaseCampaign(ctx, publication, userId);
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: auth.personId,
      actorMembershipId: auth.membershipId, actorEmailSnapshot: role, module: "academic",
      action: "result_release.revoke", targetType: "classResultPublications", targetId: publication._id,
      outcome: "success", safeSummary: "Revoked class result release (reason stored on publication)", alertTier: "tier1_critical" });
    return null;
  },
});

export const recoverScheduledClassReleases = internalMutation({
  args: { cursor: v.optional(v.string()), dueBy: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, dueBy = Date.now() }) => {
    const page = await ctx.db.query("classResultPublications").withIndex("by_status_and_scheduledFor", q =>
      q.eq("status", "scheduled").gt("scheduledFor", undefined).lte("scheduledFor", dueBy))
      .paginate({ cursor: cursor ?? null, numItems: RELEASE_RECOVERY_BATCH });
    for (const publication of page.page) {
      const job = publication.scheduledJobId ? await ctx.db.system.get(publication.scheduledJobId) : null;
      if (job?.state.kind === "pending" || job?.state.kind === "inProgress") continue;
      const scheduledJobId = await ctx.scheduler.runAfter(0,
        internal.functions.academic.resultPublication.executeScheduledClassRelease, { publicationId: publication._id });
      await ctx.db.patch(publication._id, { scheduledJobId });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.functions.academic.resultPublication.recoverScheduledClassReleases,
      { cursor: page.continueCursor, dueBy });
    return null;
  },
});

export async function validPublicationInclusion(ctx: Ctx, publication: Doc<"classResultPublications">, inclusion: Doc<"classResultPublicationStudents">) {
  if (!tupleMatches(publication, inclusion)) return false;
  if (inclusion.releaseWaveId) {
    if (publication.releaseMode !== "partial" || inclusion.individualRelease) return false;
    if (publication.status === "revoked") return true;
    const wave = await ctx.db.get(inclusion.releaseWaveId);
    return isReleasedPublication(publication) && wave !== null && wave.publicationId === publication._id &&
      wave.releasedAt === inclusion.releasedAt && inclusion.releasedAt >= publication.releasedAt &&
      wave.studentIds.includes(inclusion.studentId);
  }
  if (!inclusion.individualRelease) return publication.releaseMode !== "partial" && publication.releasedAt === inclusion.releasedAt;
  // Revoked pins prove no current access. The old exclusion may since have been restored.
  if (publication.status === "revoked") return true;
  return isReleasedPublication(publication) && matchesIndividualRelease(inclusion, publication,
    await ctx.db.get(inclusion.individualRelease.exclusionId));
}

export async function releaseForInclusion(ctx: QueryCtx, inclusion: Doc<"classResultPublicationStudents">) {
  const publication = await ctx.db.get(inclusion.publicationId);
  return publication && await validPublicationInclusion(ctx, publication, inclusion) ? publication : null;
}

export async function releasedInclusionsForStudent(ctx: QueryCtx, args: Omit<Tuple, "classId"> & { studentId: Id<"students"> }) {
  const { schoolId, studentId, sessionId, termId } = args;
  const query = ctx.db.query("classResultPublicationStudents")
    .withIndex("by_school_and_student_and_session_and_term", q => q.eq("schoolId", schoolId)
      .eq("studentId", studentId).eq("sessionId", sessionId).eq("termId", termId));
  const released: Doc<"classResultPublicationStudents">[] = [];
  let scanned = 0;
  for await (const row of query) {
    const publication = ++scanned <= MAX_EVIDENCE ? await releaseForInclusion(ctx, row) : null;
    if (!publication) throw new ConvexError("Conflicting release inclusions require reconciliation");
    if (isReleasedPublication(publication) && sameReleaseKind(publication, args)) released.push(row);
    if (released.length === 2) break;
  }
  return released;
}

export async function publicationInclusionFor(ctx: Ctx, release: Doc<"classResultPublications">, studentId: Id<"students">) {
  const rows = await ctx.db.query("classResultPublicationStudents")
    .withIndex("by_publication_and_student", q => q.eq("publicationId", release._id).eq("studentId", studentId)).take(2);
  if (!rows.length) return null;
  const [row] = rows;
  if (rows.length !== 1 || !(await validPublicationInclusion(ctx, release, row)))
    throw new ConvexError("Conflicting release inclusions require reconciliation");
  return row;
}

/** B2 must authenticate portal membership and student access before calling this.
 * This helper returns only an exact, frozen, graded issued copy. It never builds drafts.
 * Narrative mode must be resolved separately before graded fallback. */
export async function getReleasedGradedReport(ctx: QueryCtx, tuple: Tuple & { studentId: Id<"students"> }) {
  try {
    // Archived historical tuples remain readable after release. Archival still
    // blocks a new release through assertTuple, but cannot unpublish a frozen one.
    await assertReadTuple(ctx, tuple);
    const student = await ctx.db.get(tuple.studentId);
    if (!student || student.schoolId !== tuple.schoolId || student.isArchived) return null;
    const release = await publicationFor(ctx, tuple);
    if (!release) return null;
    const included = await publicationInclusionFor(ctx, release, tuple.studentId);
    if (!included) return null;
    // Only the exact frozen inclusion can expose a card. Never fall forward
    // to a newer tip if the pinned card has been superseded.
    const report = await ctx.db.get(included.issuedReportCardId);
    if (!report || !validIssued(report, tuple, tuple.studentId)) return null;
    return report;
  } catch {
    return null;
  }
}
