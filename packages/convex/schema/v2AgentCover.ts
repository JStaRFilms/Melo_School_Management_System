import { defineTable } from "convex/server";
import { v } from "convex/values";

export const agentCoverDecision = v.union(v.literal("approved"), v.literal("rejected"));
export const agentCoverState = v.union(v.literal("pending"), agentCoverDecision);

export const v2AgentCover = {
  agentCoverCredentials: defineTable({
    schoolId: v.id("schools"),
    issuedForMembershipId: v.id("branchMemberships"),
    issuedForPersonId: v.id("persons"),
    issuerIdentity: v.object({ tokenIdentifier: v.string(), issuer: v.string(), subject: v.string() }),
    label: v.string(),
    secretDigest: v.string(),
    idempotencyKey: v.string(),
    expiresAt: v.number(),
    revocation: v.optional(v.object({ personId: v.id("persons"), at: v.number() })),
  }).index("by_school", ["schoolId"])
    .index("by_secret_digest", ["secretDigest"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),

  agentCoverProposals: defineTable({
    schoolId: v.id("schools"),
    credentialId: v.id("agentCoverCredentials"),
    slotId: v.id("classTimetableSlots"),
    expectedSlotVersion: v.number(),
    coverTeacherId: v.id("users"),
    idempotencyKey: v.string(),
    status: agentCoverState,
    decision: v.optional(v.object({
      personId: v.id("persons"), at: v.number(), reason: v.string(),
    })),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
