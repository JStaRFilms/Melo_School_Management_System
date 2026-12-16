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
};
