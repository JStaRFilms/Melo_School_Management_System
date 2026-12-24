import { getSafeReportImageUrl, type ReportImageUrlCache } from "./assetStorageBoundary";
import { reportCardReviewKey, type ReportReleaseKind } from "@school/shared/exam-recording";
import { reportCardResultValidator } from "../foundation/reportCardContract";
import { releaseKindValidator } from "../../schema/v2MidtermReports";
export { reportCardResultValidator } from "../foundation/reportCardContract";
import { resolveSessionScoringPolicy, assertSessionScoringAvailable } from "./sessionScoring";
import { requireCapability } from "./rbac";
import { findSectionReportAuthority, requireClassReportAuthority, sectionAuthoritySummary } from "./academicLeadershipAccess";
import { recordAuditEventHelper } from "./audit";
import { mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { v, ConvexError, type Infer } from "convex/values";
import { assertAdminForSchool, getAuthenticatedSchoolMembership } from "./auth";
import { teacherHasClassAccess } from "./teacherAccess";
import { getReadableUserName } from "./studentNameCompat";
import { assertNextTermBeginsFitsAdjacentTerm, resolveAdjacentNextTermInSession } from "./reportCardTermSettings";
import { getActiveSession } from "./sessionScope";
import { classifySessionPhase, isStudentEnrolledInClassForSession, loadUsersById } from "./studentClassMembership";
import { isCurrentEnrollment } from "./studentEnrollmentCounts";
import { assertStudentParticipating } from "./studentLifecycle";
import { pickMostRecentDoc } from "./docSelection";
import { MAX_REVISIONS_PER_PERIOD, resolveStudentTermIssuedReports } from "./issuedReportRevisions";
import { frozenManualExclusionFor, getReleasedGradedReport, publicationFor, publicationInclusionFor, releaseControl, releasedInclusionsForStudent } from "./resultPublication";
import { enqueueParentCampaignHelper } from "./comms";
import { compareReportCardDrift } from "./reportCardDrift";
import {
  isReportCardCorrectionWindow, loadNarrativeReportGuards,
  loadReportCardPeriod, loadReportCardClassPeriod, loadReportCardStudentEvidence,
  resolveUnissuedReportClass, type ReportCardClassPeriod,
} from "./reportCardLiveContext";
import { calculateLiveReportCard, hydrateReportCard, usesGradingBands } from "./reportCardLive";
import { retainClassTeacherSignature } from "./teacherSignatures";
import { buildReportCardCertificationState, reportCardCertificationStateValidator } from "./reportCardCertificationState";
import { withClassResultReadBudget } from "./resultReadBudget";

const MAX_COMMENT_LENGTH = 1000;
const SECTION_REPORT_READ_LIMIT = "This report exceeds the review limit. Ask an administrator to review the student's records.";
const ISSUED_SCORING_WARNING = "Session scores changed after this report was certified. This issued copy has not changed. Review live changes and re-certify when appropriate.";

function normalizeOptionalComment(value: string | null | undefined) {
  if (value === undefined || value === null) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new ConvexError(
      `Comments cannot be longer than ${MAX_COMMENT_LENGTH} characters`
    );
  }
  return trimmed;
}

const reportCardBatchStudentValidator = v.object({
  studentId: v.id("students"),
  studentName: v.string(),
  admissionNumber: v.string(),
  passportUrl: v.optional(v.union(v.string(), v.null())),
});

async function assertClassReportCardAccess(
  ctx: QueryCtx,
  args: {
    userId: Id<"users">;
    schoolId: Id<"schools">;
    role: string;
    isSchoolAdmin: boolean;
    scopedStaff?: boolean;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
  }
) {
  const [classDoc, session, term] = await Promise.all([
    ctx.db.get(args.classId),
    ctx.db.get(args.sessionId),
    ctx.db.get(args.termId),
  ]);

  if (!classDoc || classDoc.schoolId !== args.schoolId) {
    throw new ConvexError("Class not found");
  }
  if (!session || session.schoolId !== args.schoolId) {
    throw new ConvexError("Session not found");
  }
  if (
    !term ||
    term.schoolId !== args.schoolId ||
    term.sessionId !== args.sessionId
  ) {
    throw new ConvexError("Term not found");
  }

  await assertStaffReportClassAccess(ctx, args);
  return classDoc;
}

export async function assertStaffReportClassAccess(ctx: QueryCtx, args: {
  userId: Id<"users">; schoolId: Id<"schools">; role: string;
  isSchoolAdmin?: boolean; scopedStaff?: boolean; classId: Id<"classes">;
}) {
  if (args.role === "teacher" && !args.isSchoolAdmin) {
    if (!await teacherHasClassAccess(ctx, args.userId, args.schoolId, args.classId))
      throw new ConvexError("Not assigned to this class");
  } else if (!args.scopedStaff) {
    await assertAdminForSchool(ctx, args.userId, args.schoolId, args.role);
  }
}

async function getStudentsForClassReportCardBatch(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    classId: Id<"classes">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
  }
) {
  await assertSessionScoringAvailable(ctx, args.schoolId, args.sessionId);
  const [sessionDoc, activeSession, currentStudents, promotedIntoClass] =
    await Promise.all([
      ctx.db.get(args.sessionId),
      getActiveSession(ctx, args.schoolId),
      ctx.db
        .query("students")
        .withIndex("by_school_and_class", q =>
          q.eq("schoolId", args.schoolId).eq("classId", args.classId)
        )
        .collect(),
      ctx.db
        .query("studentPromotions")
        .withIndex("by_to_class_and_to_session", q =>
          q.eq("toClassId", args.classId).eq("toSessionId", args.sessionId)
        )
        .collect(),
    ]);

  const isHistoricalSession = classifySessionPhase(sessionDoc, activeSession) === "historical";
  const currentById = new Map(currentStudents.map(student => [student._id, student]));
  const studentIds = new Set<Id<"students">>(sessionDoc?.isActive ? currentById.keys() : []);
  for (const promotion of promotedIntoClass) studentIds.add(promotion.studentId);
  if (isHistoricalSession) {
    const [selectionDocs, sessionRecords] = await Promise.all([
      ctx.db
        .query("studentSubjectSelections")
        .withIndex("by_class_and_session", q =>
          q.eq("classId", args.classId).eq("sessionId", args.sessionId)
        )
        .collect(),
      ctx.db
        .query("assessmentRecords")
        .withIndex("by_sheet", q =>
          q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId).eq("termId", args.termId).eq("classId", args.classId)
        )
        .collect(),
    ]);
    for (const selection of selectionDocs) studentIds.add(selection.studentId);
    for (const record of sessionRecords) studentIds.add(record.studentId);
  }

  const candidateStudents = (await Promise.all(
    [...studentIds].map(id => currentById.get(id) ?? ctx.db.get(id)),
  )).filter((student): student is Doc<"students"> => student !== null && student.schoolId === args.schoolId && !student.isArchived);
  const usersById = await loadUsersById(ctx, candidateStudents.map(student => student.userId));

  // Enforce the same canonical session membership rule used by buildStudentReportCard
  // so stale historical subject selections never admit a student the builder will reject.
  const students = (
    await Promise.all(
      candidateStudents.map(async (student) => {
        const enrolled = await isStudentEnrolledInClassForSession(ctx, {
          student,
          schoolId: args.schoolId,
          classId: args.classId,
          sessionId: args.sessionId,
          session: sessionDoc,
          activeSession,
          allowGraduatedInSession: true,
          allowHistoricalNonActive: isHistoricalSession,
          studentUser: usersById.get(String(student.userId)) ?? null,
        });
        return enrolled ? student : null;
      })
    )
  ).filter(
    (student): student is Exclude<typeof student, null> => student !== null
  );

  const roster = (
    await Promise.all(
      students.map(async (student) => {
        const studentUser = usersById.get(String(student.userId));
        if (
          !studentUser ||
          studentUser.schoolId !== args.schoolId ||
          studentUser.isArchived
        ) {
          return null;
        }

        const studentName = getReadableUserName(studentUser);
        const passportUrl = student.photoStorageId
          ? await getSafeReportImageUrl(ctx, student.photoStorageId)
          : null;
        return {
          studentId: student._id,
          studentName: studentName.displayName || "Unnamed Student",
          admissionNumber: student.admissionNumber,
          passportUrl,
        };
      })
    )
  ).filter(
    (
      student
    ): student is Exclude<typeof student, null> => student !== null
  );

  return roster.sort((a, b) => {
    const byName = a.studentName.localeCompare(b.studentName);
    if (byName !== 0) return byName;
    return a.admissionNumber.localeCompare(b.admissionNumber);
  });
}

export async function buildStudentReportCard(ctx: QueryCtx, args: Parameters<typeof buildStudentReportCardWithSignature>[1]) {
  return (await buildStudentReportCardWithSignature(ctx, args)).report;
}

export async function buildStudentReportCardWithSignature(
  ctx: QueryCtx,
  args: {
    userId: Id<"users">;
    schoolId: Id<"schools">;
    role: string;
    isSchoolAdmin?: boolean;
    studentId: Id<"students">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    preferredClassId?: Id<"classes">;
    releaseKind?: ReportReleaseKind;
    skipRoleCheck?: boolean;
    scopedStaff?: boolean;
    imageUrlCache?: ReportImageUrlCache;
    loadClassPeriod?: () => Promise<ReportCardClassPeriod>;
  },
): Promise<{ report: Infer<typeof reportCardResultValidator>; classTeacherSignatureStorageId?: Id<"_storage"> }> {
  const [student, period] = await Promise.all([
    ctx.db.get(args.studentId), loadReportCardPeriod(ctx, args),
  ]);
  if (!student || student.schoolId !== args.schoolId) throw new ConvexError("Student not found");
  await assertSessionScoringAvailable(ctx, args.schoolId, args.sessionId);
  const issued = await getIssuedReport(ctx, {
    ...args, expectedSchoolId: args.schoolId, expectedClassId: args.preferredClassId,
  });
  const evidence = issued ? undefined : await loadReportCardStudentEvidence(ctx, period, student._id);
  const classId = evidence
    ? await resolveUnissuedReportClass(ctx, period, student, evidence, args.preferredClassId)
    : issued?.classId;
  if (!classId) throw new ConvexError("Class not found");

  if (!args.skipRoleCheck)
    await assertStaffReportClassAccess(ctx, { ...args, classId });

  if (issued) {
    const changedPolicy = await ctx.db.query("sessionScoringPolicies")
      .withIndex("by_school_and_sessionId", q => q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId)).unique();
    const report = await hydrateReportCard(ctx, args.schoolId, {
      ...issued.report,
      revision: issued.revision ?? 1,
      templateId: issued.report.templateId ?? "classic",
      ...(changedPolicy && changedPolicy.version > (issued.scoringPolicyVersion ?? 0) ? {
        scoringPolicyWarning: ISSUED_SCORING_WARNING,
      } : {}),
    }, issued, args.imageUrlCache);
    return { report, classTeacherSignatureStorageId: issued.classTeacherSignatureStorageId };
  }

  const context = await (args.loadClassPeriod?.() ?? loadReportCardClassPeriod(ctx, period, classId, { releaseKind: args.releaseKind }));
  const { report: content, classTeacherSignatureStorageId } = await calculateLiveReportCard(ctx, context, student, evidence, args.releaseKind);
  const report = await hydrateReportCard(ctx, args.schoolId, content, {
    classTeacherSignatureStorageId,
    schoolLogoStorageId: period.school.logoStorageId,
    headTeacherSignatureStorageId: period.school.headTeacherSignatureStorageId,
    schoolStampStorageId: period.school.schoolStampStorageId,
    studentPhotoStorageId: student.photoStorageId,
  }, args.imageUrlCache);
  return { report, classTeacherSignatureStorageId: report.classTeacherSignatureUrl ? classTeacherSignatureStorageId : undefined };
}

// Portal callers must authorize the student and select the historical class first.
export async function getReleasedStudentReportCard(ctx: QueryCtx, args: {
  schoolId: Id<"schools">; studentId: Id<"students">; classId: Id<"classes">;
  sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; releaseKind?: ReportReleaseKind;
}) {
  const inclusions = await releasedInclusionsForStudent(ctx, args).catch(error => {
    if (error instanceof ConvexError) return [];
    throw error;
  });
  if (inclusions.length !== 1 || inclusions[0].classId !== args.classId) return null;
  const frozen = await getReleasedGradedReport(ctx, args);
  if (!frozen || frozen._id !== inclusions[0].issuedReportCardId) return null;
  const issued = await resolveStudentTermIssuedReports(ctx, { ...args, expectedSchoolId: args.schoolId, expectedClassId: args.classId });
  if (issued.status !== "active" || issued.active._id !== frozen._id) return null;
  const policy = await ctx.db.query("sessionScoringPolicies")
    .withIndex("by_school_and_sessionId", q => q.eq("schoolId", args.schoolId).eq("sessionId", args.sessionId)).unique();
  const releaseKind = frozen.releaseKind ?? "full_term";
  return hydrateReportCard(ctx, args.schoolId, {
    ...frozen.report, releaseKind, excludesFinalExam: releaseKind === "midterm_ca",
    revision: issued.revision, templateId: frozen.report.templateId ?? "classic",
    ...(policy && policy.version > (frozen.scoringPolicyVersion ?? 0) ? { scoringPolicyWarning: "Session scores changed after this report was certified. This issued copy has not changed. Contact the school if you need confirmation of updated results." } : {}),
  }, frozen);
}

// Query alongside an issued print. The issued payload is never mutated by a regrade.
export const getIssuedReportScoringWarning = query({
  args: { studentId: v.id("students"), sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"), classId: v.optional(v.id("classes")), releaseKind: v.optional(releaseKindValidator) },
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { capability: "academic.report_cards.preview" });
    const [student, period] = await Promise.all([
      ctx.db.get(args.studentId),
      loadReportCardPeriod(ctx, { schoolId, sessionId: args.sessionId, termId: args.termId }),
    ]);
    if (!student || student.schoolId !== schoolId) throw new ConvexError("Student not found");
    await assertSessionScoringAvailable(ctx, schoolId, args.sessionId);
    const [issued, policy] = await Promise.all([
      getIssuedReport(ctx, { ...args, expectedSchoolId: schoolId, expectedClassId: args.classId }),
      ctx.db.query("sessionScoringPolicies")
        .withIndex("by_school_and_sessionId", q => q.eq("schoolId", schoolId).eq("sessionId", args.sessionId))
        .unique(),
    ]);
    const classId = issued
      ? issued.classId
      : await resolveUnissuedReportClass(
          ctx,
          period,
          student,
          await loadReportCardStudentEvidence(ctx, period, student._id),
          args.classId,
        );
    if (!classId) throw new ConvexError("Class not found");
    await assertStaffReportClassAccess(ctx, { userId, schoolId, role, isSchoolAdmin, classId });
    if (!issued) return { stale: false, message: null };
    const stale = !!policy && policy.version > (issued.scoringPolicyVersion ?? 0);
    return { stale, message: stale ? ISSUED_SCORING_WARNING : null };
  },
});

const studentReportScope = v.object({
  studentId: v.id("students"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  classId: v.optional(v.id("classes")), releaseKind: v.optional(releaseKindValidator),
});

async function readStudentReportCard(ctx: QueryCtx, args: Infer<typeof studentReportScope> & { schoolId?: Id<"schools"> }) {
  if (args.classId) {
    const scoped = await findSectionReportAuthority(ctx, { schoolId: args.schoolId, classId: args.classId },
      "academic.report_cards.preview", "canCertifyReports", { allowTeacherClassOverride: true });
    if (scoped) {
      const reader = withClassResultReadBudget(ctx, SECTION_REPORT_READ_LIMIT);
      const report = await buildStudentReportCard(reader, {
        ...args, ...scoped.viewer, preferredClassId: args.classId, skipRoleCheck: true,
      });
      if (report.classId !== args.classId || report.student._id !== args.studentId) throw new ConvexError("Report does not match the selected class and student");
      return report;
    }
  }
  const { userId, schoolId, role, isSchoolAdmin } =
    await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
  const scopedStaff = Boolean(args.schoolId && role !== "teacher");
  if (scopedStaff) await requireCapability(ctx, schoolId, "academic.report_cards.preview");
  return buildStudentReportCard(ctx, {
    userId, schoolId, role, isSchoolAdmin, scopedStaff, studentId: args.studentId, sessionId: args.sessionId,
    termId: args.termId, preferredClassId: args.classId, releaseKind: args.releaseKind,
  });
}

export const getStudentReportCard = query({
  args: { ...studentReportScope.fields, schoolId: v.optional(v.id("schools")) },
  returns: reportCardResultValidator,
  handler: readStudentReportCard,
});

/** Profile scores reuse report calculations, but do not return the printable student/contact block. */
export const getStudentRecordResults = query({
  args: studentReportScope.extend({ schoolId: v.id("schools") }).fields,
  returns: reportCardResultValidator.pick("classId", "className", "termName", "certifiedAt", "summary", "results", "assessmentConfig",
    "resultCalculationMode", "excludesFinalExam", "midtermGradingMode", "includedCaSlots"),
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, "academic.report_cards.preview");
    const { classId, className, termName, certifiedAt, summary, results, assessmentConfig,
      resultCalculationMode, excludesFinalExam, midtermGradingMode, includedCaSlots } = await readStudentReportCard(ctx, args);
    return { classId, className, termName, certifiedAt, summary, results, assessmentConfig,
      resultCalculationMode, excludesFinalExam, midtermGradingMode, includedCaSlots };
  },
});

export const getStudentReportCardCertificationState = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    releaseKind: v.optional(releaseKindValidator),
  },
  returns: reportCardCertificationStateValidator,
  handler: async (ctx, args) => {
    const auth = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId, capability: "academic.report_cards.preview",
    });
    const scopedStaff = Boolean(args.schoolId && auth.role !== "teacher");
    if (scopedStaff) await requireCapability(ctx, auth.schoolId, "academic.report_cards.preview");
    const [classDoc, period] = await Promise.all([
      assertClassReportCardAccess(ctx, { ...args, ...auth, scopedStaff }),
      loadReportCardPeriod(ctx, { ...args, schoolId: auth.schoolId }),
    ]);
    return buildReportCardCertificationState(ctx, period, classDoc, args.studentId, auth.isSchoolAdmin, args.releaseKind);
  },
});

export const getStudentsForReportCardBatch = query({
  args: {
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    schoolId: v.optional(v.id("schools")),
  },
  returns: v.array(reportCardBatchStudentValidator),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
    const scopedStaff = Boolean(args.schoolId && role !== "teacher");
    if (scopedStaff) await requireCapability(ctx, schoolId, "academic.report_cards.preview");

    await assertClassReportCardAccess(ctx, {
      userId,
      schoolId,
      role,
      isSchoolAdmin,
      scopedStaff,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
    });

    return await getStudentsForClassReportCardBatch(ctx, {
      schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
    });
  },
});

export const getClassReportCards = query({
  args: {
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    schoolId: v.optional(v.id("schools")),
    releaseKind: v.optional(releaseKindValidator),
  },
  returns: v.array(reportCardResultValidator),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.report_cards.preview" });
    const scopedStaff = Boolean(args.schoolId && role !== "teacher");
    if (scopedStaff) await requireCapability(ctx, schoolId, "academic.report_cards.preview");

    await assertClassReportCardAccess(ctx, {
      userId,
      schoolId,
      role,
      isSchoolAdmin,
      scopedStaff,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
    });

    const roster = await getStudentsForClassReportCardBatch(ctx, {
      schoolId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
    });

    if (roster.length === 0) {
      return [];
    }

    const imageUrlCache: ReportImageUrlCache = new Map();
    let classPeriod: Promise<ReportCardClassPeriod> | undefined;
    const loadClassPeriod = () => classPeriod ??= loadReportCardPeriod(ctx, { ...args, schoolId })
      .then(period => loadReportCardClassPeriod(ctx, period, args.classId, { releaseKind: args.releaseKind }));
    return await Promise.all(
      roster.map((student) =>
        buildStudentReportCard(ctx, {
          userId,
          schoolId,
          role,
          isSchoolAdmin,
          studentId: student.studentId,
          sessionId: args.sessionId,
          termId: args.termId,
          preferredClassId: args.classId,
          releaseKind: args.releaseKind,
          skipRoleCheck: true,
          imageUrlCache,
          loadClassPeriod,
        })
      )
    );
  },
});

export const saveStudentReportCardComments = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classTeacherComment: v.union(v.string(), v.null()),
    headTeacherComment: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } =
      await getAuthenticatedSchoolMembership(ctx, {
        schoolId: args.schoolId,
        capability: "academic.assessments.enter",
      });
    const scopedStaff = Boolean(args.schoolId && role !== "teacher");
    if (scopedStaff) await requireCapability(ctx, schoolId, "academic.assessments.enter");
    await assertSessionScoringAvailable(ctx, schoolId, args.sessionId);
    const [student, session, term, commentDocs, reports] =
      await Promise.all([
        ctx.db.get(args.studentId),
        ctx.db.get(args.sessionId),
        ctx.db.get(args.termId),
        ctx.db
          .query("reportCardComments")
          .withIndex("by_student_session_term", (q) =>
            q
              .eq("studentId", args.studentId)
              .eq("sessionId", args.sessionId)
              .eq("termId", args.termId)
          )
          .collect(),
        resolveStudentTermIssuedReports(ctx, { ...args, expectedSchoolId: schoolId }),
      ]);

    if (!student || student.schoolId !== schoolId) {
      throw new ConvexError("Student not found");
    }
    if (!session || session.schoolId !== schoolId) {
      throw new ConvexError("Session not found");
    }
    if (!term || term.schoolId !== schoolId || term.sessionId !== args.sessionId) {
      throw new ConvexError("Term not found");
    }
    if (session.isActive) assertStudentParticipating(student);
    if (reports.status === "conflict" || commentDocs.some(doc => doc.schoolId !== schoolId))
      throw new ConvexError("Conflicting report records");
    const existingComment = pickMostRecentDoc(commentDocs);
    const issued = reports.status === "active" ? reports.active : null;
    const firstRecord = issued ? null : await ctx.db.query("assessmentRecords")
      .withIndex("by_student_and_term", q => q.eq("schoolId", schoolId).eq("studentId", args.studentId)
        .eq("sessionId", args.sessionId).eq("termId", args.termId)).first();
    const classId = issued?.classId ?? firstRecord?.classId ?? student.classId;
    const classDoc = await ctx.db.get(classId);
    if (!classDoc || classDoc.schoolId !== schoolId) throw new ConvexError("Class not found");
    if (issued) {
      if (issued.report.classId !== classId ||
          issued.report.student._id !== student._id)
        throw new ConvexError("Conflicting issued report class or student");
      if (!isReportCardCorrectionWindow(session, term, classDoc, student))
        throw new ConvexError("Certified report drafts cannot be edited outside the active correction window");
    }
    await assertStaffReportClassAccess(ctx, { userId, schoolId, role, isSchoolAdmin, classId, scopedStaff });
    if (role === "teacher" && !isSchoolAdmin && args.headTeacherComment !== undefined)
      throw new ConvexError("Admin access required");
    if (issued) {
      const [mode, narrative] = await loadNarrativeReportGuards(ctx, { ...args, classId });
      if (mode || narrative) throw new ConvexError("This period uses narrative reports");
    }

    const classTeacherComment = normalizeOptionalComment(args.classTeacherComment);
    const headTeacherComment =
      args.headTeacherComment === undefined
        ? existingComment?.headTeacherComment ?? undefined
        : normalizeOptionalComment(args.headTeacherComment);
    const now = Date.now();

    const comment = {
      schoolId,
      studentId: args.studentId,
      sessionId: args.sessionId,
      termId: args.termId,
      createdAt: existingComment?.createdAt ?? now,
      updatedAt: now,
      updatedBy: userId,
      ...(classTeacherComment !== undefined ? { classTeacherComment } : {}),
      ...(headTeacherComment !== undefined ? { headTeacherComment } : {}),
    };
    if (existingComment) await ctx.db.replace(existingComment._id, comment);
    else await ctx.db.insert("reportCardComments", comment);

    return null;
  },
});

export const saveTermNextTermBegins = mutation({
  args: {
    termId: v.id("academicTerms"),
    nextTermBegins: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } =
      await getAuthenticatedSchoolMembership(ctx, { capability: "academic.grading_bands.manage" });
    await assertAdminForSchool(ctx, userId, schoolId, role);

    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== schoolId) {
      throw new ConvexError("Term not found");
    }

    if (
      args.nextTermBegins !== null &&
      args.nextTermBegins <= term.endDate
    ) {
      throw new ConvexError("Next term start date must be after this term ends");
    }

    const adjacentNextTerm = await resolveAdjacentNextTermInSession(
      ctx,
      schoolId,
      term.sessionId,
      args.termId
    );
    assertNextTermBeginsFitsAdjacentTerm(args.nextTermBegins, adjacentNextTerm);

    const replacement: {
      schoolId: typeof term.schoolId;
      sessionId: typeof term.sessionId;
      name: string;
      startDate: number;
      endDate: number;
      nextTermBegins?: number;
      defaultTimesSchoolOpened?: number;
      reportCardCalculationMode?: "standalone" | "cumulative_annual";
      isActive: boolean;
      isArchived?: boolean;
      createdAt: number;
      updatedAt: number;
    } = {
      schoolId: term.schoolId,
      sessionId: term.sessionId,
      name: term.name,
      startDate: term.startDate,
      endDate: term.endDate,
      isActive: term.isActive,
      isArchived: term.isArchived,
      reportCardCalculationMode: term.reportCardCalculationMode,
      createdAt: term.createdAt,
      updatedAt: Date.now(),
    };

    if (args.nextTermBegins !== null) {
      replacement.nextTermBegins = args.nextTermBegins;
    }
    if (term.defaultTimesSchoolOpened !== undefined) {
      replacement.defaultTimesSchoolOpened = term.defaultTimesSchoolOpened;
    }

    await ctx.db.replace(args.termId, replacement);
    return null;
  },
});

async function getIssuedReport(ctx: QueryCtx, args: Parameters<typeof resolveStudentTermIssuedReports>[1]) {
  const result = await resolveStudentTermIssuedReports(ctx, args);
  if (result.status === "conflict") throw new ConvexError("Conflicting report records");
  return result.status === "active" ? result.active : null;
}

export const certifyStudentReportCard = mutation({
  args: {
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    confirmation: v.string(),
    reviewedKey: v.string(),
    schoolId: v.optional(v.id("schools")),
    releaseKind: v.optional(releaseKindValidator),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { viewer: { schoolId, userId, role, isSchoolAdmin }, authority: auth } = await requireClassReportAuthority(
      ctx, args, "academic.report_cards.publish_final", "canCertifyReports", { allowTeacherClassOverride: true },
    );
    const student = await ctx.db.get(args.studentId);
    if (
      !student ||
      student.schoolId !== schoolId ||
      args.confirmation !== student.admissionNumber
    )
      throw new ConvexError("Confirm the student's admission number");
    const selectedSession = await ctx.db.get(args.sessionId);
    if (selectedSession?.isActive) assertStudentParticipating(student);
    const narrativeMode = await ctx.db.query("classSessionReportModes")
      .withIndex("by_classId_and_sessionId", q =>
        q.eq("classId", args.classId).eq("sessionId", args.sessionId)).unique();
    if (narrativeMode && narrativeMode.schoolId === schoolId)
      throw new ConvexError("This class uses narrative reports for this session");
    const issuedNarrative = await ctx.db.query("issuedNarrativeReports")
      .withIndex("by_studentId_and_sessionId_and_termId", q =>
        q.eq("studentId", args.studentId).eq("sessionId", args.sessionId).eq("termId", args.termId)).first();
    if (issuedNarrative) throw new ConvexError("A narrative report was already issued for this period");
    const reader = auth.sectionId
      ? withClassResultReadBudget(ctx, SECTION_REPORT_READ_LIMIT)
      : ctx;
    const { report, classTeacherSignatureStorageId } = await buildStudentReportCardWithSignature(reader, {
      ...args,
      schoolId,
      userId,
      role,
      isSchoolAdmin,
      preferredClassId: args.classId,
      scopedStaff: Boolean(args.schoolId),
      skipRoleCheck: !!auth.sectionId,
    });
    if (auth.sectionId && (report.classId !== args.classId || report.student._id !== args.studentId)) {
      throw new ConvexError("Report does not match the selected class and student");
    }
    if (report.certifiedAt) {
      if (report.scoringPolicyWarning) throw new ConvexError(report.scoringPolicyWarning);
      return report.certifiedAt;
    }
    if (args.releaseKind === "midterm_ca") {
      const [period, klass] = await Promise.all([loadReportCardPeriod(ctx, { ...args, schoolId }), ctx.db.get(args.classId)]);
      if (!klass || !isReportCardCorrectionWindow(period.session, period.term, klass, student)) {
        throw new ConvexError("Choose an active class, session and term");
      }
    }
    if (usesGradingBands(report) && report.gradingPolicy?.source !== "current")
      throw new ConvexError(
        "Historical reports without an issued policy cannot be certified using today's policy",
      );
    if (usesGradingBands(report) && (!report.gradingPolicy?.bands.length || report.gradingPolicy.version < 1))
      throw new ConvexError(
        "Save a versioned grading policy before certification",
      );
    if (
      reportCardReviewKey(report) !== args.reviewedKey &&
      (args.releaseKind !== undefined || reportCardReviewKey(report, "legacy-admin") !== args.reviewedKey)
    )
      throw new ConvexError(
        "Report changed since review. Review the latest preview before certifying.",
      );
    if (
      report.summary.pendingSubjects > 0 ||
      report.results.some(
        (r) =>
          r.calculationMode === "cumulative_annual" &&
          r.isCumulativeComplete === false,
      )
    )
      throw new ConvexError("Complete all scores before certification");
    return insertInitialCertification(ctx, { ...args, schoolId, userId, role, personId: auth.personId, membershipId: auth.membershipId,
      sectionId: auth.sectionId, student, report, classTeacherSignatureStorageId });
  },
});

// Called only after checking permission, enrollment, review content and absence of an issued copy.
export async function insertInitialCertification(ctx: MutationCtx, args: {
  schoolId: Id<"schools">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; classId: Id<"classes">;
  userId: Id<"users">; role: string; personId?: Id<"persons">; membershipId?: Id<"branchMemberships">;
  sectionId?: Id<"classSections">;
  historicalRecovery?: true;
  student: Doc<"students">; report: Awaited<ReturnType<typeof buildStudentReportCard>>; classTeacherSignatureStorageId?: Id<"_storage">;
}) {
  const { schoolId, userId, role, student, report, sessionId, termId, classId } = args;
  const requiredPolicy = args.historicalRecovery ? "snapshot" : "current";
  if (usesGradingBands(report) && report.gradingPolicy?.source !== requiredPolicy) {
    throw new ConvexError("A saved grading policy is required for certification");
  }
  const now = Date.now();
  const school = await ctx.db.get("schools", schoolId);
  await retainClassTeacherSignature(ctx, schoolId, args.classTeacherSignatureStorageId);
  await ctx.db.insert("issuedReportCards", {
    schoolId, studentId: student._id, sessionId, termId, classId, issuedAt: now, issuedBy: userId, revision: 1,
    releaseKind: report.releaseKind,
    scoringPolicyVersion: (await resolveSessionScoringPolicy(ctx, schoolId, sessionId)).version,
    schoolLogoStorageId: report.schoolLogoUrl ? school?.logoStorageId : undefined,
    classTeacherSignatureStorageId: args.classTeacherSignatureStorageId,
    headTeacherSignatureStorageId: report.headTeacherSignatureUrl ? school?.headTeacherSignatureStorageId : undefined,
    schoolStampStorageId: report.schoolStampUrl ? school?.schoolStampStorageId : undefined,
    studentPhotoStorageId: report.student.photoUrl ? student.photoStorageId : undefined,
    report: { ...report, certifiedAt: now, classTeacherSignatureUrl: null, headTeacherSignatureUrl: null, schoolStampUrl: null,
      gradingPolicy: report.gradingPolicy ? { ...report.gradingPolicy, source: "snapshot" } : undefined },
  });
  await recordAuditEventHelper(ctx, {
    schoolId, actorKind: "user", actorPersonId: args.personId, actorMembershipId: args.membershipId, actorEmailSnapshot: role,
    module: "academic", action: "report_card.certify", targetType: "students", targetId: student._id, outcome: "success",
    safeSummary: report.releaseKind === "midterm_ca" ? "Certified midterm report" : "Certified immutable report card and grading policy", alertTier: "tier1_critical",
    afterSummary: sectionAuthoritySummary(args.sectionId),
  });
  return now;
}

export const recertifyStudentReportCard = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    expectedIssuedReportCardId: v.id("issuedReportCards"),
    expectedPublicationId: v.union(v.id("classResultPublications"), v.null()),
    liveReviewedKey: v.string(),
    confirmation: v.string(),
    reason: v.string(),
    releaseKind: v.optional(releaseKindValidator),
    acknowledgeFamilyVisibility: v.optional(v.boolean()),
    notifyParents: v.optional(v.boolean()),
  },
  returns: v.object({
    issuedReportCardId: v.id("issuedReportCards"), revision: v.number(),
    issuedAt: v.number(), updatedPublishedRelease: v.boolean(),
    emailCampaignId: v.optional(v.id("commsCampaigns")),
  }),
  handler: async (ctx, args) => {
    const membership = await getAuthenticatedSchoolMembership(ctx, {
      schoolId: args.schoolId, capability: "academic.report_cards.publish_final",
    });
    const { schoolId, userId, role, isSchoolAdmin } = membership;
    const actor = await requireCapability(ctx, schoolId, "academic.report_cards.publish_final");
    const reason = args.reason.trim();
    if (reason.length < 10 || reason.length > 500)
      throw new ConvexError("Provide a specific reason (10-500 characters)");

    const { classId, sessionId, termId, studentId } = args;
    const tuple = { schoolId, classId, sessionId, termId, releaseKind: args.releaseKind };
    const [classDoc, period, student] = await Promise.all([
      assertClassReportCardAccess(ctx, { ...tuple, userId, role, isSchoolAdmin, scopedStaff: Boolean(args.schoolId) }),
      loadReportCardPeriod(ctx, tuple),
      ctx.db.get(studentId),
    ]);
    if (!student || student.schoolId !== schoolId) throw new ConvexError("Student not found");
    if (args.confirmation !== student.admissionNumber)
      throw new ConvexError("Confirm the student's admission number");
    if (!isReportCardCorrectionWindow(period.session, period.term, classDoc, student))
      throw new ConvexError("This report is outside the active correction window");

    const [reports, [mode, narrative]] = await Promise.all([
      resolveStudentTermIssuedReports(ctx, { ...tuple, studentId, expectedSchoolId: schoolId, expectedClassId: classId }),
      loadNarrativeReportGuards(ctx, { ...tuple, studentId }),
      assertSessionScoringAvailable(ctx, schoolId, sessionId),
    ]);
    if (mode || narrative) throw new ConvexError("This period uses narrative reports");
    if (reports.status === "conflict" && reports.reason === "revision_limit_exceeded")
      throw new ConvexError("The report card revision limit has been reached");
    if (reports.status !== "active" || reports.active._id !== args.expectedIssuedReportCardId)
      throw new ConvexError("The issued report changed since review or could not be verified");
    if (reports.all.length >= MAX_REVISIONS_PER_PERIOD)
      throw new ConvexError("The report card revision limit has been reached");
    const { active } = reports;
    if (active.report.classId !== classId || active.report.student._id !== studentId)
      throw new ConvexError("Conflicting issued report class or student");

    const [publication, periodInclusions] = await Promise.all([
      publicationFor(ctx, tuple),
      releasedInclusionsForStudent(ctx, { ...tuple, studentId }),
    ]);
    if (args.notifyParents && !publication) throw new ConvexError("Release the class results before notifying parents about an amendment");
    if (args.expectedPublicationId !== (publication?._id ?? null))
      throw new ConvexError("The class release changed since review. Review the report again.");
    let inclusion: Doc<"classResultPublicationStudents"> | null = null;
    if (publication) {
      await assertAdminForSchool(ctx, userId, schoolId, role);
      inclusion = await publicationInclusionFor(ctx, publication, studentId);
      if (inclusion) {
        if (args.acknowledgeFamilyVisibility !== true)
          throw new ConvexError("Confirm that this replacement will be visible to families");
        if ((await releaseControl(ctx, schoolId))?.releasesPaused)
          throw new ConvexError("Class result releases are paused for this school");
        if (periodInclusions.length !== 1 || periodInclusions[0]._id !== inclusion._id || inclusion.issuedReportCardId !== active._id)
          throw new ConvexError("The issued report is not included in this class release");
      } else if (args.notifyParents || periodInclusions.length ||
          (publication.releaseMode !== "partial" && !(await frozenManualExclusionFor(ctx, publication, studentId)))) {
        throw new ConvexError("The issued report is not included in this class release");
      }
    } else if (periodInclusions.length) {
      throw new ConvexError("Conflicting release inclusions require reconciliation");
    }

    const context = await loadReportCardClassPeriod(ctx, period, classId, { forceActiveGradingPolicy: true, releaseKind: args.releaseKind });
    const { report, extraSystemKeys, classTeacherSignatureStorageId } = await calculateLiveReportCard(ctx, context, student, undefined, args.releaseKind);
    const { drift, liveReviewedKey } = await compareReportCardDrift(active.report, report, { extraSystemKeys });
    if (drift !== "outdated") throw new ConvexError("Report card already matches the latest saved records");
    if (liveReviewedKey !== args.liveReviewedKey)
      throw new ConvexError("Report changed since review. Review the latest preview before re-certifying.");
    if (usesGradingBands(report) && (report.gradingPolicy?.source !== "current" || report.gradingPolicy.version < 1 || !report.gradingPolicy.bands.length))
      throw new ConvexError("Save a versioned grading policy before re-certifying");
    if (report.summary.pendingSubjects > 0 ||
        report.results.some(row => row.calculationMode === "cumulative_annual" && !row.isCumulativeComplete))
      throw new ConvexError("Complete all scores before re-certifying");

    const { school } = period;
    const hydrated = await hydrateReportCard(ctx, schoolId, report, {
      classTeacherSignatureStorageId,
      schoolLogoStorageId: school.logoStorageId,
      headTeacherSignatureStorageId: school.headTeacherSignatureStorageId,
      schoolStampStorageId: school.schoolStampStorageId,
      studentPhotoStorageId: student.photoStorageId,
    });
    const previousRevision = active.revision ?? 1;
    const revision = previousRevision + 1;
    const issuedAt = Date.now();
    const frozenSignature = hydrated.classTeacherSignatureUrl ? classTeacherSignatureStorageId : undefined;
    await retainClassTeacherSignature(ctx, schoolId, frozenSignature);
    const issuedReportCardId = await ctx.db.insert("issuedReportCards", {
      classTeacherSignatureStorageId: frozenSignature,
      ...tuple, studentId, issuedAt, issuedBy: userId, revision,
      supersedesReportCardId: active._id, amendmentReason: reason,
      scoringPolicyVersion: context.settings.version,
      schoolLogoStorageId: hydrated.schoolLogoUrl ? school.logoStorageId : undefined,
      headTeacherSignatureStorageId: hydrated.headTeacherSignatureUrl ? school.headTeacherSignatureStorageId : undefined,
      schoolStampStorageId: hydrated.schoolStampUrl ? school.schoolStampStorageId : undefined,
      studentPhotoStorageId: hydrated.student.photoUrl ? student.photoStorageId : undefined,
      report: {
        ...report, certifiedAt: issuedAt, revision, schoolLogoUrl: null,
        classTeacherSignatureUrl: null, headTeacherSignatureUrl: null, schoolStampUrl: null, student: { ...report.student, photoUrl: null },
        gradingPolicy: report.gradingPolicy ? { ...report.gradingPolicy, source: "snapshot" } : undefined,
      },
    });
    await ctx.db.patch(active._id, { supersededByReportCardId: issuedReportCardId });
    if (inclusion) await ctx.db.patch(inclusion._id, {
      issuedReportCardId,
      originalIssuedReportCardId: inclusion.originalIssuedReportCardId ?? inclusion.issuedReportCardId,
      amendmentCount: (inclusion.amendmentCount ?? 0) + 1,
    });
    await recordAuditEventHelper(ctx, {
      schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
      actorEmailSnapshot: role, module: "academic",
      action: inclusion ? "result_release.amend_report" : "report_card.recertify",
      targetType: "students", targetId: studentId, outcome: "success", alertTier: "tier1_critical",
      safeSummary: inclusion ? "Replaced a released report card" : "Re-certified a report card before release",
      beforeSummary: `issuedReportCardId=${active._id} revision=${previousRevision}`,
      afterSummary: `issuedReportCardId=${issuedReportCardId} revision=${revision}`,
    });
    const emailCampaignId = inclusion && publication && args.notifyParents ? await enqueueParentCampaignHelper(ctx, {
      schoolId, createdBy: userId, triggerKind: "result_amendment", sourceType: "classResultPublications",
      sourceId: String(publication._id), studentIds: [studentId], scheduledFor: issuedAt,
    }) : undefined;
    return { issuedReportCardId, revision, issuedAt, updatedPublishedRelease: inclusion !== null, emailCampaignId };
  },
});
