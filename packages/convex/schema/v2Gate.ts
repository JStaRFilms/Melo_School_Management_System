import { defineTable } from "convex/server";
import { v } from "convex/values";

export const gateDirection = v.union(v.literal("in"), v.literal("out"));
export const gateCaptureMethod = v.union(v.literal("search"), v.literal("qr"));
export const gateEntryStatus = v.union(v.literal("cleared"), v.literal("hold"));

export const feeClearanceMilestone = v.object({
  effectiveOn: v.string(),
  minimumPercent: v.number(),
});

export const v2Gate = {
  // Revisions keep the exact saved schedule available for audit and retries.
  feeClearancePolicies: defineTable({
    schoolId: v.id("schools"),
    termId: v.id("academicTerms"),
    enabled: v.boolean(),
    milestones: v.array(feeClearanceMilestone),
    version: v.number(),
    idempotencyKey: v.string(),
    updatedBy: v.id("users"),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_term_version", ["schoolId", "termId", "version"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),

  gateEvents: defineTable({
    schoolId: v.id("schools"),
    branchId: v.optional(v.id("schools")),
    studentId: v.id("students"),
    direction: gateDirection,
    clientEventId: v.string(),
    capturedAt: v.number(),
    clientCapturedAt: v.optional(v.number()),
    recordedAt: v.number(),
    captureMethod: gateCaptureMethod,
    actorUserId: v.union(v.id("users"), v.id("persons")),
    actorMembershipId: v.id("branchMemberships"),
    deviceId: v.optional(v.string()),
    entryStatusAtCapture: gateEntryStatus,
    note: v.optional(v.string()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_client_event_id", ["schoolId", "clientEventId"])
    .index("by_school_and_captured_at", ["schoolId", "capturedAt"])
    .index("by_school_and_student_and_captured_at", ["schoolId", "studentId", "capturedAt"]),

  attendanceDaily: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    dateKey: v.string(),
    firstArrivalAt: v.optional(v.number()),
    lastDepartureAt: v.optional(v.number()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_student_and_date_key", ["schoolId", "studentId", "dateKey"])
    .index("by_school_and_date_key", ["schoolId", "dateKey"]),

  gateRosterLeases: defineTable({
    schoolId: v.id("schools"),
    membershipId: v.id("branchMemberships"),
    sessionId: v.string(),
    deviceId: v.string(),
    issuedAt: v.number(),
    expiresAt: v.optional(v.number()),
    clearancePolicyId: v.optional(v.id("feeClearancePolicies")),
  })
    .index("by_school", ["schoolId"])
    .index("by_membership_and_session_and_device", ["membershipId", "sessionId", "deviceId"]),

  gateParentNotices: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    recipientUserId: v.id("users"),
    gateEventId: v.id("gateEvents"),
    direction: gateDirection,
    capturedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_student_recipient_and_captured_at", ["schoolId", "studentId", "recipientUserId", "capturedAt"]),
};
