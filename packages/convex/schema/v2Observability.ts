import { defineTable } from "convex/server";
import { v } from "convex/values";

export const resultReminderSkippedCountsValidator = v.object({
  alreadyOpened: v.number(),
  cooldown: v.number(),
  capReached: v.number(),
  excluded: v.number(),
  noReachableParent: v.number(),
});

export const v2Observability = {
  resultViewReceipts: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    viewerUserId: v.id("users"),
    viewerRole: v.union(v.literal("parent"), v.literal("student")),
    reportKind: v.union(v.literal("graded"), v.literal("narrative")),
    firstViewedAt: v.number(),
    lastViewedAt: v.number(),
    viewCount: v.number(),
    firstPrintedAt: v.optional(v.number()),
    lastPrintedAt: v.optional(v.number()),
    printCount: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_term_student_viewer", [
      "schoolId",
      "sessionId",
      "termId",
      "studentId",
      "viewerUserId",
    ])
    .index("by_school_class_term", ["schoolId", "classId", "sessionId", "termId"])
    .index("by_school_session_term", ["schoolId", "sessionId", "termId"]),

  resultReminderNotices: defineTable({
    schoolId: v.id("schools"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    studentId: v.id("students"),
    reportKind: v.union(v.literal("graded"), v.literal("narrative")),
    reminderCount: v.number(),
    lastRemindedAt: v.number(),
    lastCampaignId: v.optional(v.id("commsCampaigns")),
    lastSentByUserId: v.id("users"),
    lastSentByPersonId: v.optional(v.id("persons")),
    lastIdempotencyKey: v.string(),
    clearedAt: v.optional(v.number()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_term_student", ["schoolId", "sessionId", "termId", "studentId"])
    .index("by_school_class_term", ["schoolId", "classId", "sessionId", "termId"])
    .index("by_school_session_term", ["schoolId", "sessionId", "termId"]),

  resultReminderBatches: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    actorUserId: v.id("users"),
    idempotencyKey: v.string(),
    intentDigest: v.string(),
    remindedStudentCount: v.number(),
    emailCampaignId: v.optional(v.id("commsCampaigns")),
    skippedCounts: resultReminderSkippedCountsValidator,
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
