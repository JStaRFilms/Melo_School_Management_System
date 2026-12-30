import { defineTable } from "convex/server";
import { v } from "convex/values";

export const v2ParentOnboarding = {
  // One reviewed, idempotent queue request. Setup links live on schoolInvitations (hashed at rest).
  parentOnboardingBatches: defineTable({
    schoolId: v.id("schools"),
    actorId: v.id("users"),
    idempotencyKey: v.string(),
    reviewedVersion: v.string(),
    queuedCount: v.number(),
    createdAt: v.number(),
  }).index("by_school", ["schoolId"]).index("by_school_and_key", ["schoolId", "idempotencyKey"]),
};
