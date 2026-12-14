import { defineTable } from "convex/server";
import { v } from "convex/values";

export const v2AuditMaintenance = {
  auditMaintenanceBatches: defineTable({
    schoolId: v.id("schools"),
    operation: v.union(v.literal("direct_melo_refunds"), v.literal("legacy_portal_credentials")),
    idempotencyKey: v.string(),
    reviewToken: v.string(),
    auditEventId: v.id("auditEvents"),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_operation_and_key", ["schoolId", "operation", "idempotencyKey"]),
};
