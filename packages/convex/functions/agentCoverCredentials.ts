import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, internalMutation, mutation, query, type MutationCtx } from "../_generated/server";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import { resolveMembershipForVerifiedIdentity } from "./academic/auth";
import { recordAuditEventHelper } from "./academic/audit";
import { evaluateEffectiveCapabilities, isPermissionManaged, type PermissionCapability } from "./academic/rbac";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";

const requireCoverCredentialAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["mondayOps"], ...capabilities);

export const coverCapability = "academic.timetables.manage";
export const coverCredentialLifetime = 24 * 60 * MINUTE;
const limiter = new RateLimiter(components.rateLimiter, {
  coverCredentialIssue: { kind: "fixed window", rate: 5, period: 60 * MINUTE },
  coverRequest: { kind: "fixed window", rate: 30, period: MINUTE },
});
const issueArgs = { ...scope, label: v.string() };
const revokeArgs = { ...scope, credentialId: v.id("agentCoverCredentials") };
const key = { idempotencyKey: v.string() };

export function coverAgentEnabled() {
  return process.env.MELO_AGENT_COVER_ENABLED === "true";
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function coverSecretDigest(secret: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
}

export function auditCoverAgent(ctx: MutationCtx, actor: { schoolId: Id<"schools">; personId: Id<"persons">; membershipId: Id<"branchMemberships"> },
  event: { action: string; targetType: "agentCoverCredentials" | "agentCoverProposals"; targetId: string; outcome: "success" | "denied"; safeSummary: string }) {
  return recordAuditEventHelper(ctx, { schoolId: actor.schoolId, actorKind: "user", actorPersonId: actor.personId,
    actorMembershipId: actor.membershipId, actorEmailSnapshot: "", module: "operations", ...event });
}

export async function activeCredentialActor(ctx: ReadCtx, credential: Doc<"agentCoverCredentials">, now?: number) {
  if (credential.revocation || (now !== undefined && credential.expiresAt <= now)) return null;
  if (!await isSchoolModuleEnabledForSchool(ctx, credential.schoolId, "mondayOps")) return null;
  try {
    const actor = await resolveMembershipForVerifiedIdentity(ctx, credential.schoolId, credential.issuerIdentity);
    if (actor.isPlatformAdmin || actor.membershipId !== credential.issuedForMembershipId || actor.personId !== credential.issuedForPersonId ||
        !await isPermissionManaged(ctx, actor) || !(await evaluateEffectiveCapabilities(ctx, actor.membershipId)).includes(coverCapability)) return null;
    return { schoolId: actor.schoolId, personId: actor.personId, membershipId: actor.membershipId };
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return null;
  }
}

export async function limitCoverCall(ctx: MutationCtx, actor: NonNullable<Awaited<ReturnType<typeof activeCredentialActor>>>) {
  // Issuing another credential cannot reset the caller's quota.
  return (await limiter.limit(ctx, "coverRequest", { key: `${actor.schoolId}:${actor.personId}` })).ok;
}

export const previewIssueCredential = query({
  args: issueArgs,
  handler: async (ctx, args) => {
    await requireCoverCredentialAccess(ctx, args, coverCapability);
    return { label: requiredText(args.label, "Credential name", 80), expiresAfterHours: 24, enabled: coverAgentEnabled() };
  },
});

export const registerCredential = internalMutation({
  args: { ...issueArgs, ...key, secretDigest: v.string() },
  handler: async (ctx, args) => {
    if (!coverAgentEnabled()) throw new ConvexError("External class cover requests are not enabled.");
    const actor = await requireCoverCredentialAccess(ctx, args, coverCapability);
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Sign in required.");
    const { tokenIdentifier, issuer, subject } = identity;
    const label = requiredText(args.label, "Credential name", 80);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const prior = await ctx.db.query("agentCoverCredentials").withIndex("by_school_and_idempotency_key", (q) =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (prior) {
      if (prior.issuedForMembershipId !== actor.membershipId || prior.label !== label) throw new ConvexError("This request key has already been used for a different request.");
      return { credentialId: prior._id, expiresAt: prior.expiresAt, created: false };
    }
    if (!(await limiter.limit(ctx, "coverCredentialIssue", { key: `${actor.schoolId}:${actor.personId}` })).ok) {
      // Return rather than throw so the rate limiter's transaction can commit.
      return null;
    }
    const expiresAt = Date.now() + coverCredentialLifetime;
    const credentialId = await ctx.db.insert("agentCoverCredentials", { schoolId: actor.schoolId, issuedForMembershipId: actor.membershipId,
      issuedForPersonId: actor.personId, issuerIdentity: { tokenIdentifier, issuer, subject }, label, expiresAt, secretDigest: args.secretDigest, idempotencyKey });
    await auditCoverAgent(ctx, actor, { action: "agent_cover.credential.issue", targetType: "agentCoverCredentials", targetId: credentialId,
      safeSummary: "Issued a Class Cover proposal credential.", outcome: "success" });
    return { credentialId, expiresAt, created: true };
  },
});

export const issueCredential = action({
  args: { ...issueArgs, ...key },
  returns: v.object({ credentialId: v.id("agentCoverCredentials"), expiresAt: v.number(), token: v.union(v.string(), v.null()) }),
  handler: async (ctx, args): Promise<{ credentialId: Id<"agentCoverCredentials">; expiresAt: number; token: string | null }> => {
    const token = `melo_cover_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const result = await ctx.runMutation(internal.functions.agentCoverCredentials.registerCredential, { ...args, secretDigest: await coverSecretDigest(token) });
    if (!result) throw new ConvexError("Too many credentials issued. Try again later.");
    return { credentialId: result.credentialId, expiresAt: result.expiresAt, token: result.created ? token : null };
  },
});

async function getCredential(ctx: ReadCtx, schoolId: Id<"schools">, credentialId: Id<"agentCoverCredentials">) {
  const credential = await ctx.db.get(credentialId);
  if (!credential || credential.schoolId !== schoolId) throw new ConvexError("Credential not found in this school.");
  return credential;
}

export const previewRevokeCredential = query({
  args: revokeArgs,
  handler: async (ctx, args) => {
    await requireCoverCredentialAccess(ctx, args, coverCapability);
    const row = await getCredential(ctx, args.schoolId, args.credentialId);
    return { credentialId: row._id, label: row.label, revoked: Boolean(row.revocation) };
  },
});

export const revokeCredential = mutation({
  args: { ...revokeArgs, ...key },
  handler: async (ctx, args) => {
    const actor = await requireCoverCredentialAccess(ctx, args, coverCapability);
    const action = "agent_cover.credential.revoke";
    const operation = await startOperation(ctx, actor, "agentCoverCredentials", action, args);
    if (operation.resultId) return { credentialId: operation.resultId, replayed: true };
    const row = await getCredential(ctx, args.schoolId, args.credentialId);
    if (row.revocation) throw new ConvexError("This credential has already been revoked.");
    await ctx.db.patch(row._id, { revocation: { personId: actor.personId, at: Date.now() } });
    await finishOperation(ctx, actor, operation, "agentCoverCredentials", row._id, "operations", action, "Revoked a Class Cover proposal credential.");
    return { credentialId: row._id, replayed: false };
  },
});

export const listCredentials = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireCoverCredentialAccess(ctx, args, coverCapability);
    const result = await ctx.db.query("agentCoverCredentials").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map((row) => ({ credentialId: row._id, label: row.label, expiresAt: row.expiresAt,
      issuedAt: row._creationTime, revokedAt: row.revocation?.at ?? null })) };
  },
});
