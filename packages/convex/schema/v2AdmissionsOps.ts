import { defineTable } from "convex/server";
import { v } from "convex/values";

// A school workspace is the canonical branch boundary in Melo.
export const admissionsOpsScope = { schoolId: v.id("schools"), branchId: v.optional(v.id("schools")) };
export const capacityScope = {
  ...admissionsOpsScope,
  academicSessionId: v.id("academicSessions"),
  classId: v.id("classes"),
};
export const expenseCategory = v.union(v.literal("staff"), v.literal("facilities"), v.literal("other"));
export const waitlistStatus = v.union(
  v.literal("waiting"), v.literal("offered"), v.literal("enrolled"), v.literal("declined"), v.literal("expired"),
);
export const procurementDecision = v.union(v.literal("approved"), v.literal("rejected"));

export const v2AdmissionsOps = {
  admissionsRevealLeases: defineTable({
    schoolId: v.id("schools"),
    auditId: v.id("admissionsAuditEvents"),
    expiresAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_audit", ["auditId"]),

  classSeatCapacities: defineTable({
    ...capacityScope,
    termId: v.optional(v.id("academicTerms")),
    seatLimit: v.number(),
    expectedTuitionMinor: v.optional(v.number()),
    updatedByPersonId: v.id("persons"),
    updatedByUserId: v.optional(v.id("users")),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_session_class_term", ["schoolId", "academicSessionId", "classId", "termId"]),

  admissionsWaitlist: defineTable({
    ...capacityScope,
    applicantName: v.string(),
    guardianContact: v.string(),
    applicationId: v.optional(v.id("admissionsApplications")),
    status: waitlistStatus,
    priority: v.number(),
    notes: v.optional(v.string()),
    offeredAt: v.optional(v.number()),
    offeredByUserId: v.optional(v.id("users")),
    offeredByPersonId: v.optional(v.id("persons")),
    capacityOverride: v.optional(v.object({
      capacityId: v.id("classSeatCapacities"), seatLimit: v.number(), reason: v.string(),
    })),
    studentId: v.optional(v.id("students")),
  }).index("by_school", ["schoolId"])
    .index("by_school_session_class_status_priority", ["schoolId", "academicSessionId", "classId", "status", "priority"])
    .index("by_school_application_session", ["schoolId", "applicationId", "academicSessionId"]),

  operatingExpenseEntries: defineTable({
    ...admissionsOpsScope,
    monthKey: v.string(),
    category: expenseCategory,
    amountMinor: v.number(),
    currency: v.literal("NGN"),
    description: v.string(),
    source: v.optional(v.literal("payroll")),
    supplier: v.optional(v.string()),
    receiptStorageId: v.optional(v.id("_storage")),
    status: v.union(v.literal("recorded"), v.literal("voided")),
    idempotencyKey: v.string(),
    reversesEntryId: v.optional(v.id("operatingExpenseEntries")),
    recordedByPersonId: v.id("persons"),
    recordedByUserId: v.optional(v.id("users")),
    recordedAt: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_month", ["schoolId", "monthKey"])
    .index("by_reverses_entry", ["reversesEntryId"]),

  opsProcurementLogs: defineTable({
    ...admissionsOpsScope,
    itemName: v.string(),
    category: v.string(),
    quantity: v.number(),
    unitPriceMinor: v.number(),
    totalMinor: v.number(),
    supplier: v.string(),
    approvalStatus: v.union(v.literal("pending"), procurementDecision),
    reviewedByPersonId: v.optional(v.id("persons")),
    reviewedAt: v.optional(v.number()),
    approvedByUserId: v.optional(v.id("users")),
    reviewReason: v.optional(v.string()),
    receiptStorageId: v.optional(v.id("_storage")),
    idempotencyKey: v.string(),
    loggedByUserId: v.optional(v.id("users")),
    loggedByPersonId: v.id("persons"),
    loggedAt: v.number(),
    notes: v.optional(v.string()),
  }).index("by_school", ["schoolId"])
    .index("by_school_status", ["schoolId", "approvalStatus"]),

  admissionsOpsRequests: defineTable({
    schoolId: v.id("schools"),
    idempotencyKey: v.string(),
    actorPersonId: v.id("persons"),
    intentDigest: v.string(),
    resultId: v.union(v.id("classSeatCapacities"), v.id("admissionsWaitlist"), v.id("operatingExpenseEntries"),
      v.id("opsProcurementLogs"), v.id("maintenanceVendors"), v.id("maintenanceWorkOrders"),
      v.id("teacherAbsenceDays"), v.id("classTimetableSlots"), v.id("payrollObligations"),
      v.id("agentCoverCredentials"), v.id("agentCoverProposals"),
      v.id("staffArrivalRules"), v.id("staffAttendanceDaily"),
      v.id("weeklyTimetablePatterns"), v.id("weeklyTimetableRuns"),
      v.id("recurringPayrollSchedules"), v.id("recurringPayrollRates"), v.id("recurringPayrollDrafts")),
  }).index("by_school", ["schoolId"])
    .index("by_school_idempotency_key", ["schoolId", "idempotencyKey"]),
};
