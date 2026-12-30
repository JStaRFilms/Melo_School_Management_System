import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { agentMcpExecutionMode, agentMcpScope } from "../schema/v2AgentControl";
import { operationDigest, requiredText } from "./admissionsOpsSupport";
import { recordAuditEventHelper } from "./academic/audit";
import { resolveMembershipForVerifiedIdentity } from "./academic/auth";
import { evaluateEffectiveCapabilities, isMembershipProprietor, isPermissionManaged } from "./academic/rbac";
import { canViewAgentAudit } from "./agentChangeSetAccess";
import { availableMcpTools } from "./agentMcpTools";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";

const scope = { schoolId: v.id("schools"), branchId: v.optional(v.id("schools")) };
const scopeInput = v.object(scope);
const issueArgs = {
  ...scope, label: v.string(), scopes: v.array(agentMcpScope), ttlHours: v.number(),
  executionMode: v.optional(agentMcpExecutionMode),
};
const revokeArgs = { ...scope, credentialId: v.id("agentMcpCredentials"), reason: v.optional(v.string()) };
const requestKey = { idempotencyKey: v.string() };
const limiter = new RateLimiter(components.rateLimiter, {
  mcpCredentialIssue: { kind: "fixed window", rate: 5, period: 60 * MINUTE },
  mcpRequest: { kind: "fixed window", rate: 30, period: MINUTE },
});

type Credential = Doc<"agentMcpCredentials">;
type Identity = Credential["issuerIdentity"];
export const mcpTokenFormat = /^melo_mcp_[0-9a-f]{64}$/;
export const agentMcpEnabled = () => process.env.MELO_AGENT_MCP_ENABLED === "true";
export const mcpSecretDigest = operationDigest;

type AuditCredential = Pick<Credential, "_id" | "schoolId" | "issuedForPersonId" | "issuedForMembershipId">;
export function auditMcp(ctx: MutationCtx, credential: AuditCredential, action: string,
  outcome: "success" | "denied" | "failed", safeSummary: string,
  actor: { personId: Id<"persons">; membershipId: Id<"branchMemberships"> } = {
    personId: credential.issuedForPersonId, membershipId: credential.issuedForMembershipId,
  }) {
  return recordAuditEventHelper(ctx, {
    schoolId: credential.schoolId, actorKind: "user", actorPersonId: actor.personId,
    actorMembershipId: actor.membershipId, actorEmailSnapshot: "", module: "operations",
    action, targetType: "agentMcpCredentials", targetId: credential._id, outcome, safeSummary,
  });
}

async function managedActor(ctx: QueryCtx, schoolId: Id<"schools">, identity: Identity) {
  const actor = await resolveMembershipForVerifiedIdentity(ctx, schoolId, identity);
  if (actor.isPlatformAdmin || !actor.membershipId || !actor.personId || !await isPermissionManaged(ctx, actor))
    throw new ConvexError("An active, permission-managed school membership is required.");
  return { ...actor, personId: actor.personId, membershipId: actor.membershipId };
}

export async function activeMcpCredentialActor(ctx: QueryCtx, credential: Credential, now: number) {
  if (credential.revocation || credential.expiresAt <= now ||
      (credential.branchId !== undefined && credential.branchId !== credential.schoolId)) return null;
  try {
    const actor = await managedActor(ctx, credential.schoolId, credential.issuerIdentity);
    if (actor.membershipId !== credential.issuedForMembershipId || actor.personId !== credential.issuedForPersonId) return null;
    const membership = await ctx.db.get(actor.membershipId);
    if (!membership || (credential.executionMode === "auto_apply_reversible" && !await isMembershipProprietor(ctx, membership))) return null;
    return { ...actor, effectiveCapabilities: await evaluateEffectiveCapabilities(ctx, actor.membershipId) };
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return null;
  }
}

export function limitMcpRequest(ctx: MutationCtx, actor: { schoolId: Id<"schools">; personId: Id<"persons"> }) {
  return limiter.limit(ctx, "mcpRequest", { key: `${actor.schoolId}:${actor.personId}` });
}

async function requireActor(ctx: QueryCtx, { schoolId, branchId }: Infer<typeof scopeInput>) {
  if (branchId !== undefined && branchId !== schoolId) throw new ConvexError("Select the school workspace for this branch.");
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Sign in required.");
  const { tokenIdentifier, issuer, subject } = identity;
  const issuerIdentity = { tokenIdentifier, issuer, subject };
  const actor = await managedActor(ctx, schoolId, issuerIdentity);
  const membership = await ctx.db.get(actor.membershipId);
  return { ...actor, issuerIdentity, isProprietor: Boolean(membership && await isMembershipProprietor(ctx, membership)) };
}

export const getAgentControlOverview = query({
  args: scope,
  returns: v.object({ enabled: v.boolean(), isProprietor: v.boolean(), canIssueCredentials: v.boolean(), canViewActivity: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx, args);
    const enabled = agentMcpEnabled();
    const effectiveCapabilities = await evaluateEffectiveCapabilities(ctx, actor.membershipId);
    const billingEnabled = enabled && await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "billing");
    return {
      enabled,
      isProprietor: actor.isProprietor,
      canIssueCredentials: enabled && availableMcpTools(["read", "academics", "people", "finance", "operations"], effectiveCapabilities, billingEnabled).length > 0,
      canViewActivity: await canViewAgentAudit(ctx, { membershipId: actor.membershipId, effectiveCapabilities }),
    };
  },
});

const issueInput = v.object(issueArgs);
async function reviewIssue(ctx: QueryCtx, args: Infer<typeof issueInput>) {
  if (!agentMcpEnabled()) throw new ConvexError("Agent Control credentials are not enabled.");
  const actor = await requireActor(ctx, args);
  const label = requiredText(args.label, "Credential name", 80);
  const scopes = [...new Set(args.scopes)].sort();
  if (!scopes.length || scopes.length !== args.scopes.length) throw new ConvexError("Choose one or more distinct scopes.");
  const { ttlHours } = args;
  if (!Number.isSafeInteger(ttlHours) || ttlHours < 1 || ttlHours > 2160)
    throw new ConvexError("Credential lifetime must be a whole number between 1 and 2160 hours.");
  const executionMode = args.executionMode ?? "approval_required";
  if (executionMode === "auto_apply_reversible" && !actor.isProprietor)
    throw new ConvexError("Only the school proprietor can choose automatic reversible changes.");
  const billingEnabled = await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "billing");
  if (!availableMcpTools(scopes, await evaluateEffectiveCapabilities(ctx, actor.membershipId), billingEnabled).length)
    throw new ConvexError("None of these scopes grants access to a tool with your current permissions.");
  return { actor, label, scopes, ttlHours, executionMode };
}

export const previewIssueMcpCredential = query({
  args: issueArgs,
  handler: async (ctx, args) => {
    const { label, scopes, ttlHours, executionMode } = await reviewIssue(ctx, args);
    return { label, scopes, ttlHours, executionMode };
  },
});

export const registerMcpCredential = internalMutation({
  args: { ...issueArgs, ...requestKey, secretDigest: v.string(), tokenPrefix: v.string() },
  handler: async (ctx, args) => {
    const { actor, label, scopes, ttlHours, executionMode } = await reviewIssue(ctx, args);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const prior = await ctx.db.query("agentMcpCredentials").withIndex("by_school_and_idempotency_key", (q) =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (prior) {
      if (prior.issuedForMembershipId !== actor.membershipId || prior.issuedForPersonId !== actor.personId ||
          prior.issuerIdentity.tokenIdentifier !== actor.issuerIdentity.tokenIdentifier || prior.branchId !== args.branchId ||
          prior.label !== label || prior.ttlHours !== ttlHours || prior.executionMode !== executionMode ||
          JSON.stringify(prior.scopes) !== JSON.stringify(scopes))
        throw new ConvexError("This request key has already been used for a different request.");
      return { credentialId: prior._id, expiresAt: prior.expiresAt, created: false };
    }
    if (!(await limiter.limit(ctx, "mcpCredentialIssue", { key: `${actor.schoolId}:${actor.personId}` })).ok) return null;
    const expiresAt = Date.now() + ttlHours * 60 * MINUTE;
    const credentialId = await ctx.db.insert("agentMcpCredentials", {
      schoolId: actor.schoolId, branchId: args.branchId, issuedForMembershipId: actor.membershipId,
      issuedForPersonId: actor.personId, issuerIdentity: actor.issuerIdentity, label, scopes, ttlHours, executionMode,
      secretDigest: args.secretDigest, tokenPrefix: args.tokenPrefix, idempotencyKey, expiresAt,
    });
    await auditMcp(ctx, { _id: credentialId, schoolId: actor.schoolId, issuedForPersonId: actor.personId,
      issuedForMembershipId: actor.membershipId }, "agent_mcp.credential.issue", "success", "Issued an Agent Control credential.");
    return { credentialId, expiresAt, created: true };
  },
});

export const issueMcpCredential = action({
  args: { ...issueArgs, ...requestKey },
  returns: v.object({ credentialId: v.id("agentMcpCredentials"), expiresAt: v.number(), token: v.union(v.string(), v.null()) }),
  handler: async (ctx, args): Promise<{ credentialId: Id<"agentMcpCredentials">; expiresAt: number; token: string | null }> => {
    if (!agentMcpEnabled()) throw new ConvexError("Agent Control credentials are not enabled.");
    const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const token = `melo_mcp_${randomHex}`;
    const result = await ctx.runMutation(internal.functions.agentControlCredentials.registerMcpCredential,
      { ...args, secretDigest: await mcpSecretDigest(token), tokenPrefix: token.slice(0, 14) });
    if (!result) throw new ConvexError("Too many credentials issued. Try again later.");
    return { credentialId: result.credentialId, expiresAt: result.expiresAt, token: result.created ? token : null };
  },
});

const revokeInput = v.object(revokeArgs);
async function reviewRevoke(ctx: QueryCtx, args: Infer<typeof revokeInput>) {
  const actor = await requireActor(ctx, args);
  const row = await ctx.db.get(args.credentialId);
  if (!row || row.schoolId !== actor.schoolId || (!actor.isProprietor && row.issuedForMembershipId !== actor.membershipId))
    throw new ConvexError("Credential not found in this school.");
  const reason = args.reason === undefined ? undefined : requiredText(args.reason, "Revocation reason", 240);
  return { actor, row, reason };
}

export const previewRevokeMcpCredential = query({
  args: revokeArgs,
  handler: async (ctx, args) => {
    const { row } = await reviewRevoke(ctx, args);
    return { credentialId: row._id, label: row.label, revoked: Boolean(row.revocation) };
  },
});

export const revokeMcpCredential = mutation({
  args: { ...revokeArgs, ...requestKey },
  handler: async (ctx, args) => {
    const { actor, row, reason } = await reviewRevoke(ctx, args);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const prior = await ctx.db.query("agentMcpCredentials").withIndex("by_school_and_revocation_key", (q) =>
      q.eq("schoolId", args.schoolId).eq("revocation.idempotencyKey", idempotencyKey)).unique();
    if (prior && (prior._id !== row._id || prior.revocation?.personId !== actor.personId || prior.revocation?.reason !== reason))
      throw new ConvexError("This request key has already been used for a different request.");
    // An already revoked credential stays revoked even if a different reviewer retries.
    if (row.revocation) return { credentialId: row._id, replayed: true };
    await ctx.db.patch(row._id, { revocation: { personId: actor.personId, at: Date.now(), reason, idempotencyKey } });
    await auditMcp(ctx, row, "agent_mcp.credential.revoke", "success", "Revoked an Agent Control credential.", actor);
    return { credentialId: row._id, replayed: false };
  },
});

export const listMcpCredentials = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx, args);
    if (!Number.isSafeInteger(args.paginationOpts.numItems) || args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 50)
      throw new ConvexError("Request between 1 and 50 credentials per page.");
    const rows = ctx.db.query("agentMcpCredentials").withIndex("by_school", (q) => q.eq("schoolId", actor.schoolId));
    const visible = actor.isProprietor ? rows : rows.filter((q) => q.eq(q.field("issuedForMembershipId"), actor.membershipId));
    const page = await visible.order("desc").paginate({ ...args.paginationOpts, maximumRowsRead: 200, maximumBytesRead: 1_000_000 });
    return { ...page, page: page.page.map((row) => ({
      credentialId: row._id, branchId: row.branchId, label: row.label, scopes: row.scopes, executionMode: row.executionMode,
      tokenPrefix: row.tokenPrefix, issuedAt: row._creationTime, expiresAt: row.expiresAt,
      lastUsedAt: row.lastUsedAt ?? null, revokedAt: row.revocation?.at ?? null,
    })) };
  },
});
