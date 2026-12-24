import { defineTable } from "convex/server";
import { v } from "convex/values";

export const agentMcpScope = v.union(
  v.literal("read"), v.literal("academics"), v.literal("people"), v.literal("finance"), v.literal("operations"),
);
export const agentMcpExecutionMode = v.union(v.literal("approval_required"), v.literal("auto_apply_reversible"));

const offering = { classId: v.id("classes"), subjectId: v.id("subjects") };
const teacher = { ...offering, teacherId: v.id("users") };
const deactivate = { kind: v.literal("deactivate_class_subject"), ...offering };
export const agentChangeOperation = v.union(
  v.object({ ...deactivate, scoreHandling: v.optional(v.union(v.literal("keep_scores"), v.literal("skip"))) }),
  v.object({ ...deactivate, scoreHandling: v.literal("move_scores"), targetSubjectId: v.id("subjects") }),
  v.object({ kind: v.literal("reactivate_class_subject"), ...offering }),
  v.object({ kind: v.literal("assign_subject_teacher"), ...teacher }),
  v.object({ kind: v.literal("upsert_staff_subject_assignment"), ...teacher }),
  v.object({ kind: v.literal("assign_class_form_teacher"), classId: v.id("classes"), teacherId: v.id("users") }),
  v.object({ kind: v.literal("propose_invoice_reduction"), invoiceId: v.id("studentInvoices"), amountMinor: v.number(), reason: v.string() }),
  v.object({ kind: v.literal("create_subject"), name: v.string(), code: v.string() }),
  v.object({ kind: v.literal("create_class"), name: v.string(), level: v.string(), capacity: v.optional(v.number()) }),
  v.object({ kind: v.literal("create_class_subject_offering"), ...offering }),
  v.object({ kind: v.literal("create_fee_plan_draft"), name: v.string(), currency: v.string(), lineItems: v.array(v.object({
    label: v.string(), amountMinor: v.number(), category: v.optional(v.union(v.literal("tuition"), v.literal("boarding"),
      v.literal("transport"), v.literal("exam"), v.literal("activity"), v.literal("other"))), isOptional: v.optional(v.boolean()),
  })) }),
  v.object({ kind: v.literal("create_student_record"), name: v.string(), admissionNumber: v.string(), classId: v.id("classes"),
    familyId: v.optional(v.id("families")) }),
);
export const agentChangeDomain = v.union(v.literal("academics"), v.literal("people"), v.literal("finance"), v.literal("operations"));
export const agentChangeStatus = v.union(v.literal("pending_approval"), v.literal("applied"), v.literal("rejected"), v.literal("undone"));
const reviewActor = v.object({ personId: v.id("persons"), membershipId: v.id("branchMemberships"), at: v.number(),
  reason: v.optional(v.string()), idempotencyKey: v.string() });
export const agentScoreWarning = v.object({ operationIndex: v.number(), affectedStudentCount: v.number(), complete: v.boolean() });
export const agentUndoStep = v.union(
  v.object({ kind: v.literal("offering"), id: v.id("classSubjects"), inactive: v.optional(v.boolean()),
    teacherId: v.optional(v.id("users")), updatedAt: v.number() }),
  v.object({ kind: v.literal("assignment"), id: v.id("teacherAssignments"),
    before: v.optional(v.object({ teacherId: v.id("users"), updatedAt: v.number() })) }),
  v.object({ kind: v.literal("class"), id: v.id("classes"), formTeacherId: v.optional(v.id("users")), updatedAt: v.number() }),
  v.object({ kind: v.literal("form"), id: v.id("classSessionFormTeachers"),
    before: v.optional(v.object({ formTeacherId: v.id("users"), updatedAt: v.number(), updatedBy: v.id("users") })) }),
  v.object({ kind: v.literal("score"), id: v.id("assessmentRecords"), subjectId: v.id("subjects"), updatedAt: v.number(), updatedBy: v.id("users") }),
  v.object({ kind: v.literal("created_subject"), id: v.id("subjects") }),
  v.object({ kind: v.literal("created_class"), id: v.id("classes"), capacityId: v.optional(v.id("classSeatCapacities")) }),
  v.object({ kind: v.literal("created_offering"), id: v.id("classSubjects") }),
  v.object({ kind: v.literal("created_fee_plan"), id: v.id("feePlans") }),
  v.object({ kind: v.literal("created_student"), id: v.id("students"), userId: v.id("users") }),
);

export const v2AgentControl = {
  agentChangeSets: defineTable({
    schoolId: v.id("schools"), branchId: v.optional(v.id("schools")), credentialId: v.id("agentMcpCredentials"),
    credentialLabel: v.string(), requestedByMembershipId: v.id("branchMemberships"), requestedByPersonId: v.id("persons"),
    code: v.string(), title: v.string(), domain: agentChangeDomain, operations: v.array(agentChangeOperation),
    previewSummary: v.object({ operationCount: v.number(), affectedOperationCount: v.number(), skippedOperationCount: v.number(),
      scoreImpactWarnings: v.array(agentScoreWarning), alwaysRequiresApproval: v.boolean(), reversible: v.boolean(),
      previewDigest: v.string(), previewedAt: v.number() }),
    status: agentChangeStatus, appliedAutomatically: v.boolean(), idempotencyKey: v.string(),
    decision: v.optional(reviewActor.extend({ kind: v.union(v.literal("approved"), v.literal("rejected")) })),
    appliedAt: v.optional(v.number()), rollbackSnapshot: v.optional(v.object({ afterDigest: v.string(), steps: v.array(agentUndoStep) })),
    undo: v.optional(reviewActor), linkedApprovalRequestId: v.optional(v.id("approvalRequests")),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"])
    .index("by_credential", ["credentialId"]),
  agentMcpCredentials: defineTable({
    schoolId: v.id("schools"),
    // Each Melo branch is a school workspace with its own membership.
    branchId: v.optional(v.id("schools")),
    issuedForMembershipId: v.id("branchMemberships"),
    issuedForPersonId: v.id("persons"),
    issuerIdentity: v.object({ tokenIdentifier: v.string(), issuer: v.string(), subject: v.string() }),
    label: v.string(),
    scopes: v.array(agentMcpScope),
    executionMode: agentMcpExecutionMode,
    secretDigest: v.string(),
    tokenPrefix: v.string(),
    idempotencyKey: v.string(),
    ttlHours: v.number(),
    expiresAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revocation: v.optional(v.object({ personId: v.id("persons"), at: v.number(), reason: v.optional(v.string()), idempotencyKey: v.string() })),
  }).index("by_school", ["schoolId"])
    .index("by_secret_digest", ["secretDigest"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_revocation_key", ["schoolId", "revocation.idempotencyKey"]),
};
