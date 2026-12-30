import { defineTable } from "convex/server";
import { v } from "convex/values";

export const v2SchoolGovernance = {
  schoolGovernanceRequests: defineTable({
    schoolId: v.id("schools"),
    idempotencyKey: v.string(),
    actorPlatformAdminId: v.id("platformAdmins"),
    request: v.string(),
    auditEventId: v.id("auditEvents"),
  }).index("by_school_and_key", ["schoolId", "idempotencyKey"]),
  groupBranchCreationRequests: defineTable({
    groupId: v.id("schoolGroups"),
    actorPlatformAdminId: v.id("platformAdmins"),
    idempotencyKey: v.string(),
    request: v.string(),
    result: v.object({ schoolId: v.id("schools"), branchLinkId: v.id("schoolGroupBranches"), slug: v.string() }),
    adminAuthId: v.optional(v.string()),
  }).index("by_group_and_key", ["groupId", "idempotencyKey"])
    .index("by_result_school", ["result.schoolId"]),
  groupBranchUnlinkRequests: defineTable({
    groupId: v.id("schoolGroups"),
    schoolId: v.id("schools"),
    actorPlatformAdminId: v.id("platformAdmins"),
    idempotencyKey: v.string(),
    request: v.string(),
    archivedGroup: v.boolean(),
    auditEventId: v.id("auditEvents"),
  }).index("by_group_and_key", ["groupId", "idempotencyKey"])
    .index("by_school_and_key", ["schoolId", "idempotencyKey"]),
};
