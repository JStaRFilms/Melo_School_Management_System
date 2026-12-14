import { verifyPassword } from "better-auth/crypto";
import { ConvexError, v } from "convex/values";
import { components } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "../../_generated/server";
import { revokeBetterAuthSessions } from "../../betterAuth";
import { isMaintenanceReplay, makeReviewToken, recordMaintenanceBatch } from "./auditMaintenance";
import { readRetiredPortalPassword } from "./retiredPortalPassword";

const argsValidator = v.object({ schoolId: v.id("schools"), cursor: v.union(v.string(), v.null()) });
const OPERATION = "legacy_portal_credentials";

async function hasExclusivePortalBinding(ctx: QueryCtx, user: Doc<"users">, email: string) {
  const issuer = process.env.CONVEX_SITE_URL?.trim().replace(/\/$/, "");
  if (!issuer) throw new ConvexError("Authentication issuer is not configured.");
  const token = `${issuer}|${user.authId}`;
  if ((user.authTokenIdentifier && user.authTokenIdentifier !== token) || user.credentialOperationLock ||
    (user.portalAccount && (user.portalAccount.state !== "provisioned" || user.portalAccount.authId !== user.authId))) return false;

  const [aliases, tokenAliases, people, platformSubject, platformToken, platformEmail] = await Promise.all([
    ctx.db.query("users").withIndex("by_auth", (q) => q.eq("authId", user.authId)).take(2),
    ctx.db.query("users").withIndex("by_auth_token_identifier", (q) => q.eq("authTokenIdentifier", token)).take(2),
    ctx.db.query("persons").withIndex("by_token_identifier", (q) => q.eq("authTokenIdentifier", token)).take(2),
    ctx.db.query("platformAdmins").withIndex("by_auth", (q) => q.eq("authId", user.authId)).first(),
    ctx.db.query("platformAdmins").withIndex("by_auth_token_identifier", (q) => q.eq("authTokenIdentifier", token)).first(),
    ctx.db.query("platformAdmins").withIndex("by_email", (q) => q.eq("email", email)).first(),
  ]);
  // Invalidation revokes the authentication account, not just one school's portal access.
  // Do not change shared or ambiguous identities as part of a single-school batch.
  if (aliases.length !== 1 || aliases[0]._id !== user._id || tokenAliases.some((row) => row._id !== user._id) ||
    people.some((person) => person._id !== user.personId) || platformSubject || platformToken || platformEmail) return false;

  if (user.personId) {
    const personId = user.personId;
    const [person, memberships, projections, group] = await Promise.all([
      ctx.db.get(personId),
      ctx.db.query("branchMemberships").withIndex("by_person_and_school", (q) => q.eq("personId", personId)).take(2),
      ctx.db.query("users").withIndex("by_person", (q) => q.eq("personId", personId)).take(2),
      ctx.db.query("schoolGroups").withIndex("by_proprietor", (q) => q.eq("proprietorPersonId", personId)).first(),
    ]);
    if (!person || person.status !== "active" || person.credentialResetLock ||
      person.identityReconciliationState === "reconciliation_required" ||
      (person.authTokenIdentifier && person.authTokenIdentifier !== token) ||
      projections.length !== 1 || memberships.length > 1 || group) return false;
    const membership = memberships[0];
    if (membership) {
      if (membership.schoolId !== user.schoolId || membership.legacyUserId !== user._id) return false;
      const [role, grant] = await Promise.all([
        ctx.db.query("membershipRoleAssignments").withIndex("by_membership", (q) => q.eq("membershipId", membership._id)).first(),
        ctx.db.query("membershipDirectGrants").withIndex("by_membership", (q) => q.eq("membershipId", membership._id)).first(),
      ]);
      if (role || grant) return false;
    }
  } else if (await ctx.db.query("branchMemberships").withIndex("by_legacy_user", (q) => q.eq("legacyUserId", user._id)).first()) {
    return false;
  }
  return true;
}

async function reviewLegacyPortalCredentials(ctx: QueryCtx, args: typeof argsValidator.type) {
  if (!await ctx.db.get(args.schoolId)) throw new ConvexError("School not found");
  const preset = await readRetiredPortalPassword();
  // Cap both identity reads and expensive scrypt checks, even on a school with no portal accounts.
  const { page, continueCursor, isDone } = await ctx.db.query("users")
    .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).paginate({ cursor: args.cursor, numItems: 2 });
  const matches: { userId: Doc<"users">["_id"]; authId: string; accountId: string; synthetic: boolean }[] = [];
  let totalScanned = 0;
  let skippedAlreadyChangedCount = 0;
  let skippedSharedOrPrivilegedCount = 0;
  let skippedUnverifiableCount = 0;
  for (const user of page) {
    if (user.role !== "student" && user.role !== "parent") continue;
    const accounts = await ctx.runQuery(components.betterAuth.adapter.findMany, {
      model: "account", where: [{ field: "providerId", value: "credential" }, { field: "userId", value: user.authId }],
      paginationOpts: { cursor: null, numItems: 2 },
    });
    const account: unknown = accounts.page[0];
    if (!account || typeof account !== "object" || !("password" in account) || typeof account.password !== "string") continue;
    totalScanned++;
    if (user.isSchoolAdmin || user.isArchived || accounts.page.length !== 1 || !accounts.isDone ||
      !await hasExclusivePortalBinding(ctx, user, user.email.trim().toLowerCase())) {
      skippedSharedOrPrivilegedCount++;
      continue;
    }
    const authUser: unknown = await ctx.runQuery(components.betterAuth.adapter.findOne, {
      model: "user", where: [{ field: "_id", value: user.authId }],
    });
    const email = user.email.trim().toLowerCase();
    if (!("_id" in account) || typeof account._id !== "string" || !authUser || typeof authUser !== "object" ||
      !("email" in authUser) || typeof authUser.email !== "string" || authUser.email.trim().toLowerCase() !== email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[\da-f]{32}:[\da-f]{128}$/i.test(account.password)) {
      skippedUnverifiableCount++;
      continue;
    }
    // Better Auth uses this same verifier for an email/password sign-in.
    if (await verifyPassword({ hash: account.password, password: preset })) {
      matches.push({ userId: user._id, authId: user.authId, accountId: account._id, synthetic: email.endsWith(".local") });
    } else {
      skippedAlreadyChangedCount++;
    }
  }
  const matchedSyntheticLocalCount = matches.filter((match) => match.synthetic).length;
  return { matches, summary: { totalScanned, matchedTotal: matches.length,
    matchedRealEmailCount: matches.length - matchedSyntheticLocalCount, matchedSyntheticLocalCount,
    skippedAlreadyChangedCount, skippedSharedOrPrivilegedCount, skippedUnverifiableCount,
    nextCursor: continueCursor, isDone, reviewToken: await makeReviewToken([args.schoolId, args.cursor, matches]) } };
}

// Internal only: manual execution by a deployment operator. Never scheduled.
export const previewLegacyDefaultPortalCredentials = internalQuery({
  args: argsValidator.fields,
  handler: async (ctx, args) => (await reviewLegacyPortalCredentials(ctx, args)).summary,
});

export const invalidateLegacyDefaultPortalCredentials = internalMutation({
  args: argsValidator.extend({ confirmation: v.literal("INVALIDATE_LEGACY_PORTAL_CREDENTIALS"), idempotencyKey: v.string(), reviewToken: v.string() }).fields,
  handler: async (ctx, { schoolId, cursor, idempotencyKey, reviewToken }) => {
    const batch = { schoolId, idempotencyKey, reviewToken };
    if (await isMaintenanceReplay(ctx, OPERATION, batch)) return { replayed: true, invalidated: 0 };
    const { matches, summary } = await reviewLegacyPortalCredentials(ctx, { schoolId, cursor });
    if (summary.reviewToken !== reviewToken) throw new ConvexError("The matching accounts changed. Run the preview again.");
    const now = Date.now();
    for (const match of matches) {
      // Keep the credential account and user IDs so both reset paths still work.
      await ctx.runMutation(components.betterAuth.adapter.updateOne, {
        input: { model: "account", where: [{ field: "_id", value: match.accountId }], update: { password: null, updatedAt: now } },
      });
      await ctx.db.patch("users", match.userId, { portalSessionsRevokedAt: now });
    }
    // Better Auth refreshes its Convex JWT from the component session, not a separate refresh-token table.
    await revokeBetterAuthSessions(ctx, new Set(matches.map((match) => match.authId)));
    await recordMaintenanceBatch(ctx, OPERATION, batch, "auth",
      `Invalidated ${matches.length} retired portal credentials; ${summary.matchedRealEmailCount} email resets and ${summary.matchedSyntheticLocalCount} school-issued resets needed.`);
    return { replayed: false, invalidated: matches.length };
  },
});
