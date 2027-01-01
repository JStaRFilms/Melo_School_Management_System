import { query, mutation, type QueryCtx, type MutationCtx } from "../../_generated/server";
import { compareValues, ConvexError, v, type Value } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  getAuthenticatedSchoolMembership,
} from "./auth";
import { requireCapability } from "./rbac";
import { assertTeacherAssignment } from "./teacherAccess";
import {
  deriveForSessionPolicy,
  getNextAssessmentEditingTransitionAt,
  validateScoresForPolicy,
  sessionScoringSnapshotMode,
} from "@school/shared/exam-recording";
import type { GradingBand } from "@school/shared/exam-recording";
import {
  normalizeHumanName,
  normalizePersonName,
} from "@school/shared/name-format";
import { getActiveAggregationByUmbrellaSubject } from "./subjectAggregationHelpers";
import { resolveEffectiveGradingBands } from "./gradingBands";
import {
  assessmentEditingStateReturnValidator,
  getAssessmentEditingPolicy,
  getAssessmentEditingState,
} from "./assessmentEditingPolicyHelpers";
import { getActiveSession } from "./sessionScope";
import { resolveSessionScoringPolicy } from "./sessionScoring";
import {
  classifySessionPhase,
  getStudentClassForSession,
  isStudentEnrolledInClassForSession,
  loadUsersById,
  studentPeriodClasses,
} from "./studentClassMembership";
import { pickMostRecentDoc } from "./docSelection";
import { matchesScoreRowBaseline, scoreRowBaseline } from "@school/shared/drafts/scoreRowBaseline";
import { assertBranchDoc } from "../foundation/tenantScope";

function requiresCompletedScoreCorrection(student: Doc<"students">) {
  return student.enrollmentStatus === "withdrawn" || student.enrollmentStatus === "suspended";
}

async function hasReviewedReturn(ctx: QueryCtx | MutationCtx, student: Doc<"students">) {
  const period = student.currentEnrollmentPeriodId ? await ctx.db.get(student.currentEnrollmentPeriodId) : null;
  if (!period || period.studentId !== student._id || period.schoolId !== student.schoolId || !period.openedByEventId) return false;
  const opening = await ctx.db.get(period.openedByEventId);
  return opening?.studentId === student._id && opening.schoolId === student.schoolId &&
    opening.periodId === period._id && (opening.type === "re_enrol" || opening.type === "reinstate");
}

function isCompletedAssessmentTerm(term: Doc<"academicTerms">, sessionId: Id<"academicSessions">, now: number) {
  // Inactive terms may still be ongoing or future, or belong to another session.
  return term.sessionId === sessionId && !term.isActive && term.endDate < now;
}

function entrySheetRecord(record: Doc<"assessmentRecords">) {
  const { assessmentPolicySnapshot, gradingPolicySnapshot: _gradingPolicySnapshot, ...result } = record;
  // The entry UI needs historical CA and exam weights, not import governance or grading evidence.
  return {
    ...result,
    ...(assessmentPolicySnapshot ? { assessmentPolicySnapshot: {
      ca1Max: assessmentPolicySnapshot.ca1Max,
      ca2Max: assessmentPolicySnapshot.ca2Max,
      ca3Max: assessmentPolicySnapshot.ca3Max,
      examContributionMax: assessmentPolicySnapshot.examContributionMax,
      examRawMax: assessmentPolicySnapshot.examRawMax,
    } } : {}),
  };
}

/**
 * Get exam entry sheet with roster, existing scores, settings, and bands
 * 
 * Authorization:
 * - Teacher: must have assignment for (classId, subjectId) in their school
 * - Admin: must belong to the school that owns classId
 */
export const getExamEntrySheet = query({
  args: {
    // Cache invalidation only. Completion and editing authority use server time below.
    refreshKey: v.optional(v.number()),
    asOf: v.optional(v.number()),
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
  },
  returns: v.object({
    roster: v.array(
      v.object({
        studentId: v.id("students"),
        studentName: v.string(),
        assessmentRecord: v.union(
          v.object({
            _id: v.id("assessmentRecords"),
            _creationTime: v.number(),
            schoolId: v.id("schools"),
            sessionId: v.id("academicSessions"),
            termId: v.id("academicTerms"),
            classId: v.id("classes"),
            subjectId: v.id("subjects"),
            studentId: v.id("students"),
            ca1: v.number(),
            ca2: v.number(),
            ca3: v.number(),
            examScoreEntered: v.optional(v.boolean()),
            examRawScore: v.number(),
            examScaledScore: v.number(),
            total: v.number(),
            gradeLetter: v.string(),
            remark: v.string(),
            examInputModeSnapshot: v.string(),
            examRawMaxSnapshot: v.number(),
            sessionScoringPolicyVersion: v.optional(v.number()),
            assessmentPolicySnapshot: v.optional(v.object({
              ca1Max: v.number(),
              ca2Max: v.number(),
              ca3Max: v.number(),
              examContributionMax: v.number(),
              examRawMax: v.number(),
            })),
            status: v.literal("draft"),
            enteredBy: v.id("users"),
            updatedBy: v.id("users"),
            createdAt: v.number(),
            updatedAt: v.number(),
          }),
          v.null()
        ),
      })
    ),
    settings: v.object({
      examInputMode: v.union(
        v.literal("raw40"),
        v.literal("raw60_scaled_to_40"),
      ),
      ca1Max: v.number(),
      ca2Max: v.number(),
      ca3Max: v.number(),
      examContributionMax: v.number(),
      examRawMax: v.number(),
      sessionPolicyVersion: v.number(),
    }),
    gradingBands: v.array(v.object({
      _id: v.id("gradingBands"),
      _creationTime: v.number(),
      schoolId: v.id("schools"),
      minScore: v.number(),
      maxScore: v.number(),
      gradeLetter: v.string(),
      remark: v.string(),
      gradePoints: v.optional(v.number()),
      colorHex: v.optional(v.string()),
      color: v.optional(v.string()),
      luminanceContrast: v.optional(v.number()),
      isActive: v.boolean(),
      version: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
      updatedBy: v.id("users"),
    })),
    editingState: assessmentEditingStateReturnValidator,
    nextRefreshAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    if (args.asOf !== undefined && (!Number.isFinite(args.asOf) || args.asOf < 0)) {
      throw new ConvexError("Provide a valid timestamp.");
    }
    const { userId, schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.assessments.enter" });

    // Fetch setup documents in parallel, then validate in exact precedence order
    const [classDoc, subjectDoc, sessionDoc, termDoc, narrativeMode] = await Promise.all([
      ctx.db.get(args.classId),
      ctx.db.get(args.subjectId),
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db
        .query("classSessionReportModes")
        .withIndex("by_classId_and_sessionId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId))
        .unique(),
    ]);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(subjectDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(sessionDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(termDoc, schoolId);
    if (termDoc.sessionId !== sessionDoc._id) {
      throw new ConvexError("Term does not belong to the selected session");
    }
    if (narrativeMode) throw new ConvexError("This class uses narrative reports for this session");

    // Authorization check
    if (args.schoolId && role !== "teacher") await requireCapability(ctx, schoolId, "academic.assessments.enter");
    if (role === "teacher" && !isSchoolAdmin) {
      await assertTeacherAssignment(ctx, userId, args.classId, args.subjectId);
    } else if (!args.schoolId && !isSchoolAdmin && role !== "admin") {
      throw new ConvexError("Unauthorized");
    }

    const [aggregation, effectiveSettings, editingPolicy, gradingBandsResult, activeSession] =
      await Promise.all([
        getActiveAggregationByUmbrellaSubject(ctx, {
          schoolId,
          classId: args.classId,
          umbrellaSubjectId: args.subjectId,
        }),
        resolveSessionScoringPolicy(ctx, schoolId, args.sessionId),
        getAssessmentEditingPolicy(ctx, {
          schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
        }),
        // Use the same effective local/inherited policy as previews and issued reports.
        resolveEffectiveGradingBands(ctx, schoolId),
        getActiveSession(ctx, schoolId),
      ]);
    if (aggregation) {
      throw new ConvexError(
        "This subject is derived from component subjects and cannot be entered directly."
      );
    }

    const serverNow = Date.now();
    const editingState = getAssessmentEditingState(editingPolicy, serverNow);
    const isCompletedTerm = isCompletedAssessmentTerm(termDoc, args.sessionId, serverNow);
    const policyTransitionAt = getNextAssessmentEditingTransitionAt(
      editingPolicy,
      editingState.evaluatedAt,
    );
    const termCompletionAt =
      !termDoc.isActive &&
      termDoc.sessionId === args.sessionId &&
      Number.isFinite(termDoc.endDate)
        ? Math.floor(termDoc.endDate) + 1
        : null;
    const refreshCandidates = [policyTransitionAt, termCompletionAt].filter(
      (timestamp): timestamp is number =>
        typeof timestamp === "number" &&
        Number.isFinite(timestamp) &&
        timestamp > editingState.evaluatedAt,
    );
    const nextRefreshAt =
      refreshCandidates.length > 0 ? Math.min(...refreshCandidates) : null;

    // Sort grading bands by minScore
    const sortedBands = [...gradingBandsResult].sort((a, b) => a.minScore - b.minScore);

    // Query students in the class for this session (roster)
    const sessionPhase = classifySessionPhase(sessionDoc, activeSession);
    const isHistoricalSession = sessionPhase === "historical";

    const [baselineStudents, promotedIntoClass, classSelections, existingRecords] =
      await Promise.all([
        sessionDoc?.isActive
          ? ctx.db
              .query("students")
              .withIndex("by_school_and_class", (q) =>
                q.eq("schoolId", schoolId).eq("classId", args.classId)
              )
              .collect()
          : Promise.resolve([]),
        ctx.db
          .query("studentPromotions")
          .withIndex("by_to_class_and_to_session", (q) =>
            q.eq("toClassId", args.classId).eq("toSessionId", args.sessionId)
          )
          .collect(),
        isHistoricalSession
          ? ctx.db
              .query("studentSubjectSelections")
              .withIndex("by_class_and_session", (q) =>
                q.eq("classId", args.classId).eq("sessionId", args.sessionId)
              )
              .collect()
          : Promise.resolve([]),
        ctx.db
          .query("assessmentRecords")
          .withIndex("by_sheet", (q) =>
            q
              .eq("schoolId", schoolId)
              .eq("sessionId", args.sessionId)
              .eq("termId", args.termId)
              .eq("classId", args.classId)
              .eq("subjectId", args.subjectId)
          )
          .collect(),
      ]);

    const loadedStudents = new Map<string, Doc<"students">>();
    const studentIdSet = new Set<string>();
    for (const student of baselineStudents) {
      const id = String(student._id);
      loadedStudents.set(id, student);
      studentIdSet.add(id);
    }
    for (const promo of promotedIntoClass) {
      studentIdSet.add(String(promo.studentId));
    }
    if (isHistoricalSession) {
      for (const sel of classSelections) {
        studentIdSet.add(String(sel.studentId));
      }
    }

    const correctionStudentIds = new Set(
      isCompletedTerm ? existingRecords.map(record => String(record.studentId)) : []
    );
    for (const record of existingRecords) {
      const studentId = String(record.studentId);
      if (isHistoricalSession || correctionStudentIds.has(studentId)) {
        studentIdSet.add(studentId);
      }
    }

    const missingStudentIds = Array.from(studentIdSet).filter((id) => !loadedStudents.has(id));
    if (missingStudentIds.length > 0) {
      const fetched = await Promise.all(
        missingStudentIds.map((id) => ctx.db.get(id as Id<"students">))
      );
      for (let i = 0; i < missingStudentIds.length; i += 1) {
        const doc = fetched[i];
        if (doc) loadedStudents.set(missingStudentIds[i], doc);
      }
    }

    const candidateStudents = Array.from(studentIdSet)
      .map((id) => loadedStudents.get(id) ?? null)
      .filter(
        (student): student is Doc<"students"> =>
          Boolean(student && student.schoolId === schoolId && !student.isArchived)
      );

    const usersById = await loadUsersById(
      ctx,
      candidateStudents.map((student) => student.userId)
    );

    // Enforce the same session membership check as upsertAssessmentRecordsBulk
    // once per candidate in parallel so stale historical subject selections never
    // show rows that fail on save.
    const studentDocs = (
      await Promise.all(
        candidateStudents.map(async (student) => {
          const hasCompletedRow = correctionStudentIds.has(String(student._id));
          if (requiresCompletedScoreCorrection(student)) return hasCompletedRow ? student : null;
          if (hasCompletedRow && await hasReviewedReturn(ctx, student)) return student;
          const enrolled = await isStudentEnrolledInClassForSession(ctx, {
            student,
            schoolId,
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
      (student): student is NonNullable<typeof student> => student !== null
    );

    // Create a map of studentId -> assessmentRecord for efficient lookup
    const recordMap = new Map<string, (typeof existingRecords)[0]>(
      existingRecords.map((record) => [String(record.studentId), record])
    );

    // Left-join roster with existing records using preloaded users
    const roster = studentDocs
      .sort((a, b) => a.admissionNumber.localeCompare(b.admissionNumber))
      .map((student) => {
        const user = usersById.get(String(student.userId));
        const studentName = normalizePersonName(user?.name ?? "Unknown");

        const storedRecord = recordMap.get(String(student._id));
        const assessmentRecord = storedRecord
          ? entrySheetRecord(storedRecord)
          : null;
        return {
          studentId: student._id,
          studentName,
          assessmentRecord,
        };
      });

    return {
      roster,
      settings: {
        examInputMode: effectiveSettings.policy.examRawMax === 60 ? "raw60_scaled_to_40" as const : "raw40" as const,
        ca1Max: effectiveSettings.policy.ca1Max,
        ca2Max: effectiveSettings.policy.ca2Max,
        ca3Max: effectiveSettings.policy.ca3Max,
        examContributionMax: effectiveSettings.policy.examContributionMax,
        examRawMax: effectiveSettings.policy.examRawMax,
        sessionPolicyVersion: effectiveSettings.version,
      },
      gradingBands: sortedBands,
      editingState,
      nextRefreshAt,
    };
  },
});

/**
 * Upsert assessment records in bulk
 * 
 * Validates each row, computes derived fields, saves valid rows, skips invalid rows,
 * and reports per-row errors.
 * 
 * Authorization:
 * - Teacher: must have assignment for (classId, subjectId)
 * - Admin: must belong to the school
 */
export const upsertAssessmentRecordsBulk = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    subjectId: v.id("subjects"),
    records: v.array(
      v.object({
        studentId: v.id("students"),
        ca1: v.number(),
        ca2: v.number(),
        ca3: v.number(),
        examRawScore: v.number(),
        examScoreEntered: v.optional(v.boolean()),
        // Optional to keep existing bulk-import callers compatible. Score-sheet drafts always supply it.
        expectedRow: v.optional(v.union(v.null(), v.object({
          id: v.string(), updatedAt: v.number(), ca1: v.number(), ca2: v.number(),
          ca3: v.number(), examRawScore: v.number(),
        }))),
      })
    ),
  },
  returns: v.object({
    updated: v.number(),
    created: v.number(),
    errors: v.array(
      v.object({
        studentId: v.id("students"),
        field: v.union(
          v.literal("ca1"),
          v.literal("ca2"),
          v.literal("ca3"),
          v.literal("examRawScore"),
          v.literal("record")
        ),
        message: v.string(),
      })
    ),
  }),
  handler: async (ctx, args) => {
    const { userId, schoolId, role, isSchoolAdmin } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.assessments.enter" });

    // Fetch setup documents in parallel, then validate in exact precedence order
    const [classDoc, subjectDoc, sessionDoc, termDoc, narrativeMode] = await Promise.all([
      ctx.db.get(args.classId),
      ctx.db.get(args.subjectId),
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db
        .query("classSessionReportModes")
        .withIndex("by_classId_and_sessionId", q => q.eq("classId", args.classId).eq("sessionId", args.sessionId))
        .unique(),
    ]);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(subjectDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(sessionDoc, schoolId, { excludeArchived: true });
    assertBranchDoc(termDoc, schoolId);
    if (termDoc.sessionId !== sessionDoc._id) {
      throw new ConvexError("Term does not belong to the selected session");
    }
    if (narrativeMode) throw new ConvexError("This class uses narrative reports for this session");

    // Authorization check
    if (args.schoolId && role !== "teacher") await requireCapability(ctx, schoolId, "academic.assessments.enter");
    if (role === "teacher" && !isSchoolAdmin) {
      await assertTeacherAssignment(ctx, userId, args.classId, args.subjectId);
    } else if (!args.schoolId && !isSchoolAdmin && role !== "admin") {
      throw new ConvexError("Unauthorized");
    }

    const [aggregation, editingPolicy, settings, gradingBandsResult, activeSession, offering] =
      await Promise.all([
        getActiveAggregationByUmbrellaSubject(ctx, {
          schoolId,
          classId: args.classId,
          umbrellaSubjectId: args.subjectId,
        }),
        getAssessmentEditingPolicy(ctx, {
          schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
        }),
        resolveSessionScoringPolicy(ctx, schoolId, args.sessionId),
        // Use the same effective local/inherited policy as previews and issued reports.
        resolveEffectiveGradingBands(ctx, schoolId),
        getActiveSession(ctx, schoolId),
        ctx.db.query("classSubjects").withIndex("by_class_and_subject", q =>
          q.eq("classId", args.classId).eq("subjectId", args.subjectId)).first(),
      ]);

    if (offering?.schoolId === schoolId && offering.inactive) throw new ConvexError("This subject is inactive in this class.");
    if (aggregation) {
      throw new ConvexError(
        "This subject is derived from component subjects and cannot be entered directly."
      );
    }

    const editingState = getAssessmentEditingState(editingPolicy, Date.now());
    if (!editingState.canEdit) {
      throw new ConvexError(editingState.message);
    }

    if (gradingBandsResult.length === 0 && args.records.some(record => record.examScoreEntered !== false)) {
      throw new ConvexError("Grading bands not configured");
    }

    // Sort grading bands by minScore and cast to proper type
    const sortedBands: GradingBand[] = [...gradingBandsResult]
      .sort((a: any, b: any) => a.minScore - b.minScore)
      .map((band: any) => ({
        schoolId: band.schoolId,
        minScore: band.minScore,
        maxScore: band.maxScore,
        gradeLetter: band.gradeLetter,
        remark: band.remark,
        isActive: band.isActive,
        createdAt: band.createdAt,
        updatedAt: band.updatedAt,
        updatedBy: band.updatedBy,
      }));

    const examRawMaxSnapshot = settings.policy.examRawMax;
    const recordedMode = sessionScoringSnapshotMode(settings.policy);

    let updated = 0;
    let created = 0;
    type RowError = {
      studentId: Id<"students">;
      field: "ca1" | "ca2" | "ca3" | "examRawScore" | "record";
      message: string;
    };
    const errors: RowError[] = [];

    if (args.records.length === 0) {
      return { updated, created, errors };
    }

    const isHistoricalSession =
      classifySessionPhase(sessionDoc, activeSession) === "historical";
    const isCompletedTerm = isCompletedAssessmentTerm(termDoc, args.sessionId, editingState.evaluatedAt);

    // Load all existing sheet records in one indexed query and batch-fetch unique students
    const uniqueStudentIds = [...new Set(args.records.map(r => String(r.studentId)))] as Id<"students">[];
    const hasDuplicateStudents = uniqueStudentIds.length < args.records.length;

    const [sheetRecords, studentDocList] = await Promise.all([
      ctx.db
        .query("assessmentRecords")
        .withIndex("by_student_sheet", (q) =>
          q
            .eq("schoolId", schoolId)
            .eq("sessionId", args.sessionId)
            .eq("termId", args.termId)
            .eq("classId", args.classId)
            .eq("subjectId", args.subjectId)
        )
        .collect(),
      Promise.all(uniqueStudentIds.map((studentId) => ctx.db.get(studentId))),
    ]);

    const groupedSheetRecords = new Map<string, Doc<"assessmentRecords">[]>();
    for (const row of sheetRecords) {
      const key = String(row.studentId);
      const bucket = groupedSheetRecords.get(key);
      if (bucket) bucket.push(row);
      else groupedSheetRecords.set(key, [row]);
    }
    const existingByStudent = new Map<string, Doc<"assessmentRecords"> | null>();
    for (const [key, bucket] of groupedSheetRecords.entries()) {
      existingByStudent.set(key, pickMostRecentDoc(bucket));
    }

    const studentsById = new Map<string, Doc<"students"> | null>();
    const validStudents: Doc<"students">[] = [];
    for (let i = 0; i < uniqueStudentIds.length; i += 1) {
      const doc = studentDocList[i];
      studentsById.set(String(uniqueStudentIds[i]), doc);
      if (doc && doc.schoolId === schoolId && !doc.isArchived) {
        validStudents.push(doc);
      }
    }
    const usersById = await loadUsersById(
      ctx,
      validStudents.map((student) => student.userId)
    );

    type PreparedWrite =
      | { kind: "error"; errors: RowError[] }
      | { kind: "noop" }
      | { kind: "patch"; id: Id<"assessmentRecords">; changes: Record<string, Value | undefined> }
      | { kind: "insert"; doc: Omit<Doc<"assessmentRecords">, "_id" | "_creationTime"> };

    const prepareRecord = async (
      record: (typeof args.records)[number],
      existingRecord: Doc<"assessmentRecords"> | null,
      now: number,
    ): Promise<PreparedWrite> => {
      const studentDoc = studentsById.get(String(record.studentId)) ?? null;
      if (!studentDoc || studentDoc.schoolId !== schoolId || studentDoc.isArchived) {
        return {
          kind: "error",
          errors: [{
            studentId: record.studentId,
            field: "record",
            message: "Student does not belong to the selected class in this school",
          }],
        };
      }

      const completedRow = existingRecord && isCompletedTerm;
      if (requiresCompletedScoreCorrection(studentDoc)) {
        if (!completedRow) {
          const currentClass = await getStudentClassForSession(ctx, { student: studentDoc, schoolId, sessionId: args.sessionId });
          const sameClass = Boolean(existingRecord) || currentClass === args.classId || (isCompletedTerm &&
            (await studentPeriodClasses(ctx, { student: studentDoc, sessionId: args.sessionId, termId: args.termId })).includes(args.classId));
          return {
            kind: "error",
            errors: [{
              studentId: record.studentId,
              field: "record",
              message: sameClass
                ? "Inactive students can only correct existing assessment records in completed terms"
                : "Student does not belong to the selected class in this school",
            }],
          };
        }
      } else if (!(completedRow && await hasReviewedReturn(ctx, studentDoc)) &&
          !await isStudentEnrolledInClassForSession(ctx, {
            student: studentDoc, schoolId, classId: args.classId, sessionId: args.sessionId,
            session: sessionDoc, activeSession, allowGraduatedInSession: true, allowHistoricalNonActive: isHistoricalSession,
            studentUser: usersById.get(String(studentDoc.userId)) ?? null,
          })) {
        return {
          kind: "error",
          errors: [{
            studentId: record.studentId,
            field: "record",
            message: "Student does not belong to the selected class in this school",
          }],
        };
      }

      if (record.expectedRow !== undefined &&
        !matchesScoreRowBaseline(scoreRowBaseline(existingRecord), record.expectedRow)) {
        return {
          kind: "error",
          errors: [{
            studentId: record.studentId,
            field: "record",
            message: "This row changed since you started editing. Discard the draft and review the latest scores before entering them again.",
          }],
        };
      }

      // Look up the row before validation: a legacy session may contain both
      // raw40 and raw60 records. Editing one must use its own recorded maximum.
      const rowPolicy = settings.source === "legacy" && existingRecord
        ? { ca1Max: existingRecord.assessmentPolicySnapshot?.ca1Max ?? 20,
            ca2Max: existingRecord.assessmentPolicySnapshot?.ca2Max ?? 20,
            ca3Max: existingRecord.assessmentPolicySnapshot?.ca3Max ?? 20,
            examRawMax: existingRecord.examRawMaxSnapshot,
            examContributionMax: existingRecord.assessmentPolicySnapshot?.examContributionMax ?? 40 }
        : settings.policy;
      const examScoreEntered = record.examScoreEntered !== false;
      const examRawScore = examScoreEntered ? record.examRawScore : 0;
      const scores = { ...record, examRawScore };
      const validationErrors = validateScoresForPolicy(scores, rowPolicy);

      if (validationErrors.length > 0) {
        return {
          kind: "error",
          errors: validationErrors.map((error) => ({
            studentId: record.studentId,
            field: error.field,
            message: error.message,
          })),
        };
      }

      // Compute derived fields
      const derived = deriveForSessionPolicy(scores, rowPolicy, sortedBands);
      const rowRecordedMode = sessionScoringSnapshotMode(rowPolicy);
      const rowRawMax = rowPolicy.examRawMax;

      if (existingRecord) {
        const changes = {
          ca1: record.ca1,
          ca2: record.ca2,
          ca3: record.ca3,
          examScoreEntered,
          examRawScore,
          examScaledScore: derived.examScaledScore,
          total: derived.total,
          gradeLetter: derived.gradeLetter,
          remark: derived.remark,
          examInputModeSnapshot: rowRecordedMode,
          examRawMaxSnapshot: rowRawMax,
          sessionScoringPolicyVersion: settings.source === "session" ? settings.version : undefined,
          // Drop reviewed-import provenance, but retain the row's effective
          // maxima so the next legacy edit and session resolver use the same policy.
          assessmentPolicySnapshot: settings.source === "legacy" ? { ...rowPolicy } : undefined,
          gradingPolicySnapshot: undefined,
          updatedBy: userId,
        };
        const stored: Record<string, Value | undefined> = existingRecord;
        // A no-op save should not invalidate another teacher's draft baseline.
        if (Object.entries(changes).some(([field, value]) => compareValues(value, stored[field]) !== 0)) {
          return { kind: "patch", id: existingRecord._id, changes: { ...changes, updatedAt: now } };
        }
        return { kind: "noop" };
      }

      return {
        kind: "insert",
        doc: {
          schoolId,
          sessionId: args.sessionId,
          termId: args.termId,
          classId: args.classId,
          subjectId: args.subjectId,
          studentId: record.studentId,
          ca1: record.ca1,
          ca2: record.ca2,
          ca3: record.ca3,
          examScoreEntered,
          examRawScore,
          examScaledScore: derived.examScaledScore,
          total: derived.total,
          gradeLetter: derived.gradeLetter,
          remark: derived.remark,
          examInputModeSnapshot: recordedMode,
          examRawMaxSnapshot,
          sessionScoringPolicyVersion: settings.source === "session" ? settings.version : undefined,
          assessmentPolicySnapshot: settings.source === "legacy" ? rowPolicy : undefined,
          status: "draft",
          enteredBy: userId,
          updatedBy: userId,
          createdAt: now,
          updatedAt: now,
        },
      };
    };

    if (!hasDuplicateStudents) {
      const now = Date.now();
      const prepared = await Promise.all(
        args.records.map((record) =>
          prepareRecord(record, existingByStudent.get(String(record.studentId)) ?? null, now)
        )
      );
      const writes: Promise<unknown>[] = [];
      for (const item of prepared) {
        if (item.kind === "error") {
          errors.push(...item.errors);
        } else if (item.kind === "noop") {
          // Clients count accepted existing rows, including identical replays.
          updated += 1;
        } else if (item.kind === "patch") {
          writes.push(ctx.db.patch(item.id, item.changes));
          updated += 1;
        } else {
          writes.push(ctx.db.insert("assessmentRecords", item.doc));
          created += 1;
        }
      }
      if (writes.length > 0) {
        await Promise.all(writes);
      }
    } else {
      // Duplicate studentIds in a single bulk call must see sequential post-write state
      // so OCC baselines and second-pass updates behave identically to sequential writes.
      for (const record of args.records) {
        const studentKey = String(record.studentId);
        const now = Date.now();
        const item = await prepareRecord(record, existingByStudent.get(studentKey) ?? null, now);
        if (item.kind === "error") {
          errors.push(...item.errors);
        } else if (item.kind === "noop") {
          updated += 1;
        } else if (item.kind === "patch") {
          await ctx.db.patch(item.id, item.changes);
          existingByStudent.set(studentKey, await ctx.db.get(item.id));
          updated += 1;
        } else {
          const insertedId = await ctx.db.insert("assessmentRecords", item.doc);
          existingByStudent.set(studentKey, await ctx.db.get(insertedId));
          created += 1;
        }
      }
    }

    return {
      updated,
      created,
      errors,
    };
  },
});
