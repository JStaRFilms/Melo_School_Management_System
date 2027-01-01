import { ConvexError } from "convex/values";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { isCumulativeAnnualMode } from "@school/shared/cumulative-results";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { resolveEffectiveGradingBands } from "./gradingBands";
import { resolveSessionScoringPolicy } from "./sessionScoring";
import { resolveEffectiveReportCardTermSettings } from "./reportCardTermSettings";
import { listActiveClassSubjectAggregations } from "./subjectAggregationHelpers";
import { getActiveSession } from "./sessionScope";
import { loadReportCardClassExtras } from "./reportCardExtrasModel";
import {
  classifySessionPhase,
  getStudentClassForSession,
  isStudentEnrolledInClassForSession,
  isStudentPromotionSupersededByDeparture,
  studentPeriodClasses,
} from "./studentClassMembership";
import { isCurrentEnrollment } from "./studentEnrollmentCounts";

export async function loadReportCardPeriod(ctx: QueryCtx, args: {
  schoolId: Id<"schools">;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
}) {
  const [school, session, term] = await Promise.all([
    ctx.db.get(args.schoolId), ctx.db.get(args.sessionId), ctx.db.get(args.termId),
  ]);
  if (!school) throw new ConvexError("School not found");
  if (!session || session.schoolId !== school._id) throw new ConvexError("Session not found");
  if (!term || term.schoolId !== school._id || term.sessionId !== session._id)
    throw new ConvexError("Term not found");
  const historicalWithoutPolicy =
    !session.isActive || Boolean(session.isArchived) || !term.isActive || Boolean(term.isArchived);
  return { school, session, term, historicalWithoutPolicy };
}

export type ReportCardPeriod = Awaited<ReturnType<typeof loadReportCardPeriod>>;

export function isReportCardCorrectionWindow(
  session: Doc<"academicSessions">, term: Doc<"academicTerms">, classDoc: Doc<"classes">,
  student?: Doc<"students">,
) {
  return session.isActive && !session.isArchived && term.isActive && !term.isArchived &&
    !classDoc.isArchived && !student?.isArchived;
}

export function loadNarrativeReportGuards(ctx: QueryCtx, args: {
  classId: Id<"classes">; sessionId: Id<"academicSessions">;
  studentId: Id<"students">; termId: Id<"academicTerms">;
}) {
  return Promise.all([
    ctx.db.query("classSessionReportModes").withIndex("by_classId_and_sessionId", q =>
      q.eq("classId", args.classId).eq("sessionId", args.sessionId)).first(),
    ctx.db.query("issuedNarrativeReports").withIndex("by_studentId_and_sessionId_and_termId", q =>
      q.eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", args.termId)).first(),
  ]);
}

export async function loadReportCardStudentEvidence(
  ctx: QueryCtx, period: ReportCardPeriod, studentId: Id<"students">,
) {
  const [allSessionRecords, sessionSelectionDocs] = await Promise.all([
    ctx.db.query("assessmentRecords")
      .withIndex("by_student_and_session", q => q.eq("schoolId", period.school._id)
        .eq("studentId", studentId).eq("sessionId", period.session._id)).collect(),
    ctx.db.query("studentSubjectSelections")
      .withIndex("by_student_and_session", q => q.eq("studentId", studentId)
        .eq("sessionId", period.session._id)).collect(),
  ]);
  return { allSessionRecords, sessionSelectionDocs };
}

type StudentEvidence = Awaited<ReturnType<typeof loadReportCardStudentEvidence>>;

export async function resolveUnissuedReportClass(
  ctx: QueryCtx, period: ReportCardPeriod, student: Doc<"students">,
  evidence: StudentEvidence, preferredClassId?: Id<"classes">,
) {
  const { school, session, term } = period;
  const activeSession = await getActiveSession(ctx, school._id);
  const phase = classifySessionPhase(session, activeSession);
  const termRecords = evidence.allSessionRecords.filter(record => record.termId === term._id);
  const latestTermRecord = termRecords.slice().sort(
    (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0),
  )[0];
  const currentClassTermRecord = termRecords.find(record => record.classId === student.classId);
  const selectionClasses = [...new Set(evidence.sessionSelectionDocs.map(selection => selection.classId))];
  const currentTerm = phase === "active" && term.isActive && isCurrentEnrollment(student);
  const reviewedHistory = student.enrollmentRevision !== undefined || !isCurrentEnrollment(student);
  const periodClasses = !currentTerm && reviewedHistory && phase !== "upcoming"
    ? await studentPeriodClasses(ctx, { student, sessionId: session._id, termId: term._id }) : [];
  if (reviewedHistory && !currentTerm && !preferredClassId && !termRecords.length && !selectionClasses.length && phase !== "upcoming") {
    if (periodClasses.length > 1) throw new ConvexError("Enrollment history requires a reviewed class selection");
    if (!periodClasses.length) throw new ConvexError("Student has no report-card history in this period");
  }
  const classId = preferredClassId ?? (phase === "upcoming"
    ? await getStudentClassForSession(ctx, { student, schoolId: school._id, sessionId: session._id })
    : currentClassTermRecord?.classId ?? latestTermRecord?.classId ??
      (selectionClasses.length === 1 ? selectionClasses[0] : undefined) ??
      (periodClasses.length === 1 ? periodClasses[0] : student.classId));
  const hasExactHistory = !student.isArchived && !currentTerm && reviewedHistory && phase !== "upcoming" &&
    (periodClasses.includes(classId) || termRecords.some(record => record.classId === classId));
  if (!hasExactHistory && (preferredClassId || phase === "upcoming") && !await isStudentEnrolledInClassForSession(ctx, {
    student, schoolId: school._id, classId, sessionId: session._id, session, activeSession,
    allowGraduatedInSession: true, allowHistoricalNonActive: phase === "historical",
  })) throw new ConvexError("Student has no report-card history in this class");
  if (student.enrollmentRevision !== undefined && !hasExactHistory && !termRecords.some(record => record.classId === classId)) {
    const promotions = await ctx.db.query("studentPromotions").withIndex("by_student_and_to_session", q =>
      q.eq("studentId", student._id).eq("toSessionId", session._id)).take(101);
    if (promotions.length > 100) throw new ConvexError("Enrollment history requires review");
    const latest = promotions.filter(row => row.schoolId === school._id)
      .sort((a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime)[0];
    if (latest?.toClassId === classId && await isStudentPromotionSupersededByDeparture(ctx, latest))
      throw new ConvexError("Student has no report-card history in this class");
  }
  return classId;
}

export async function loadReportCardClassPeriod(
  ctx: QueryCtx, period: ReportCardPeriod, classId: Id<"classes">,
  { forceActiveGradingPolicy = false, releaseKind, recoveredPolicy }: {
    forceActiveGradingPolicy?: boolean; releaseKind?: ReportReleaseKind;
    recoveredPolicy?: Doc<"historicalReportGradingPolicies">;
  } = {},
) {
  const { school, session, term } = period;
  const historicalWithoutPolicy = !forceActiveGradingPolicy && period.historicalWithoutPolicy;
  const rawCaOnly = releaseKind === "midterm_ca" && term.midtermReportSettings?.midtermGradingMode !== "scaled_100";
  const schoolId = school._id;
  const sessionId = session._id;
  const terms = ctx.db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", sessionId))
    .collect().then(rows => rows.filter(row => row.schoolId === schoolId).sort((a, b) => a.startDate - b.startDate));
  const [classDoc, classSubjectDocs, settings, gradingBands, effectiveTermSettings,
    aggregations, sessionTerms, assignment, classExtras] = await Promise.all([
    ctx.db.get(classId),
    ctx.db.query("classSubjects").withIndex("by_class", q => q.eq("classId", classId)).collect(),
    resolveSessionScoringPolicy(ctx, schoolId, sessionId),
    historicalWithoutPolicy || rawCaOnly ? [] : resolveEffectiveGradingBands(ctx, schoolId),
    terms.then(sessionTerms => resolveEffectiveReportCardTermSettings(ctx, { schoolId, classId, termId: term._id },
      { term, sessionTerms })),
    listActiveClassSubjectAggregations(ctx, { schoolId, classId }),
    terms,
    ctx.db.query("classSessionFormTeachers")
      .withIndex("by_class_and_session", q => q.eq("classId", classId).eq("sessionId", sessionId)).unique(),
    loadReportCardClassExtras(ctx, { schoolId, classId }),
  ]);
  if (!classDoc || classDoc.schoolId !== schoolId) throw new ConvexError("Class not found");
  const activeGradingBands = gradingBands.slice().sort((a, b) => a.minScore - b.minScore)
    .map(band => ({ ...band, colorHex: band.colorHex ?? band.color }));
  const gradingPolicy = recoveredPolicy ? {
    version: 1, source: "snapshot" as const, bands: recoveredPolicy.bands,
  } : {
    version: Math.max(0, ...gradingBands.map(band => band.version ?? 0)),
    source: historicalWithoutPolicy ? "historical_missing" as const : "current" as const,
    bands: activeGradingBands.map(({ gradeLetter, minScore, maxScore, remark, colorHex }) =>
      ({ gradeLetter, minScore, maxScore, remark, ...(colorHex ? { colorHex } : {}) })),
  };
  const teacherId = assignment?.formTeacherId ?? classDoc.formTeacherId;
  const teacher = teacherId ? await ctx.db.get(teacherId) : null;
  const subjects = new Map<Id<"subjects">, Promise<Doc<"subjects"> | null>>();
  const getSubject = (id: Id<"subjects">) => {
    const cached = subjects.get(id);
    if (cached) return cached;
    const subject = ctx.db.get(id);
    subjects.set(id, subject);
    return subject;
  };
  return {
    ...period, classDoc, classSubjectDocs, settings, activeGradingBands: recoveredPolicy?.bands ?? activeGradingBands,
    gradingPolicy, classExtras, getSubject,
    effectiveTermSettings, aggregations, sessionTerms,
    useCumulativeAnnualMode: isCumulativeAnnualMode({
      calculationMode: effectiveTermSettings.resultCalculationMode,
      currentTermIndex: sessionTerms.findIndex(candidate => candidate._id === term._id),
    }),
    classTeacher: teacher?.schoolId === schoolId ? teacher : null,
  };
}

export type ReportCardClassPeriod = Awaited<ReturnType<typeof loadReportCardClassPeriod>>;
