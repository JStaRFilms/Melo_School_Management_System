import { defineTable } from "convex/server";
import { v } from "convex/values";

export const bulkCertificationBlocker = v.union(
  v.literal("not_enrolled"), v.literal("narrative_report"), v.literal("report_conflict"),
  v.literal("grading_policy"), v.literal("missing_scores"), v.literal("missing_prior_scores"),
  v.literal("cumulative_incomplete"), v.literal("report_unavailable"),
);
const student = { studentId: v.id("students") };
export const bulkCertificationOutcome = v.union(
  v.object({ ...student, status: v.literal("certified"), issuedAt: v.number() }),
  v.object({ ...student, status: v.literal("already_certified"), issuedAt: v.number() }),
  v.object({ ...student, status: v.literal("changed") }),
  v.object({ ...student, status: v.literal("blocked"), blockers: v.array(bulkCertificationBlocker) }),
);

export const v2BulkCertification = {
  reportCardCertificationBatches: defineTable({
    schoolId: v.id("schools"),
    actorUserId: v.id("users"),
    idempotencyKey: v.string(),
    intentDigest: v.string(),
    outcomes: v.array(bulkCertificationOutcome),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
