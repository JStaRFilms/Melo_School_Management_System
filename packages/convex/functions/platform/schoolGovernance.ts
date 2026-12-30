import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { recordAuditEventHelper } from "../academic/audit";
import { CAPABILITY_CATALOG, normalizeCapability } from "../../../shared/src/capability-contract";
import { ensureFactoryRoleTemplate, permissionRows, proprietorRoleAssignments } from "../academic/rbac";
import { activeStaffMembership, isActiveStaff } from "../staffAttendanceSupport";
import { getAuthenticatedPlatformAdmin } from "./auth";
import { makeReviewToken } from "./auditMaintenance";

export const schoolStartingAuthority = v.union(v.literal("primary_admin"), v.literal("proprietor"));
const governanceSelection = v.object({
  schoolId: v.id("schools"),
  userId: v.id("users"),
  startingAuthority: schoolStartingAuthority,
  displayTitle: v.optional(v.string()),
});
type Selection = Infer<typeof governanceSelection>;
const assignmentAction = "standalone_school_governance_assigned";
const managePermissions = "staff.permissions.manage";
const maxOwnershipMemberships = 1_500;
const primaryAdminRoles = ["principal", "exam_officer", "bursar"] as const;
const operationalCapabilities = [...new Set(CAPABILITY_CATALOG.map(normalizeCapability))].filter(capability =>
  !capability.startsWith("system.") && !capability.startsWith("audit.group.") &&
  ![managePermissions, "assets.group_share.manage", "finance.bank_details.manage", "settings.domains.manage"].includes(capability),
);

function jobTitle(authority: Selection["startingAuthority"], title?: string) {
  return [...(title?.trim() ?? "")].slice(0, 100).join("").trimEnd() ||
    (authority === "proprietor" ? "Proprietor" : "Primary Admin");
}

async function schoolGroupLink(ctx: QueryCtx, schoolId: Id<"schools">) {
  return ctx.db.query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", schoolId)).first();
}

export async function assertStandaloneSchool(ctx: QueryCtx, schoolId: Id<"schools">) {
  if (await schoolGroupLink(ctx, schoolId)) {
    throw new ConvexError("This school belongs to a school group. Manage its governance in Groups (/groups).");
  }
}

export function assertOperationalSchoolRole(role: Doc<"roleTemplates">) {
  if (role.code === "proprietor" || role.capabilities.some(cap => !operationalCapabilities.includes(normalizeCapability(cap)))) {
    throw new ConvexError("This role grants access reserved for the school owner. Choose an operational role.");
  }
}

// Keep legacy user roles and non-governance assignments intact. The management
// marker prevents the old full administrator baseline from coming back later.
export async function applySchoolGovernance(
  ctx: MutationCtx,
  member: Doc<"branchMemberships">,
  authority: Selection["startingAuthority"],
  title: string | undefined,
  reason: string,
) {
  if (authority === "proprietor") await assertStandaloneSchool(ctx, member.schoolId);
  const rows = await permissionRows(ctx, member._id);
  const now = Math.max(Date.now(), member.updatedAt + 1);
  for (const code of authority === "proprietor" ? ["proprietor"] : primaryAdminRoles) {
    const role = await ensureFactoryRoleTemplate(ctx, code);
    if (authority === "primary_admin") assertOperationalSchoolRole(role);
    const existingRole = rows.roles.find(row => row.roleTemplateId === role._id);
    if (authority === "proprietor") {
      for (const assignment of await proprietorRoleAssignments(ctx, member)) {
        if (assignment._id !== existingRole?._id) await ctx.db.delete(assignment._id);
      }
    }
    if (!existingRole) {
      await ctx.db.insert("membershipRoleAssignments", {
        membershipId: member._id, roleTemplateId: role._id, roleTemplateKey: role.code, assignedAt: now,
        standaloneOwnership: authority === "proprietor" ? true : undefined,
      });
    } else if (authority === "proprietor" && !existingRole.standaloneOwnership) {
      await ctx.db.patch(existingRole._id, { standaloneOwnership: true });
    }
  }
  if (authority === "primary_admin") {
    if (!rows.grants.some(row => normalizeCapability(row.capability) === managePermissions)) {
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: member._id, capability: managePermissions, grantedAt: now, reason,
      });
    }
    const ceiling = { allowedCapabilities: operationalCapabilities, updatedAt: now };
    if (rows.ceiling) await ctx.db.patch(rows.ceiling._id, ceiling);
    else await ctx.db.insert("delegationCeilings", { membershipId: member._id, ...ceiling });
  }
  await ctx.db.patch(member._id, {
    displayTitle: jobTitle(authority, title), permissionsManagedAt: member.permissionsManagedAt ?? now, updatedAt: now,
  });
}

async function currentGovernanceAuthority(
  ctx: QueryCtx,
  member: Doc<"branchMemberships">,
): Promise<Selection["startingAuthority"] | null> {
  if ((await proprietorRoleAssignments(ctx, member)).length > 0) return "proprietor";
  if (!member.permissionsManagedAt) return null;

  const { roles, grants, restrictions } = await permissionRows(ctx, member._id);
  if (!grants.some(row => normalizeCapability(row.capability) === managePermissions) ||
    restrictions.some(row => normalizeCapability(row.capability) === managePermissions)) return null;

  const roleCodes = await Promise.all(roles.map(async row => {
    const template = await ctx.db.get(row.roleTemplateId);
    return template?.code ?? row.roleTemplateKey;
  }));
  return primaryAdminRoles.every(code => roleCodes.includes(code)) ? "primary_admin" : null;
}

export const getSchoolGovernanceStaff = query({
  args: { schoolId: v.id("schools"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { schoolId, cursor }) => {
    await getAuthenticatedPlatformAdmin(ctx);
    const school = await ctx.db.get(schoolId);
    if (!school) return null;
    const groupManaged = Boolean(await schoolGroupLink(ctx, schoolId));
    const page = await ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .filter(q => q.and(
        q.or(q.eq(q.field("role"), "admin"), q.eq(q.field("role"), "staff"), q.eq(q.field("role"), "teacher")),
        q.neq(q.field("isArchived"), true), q.neq(q.field("employmentStatus"), "departed"),
      )).paginate({ cursor, numItems: 50, maximumRowsRead: 500 });
    return {
      groupManaged,
      active: school.status !== "pending" && school.status !== "suspended",
      staff: await Promise.all(page.page.map(async user => {
        const { _id, name, email, role } = user;
        const administrator = role === "admin";
        const member = administrator ? await activeStaffMembership(ctx, user) : null;
        return {
          _id, name, email, administrator,
          currentAuthority: member ? await currentGovernanceAuthority(ctx, member) : null,
          displayTitle: member?.displayTitle ?? null,
        };
      })),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

async function reviewAssignment(ctx: QueryCtx, args: Selection) {
  const school = await ctx.db.get(args.schoolId);
  if (!school) throw new ConvexError("School not found.");
  await assertStandaloneSchool(ctx, args.schoolId);
  if (school.status === "suspended" || school.status === "pending") throw new ConvexError("An active school is required.");
  const user = await ctx.db.get(args.userId);
  // Teacher-only account and employment tools must never acquire a path to ownership.
  if (!user || user.schoolId !== args.schoolId || !isActiveStaff(user) || user.role !== "admin") {
    throw new ConvexError("Choose an active school administrator.");
  }
  const member = await activeStaffMembership(ctx, user);
  const person = member ? await ctx.db.get(member.personId) : null;
  if (!member || !person?.authTokenIdentifier || person.authTokenIdentifier !== user.authTokenIdentifier) {
    throw new ConvexError("Verify this administrator’s sign-in identity before changing their governance role.");
  }
  const [people, platformToken, platformSubject] = await Promise.all([
    ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", person.authTokenIdentifier)).take(2),
    ctx.db.query("platformAdmins").withIndex("by_auth_token_identifier", q => q.eq("authTokenIdentifier", person.authTokenIdentifier)).first(),
    ctx.db.query("platformAdmins").withIndex("by_auth", q => q.eq("authId", user.authId)).first(),
  ]);
  if (people.length !== 1) throw new ConvexError("Verify this administrator’s sign-in identity before changing their governance role.");
  if (platformToken || platformSubject) throw new ConvexError("Platform accounts cannot hold school governance roles.");

  const title = jobTitle(args.startingAuthority, args.displayTitle);
  let formerOwner: { member: Doc<"branchMemberships">; roles: Doc<"membershipRoleAssignments">[]; name: string } | null = null;
  if (args.startingAuthority === "primary_admin") {
    if ((await proprietorRoleAssignments(ctx, member)).length) {
      throw new ConvexError("Transfer ownership to another administrator before changing the current owner’s role.");
    }
    const rows = await permissionRows(ctx, member._id);
    if (rows.restrictions.some(row => normalizeCapability(row.capability) === managePermissions)) {
      throw new ConvexError("Review this administrator’s restriction on managing staff access first.");
    }
  } else {
    // Include inactive owners so reactivating a former owner cannot restore ownership.
    const members = await ctx.db.query("branchMemberships")
      .withIndex("by_school", q => q.eq("schoolId", args.schoolId)).take(maxOwnershipMemberships + 1);
    if (members.length > maxOwnershipMemberships) throw new ConvexError("This school’s ownership needs a manual review before it can be changed.");
    const owners = (await Promise.all(members.map(async candidate => ({
      member: candidate, roles: await proprietorRoleAssignments(ctx, candidate),
    })))).filter(candidate => candidate.roles.length);
    if (owners.length > 1) throw new ConvexError("This school has more than one owner on record. Review those records before transferring ownership.");
    const owner = owners[0];
    if (owner && owner.member._id !== member._id) {
      formerOwner = { ...owner, name: (await ctx.db.get(owner.member.personId))?.name ?? "Current owner" };
    }
  }
  const review = await makeReviewToken([args.schoolId, user._id, args.startingAuthority, title, member._id, member.updatedAt,
    formerOwner?.member._id ?? null, formerOwner?.member.updatedAt ?? null]);
  return { member, title, name: user.name, formerOwner, review };
}

export const previewStandaloneSchoolGovernanceRole = query({
  args: governanceSelection.fields,
  handler: async (ctx, args) => {
    await getAuthenticatedPlatformAdmin(ctx);
    const plan = await reviewAssignment(ctx, args);
    return { name: plan.name, title: plan.title, formerOwnerName: plan.formerOwner?.name ?? null, review: plan.review };
  },
});

export const assignStandaloneSchoolGovernanceRole = mutation({
  args: governanceSelection.extend({
    reason: v.string(), confirmation: v.literal("CONFIRM"), idempotencyKey: v.string(), review: v.string(),
  }).fields,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedPlatformAdmin(ctx);
    const reason = args.reason.trim();
    if (reason.length < 8 || reason.length > 240) throw new ConvexError("Enter a reason of 8 to 240 characters.");
    if (!/^[\w-]{8,100}$/.test(args.idempotencyKey) || !/^[a-f0-9]{64}$/.test(args.review)) {
      throw new ConvexError("Review the role change again before saving.");
    }
    const request = await makeReviewToken([args.userId, args.startingAuthority, jobTitle(args.startingAuthority, args.displayTitle), reason, args.review]);
    const existing = await ctx.db.query("schoolGovernanceRequests").withIndex("by_school_and_key", q =>
      q.eq("schoolId", args.schoolId).eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) {
      if (existing.request !== request || existing.actorPlatformAdminId !== actor.adminId) {
        throw new ConvexError("This request key has already been used for another change.");
      }
      return { auditEventId: existing.auditEventId };
    }
    const plan = await reviewAssignment(ctx, args);
    if (plan.review !== args.review) throw new ConvexError("School access changed. Review the role change again before saving.");
    if (plan.formerOwner) {
      for (const role of plan.formerOwner.roles) await ctx.db.delete(role._id);
      const former = plan.formerOwner.member;
      const now = Math.max(Date.now(), former.updatedAt + 1);
      await ctx.db.patch(former._id, {
        permissionsManagedAt: former.permissionsManagedAt ?? now,
        displayTitle: former.displayTitle === "Proprietor" ? undefined : former.displayTitle,
        updatedAt: now,
      });
    }
    await applySchoolGovernance(ctx, plan.member, args.startingAuthority, plan.title, reason);
    const { docId: auditEventId } = await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId, actorKind: "platform_admin", actorEmailSnapshot: actor.email,
      module: "rbac", action: assignmentAction, targetType: "branchMembership", targetId: plan.member._id,
      outcome: "success", safeSummary: `School governance changed; reason: ${reason}`,
      beforeSummary: JSON.stringify({ formerOwnerMembershipId: plan.formerOwner?.member._id ?? null }),
      afterSummary: JSON.stringify({ authority: args.startingAuthority, membershipId: plan.member._id }),
      retentionClass: "permanent_statutory", alertTier: "tier1_critical", correlationId: args.idempotencyKey,
    });
    await ctx.db.insert("schoolGovernanceRequests", {
      schoolId: args.schoolId, actorPlatformAdminId: actor.adminId, idempotencyKey: args.idempotencyKey, request, auditEventId,
    });
    return { auditEventId };
  },
});
