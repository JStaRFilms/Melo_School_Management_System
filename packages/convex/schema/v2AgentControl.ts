import { defineTable } from "convex/server";
import { v } from "convex/values";

export const agentMcpScope = v.union(
  v.literal("read"), v.literal("academics"), v.literal("people"), v.literal("finance"), v.literal("operations"),
);
export const agentMcpExecutionMode = v.union(v.literal("approval_required"), v.literal("auto_apply_reversible"));

export const v2AgentControl = {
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
