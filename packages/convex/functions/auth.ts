import { internalAction, query, type QueryCtx } from "../_generated/server";
import { authComponent } from "../betterAuth";
import { createAuth } from "../betterAuth";
import { ConvexError, v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { WorkspaceAccessSummary } from "../../shared/src/workspace-access";
import {
  getAuthenticatedSchoolMembership,
  resolveLegacyViewer,
  resolveMembershipDetailsForVerifiedIdentity,
} from "./academic/auth";
import {
  CAPABILITY_CATALOG,
  evaluateMembershipRbacSnapshot,
  requireCapability,
} from "./academic/rbac";
import { isTrustedLegacySubjectIssuer } from "./academic/identityResolver";

export const { getAuthUser } = authComponent.clientApi();

const archivedAccountMessage = "This account has been archived and can no longer access Melo. Sign out to switch to another account, or contact your school administrator.";

async function hasArchivedLegacyWorkspace(
  ctx: QueryCtx,
  tokenIdentifier: string,
  trustedSubject: string | null,
  schoolId?: Id<"schools">,
): Promise<boolean> {
  const byToken = ctx.db.query("users")
    .withIndex("by_auth_token_identifier_and_archived", (q) =>
      q.eq("authTokenIdentifier", tokenIdentifier).eq("isArchived", true));
  if (await (schoolId ? byToken.filter((q) => q.eq(q.field("schoolId"), schoolId)) : byToken).first()) return true;

  if (!trustedSubject) return false;
  const bySubject = ctx.db.query("users")
    .withIndex("by_auth_and_archived", (q) => q.eq("authId", trustedSubject).eq("isArchived", true))
    .filter((q) => q.eq(q.field("authTokenIdentifier"), undefined));
  return Boolean(await (schoolId ? bySubject.filter((q) => q.eq(q.field("schoolId"), schoolId)) : bySubject).first());
}

async function resolveViewerAccess(
  ctx: QueryCtx,
  requestedSchoolId: Id<"schools"> | undefined,
  identity: Awaited<ReturnType<QueryCtx["auth"]["getUserIdentity"]>>,
): Promise<WorkspaceAccessSummary> {
  if (!identity) return { state: "unauthenticated" };
  try {
    // Preserve the historical default when available; never rewrite users.schoolId.
    const people = await ctx.db.query("persons")
      .withIndex("by_token_identifier", (q) => q.eq("authTokenIdentifier", identity.tokenIdentifier)).take(2);
    if (people.length > 1) return { state: "reconciliation_required", message: "Ambiguous canonical identity" };
    const person = people[0] ?? null;
    if (person?.status === "archived") {
      return { state: "forbidden", message: archivedAccountMessage };
    }
    if (person?.status === "suspended") {
      return { state: "forbidden", message: "This account has been suspended. Sign out or contact your school administrator." };
    }
    if (person?.identityReconciliationState === "reconciliation_required") {
      return { state: "reconciliation_required", message: "Identity or branch mapping requires review" };
    }
    const trustedLegacyIssuer = isTrustedLegacySubjectIssuer(identity.issuer);
    // Multiple branch projections can be valid for canonical users. Do not choose one arbitrarily.
    let legacy: Awaited<ReturnType<typeof resolveLegacyViewer>> = null;
    let canonicalDefaultSchoolId: Id<"schools"> | null = null;
    if (person) {
      const [legacyMatches, memberships] = await Promise.all([
        ctx.db.query("users")
          .withIndex("by_auth_token_identifier", (q) => q.eq("authTokenIdentifier", identity.tokenIdentifier)).take(2),
        ctx.db.query("branchMemberships")
          .withIndex("by_person_and_status", (q) => q.eq("personId", person._id).eq("status", "active")).take(101),
      ]);
      const defaults = memberships.filter((membership) => membership.isDefaultBranch);
      if (memberships.length <= 100 && defaults.length === 1) canonicalDefaultSchoolId = defaults[0].schoolId;
      else if (memberships.length === 1) canonicalDefaultSchoolId = memberships[0].schoolId;

      if (legacyMatches.length === 1 && !legacyMatches[0].isArchived) {
        legacy = legacyMatches[0];
      } else if (legacyMatches.length > 1 || (legacyMatches.length === 0 && !trustedLegacyIssuer)) {
        legacy = null;
      } else {
        legacy = await resolveLegacyViewer(ctx, { exactTokenOnly: false });
      }
    } else {
      legacy = await resolveLegacyViewer(ctx, { exactTokenOnly: !trustedLegacyIssuer });
      if (!legacy) {
        // The active resolver deliberately excludes archived rows. Use them only for the denial message.
        if (await hasArchivedLegacyWorkspace(
          ctx, identity.tokenIdentifier, trustedLegacyIssuer ? identity.subject : null, requestedSchoolId,
        )) {
          return { state: "forbidden", message: archivedAccountMessage };
        }
        if (!trustedLegacyIssuer) {
          return { state: "reconciliation_required", message: "Identity or branch mapping requires review" };
        }
      }
    }
    const schoolId = requestedSchoolId ?? legacy?.schoolId ?? canonicalDefaultSchoolId ?? undefined;
    if (!schoolId) return { state: "reconciliation_required", message: "Select an explicitly reviewed branch membership" };
    const details = await resolveMembershipDetailsForVerifiedIdentity(ctx, schoolId, identity, {
      preloaded: {
        person,
        personLoaded: true,
        ...(legacy ? { legacyUser: legacy } : {}),
      },
    });
    const { context, school, membership, user } = details;
    const isAdmin = user?.role === "admin" || user?.isSchoolAdmin === true;
    // Older APIs can resolve different defaults. Do not mount legacy pages when
    // a canonical default and the surviving legacy projection disagree.
    const effectiveDefaultSchoolId = legacy && canonicalDefaultSchoolId && legacy.schoolId !== canonicalDefaultSchoolId
      ? null
      : legacy?.schoolId ?? canonicalDefaultSchoolId;
    let isProprietor = false;
    let effectiveCapabilities: string[];
    let permissionManaged: boolean;
    if (context.isPlatformAdmin) {
      effectiveCapabilities = [];
      permissionManaged = true;
    } else if (membership) {
      const snapshot = await evaluateMembershipRbacSnapshot(ctx, {
        membership,
        school,
        person: details.person,
        user,
      });
      isProprietor = snapshot.isProprietor;
      effectiveCapabilities = snapshot.effectiveCapabilities;
      permissionManaged = snapshot.permissionManaged;
    } else {
      effectiveCapabilities =
        user &&
        !user.isArchived &&
        user.employmentStatus !== "departed" &&
        (user.role === "admin" || user.isSchoolAdmin === true)
          ? [...CAPABILITY_CATALOG]
          : [];
      permissionManaged = false;
    }
    return {
      state: "ready",
      ...(user && !context.isPlatformAdmin ? { viewerName: user.name } : {}),
      branch: { schoolId: school._id, name: school.name, slug: school.slug, status: school.status ?? "active" },
      membership: membership ? {
        membershipId: membership._id,
        personId: membership.personId,
        displayTitle: membership.displayTitle ?? null,
        isProprietor,
      } : null,
      displayTitle: membership?.displayTitle ?? null,
      effectiveCapabilities,
      compatibility: {
        mode: context.isPlatformAdmin ? "platform" : membership ? "canonical" : "legacy_default",
        legacyUserId: user?._id ?? null,
        legacyRole: user?.role ?? null,
        legacyIsSchoolAdmin: isAdmin,
        adminParity: isAdmin ? "review_required" : "not_applicable",
        permissionManaged,
        legacyDefaultSchoolId: effectiveDefaultSchoolId,
      },
      teacherAssignments: { source: "domain_checks_required", legacyTeacherId: user?.role === "teacher" ? user._id : null },
    };
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    const data: unknown = error.data;
    const code = typeof data === "object" && data !== null && "code" in data ? data.code : null;
    if (code === "WORKSPACE_SUSPENDED") return { state: "suspended", message: "School workspace suspended" };
    if (code === "ACCOUNT_ARCHIVED") return { state: "forbidden", message: archivedAccountMessage };
    if (code === "FORBIDDEN") return { state: "forbidden", message: "No active access to this workspace" };
    return { state: "reconciliation_required", message: "Identity or branch mapping requires review" };
  }
}

/** Single subscription for navigation/route gates. Does not authorize domain operations. */
export const getViewerAccess = query({
  args: { schoolId: v.optional(v.id("schools")) },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    const access = await resolveViewerAccess(ctx, args.schoolId, identity);
    return typeof identity?.sessionId === "string"
      ? { ...access, authSessionId: identity.sessionId }
      : access;
  },
});

/** Backward-compatible projection; default reads stay on the exact legacy default. */
export const getViewerContext = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    capability: v.optional(v.string()),
    capabilities: v.optional(v.array(v.string())),
    legacyOperation: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    const access = await resolveViewerAccess(ctx, args.schoolId, identity);
    if (access.state !== "ready" || !access.compatibility.legacyUserId) return null;
    if (!args.schoolId && access.compatibility.legacyDefaultSchoolId !== access.branch.schoolId) return null;
    const userId = ctx.db.normalizeId("users", access.compatibility.legacyUserId);
    const appUser = userId ? await ctx.db.get(userId) : null;
    if (!appUser || access.compatibility.mode === "platform") return null;
    if (args.capability && args.capabilities) throw new ConvexError("Choose one operation capability contract");
    const requestedCapabilities = args.capabilities ?? (args.capability ? [args.capability] : []);
    if (requestedCapabilities.length > 0) {
      const capabilities = requestedCapabilities.map((requested) => {
        const capability = CAPABILITY_CATALOG.find(cap => cap === requested);
        if (!capability) throw new ConvexError("Unknown operation capability");
        return capability;
      });
      const schoolId = args.schoolId ?? appUser.schoolId;
      if (appUser.schoolId !== schoolId) return null;
      await getAuthenticatedSchoolMembership(ctx, { schoolId, capability: capabilities });
      if (args.schoolId) await requireCapability(ctx, schoolId, capabilities);
    } else if (args.legacyOperation) {
      await getAuthenticatedSchoolMembership(ctx, { schoolId: appUser.schoolId });
    }
    return {
      authUserId: identity?.subject,
      appUserId: appUser._id,
      email: appUser.email,
      name: appUser.name,
      role: appUser.role,
      isSchoolAdmin: appUser.role === "admin" || appUser.isSchoolAdmin === true,
      schoolId: appUser.schoolId,
    };
  },
});

export const getPlatformViewerContext = query({
  args: {},
  handler: async (ctx) => {
    const authUser = await authComponent.safeGetAuthUser(ctx);
    if (!authUser) {
      return null;
    }

    const platformAdmin = await ctx.db
      .query("platformAdmins")
      .withIndex("by_auth", (q: any) => q.eq("authId", authUser._id))
      .unique();

    if (!platformAdmin || !platformAdmin.isActive) {
      return null;
    }

    return {
      authUserId: authUser._id,
      appUserId: null,
      email: authUser.email,
      name: authUser.name,
      role: "platformAdmin",
      schoolId: null,
    };
  },
});

export const rotateKeysForStaticConfig = internalAction({
  args: {},
  returns: v.array(
    v.object({
      publicKey: v.string(),
      privateKey: v.string(),
      createdAt: v.number(),
      id: v.string(),
      alg: v.optional(v.string()),
      expiresAt: v.optional(v.number()),
      crv: v.optional(v.string()),
    })
  ),
  handler: async (ctx) => {
    const auth = createAuth(ctx);
    return await auth.api.rotateKeys();
  },
});
