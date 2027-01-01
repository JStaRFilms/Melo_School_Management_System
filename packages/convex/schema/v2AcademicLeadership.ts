import { defineTable } from "convex/server";
import { v } from "convex/values";

const scopeFields = {
  schoolId: v.id("schools"),
  name: v.string(),
  isArchived: v.boolean(),
  revision: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

const assignmentFields = { schoolId: v.id("schools"), membershipId: v.id("branchMemberships") };

export const v2AcademicLeadership = {
  academicDepartments: defineTable({ ...scopeFields, code: v.optional(v.string()), subjectIds: v.array(v.id("subjects")) })
    .index("by_school", ["schoolId"])
    .index("by_school_and_is_archived", ["schoolId", "isArchived"]),
  classSections: defineTable({ ...scopeFields, classIds: v.array(v.id("classes")), canCertifyReports: v.boolean(), canPublishReports: v.boolean() })
    .index("by_school", ["schoolId"])
    .index("by_school_and_is_archived", ["schoolId", "isArchived"]),
  academicLeadershipAssignments: defineTable(v.union(
    v.object({ ...assignmentFields, kind: v.literal("department"), scopeId: v.id("academicDepartments") }),
    v.object({ ...assignmentFields, kind: v.literal("section"), scopeId: v.id("classSections") }),
  ))
    .index("by_school", ["schoolId"])
    .index("by_school_and_membership_and_kind_and_scope", ["schoolId", "membershipId", "kind", "scopeId"])
    .index("by_school_and_scope", ["schoolId", "scopeId"]),
  academicLeadershipRequests: defineTable({
    schoolId: v.id("schools"),
    actorMembershipId: v.id("branchMemberships"),
    idempotencyKey: v.string(),
    intent: v.string(),
    scopeId: v.union(v.id("academicDepartments"), v.id("classSections")),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
