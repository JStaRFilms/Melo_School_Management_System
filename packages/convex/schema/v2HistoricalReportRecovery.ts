import { defineTable } from "convex/server";
import { v } from "convex/values";

const period = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
};

export const historicalGradeBand = v.object({
  gradeLetter: v.string(), minScore: v.number(), maxScore: v.number(), remark: v.string(),
  colorHex: v.optional(v.string()),
});

export const historicalRecoveryOutcome = v.union(
  v.object({ kind: v.literal("policy"), policyId: v.id("historicalReportGradingPolicies") }),
  v.object({ kind: v.literal("enrollment"), enrollmentId: v.id("historicalReportEnrollments") }),
  v.object({ kind: v.literal("certification"), certifiedAt: v.number() }),
  v.object({ kind: v.literal("release"), publicationId: v.id("classResultPublications") }),
);

export const v2HistoricalReportRecovery = {
  historicalReportGradingPolicies: defineTable({
    ...period, bands: v.array(historicalGradeBand),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_session_and_term", ["schoolId", "sessionId", "termId"]),
  historicalReportEnrollments: defineTable({
    ...period, classId: v.id("classes"), studentId: v.id("students"), subjectIds: v.array(v.id("subjects")),
    recordedGrades: v.array(v.object({
      subjectId: v.id("subjects"), scoreId: v.id("assessmentRecords"), total: v.number(),
      gradeLetter: v.string(), remark: v.string(),
    })),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_student_and_session_and_term", ["schoolId", "studentId", "sessionId", "termId"])
    .index("by_school_and_class_and_session_and_term", ["schoolId", "classId", "sessionId", "termId"]),
  historicalReportRecoveryReceipts: defineTable({
    ...period, idempotencyKey: v.string(), requestDigest: v.string(),
    // Source and reason stay on the restricted receipt, never in the audit feed or report.
    sourceNote: v.string(), actorUserId: v.id("users"), auditEventId: v.id("auditEvents"),
    outcome: historicalRecoveryOutcome,
  }).index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
