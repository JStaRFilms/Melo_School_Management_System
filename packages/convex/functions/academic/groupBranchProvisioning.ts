import { NEW_SCHOOL_MODULE_DEFAULTS } from "@school/shared/product-modules";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { isEmailAddress } from "../foundation/normalize";
import type { getAuthenticatedPlatformAdmin } from "../platform/auth";
import { recordAuditEventHelper } from "./audit";
import { latestGroupDefault } from "./groupDefaultsResolver";
import type { GroupBranchRequestReceipt } from "./groupBranchRequests";
import { ensureFactoryRoleTemplate } from "./rbac";
import { assertStaffActive, recordStaffServiceEvent, staffCanonicalLink } from "./staffServiceHistory";
import { initializeSchoolEnrollmentCount } from "./studentEnrollmentCounts";
import { resolveStoredUserNameFields, type StoredUserNameFields } from "./studentNameCompat";

export const MAX_GROUP_BRANCHES = 100;

export const groupBranchFields = v.object({
  groupId: v.id("schoolGroups"),
  name: v.string(),
  branchLabel: v.optional(v.string()),
  slug: v.string(),
  confirmation: v.string(),
  idempotencyKey: v.optional(v.string()),
});

export const branchAdminStartingAuthority = v.union(v.literal("principal"), v.literal("primary_admin"));

export const existingBranchStaffStartingAuthority = v.union(
  ...branchAdminStartingAuthority.members,
  v.literal("academic_director"), v.literal("bursar"), v.literal("exam_officer"),
  v.literal("registrar"), v.literal("staff_administrator"), v.literal("classroom_teacher"), v.literal("gate_security"),
);

export const newBranchAdminFields = v.object({
  adminName: v.string(),
  firstName: v.optional(v.string()),
  middleName: v.optional(v.string()),
  lastName: v.optional(v.string()),
  adminEmail: v.string(),
  startingAuthority: v.optional(branchAdminStartingAuthority),
  displayTitle: v.optional(v.string()),
});

export const groupBranchResult = v.object({
  schoolId: v.id("schools"),
  branchLinkId: v.id("schoolGroupBranches"),
  slug: v.string(),
});

export function normalizeBranchLabel(value?: string) {
  const label = value?.trim() || undefined;
  if (label && label.length > 60) throw new ConvexError("Use 60 characters or fewer for the branch label.");
  return label;
}

export function normalizeBranchStaffTitle(value?: string) {
  const title = value?.trim() || undefined;
  if (title && title.length > 100) throw new ConvexError("Use 100 characters or fewer for the display title.");
  return title;
}

export function normalizeNewBranchAdmin(args: Infer<typeof newBranchAdminFields>) {
  const names = resolveStoredUserNameFields({
    name: args.adminName, firstName: args.firstName, middleName: args.middleName, lastName: args.lastName,
    requiredMessage: "Admin name is required",
  });
  if (names.name.length > 120) throw new ConvexError("Use 120 characters or fewer for the admin name.");
  const email = args.adminEmail.trim().toLowerCase();
  if (email.length > 254 || !isEmailAddress(email)) throw new ConvexError("Enter a valid admin email address");
  const startingAuthority = args.startingAuthority ?? "principal";
  const displayTitle = normalizeBranchStaffTitle(args.displayTitle) ??
    (startingAuthority === "primary_admin" ? "Primary Admin" : "Principal");
  return { names, email, displayTitle, startingAuthority };
}

export async function assertUnusedBranchAdminIdentity(
  ctx: QueryCtx,
  email: string,
  login?: { authId: string; authTokenIdentifier: string },
) {
  const conflicts = await Promise.all([
    ctx.db.query("users").withIndex("by_email", q => q.eq("email", email)).first(),
    ctx.db.query("persons").withIndex("by_email", q => q.eq("email", email)).first(),
    ctx.db.query("platformAdmins").withIndex("by_email", q => q.eq("email", email)).first(),
    ...(login ? [
      ctx.db.query("users").withIndex("by_auth", q => q.eq("authId", login.authId)).first(),
      ctx.db.query("platformAdmins").withIndex("by_auth", q => q.eq("authId", login.authId)).first(),
      ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", login.authTokenIdentifier)).first(),
    ] : []),
  ]);
  if (conflicts.some(Boolean)) throw new ConvexError("An account with this email or login already exists in the system");
}

export async function getInitialBranchRoleTemplate(ctx: QueryCtx, groupId: Id<"schoolGroups">, templateId: Id<"roleTemplates">) {
  const template = await ctx.db.get("roleTemplates", templateId);
  if (!template) throw new ConvexError("Role template not found");
  if (template.scope === "global") return template;
  if (template.scope !== "group" || template.groupId !== groupId) {
    throw new ConvexError("Forbidden: template belongs to another scope");
  }
  // Selecting a published template authorizes this initial assignment, not a
  // branch-wide opt-in to future group role-template defaults.
  const defaults = await latestGroupDefault(ctx, groupId, "role_templates");
  if (!defaults?.value.templateIds.includes(templateId)) {
    throw new ConvexError("Role template is not available in the published group defaults");
  }
  return template;
}

export async function reviewBranchStaffSource(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  personId: Id<"persons">,
  identityLabel: "Proprietor" | "Selected staff",
) {
  const [person, memberships] = await Promise.all([
    ctx.db.get("persons", personId),
    ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
      q.eq("personId", personId).eq("schoolId", schoolId)).take(2),
  ]);
  const membership = memberships[0];
  const user = membership?.legacyUserId ? await ctx.db.get("users", membership.legacyUserId) : null;
  const authTokenIdentifier = person?.authTokenIdentifier;
  if (!person || !authTokenIdentifier || person.status !== "active" ||
    person.identityReconciliationState === "reconciliation_required" ||
    memberships.length !== 1 || membership.status !== "active" || !user || user.isArchived ||
    user.personId !== personId || user.schoolId !== schoolId || user.authTokenIdentifier !== authTokenIdentifier ||
    (user.role !== "admin" && user.role !== "staff" && user.role !== "teacher")) {
    throw new ConvexError(`${identityLabel} requires a reviewed active staff membership in the source branch`);
  }
  assertStaffActive(user);
  await staffCanonicalLink(ctx, user);
  const activeMemberships = await ctx.db.query("branchMemberships").withIndex("by_person_and_status", q =>
    q.eq("personId", personId).eq("status", "active")).take(MAX_GROUP_BRANCHES);
  if (activeMemberships.length >= MAX_GROUP_BRANCHES) {
    throw new ConvexError(`${identityLabel} exceeds the supported branch directory size`);
  }
  return { person, membership, user, authTokenIdentifier };
}

export async function reviewGroupBranchCreation(ctx: QueryCtx, args: Infer<typeof groupBranchFields>) {
  const name = args.name.trim();
  const slug = args.slug.trim().toLowerCase();
  const branchLabel = normalizeBranchLabel(args.branchLabel);
  if (!name || name.length > 120) throw new ConvexError("Enter a branch name of 1–120 characters");
  if (slug.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new ConvexError("Enter a valid lowercase branch slug of up to 80 characters");
  }
  if (args.confirmation !== slug) throw new ConvexError("Confirm the target branch slug");

  const group = await ctx.db.get("schoolGroups", args.groupId);
  if (group?.status !== "active") throw new ConvexError("School group is not active");
  const [duplicate, links] = await Promise.all([
    ctx.db.query("schools").withIndex("by_slug", q => q.eq("slug", slug)).first(),
    ctx.db.query("schoolGroupBranches").withIndex("by_group", q => q.eq("groupId", group._id)).take(MAX_GROUP_BRANCHES),
  ]);
  if (duplicate) throw new ConvexError("A school with this slug already exists");
  if (links.length >= MAX_GROUP_BRANCHES) throw new ConvexError("Group exceeds supported directory size");
  const headquarters = links.filter(link => link.isHeadquarters);
  if (headquarters.length !== 1) throw new ConvexError("Group headquarters requires review");
  const hq = await ctx.db.get("schools", headquarters[0].schoolId);
  if (hq?.status !== "active") throw new ConvexError("Group headquarters must be active");
  const hqLink = await ctx.db.query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", hq._id)).unique();
  if (hqLink?._id !== headquarters[0]._id) throw new ConvexError("Group headquarters requires review");
  const proprietor = await reviewBranchStaffSource(ctx, hq._id, group.proprietorPersonId, "Proprietor");
  return { group, proprietor, name, slug, branchLabel };
}

export async function joinNewGroupBranch(ctx: MutationCtx, args: {
  schoolId: Id<"schools">;
  personId: Id<"persons">;
  authTokenIdentifier: string;
  authId: string;
  names: StoredUserNameFields;
  email: string;
  phone?: string;
  role: "admin" | "staff" | "teacher";
  displayTitle?: string;
  isDefaultBranch: boolean;
  reason: string;
}) {
  const now = Date.now();
  const { schoolId, personId, authId, authTokenIdentifier, role, email, phone } = args;
  const userId = await ctx.db.insert("users", {
    schoolId, personId, authId, authTokenIdentifier, role, email, phone, ...args.names,
    isSchoolAdmin: role === "admin", managerUserId: null, createdAt: now, updatedAt: now,
  });
  const membershipId = await ctx.db.insert("branchMemberships", {
    schoolId, personId, legacyUserId: userId, status: "active", displayTitle: args.displayTitle,
    permissionsManagedAt: now, isDefaultBranch: args.isDefaultBranch, joinedAt: now, updatedAt: now,
  });
  const user = await ctx.db.get("users", userId);
  if (!user) throw new ConvexError("Staff projection not found after branch joining");
  await recordStaffServiceEvent(ctx, user, { type: "joined", reason: args.reason });
  return { membershipId, userId };
}

export async function writeGroupBranch(
  ctx: MutationCtx,
  { group, proprietor, name, slug, branchLabel }: Awaited<ReturnType<typeof reviewGroupBranchCreation>>,
) {
  const now = Date.now();
  const schoolId = await ctx.db.insert("schools", {
    name, slug, branchLabel, status: "active", features: NEW_SCHOOL_MODULE_DEFAULTS, createdAt: now, updatedAt: now,
  });
  const branchLinkId = await ctx.db.insert("schoolGroupBranches", {
    groupId: group._id, schoolId, isHeadquarters: false, linkedAt: now,
  });
  await initializeSchoolEnrollmentCount(ctx, schoolId);
  const { user, person, membership, authTokenIdentifier } = proprietor;
  const { membershipId: proprietorMembershipId } = await joinNewGroupBranch(ctx, {
    schoolId, personId: person._id, authId: user.authId, authTokenIdentifier,
    names: { name: user.name, firstName: user.firstName, middleName: user.middleName, lastName: user.lastName },
    email: user.email, phone: user.phone, role: "admin", displayTitle: membership.displayTitle?.trim() || "Proprietor",
    isDefaultBranch: false, reason: "Initial group proprietor joining",
  });
  const role = await ensureFactoryRoleTemplate(ctx, "proprietor");
  await ctx.db.insert("membershipRoleAssignments", {
    membershipId: proprietorMembershipId, roleTemplateId: role._id, roleTemplateKey: role.code, assignedAt: now,
  });
  return { schoolId, branchLinkId, slug };
}

export async function finishGroupBranchCreation(
  ctx: MutationCtx,
  branch: Infer<typeof groupBranchResult>,
  group: Doc<"schoolGroups">,
  operator: Awaited<ReturnType<typeof getAuthenticatedPlatformAdmin>>,
  initialAccessSummary: string,
  receipt?: GroupBranchRequestReceipt,
  adminAuthId?: string,
) {
  await recordAuditEventHelper(ctx, {
    schoolId: branch.schoolId, groupId: group._id,
    actorKind: "platform_admin", actorPlatformAdminId: operator.adminId, actorEmailSnapshot: operator.email,
    module: "groups", action: "group.branch_create", targetType: "schools", targetId: branch.schoolId,
    outcome: "success", safeSummary: `Created branch ${branch.slug} with proprietor ${group.proprietorPersonId}. ${initialAccessSummary}`,
    retentionClass: "permanent_statutory", alertTier: "tier1_critical", correlationId: receipt?.idempotencyKey,
  });
  if (receipt) await ctx.db.insert("groupBranchCreationRequests", { ...receipt, result: branch, adminAuthId });
  return branch;
}
