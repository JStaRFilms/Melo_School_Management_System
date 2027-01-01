import { ConvexError, v } from "convex/values";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { resolveActiveMembership, resolveActiveMembershipDetails, type ActiveMembershipContext } from "./auth";
import { recordAuditEventHelper } from "./audit";
import { resolveEffectiveGroupSetting } from "./groupDefaultsResolver";
import type { Infer } from "convex/values";
import { staffPermissionDecision } from "./staffServiceContract";

/**
 * Closed, typed canonical catalog of permissions across 8 domains (D-02 §3.3).
 */
export { CAPABILITY_CATALOG, SENSITIVE_CAPABILITIES, TEACHER_PLANNING_CAPABILITIES, normalizeCapability, type PermissionCapability } from "../../../shared/src/capability-contract";
import { CAPABILITY_CATALOG, normalizeCapability } from "../../../shared/src/capability-contract";

/**
 * Standard factory role template definitions (D-02 §3.2).
 */
export const FACTORY_ROLE_DEFINITIONS: Record<
  string,
  { name: string; description: string; capabilities: string[] }
> = {
  proprietor: {
    name: "Proprietor (School Owner)",
    description:
      "Ultimate institutional ownership, financial accounts, group governance, root delegation, audit oversight.",
    capabilities: [...CAPABILITY_CATALOG],
  },
  principal: {
    name: "Principal / Head of School",
    description:
      "Operational leadership, faculty supervision, academic policy execution, student discipline, admissions overview.",
    capabilities: [
      "academic.curriculum.manage",
      "academic.classes.manage",
      "academic.subjects.manage",
      "academic.timetables.manage",
      "academic.grading_bands.manage",
      "academic.assessments.enter",
      "academic.assessments.adjust",
      "academic.report_cards.preview",
      "comms.parents.send",
      "comms.outbox.view",
      "enrollment.intakes.manage",
      "enrollment.applications.list",
      "enrollment.applications.view_basic",
      "enrollment.applications.view_sensitive",
      "enrollment.documents.review",
      "enrollment.decisions.record",
      "staff.list.view",
      "staff.onboard",
      "staff.profiles.edit",
      "staff.assignments.manage",
      "staff.manage",
      "settings.general.view",
      "settings.general.edit",
      "settings.branding.manage",
      "assets.library.view",
      "assets.upload",
      "assets.download.standard",
      "assets.trash.manage",
      "assets.metadata.edit",
      "assets.archive.manage",
      "assets.restore",
      "assets.holds.apply",
      "audit.branch.view",
      "audit.view",
    ],
  },
  academic_director: {
    name: "Academic Director",
    description:
      "Curriculum governance, timetable management, subject catalogs, grading bands, teacher allocations.",
    capabilities: [
      "academic.curriculum.manage",
      "academic.classes.manage",
      "academic.subjects.manage",
      "academic.timetables.manage",
      "academic.grading_bands.manage",
      "academic.assessments.enter",
      "academic.assessments.adjust",
      "academic.report_cards.preview",
      "comms.parents.send",
      "comms.outbox.view",
      "staff.assignments.manage",
    ],
  },
  exam_officer: {
    name: "Examination Officer",
    description:
      "CA scoring audits, score overrides, grade locks, report card remarks, final report card publishing.",
    capabilities: [
      "academic.assessments.enter",
      "academic.assessments.adjust",
      "academic.report_cards.preview",
      "academic.report_cards.publish_final",
      "comms.parents.send",
      "comms.outbox.view",
      "academic.grading_bands.manage",
    ],
  },
  bursar: {
    name: "Bursar / Finance Officer",
    description:
      "Student fee plans, invoicing, offline payment reconciliation, Paystack split monitoring, debt recovery.",
    capabilities: [
      "finance.fee_plans.manage",
      "finance.invoices.issue",
      "finance.payments.record_manual",
      "finance.waivers.request",
      "finance.reports.view",
      "finance.settlements.view",
      "export.financial",
    ],
  },
  registrar: {
    name: "Registrar / Admissions Officer",
    description:
      "Admissions intake configuration, application triage, guardian identity verification, sequential admission number issuance.",
    capabilities: [
      "enrollment.intakes.manage",
      "enrollment.applications.list",
      "enrollment.applications.view_basic",
      "enrollment.applications.view_sensitive",
      "enrollment.documents.review",
      "enrollment.decisions.record",
    ],
  },
  classroom_teacher: {
    name: "Classroom Teacher",
    description:
      "Classroom score entry, report card previews, lesson planning, and teaching resources for assigned classes.",
    capabilities: [
      "academic.assessments.enter",
      "academic.report_cards.preview",
      "academic.planning.use",
      "assets.library.view",
      "assets.download.standard",
    ],
  },
  gate_security: {
    name: "Gate Security",
    description:
      "Standalone Gate verification workspace to scan passes and check clearance status without fee amounts.",
    capabilities: ["gate.scan"],
  },
  staff_administrator: {
    name: "Staff Administrator",
    description:
      "Staff directory onboarding, teacher timetable assignment, institutional email mailbox approval.",
    capabilities: [
      "staff.list.view",
      "staff.onboard",
      "staff.profiles.edit",
      "staff.assignments.manage",
      "settings.domains.request",
      "staff.manage",
    ],
  },
};

function assertTemplateScopeForSchool(
  template: Doc<"roleTemplates">,
  schoolId: Id<"schools">,
  groupLinks: Doc<"schoolGroupBranches">[],
) {
  const singleGroupId = groupLinks.length === 1 ? groupLinks[0].groupId : null;
  if (
    (template.scope === "branch" && template.schoolId !== schoolId) ||
    (template.scope === "group" && (!singleGroupId || singleGroupId !== template.groupId))
  ) {
    throw new ConvexError("Forbidden: template belongs to another scope");
  }
}

async function batchLoadTemplatesById(
  ctx: Context,
  ids: Iterable<Id<"roleTemplates">>,
): Promise<Map<Id<"roleTemplates">, Doc<"roleTemplates"> | null>> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return new Map();
  const docs = await Promise.all(uniqueIds.map((id) => ctx.db.get(id)));
  const map = new Map<Id<"roleTemplates">, Doc<"roleTemplates"> | null>();
  for (let i = 0; i < uniqueIds.length; i++) {
    map.set(uniqueIds[i], docs[i] ?? null);
  }
  return map;
}

function resolveProprietorRoleAssignmentsFromLoaded(
  roleAssignments: Doc<"membershipRoleAssignments">[],
  templatesById: Map<Id<"roleTemplates">, Doc<"roleTemplates"> | null>,
  schoolId: Id<"schools">,
  groupLinks: Doc<"schoolGroupBranches">[],
): Doc<"membershipRoleAssignments">[] {
  const owners: Doc<"membershipRoleAssignments">[] = [];
  for (const assignment of roleAssignments) {
    const template = templatesById.get(assignment.roleTemplateId) ?? null;
    if (template?.code === "proprietor") {
      assertTemplateScopeForSchool(template, schoolId, groupLinks);
      owners.push(assignment);
    }
    // Preserve explicitly reviewed historical ownership, never create it from a title.
    if (!template && assignment.roleTemplateKey === "proprietor") owners.push(assignment);
  }
  return owners;
}

/**
 * Checks if a membership belongs to the School Group Proprietor.
 */
export async function isMembershipProprietor(
  ctx: QueryCtx | MutationCtx,
  membership: Doc<"branchMemberships">,
): Promise<boolean> {
  const [groupLinks, roleAssignments] = await Promise.all([
    ctx.db
      .query("schoolGroupBranches")
      .withIndex("by_school", (q) => q.eq("schoolId", membership.schoolId))
      .take(2),
    ctx.db
      .query("membershipRoleAssignments")
      .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
      .take(101),
  ]);
  const groupLink = groupLinks[0] ?? null;

  if (groupLink) {
    const group = await ctx.db.get(groupLink.groupId);
    if (
      group?.status === "active" &&
      group.proprietorPersonId === membership.personId
    ) {
      return true;
    }
  }

  if (roleAssignments.length > 100)
    throw new ConvexError("Permission configuration requires review");
  if (roleAssignments.length === 0) return false;
  const templatesById = await batchLoadTemplatesById(
    ctx,
    roleAssignments.map((row) => row.roleTemplateId),
  );
  const owners = resolveProprietorRoleAssignmentsFromLoaded(
    roleAssignments,
    templatesById,
    membership.schoolId,
    groupLinks,
  );
  return owners.some((row) => !groupLink || !row.standaloneOwnership);
}

export async function proprietorRoleAssignments(ctx: Context, membership: Doc<"branchMemberships">) {
  const [roleAssignments, groupLinks] = await Promise.all([
    ctx.db
      .query("membershipRoleAssignments")
      .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
      .take(101),
    ctx.db
      .query("schoolGroupBranches")
      .withIndex("by_school", (q) => q.eq("schoolId", membership.schoolId))
      .take(2),
  ]);
  if (roleAssignments.length > 100)
    throw new ConvexError("Permission configuration requires review");
  if (roleAssignments.length === 0) return [];

  const templatesById = await batchLoadTemplatesById(
    ctx,
    roleAssignments.map((row) => row.roleTemplateId),
  );
  return resolveProprietorRoleAssignmentsFromLoaded(
    roleAssignments,
    templatesById,
    membership.schoolId,
    groupLinks,
  );
}

type Context = QueryCtx | MutationCtx;
type Candidate = {
  candidateRoleTemplateIds?: Id<"roleTemplates">[];
  candidateFactoryCapabilities?: string[];
  candidateDirectGrants?: string[];
  candidateDirectRestrictions?: string[];
};

function canonicalCapabilities(values: string[]) {
  if (values.length > CAPABILITY_CATALOG.length * 2)
    throw new ConvexError("Too many capabilities");
  const catalog: ReadonlySet<string> = new Set(CAPABILITY_CATALOG);
  if (values.some((value) => !catalog.has(value)))
    throw new ConvexError("Unknown capability");
  return [...new Set(values.map(normalizeCapability))].sort();
}

function effectiveTemplateCapabilities(template: Doc<"roleTemplates">) {
  const capabilities = canonicalCapabilities(template.capabilities);
  // Existing system templates may predate the communications permissions.
  if (template.scope === "global" && template.isSystem &&
      ["principal", "academic_director", "exam_officer"].includes(template.code)) {
    return [...new Set([...capabilities, "comms.parents.send", "comms.outbox.view"])];
  }
  return capabilities;
}

async function templateForSchool(
  ctx: Context,
  id: Id<"roleTemplates">,
  schoolId: Id<"schools">,
) {
  const template = await ctx.db.get(id);
  if (!template) throw new ConvexError("Role template not found");
  const link =
    template.scope === "group"
      ? await ctx.db
          .query("schoolGroupBranches")
          .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
          .unique()
      : null;
  if (
    (template.scope === "branch" && template.schoolId !== schoolId) ||
    (template.scope === "group" && (!link || link.groupId !== template.groupId))
  )
    throw new ConvexError("Forbidden: template belongs to another scope");
  return template;
}

async function assertTemplatesAvailableForAssignment(
  ctx: Context,
  schoolId: Id<"schools">,
  templates: Doc<"roleTemplates">[],
) {
  const local = await ctx.db
    .query("roleTemplates")
    .withIndex("by_scope_and_school", (q) =>
      q.eq("scope", "branch").eq("schoolId", schoolId),
    )
    .take(101);
  if (local.length > 100)
    throw new ConvexError("Role template directory requires review");
  const effective = await resolveEffectiveGroupSetting(
    ctx,
    schoolId,
    "role_templates",
    {
      domain: "role_templates",
      value: { templateIds: local.map((template) => template._id) },
    },
  );
  const available = new Set(effective.value?.templateIds ?? []);
  if (
    templates.some(
      (template) => template.scope !== "global" && !available.has(template._id),
    )
  ) throw new ConvexError("Role template is not available under the branch setting");
}

export async function getAssignableRoleTemplateForSchool(
  ctx: Context,
  roleTemplateId: Id<"roleTemplates">,
  schoolId: Id<"schools">,
) {
  const template = await templateForSchool(ctx, roleTemplateId, schoolId);
  await assertTemplatesAvailableForAssignment(ctx, schoolId, [template]);
  return template;
}

async function resolveFactoryRole(ctx: Context, code: string) {
  if (!Object.hasOwn(FACTORY_ROLE_DEFINITIONS, code))
    throw new ConvexError("Unknown built-in role");
  const rows = await ctx.db
    .query("roleTemplates")
    .withIndex("by_code", (q) => q.eq("code", code))
    .take(101);
  const matches = rows.filter((template) => template.scope === "global" && template.isSystem !== false);
  if (rows.length > 100 || matches.length > 1)
    throw new ConvexError("Factory role template requires review");
  return { definition: FACTORY_ROLE_DEFINITIONS[code], template: matches[0] };
}

async function resolveOperationalFactoryRole(ctx: Context, code: string) {
  if (code === "proprietor")
    throw new ConvexError("Ownership assignment requires separate reviewed recovery");
  return resolveFactoryRole(ctx, code);
}

export async function ensureFactoryRoleTemplateForAssignment(ctx: MutationCtx, code: string) {
  if (code === "proprietor")
    throw new ConvexError("Ownership assignment requires separate reviewed recovery");
  return ensureFactoryRoleTemplate(ctx, code);
}

/** Only Platform governance may call this for the proprietor template. */
export async function ensureFactoryRoleTemplate(ctx: MutationCtx, code: string) {
  const { definition, template: existing } = await resolveFactoryRole(ctx, code);
  if (existing) return existing;
  const now = Date.now();
  const roleTemplateId = await ctx.db.insert("roleTemplates", {
    code,
    name: definition.name,
    description: definition.description,
    scope: "global",
    capabilities: definition.capabilities,
    isSystem: true,
    createdAt: now,
    updatedAt: now,
  });
  const template = await ctx.db.get(roleTemplateId);
  if (!template) throw new ConvexError("Unable to create factory role template");
  return template;
}

export async function permissionRows(
  ctx: Context,
  membershipId: Id<"branchMemberships">,
) {
  const [roles, grants, restrictions, ceiling] = await Promise.all([
    ctx.db
      .query("membershipRoleAssignments")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .take(101),
    ctx.db
      .query("membershipDirectGrants")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .take(101),
    ctx.db
      .query("membershipDirectRestrictions")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .take(101),
    ctx.db
      .query("delegationCeilings")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .unique(),
  ]);
  if ([roles, grants, restrictions].some((rows) => rows.length > 100))
    throw new ConvexError(
      "Permission configuration exceeds supported size; review required",
    );
  return { roles, grants, restrictions, ceiling };
}

/** Configuration, including a later-cleared configuration, terminates role-only compatibility. */
export async function isMembershipPermissionManaged(
  ctx: Context,
  membershipId: Id<"branchMemberships">,
) {
  const membership = await ctx.db.get(membershipId);
  const rows = await permissionRows(ctx, membershipId);
  return (
    membership?.permissionsManagedAt !== undefined ||
    Boolean(rows.roles.length || rows.grants.length || rows.restrictions.length || rows.ceiling)
  );
}

export async function isPermissionManaged(ctx: Context, context: ActiveMembershipContext) {
  if (context.isPlatformAdmin) return true;
  if (!context.membershipId) return false;
  return isMembershipPermissionManaged(ctx, context.membershipId);
}

export interface MembershipRbacSnapshot {
  effectiveCapabilities: string[];
  isProprietor: boolean;
  permissionManaged: boolean;
  ceiling: string[] | null;
  rows: Awaited<ReturnType<typeof permissionRows>>;
}

function isMembershipEligibleForCapabilities(args: {
  membership: Doc<"branchMemberships">;
  user: Doc<"users"> | null;
  person: Doc<"persons"> | null;
  school: Doc<"schools"> | null;
  lifecycleReview: boolean;
}): boolean {
  const { membership, user, person, school, lifecycleReview } = args;
  const reviewingDeparture =
    lifecycleReview &&
    membership.status === "suspended" &&
    Boolean(membership.lifecycleSuspendedByEventId) &&
    user?.employmentStatus === "departed";
  if ((membership.status !== "active" || user?.employmentStatus === "departed") && !reviewingDeparture) {
    return false;
  }
  if (user?.isArchived) return false;
  if (
    !person ||
    person.status !== "active" ||
    person.identityReconciliationState === "reconciliation_required" ||
    !school ||
    school.status === "suspended"
  ) {
    return false;
  }
  return true;
}

/**
 * Single-pass RBAC evaluation for a membership.
 * Loads permission rows, schoolGroupBranches, active group, and deduplicated roleTemplates
 * once in parallel and computes effectiveCapabilities, isProprietor, permissionManaged, and ceiling.
 */
export async function evaluateMembershipRbacSnapshot(
  ctx: Context,
  args: {
    membership: Doc<"branchMemberships">;
    school?: Doc<"schools"> | null;
    person?: Doc<"persons"> | null;
    user?: Doc<"users"> | null;
    candidate?: Candidate;
    lifecycleReview?: boolean;
  },
): Promise<MembershipRbacSnapshot> {
  const { membership } = args;
  const candidate = args.candidate ?? {};
  const lifecycleReview = args.lifecycleReview ?? false;

  const [rows, groupLinks, school, person, user] = await Promise.all([
    permissionRows(ctx, membership._id),
    ctx.db
      .query("schoolGroupBranches")
      .withIndex("by_school", (q) => q.eq("schoolId", membership.schoolId))
      .take(2),
    args.school !== undefined ? Promise.resolve(args.school) : ctx.db.get(membership.schoolId),
    args.person !== undefined ? Promise.resolve(args.person) : ctx.db.get(membership.personId),
    args.user !== undefined
      ? Promise.resolve(args.user)
      : membership.legacyUserId
        ? ctx.db.get(membership.legacyUserId)
        : Promise.resolve(null),
  ]);

  const groupLink = groupLinks[0] ?? null;
  const candidateIds =
    candidate.candidateRoleTemplateIds ?? rows.roles.map((r) => r.roleTemplateId);
  const templateIdsToLoad = new Set<Id<"roleTemplates">>();
  for (const row of rows.roles) templateIdsToLoad.add(row.roleTemplateId);
  if (candidateIds.length <= 100) {
    for (const id of candidateIds) templateIdsToLoad.add(id);
  }

  const [group, templatesById] = await Promise.all([
    groupLink ? ctx.db.get(groupLink.groupId) : Promise.resolve(null),
    batchLoadTemplatesById(ctx, templateIdsToLoad),
  ]);

  const permissionManaged =
    membership.permissionsManagedAt !== undefined ||
    Boolean(rows.roles.length || rows.grants.length || rows.restrictions.length || rows.ceiling);
  const ceiling = rows.ceiling
    ? canonicalCapabilities(rows.ceiling.allowedCapabilities)
    : null;

  const isGroupProprietor = Boolean(
    group?.status === "active" && group.proprietorPersonId === membership.personId,
  );
  const isProprietor =
    isGroupProprietor ||
    resolveProprietorRoleAssignmentsFromLoaded(
      rows.roles,
      templatesById,
      membership.schoolId,
      groupLinks,
    ).some((row) => !groupLink || !row.standaloneOwnership);

  if (!isMembershipEligibleForCapabilities({ membership, user, person, school, lifecycleReview })) {
    return { effectiveCapabilities: [], isProprietor, permissionManaged, ceiling, rows };
  }

  if (isProprietor) {
    return {
      effectiveCapabilities: [...CAPABILITY_CATALOG],
      isProprietor: true,
      permissionManaged,
      ceiling,
      rows,
    };
  }

  if (candidateIds.length > 100) throw new ConvexError("Too many templates");

  const effective = new Set(candidate.candidateFactoryCapabilities);
  for (const id of candidateIds) {
    const template = templatesById.get(id) ?? null;
    if (template) {
      assertTemplateScopeForSchool(template, membership.schoolId, groupLinks);
      // Only the ownership resolver can activate a Proprietor assignment.
      if (template.code === "proprietor") continue;
      for (const cap of effectiveTemplateCapabilities(template)) effective.add(cap);
    } else if (candidate.candidateRoleTemplateIds !== undefined) {
      throw new ConvexError("Role template not found");
    } else {
      const key = rows.roles.find((r) => r.roleTemplateId === id)?.roleTemplateKey;
      for (const cap of canonicalCapabilities(
        key && key !== "proprietor" ? (FACTORY_ROLE_DEFINITIONS[key]?.capabilities ?? []) : [],
      )) {
        effective.add(cap);
      }
    }
  }

  // Untouched legacy school administrators retain their historical full branch authority.
  // A persisted management marker prevents clearing configuration from restoring it.
  if (
    candidateIds.length === 0 &&
    membership.legacyUserId &&
    membership.permissionsManagedAt === undefined &&
    rows.roles.length === 0 &&
    rows.grants.length === 0 &&
    rows.restrictions.length === 0 &&
    !rows.ceiling &&
    Object.keys(candidate).length === 0
  ) {
    if (
      user &&
      user.schoolId === membership.schoolId &&
      !user.isArchived &&
      (user.role === "admin" || user.isSchoolAdmin === true)
    ) {
      for (const cap of canonicalCapabilities([...CAPABILITY_CATALOG])) effective.add(cap);
    }
  }

  for (const cap of canonicalCapabilities(
    candidate.candidateDirectGrants ?? rows.grants.map((g) => g.capability),
  )) {
    effective.add(cap);
  }
  for (const cap of canonicalCapabilities(
    candidate.candidateDirectRestrictions ?? rows.restrictions.map((r) => r.capability),
  )) {
    effective.delete(cap);
  }

  return {
    effectiveCapabilities: [...effective].sort(),
    isProprietor: false,
    permissionManaged,
    ceiling,
    rows,
  };
}

/** Candidate and persisted evaluation share legacy fallback, scope, alias and restriction logic. */
export async function evaluateEffectiveCapabilities(
  ctx: Context,
  membershipId: Id<"branchMemberships">,
  candidate: Candidate = {},
  lifecycleReview = false,
): Promise<string[]> {
  const membership = await ctx.db.get(membershipId);
  if (!membership) return [];
  const [user, person, school] = await Promise.all([
    membership.legacyUserId ? ctx.db.get(membership.legacyUserId) : Promise.resolve(null),
    ctx.db.get(membership.personId),
    ctx.db.get(membership.schoolId),
  ]);
  if (!isMembershipEligibleForCapabilities({ membership, user, person, school, lifecycleReview })) {
    return [];
  }
  const snapshot = await evaluateMembershipRbacSnapshot(ctx, {
    membership,
    school,
    person,
    user,
    candidate,
    lifecycleReview,
  });
  return snapshot.effectiveCapabilities;
}

export async function getContextCapabilities(
  ctx: Context,
  context: ActiveMembershipContext,
): Promise<string[]> {
  // Platform governance is authorized by its own endpoints, never tenant RBAC.
  if (context.isPlatformAdmin) return [];
  if (context.membershipId)
    return evaluateEffectiveCapabilities(ctx, context.membershipId);
  const legacy = context.userId ? await ctx.db.get(context.userId) : null;
  if (legacy && !legacy.isArchived && legacy.employmentStatus !== "departed" && (legacy.role === "admin" || legacy.isSchoolAdmin === true))
    return [...CAPABILITY_CATALOG];
  return [];
}

export async function requireCapability(
  ctx: Context,
  schoolId: Id<"schools">,
  capability: string | readonly string[],
) {
  const details = await resolveActiveMembershipDetails(ctx, schoolId);
  const authContext = details.context;
  let effectiveCapabilities: string[];
  if (authContext.isPlatformAdmin) {
    effectiveCapabilities = [];
  } else if (details.membership) {
    const snapshot = await evaluateMembershipRbacSnapshot(ctx, {
      membership: details.membership,
      school: details.school,
      person: details.person,
      user: details.user,
    });
    effectiveCapabilities = snapshot.effectiveCapabilities;
  } else {
    const legacy = details.user;
    effectiveCapabilities =
      legacy &&
      !legacy.isArchived &&
      legacy.employmentStatus !== "departed" &&
      (legacy.role === "admin" || legacy.isSchoolAdmin === true)
        ? [...CAPABILITY_CATALOG]
        : [];
  }
  const required = typeof capability === "string" ? [capability] : capability;
  if (
    !required.some((candidate) =>
      effectiveCapabilities.some(
        (value) => normalizeCapability(value) === normalizeCapability(candidate),
      ),
    )
  )
    throw new ConvexError({
      code: "FORBIDDEN",
      message: typeof capability === "string"
        ? `Forbidden: User does not hold required capability '${capability}'`
        : `Forbidden: User does not hold any required capability (${required.join(", ")})`,
    });
  return { ...authContext, effectiveCapabilities };
}

export const hasViewerCapability = query({
  args: { schoolId: v.id("schools"), capability: v.string() },
  handler: async (ctx, args) => {
    try {
      await requireCapability(ctx, args.schoolId, args.capability);
      return true;
    } catch {
      return false;
    }
  },
});

export const previewEffectiveCapabilities = query({
  args: {
    schoolId: v.id("schools"),
    membershipId: v.id("branchMemberships"),
    candidateRoleTemplateIds: v.optional(v.array(v.id("roleTemplates"))),
    candidateFactoryRoleCodes: v.optional(v.array(v.string())),
    candidateDirectGrants: v.optional(v.array(v.string())),
    candidateDirectRestrictions: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const auth = await resolveActiveMembership(ctx, args.schoolId);
    if (auth.isPlatformAdmin || auth.membershipId !== args.membershipId)
      await requireCapability(ctx, args.schoolId, "staff.permissions.manage");
    const target = await ctx.db.get(args.membershipId);
    if (!target || target.schoolId !== args.schoolId)
      throw new ConvexError("Target membership does not exist in this branch");
    const codes = args.candidateFactoryRoleCodes ?? [];
    if (codes.length + (args.candidateRoleTemplateIds?.length ?? 0) > 30)
      throw new ConvexError("Choose at most 30 templates");
    const roles = await Promise.all([...new Set(codes)].map(code => resolveOperationalFactoryRole(ctx, code)));
    return evaluateEffectiveCapabilities(ctx, args.membershipId, {
      ...args,
      candidateFactoryCapabilities: roles.flatMap(({ definition, template }) =>
        template ? effectiveTemplateCapabilities(template) : canonicalCapabilities(definition.capabilities)),
    });
  },
});

async function managementAuthority(ctx: Context, schoolId: Id<"schools">) {
  const details = await resolveActiveMembershipDetails(ctx, schoolId);
  const authContext = details.context;
  let effectiveCapabilities: string[];
  let owner = false;
  let ceiling: string[] | null = null;
  if (authContext.isPlatformAdmin) {
    effectiveCapabilities = [];
  } else if (details.membership) {
    const snapshot = await evaluateMembershipRbacSnapshot(ctx, {
      membership: details.membership,
      school: details.school,
      person: details.person,
      user: details.user,
    });
    effectiveCapabilities = snapshot.effectiveCapabilities;
    owner = snapshot.isProprietor;
    ceiling = snapshot.ceiling;
  } else {
    const legacy = details.user;
    effectiveCapabilities =
      legacy &&
      !legacy.isArchived &&
      legacy.employmentStatus !== "departed" &&
      (legacy.role === "admin" || legacy.isSchoolAdmin === true)
        ? [...CAPABILITY_CATALOG]
        : [];
  }
  if (
    !effectiveCapabilities.some(
      (value) => normalizeCapability(value) === normalizeCapability("staff.permissions.manage"),
    )
  ) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Forbidden: User does not hold required capability 'staff.permissions.manage'",
    });
  }
  return {
    ...authContext,
    effectiveCapabilities,
    owner,
    ceiling,
  };
}

async function editableTarget(
  ctx: Context,
  schoolId: Id<"schools">,
  id: Id<"branchMemberships">,
  lifecycleReview = false,
  mutationTime?: number,
) {
  const auth = await managementAuthority(ctx, schoolId);
  const target = await ctx.db.get(id);
  const targetUser = target?.legacyUserId ? await ctx.db.get(target.legacyUserId) : null;
  const reviewingDeparture = lifecycleReview && target?.status === "suspended" &&
    Boolean(target.lifecycleSuspendedByEventId) && targetUser?.employmentStatus === "departed" && !targetUser.isArchived;
  if (!target || target.schoolId !== schoolId ||
      ((target.status !== "active" || targetUser?.employmentStatus === "departed") && !reviewingDeparture))
    throw new ConvexError("Target membership not found in this branch");
  if (auth.membershipId === id || auth.personId === target.personId)
    throw new ConvexError(
      "Anti-self-edit violation: You cannot edit your own permissions",
    );
  const person = await ctx.db.get(target.personId);
  if (
    !person ||
    person.status !== "active" ||
    person.identityReconciliationState === "reconciliation_required"
  )
    throw new ConvexError("Target identity requires review");
  const platform = person.authTokenIdentifier
    ? await ctx.db
        .query("platformAdmins")
        .withIndex("by_auth_token_identifier", (q) =>
          q.eq("authTokenIdentifier", person.authTokenIdentifier),
        )
        .take(2)
    : [];
  if (await isMembershipProprietor(ctx, target))
    throw new ConvexError(
      "Forbidden: You cannot alter direct grants of the School Proprietor; ownership recovery requires separate evidence",
    );
  if (platform.length)
    throw new ConvexError("Forbidden: Platform identity is protected");
  const caps = canonicalCapabilities(
    await evaluateEffectiveCapabilities(ctx, id, {}, lifecycleReview),
  );
  if (!auth.owner) {
    if (!auth.ceiling)
      throw new ConvexError(
        "Delegation ceiling violation: no explicit ceiling assigned",
      );
    if (target.legacyUserId) {
      if (!targetUser || targetUser.schoolId !== schoolId)
        throw new ConvexError("Target identity requires review");
      if (!(await isMembershipPermissionManaged(ctx, id)) &&
          ((targetUser.role !== "teacher" && targetUser.role !== "staff") || targetUser.isSchoolAdmin))
        throw new ConvexError("Legacy administrator access requires Proprietor review");
      const compatibility = await ctx.db.query("schoolCapabilityGrants")
        .withIndex("by_school_and_user", q => q.eq("schoolId", schoolId).eq("userId", targetUser._id))
        .take(101);
      // The write checks expiry against server time; reactive reads have no wall clock.
      if (compatibility.length > 100 || compatibility.some(row =>
        row.revokedAt === undefined && (row.expiresAt === undefined ||
          (mutationTime !== undefined && row.expiresAt > mutationTime))))
        throw new ConvexError("Compatibility grants require Proprietor review");
    }
    if (
      caps.includes("staff.permissions.manage") ||
      caps.some((c) => !auth.ceiling?.includes(c))
    )
      throw new ConvexError(
        "Forbidden: Target holds superior or peer authority",
      );
  }
  return { auth, target };
}

export async function assertPermissionManagementTargetForLegacyUser(
  ctx: MutationCtx,
  schoolId: Id<"schools">,
  userId: Id<"users">,
) {
  const actorContext = await resolveActiveMembership(ctx, schoolId);
  const managedActor = await isPermissionManaged(ctx, actorContext);
  const memberships = await ctx.db
    .query("branchMemberships")
    .withIndex("by_legacy_user", (q) => q.eq("legacyUserId", userId))
    .take(2);
  if (memberships.length > 1)
    throw new ConvexError("Target identity requires review");
  const membership = memberships[0];
  if (membership) {
    if (membership.schoolId !== schoolId)
      throw new ConvexError("Target membership not found in this branch");
    if (await isMembershipProprietor(ctx, membership))
      throw new ConvexError("School Proprietor access can only be changed through ownership review");
    if (managedActor) await editableTarget(ctx, schoolId, membership._id, false, Date.now());
    return;
  }
  if (!managedActor) return;

  // An unmigrated admin retains historical role-only authority outside the
  // managed capability model. Only the proprietor may alter that peer authority.
  const auth = await managementAuthority(ctx, schoolId);
  if (!auth.owner)
    throw new ConvexError(
      "Forbidden: Unmigrated administrator authority requires proprietor review",
    );
}

function assertDelegable(
  auth: Awaited<ReturnType<typeof managementAuthority>>,
  capabilities: string[],
) {
  const caps = canonicalCapabilities(capabilities);
  if (auth.owner) return;
  if (
    !auth.ceiling ||
    caps.some(
      (c) => c === "staff.permissions.manage" || !auth.ceiling?.includes(c),
    )
  )
    throw new ConvexError(
      "Delegation ceiling violation: capability exceeds proprietor-defined authority",
    );
}

async function auditChange(
  ctx: MutationCtx,
  auth: Awaited<ReturnType<typeof managementAuthority>>,
  targetId: string,
  action: string,
  reason?: string,
  changes?: { beforeSummary?: string; afterSummary: string },
) {
  await recordAuditEventHelper(ctx, {
    schoolId: auth.schoolId,
    actorKind: "user",
    actorPersonId: auth.personId,
    actorMembershipId: auth.membershipId,
    actorEmailSnapshot:
      (await ctx.auth.getUserIdentity())?.email ?? "authenticated operator",
    module: "rbac",
    action,
    beforeSummary: changes?.beforeSummary,
    afterSummary: changes?.afterSummary,
    targetType:
      action === "role_template_version_created"
        ? "roleTemplate"
        : "branchMembership",
    targetId,
    outcome: "success",
    safeSummary: `${action}: target ${targetId}${reason ? `; reason: ${reason.slice(0, 240)}` : ""}`,
    alertTier: "tier1_critical",
    retentionClass: "permanent_statutory",
  });
}

export const getPermissionWorkspace = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    const auth = await managementAuthority(ctx, args.schoolId);
    const members = await ctx.db
      .query("branchMemberships")
      .withIndex("by_school_and_status", (q) =>
        q.eq("schoolId", args.schoolId).eq("status", "active"),
      )
      .take(101);
    const global = await ctx.db
      .query("roleTemplates")
      .withIndex("by_scope_and_school", (q) =>
        q.eq("scope", "global").eq("schoolId", undefined),
      )
      .take(101);
    const branch = await ctx.db
      .query("roleTemplates")
      .withIndex("by_scope_and_school", (q) =>
        q.eq("scope", "branch").eq("schoolId", args.schoolId),
      )
      .take(101);
    const effectiveRoleTemplates = await resolveEffectiveGroupSetting(
      ctx,
      args.schoolId,
      "role_templates",
      { domain: "role_templates", value: { templateIds: branch.map((row) => row._id) } },
    );
    const effectiveTemplateRows = await Promise.all(
      (effectiveRoleTemplates.value?.templateIds ?? []).map((id) => ctx.db.get(id)),
    );
    const availableTemplates = effectiveTemplateRows.filter(
      (row): row is Doc<"roleTemplates"> => Boolean(row),
    );
    if ([members, global, branch].some((rows) => rows.length > 100))
      throw new ConvexError(
        "Directory exceeds supported size; bounded support review required",
      );
    const templates = [...global, ...availableTemplates];
    const templatesById = new Map<Id<"roleTemplates">, Doc<"roleTemplates">>(
      [...templates, ...branch].map((template) => [template._id, template]),
    );
    const groupLinks = await ctx.db
      .query("schoolGroupBranches")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .take(2);
    const groupLink = groupLinks[0] ?? null;
    const singleGroupId = groupLinks.length === 1 ? groupLinks[0].groupId : null;
    const activeGroup = groupLink ? await ctx.db.get(groupLink.groupId) : null;
    const proprietorPersonId = activeGroup?.status === "active" ? activeGroup.proprietorPersonId : null;
    const extraTemplates = new Map<Id<"roleTemplates">, Promise<Doc<"roleTemplates"> | null>>();
    const loadTemplate = (id: Id<"roleTemplates">) => {
      const cached = templatesById.get(id);
      if (cached) return Promise.resolve(cached);
      let pending = extraTemplates.get(id);
      if (!pending) {
        pending = ctx.db.get(id);
        extraTemplates.set(id, pending);
      }
      return pending;
    };
    const isTemplateInSchoolScope = (template: Doc<"roleTemplates">) =>
      template.scope === "global" ||
      (template.scope === "branch" && template.schoolId === args.schoolId) ||
      (template.scope === "group" && singleGroupId !== null && template.groupId === singleGroupId);
    return {
      catalog: canonicalCapabilities([...CAPABILITY_CATALOG]),
      factoryTemplates: Object.entries(FACTORY_ROLE_DEFINITIONS).map(
        ([code, value]) => ({
          code,
          ...value,
          capabilities: canonicalCapabilities(value.capabilities),
        }),
      ),
      templates: templates.map((template) => ({ ...template, capabilities: effectiveTemplateCapabilities(template) })),
      branchVersions: branch,
      templateGovernance: {
        source: effectiveRoleTemplates.source,
        mode: effectiveRoleTemplates.mode,
        groupVersion: effectiveRoleTemplates.groupVersion,
        revision: effectiveRoleTemplates.revision,
      },
      canConfigureTemplates: auth.owner,
      ceiling: auth.ceiling,
      members: await Promise.all(
        members.map(async (m) => {
          const [person, roles] = await Promise.all([
            ctx.db.get(m.personId),
            ctx.db.query("membershipRoleAssignments")
              .withIndex("by_membership", (q) => q.eq("membershipId", m._id)).take(101),
          ]);
          const branchRoles = roles.filter(role => !groupLink || !role.standaloneOwnership);
          let isProprietor = proprietorPersonId !== null && proprietorPersonId === m.personId;
          if (!isProprietor) {
            const roleTemplates = await Promise.all(branchRoles.map(({ roleTemplateId }) => loadTemplate(roleTemplateId)));
            isProprietor = branchRoles.some((ra, index) => {
              const template = roleTemplates[index];
              if (template?.code === "proprietor") return isTemplateInSchoolScope(template);
              return !template && ra.roleTemplateKey === "proprietor";
            });
          }
          let legacyBaseline = false;
          if (Boolean(m.legacyUserId) && !isProprietor && roles.length === 0 && m.permissionsManagedAt === undefined) {
            const [directGrant, directRestriction, ceiling] = await Promise.all([
              ctx.db.query("membershipDirectGrants").withIndex("by_membership", (q) => q.eq("membershipId", m._id)).first(),
              ctx.db.query("membershipDirectRestrictions").withIndex("by_membership", (q) => q.eq("membershipId", m._id)).first(),
              ctx.db.query("delegationCeilings").withIndex("by_membership", (q) => q.eq("membershipId", m._id)).first(),
            ]);
            legacyBaseline = !directGrant && !directRestriction && !ceiling;
          }
          return {
            membershipId: m._id,
            personId: m.personId,
            name: person?.name ?? "Unavailable person",
            displayTitle: !isProprietor && roles.length !== branchRoles.length && m.displayTitle === "Proprietor" ? "" : m.displayTitle ?? "",
            isSelf: m._id === auth.membershipId,
            isProprietor,
            legacyBaseline,
            roleNames: [...new Set(branchRoles.flatMap(({ roleTemplateId, roleTemplateKey }) => {
              const name = templatesById.get(roleTemplateId)?.name ?? (roleTemplateKey ? FACTORY_ROLE_DEFINITIONS[roleTemplateKey]?.name : undefined);
              return name ? [name] : [];
            }))],
          };
        }),
      ),
    };
  },
});

export const getMemberPermissionConfiguration = query({
  args: { schoolId: v.id("schools"), membershipId: v.id("branchMemberships") },
  handler: async (ctx, args) => {
    await managementAuthority(ctx, args.schoolId);
    const member = await ctx.db.get(args.membershipId);
    if (!member || member.schoolId !== args.schoolId)
      throw new ConvexError("Target membership not found in this branch");
    const rows = await permissionRows(ctx, member._id);
    let editable = true;
    try {
      await editableTarget(ctx, args.schoolId, member._id);
    } catch {
      editable = false;
    }
    const grouped = rows.roles.some(row => row.standaloneOwnership) && Boolean(await ctx.db
      .query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).first());
    return {
      revision: member.updatedAt,
      displayTitle: member.displayTitle ?? "",
      roleTemplateIds: rows.roles.filter(row => !grouped || !row.standaloneOwnership).map(row => row.roleTemplateId),
      grants: canonicalCapabilities(rows.grants.map((g) => g.capability)),
      restrictions: canonicalCapabilities(
        rows.restrictions.map((r) => r.capability),
      ),
      ceiling: rows.ceiling
        ? canonicalCapabilities(rows.ceiling.allowedCapabilities)
        : [],
      effective: await evaluateEffectiveCapabilities(ctx, member._id),
      editable,
      legacyBaseline: Boolean(member.legacyUserId) && member.permissionsManagedAt === undefined &&
        rows.roles.length === 0 && rows.grants.length === 0 && rows.restrictions.length === 0 && !rows.ceiling,
    };
  },
});

export async function reviewStaffPermissions(
  ctx: Context, user: Doc<"users">, membership: Doc<"branchMemberships"> | null,
  decision?: Infer<typeof staffPermissionDecision>,
) {
  const auth = await managementAuthority(ctx, user.schoolId);
  if (auth.userId === user._id || (auth.personId && auth.personId === user.personId))
    throw new ConvexError("You cannot review your own returning access");
  const compatibilityRows = await ctx.db.query("schoolCapabilityGrants").withIndex("by_school_and_user", q => q.eq("schoolId", user.schoolId).eq("userId", user._id)).take(101);
  if (compatibilityRows.length > 100) throw new ConvexError("Compatibility permission history requires bounded review");
  const compatibilityGrants = compatibilityRows.map(row => ({
    grantId: row._id, capability: row.capability, scope: row.scope,
    programmeId: row.programmeId, intakeId: row.intakeId, expiresAt: row.expiresAt, revokedAt: row.revokedAt,
  }));
  const now = Date.now();
  const hasActiveCompatibilityGrants = compatibilityRows.some(row => !row.revokedAt && (!row.expiresAt || row.expiresAt > now));
  if (hasActiveCompatibilityGrants && !auth.owner && auth.membershipId)
    throw new ConvexError("Compatibility grants require proprietor review");
  if (decision?.mode === "replace" && hasActiveCompatibilityGrants)
    throw new ConvexError("Replace or revoke compatibility grants through their existing authority before reviewing rehire");
  if (!membership) {
    // Preserve the existing unmigrated permission-management authority, without creating grants.
    if (!auth.owner && await isPermissionManaged(ctx, auth))
      throw new ConvexError("Legacy target requires proprietor permission review");
    const previous = {
      compatibilityGrants,
      displayTitle: user.role, roleTemplateIds: [], grants: [], restrictions: [], ceiling: [],
      effective: user.role === "admin" || user.isSchoolAdmin ? [...CAPABILITY_CATALOG] : [],
      legacyBaseline: true,
    };
    if (decision && (decision.mode !== "retain" || decision.displayTitle !== previous.displayTitle ||
        decision.roleTemplateIds.length || decision.grants.length || decision.restrictions.length))
      throw new ConvexError("Legacy access can only be retained; canonical mapping is required to replace it");
    return { previous, proposed: previous, permissionState: JSON.stringify({ userId: user._id, role: user.role, isSchoolAdmin: user.isSchoolAdmin, authId: user.authId, authTokenIdentifier: user.authTokenIdentifier, compatibilityRows, previous }) };
  }
  const { auth: targetAuth } = await editableTarget(ctx, user.schoolId, membership._id, true);
  const rows = await permissionRows(ctx, membership._id);
  const previous = {
    compatibilityGrants,
    displayTitle: membership.displayTitle ?? "", roleTemplateIds: rows.roles.map(r => r.roleTemplateId),
    grants: canonicalCapabilities(rows.grants.map(r => r.capability)),
    restrictions: canonicalCapabilities(rows.restrictions.map(r => r.capability)),
    ceiling: rows.ceiling ? canonicalCapabilities(rows.ceiling.allowedCapabilities) : [],
    effective: await evaluateEffectiveCapabilities(ctx, membership._id, {}, true),
    legacyBaseline: membership.permissionsManagedAt === undefined && !rows.roles.length &&
      !rows.grants.length && !rows.restrictions.length && !rows.ceiling,
  };
  let proposed = previous;
  if (decision) {
    if (decision.displayTitle.length > 100 || decision.roleTemplateIds.length > 30)
      throw new ConvexError("Provide a title and at most 30 templates");
    const grants = canonicalCapabilities(decision.grants), restrictions = canonicalCapabilities(decision.restrictions);
    if (grants.some(c => restrictions.includes(c))) throw new ConvexError("A capability cannot be both granted and restricted");
    const ids = [...new Set(decision.roleTemplateIds)].sort();
    if (decision.mode === "retain") {
      const retainedTemplates = await Promise.all(ids.map(id => templateForSchool(ctx, id, user.schoolId)));
      await assertTemplatesAvailableForAssignment(ctx, user.schoolId, retainedTemplates);
      if (decision.displayTitle !== previous.displayTitle || JSON.stringify(ids) !== JSON.stringify([...previous.roleTemplateIds].sort()) ||
          JSON.stringify(grants) !== JSON.stringify(previous.grants) || JSON.stringify(restrictions) !== JSON.stringify(previous.restrictions))
        throw new ConvexError("CONFLICT: Retained access no longer matches the reviewed previous configuration. Review again.");
    } else {
      const templates = await Promise.all(ids.map(id => templateForSchool(ctx, id, user.schoolId)));
      await assertTemplatesAvailableForAssignment(ctx, user.schoolId, templates);
      if (templates.some(t => t.code === "proprietor")) throw new ConvexError("Ownership requires separate recovery");
      const effective = await evaluateEffectiveCapabilities(ctx, membership._id, {
        candidateRoleTemplateIds: ids, candidateDirectGrants: grants, candidateDirectRestrictions: restrictions,
      }, true);
      assertDelegable(targetAuth, [...previous.grants, ...previous.restrictions, ...grants, ...restrictions,
        ...templates.flatMap(t => t.capabilities), ...effective]);
      proposed = { ...previous, displayTitle: decision.displayTitle.trim(), roleTemplateIds: ids, grants, restrictions, effective, legacyBaseline: false };
    }
    // Retention is an access decision too; it cannot delegate authority the actor does not hold.
    assertDelegable(targetAuth, proposed.effective);
  }
  const templates = await Promise.all([...new Set([...previous.roleTemplateIds, ...proposed.roleTemplateIds])].map(id => ctx.db.get(id)));
  const local = await ctx.db.query("roleTemplates").withIndex("by_scope_and_school", q => q.eq("scope", "branch").eq("schoolId", user.schoolId)).take(101);
  if (local.length > 100) throw new ConvexError("Role template directory requires review");
  const governance = await resolveEffectiveGroupSetting(ctx, user.schoolId, "role_templates", {
    domain: "role_templates", value: { templateIds: local.map(t => t._id) },
  });
  return { previous, proposed, permissionState: JSON.stringify({
    userId: user._id, personId: user.personId, authId: user.authId, authTokenIdentifier: user.authTokenIdentifier,
    role: user.role, isSchoolAdmin: user.isSchoolAdmin,
    membership, rows, templates, governance, compatibilityRows, previous, proposed,
  }) };
}

const saveMemberPermissionArgs = v.object({
    schoolId: v.id("schools"),
    targetMembershipId: v.id("branchMemberships"),
    expectedRevision: v.number(),
    displayTitle: v.string(),
    roleTemplateIds: v.array(v.id("roleTemplates")),
    factoryRoleCodes: v.optional(v.array(v.string())),
    grants: v.array(v.string()),
    restrictions: v.array(v.string()),
    reason: v.string(),
});
export async function saveMemberPermissionsHelper(
  ctx: MutationCtx, args: Infer<typeof saveMemberPermissionArgs>,
  lifecycleReview = false,
) {
    const { auth, target } = await editableTarget(
      ctx,
      args.schoolId,
      args.targetMembershipId,
      lifecycleReview,
      Date.now(),
    );
    if (target.updatedAt !== args.expectedRevision)
      throw new ConvexError(
        "CONFLICT: Access changed since preview. Reload and review again.",
      );
    if (
      args.reason.trim().length < 8 ||
      args.reason.length > 240 ||
      args.displayTitle.length > 100 ||
      args.roleTemplateIds.length + (args.factoryRoleCodes?.length ?? 0) > 30
    )
      throw new ConvexError(
        "Provide a concise reason (8–240 characters), title and at most 30 templates",
      );
    const grants = canonicalCapabilities(args.grants),
      restrictions = canonicalCapabilities(args.restrictions);
    if (grants.some((c) => restrictions.includes(c)))
      throw new ConvexError(
        "A capability cannot be both granted and restricted",
      );
    const templates = await Promise.all(
      [...new Set(args.roleTemplateIds)].map((id) =>
        templateForSchool(ctx, id, args.schoolId),
      ),
    );
    await assertTemplatesAvailableForAssignment(ctx, args.schoolId, templates);
    if (templates.some((t) => t.code === "proprietor"))
      throw new ConvexError(
        "Ownership assignment requires separate reviewed recovery",
      );
    const templatesById = new Map(templates.map(template => [template._id, template]));
    // Materialize only during the assignment. A rejected save rolls these writes back too.
    for (const code of new Set(args.factoryRoleCodes ?? [])) {
      const template = await ensureFactoryRoleTemplateForAssignment(ctx, code);
      assertDelegable(auth, effectiveTemplateCapabilities(template));
      templatesById.set(template._id, template);
    }
    const roleTemplateIds = [...templatesById.keys()];
    assertDelegable(auth, [
      ...grants,
      ...restrictions,
      ...templates.flatMap((template) => effectiveTemplateCapabilities(template)),
    ]);
    const previous = await permissionRows(ctx, target._id);
    // Removal can restore restricted rights or the legacy baseline; evaluate the full resulting set too.
    assertDelegable(auth, [
      ...previous.grants.map((g) => g.capability),
      ...previous.restrictions.map((r) => r.capability),
      ...(await evaluateEffectiveCapabilities(ctx, target._id, {
        candidateRoleTemplateIds: roleTemplateIds,
        candidateDirectGrants: grants,
        candidateDirectRestrictions: restrictions,
      }, lifecycleReview)),
    ]);
    for (const row of [
      ...previous.roles,
      ...previous.grants,
      ...previous.restrictions,
    ])
      await ctx.db.delete(row._id);
    const now = Math.max(Date.now(), target.updatedAt + 1);
    for (const template of templatesById.values())
      await ctx.db.insert("membershipRoleAssignments", {
        membershipId: target._id,
        roleTemplateId: template._id,
        roleTemplateKey: template.code,
        assignedBy: auth.personId,
        assignedAt: now,
      });
    for (const capability of grants)
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: target._id,
        capability,
        grantedBy: auth.personId,
        grantedAt: now,
        reason: args.reason.trim(),
      });
    for (const capability of restrictions)
      await ctx.db.insert("membershipDirectRestrictions", {
        membershipId: target._id,
        capability,
        restrictedBy: auth.personId,
        restrictedAt: now,
        reason: args.reason.trim(),
      });
    await ctx.db.patch(target._id, {
      displayTitle: args.displayTitle.trim(),
      permissionsManagedAt: target.permissionsManagedAt ?? now,
      updatedAt: now,
    });
    await auditChange(
      ctx,
      auth,
      target._id,
      "permissions_configuration_saved",
      args.reason.trim(),
      {
        beforeSummary: JSON.stringify({
          templates: previous.roles.map((r) => r.roleTemplateId),
          grants: previous.grants.map((g) => g.capability),
          restrictions: previous.restrictions.map((r) => r.capability),
        }),
        afterSummary: JSON.stringify({
          templates: roleTemplateIds,
          grants,
          restrictions,
          titleChanged: target.displayTitle !== args.displayTitle.trim(),
        }),
      },
    );
    return { success: true };
}
export const saveMemberPermissions = mutation({
  args: saveMemberPermissionArgs.fields,
  handler: (ctx, args) => saveMemberPermissionsHelper(ctx, args),
});

/** Template revisions are new branch-scoped records, never an implicit bulk access change. */
export const createRoleTemplateVersion = mutation({
  args: {
    schoolId: v.id("schools"),
    name: v.string(),
    capabilities: v.array(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await managementAuthority(ctx, args.schoolId);
    if (!auth.owner)
      throw new ConvexError(
        "Forbidden: Proprietor authority required to configure templates",
      );
    if (
      !args.name.trim() ||
      args.name.length > 100 ||
      args.reason.trim().length < 8 ||
      args.reason.length > 240
    )
      throw new ConvexError("Provide a template name and review reason");
    const capabilities = canonicalCapabilities(args.capabilities);
    const now = Date.now();
    const templateId = await ctx.db.insert("roleTemplates", {
      name: args.name.trim(),
      code: `custom_${now}`,
      scope: "branch",
      schoolId: args.schoolId,
      capabilities,
      isSystem: false,
      createdAt: now,
      updatedAt: now,
    });
    await auditChange(
      ctx,
      auth,
      templateId,
      "role_template_version_created",
      args.reason.trim(),
      { afterSummary: JSON.stringify({ templateId, capabilities }) },
    );
    return { templateId };
  },
});

// Existing public single-change contracts use the same authority checks as the editor.
export const assignRoleToMembership = mutation({
  args: {
    schoolId: v.id("schools"),
    targetMembershipId: v.id("branchMemberships"),
    roleTemplateId: v.id("roleTemplates"),
  },
  handler: async (ctx, args) => {
    const { auth, target } = await editableTarget(
      ctx,
      args.schoolId,
      args.targetMembershipId,
      false,
      Date.now(),
    );
    const template = await templateForSchool(
      ctx,
      args.roleTemplateId,
      args.schoolId,
    );
    await assertTemplatesAvailableForAssignment(ctx, args.schoolId, [template]);
    if (template.code === "proprietor")
      throw new ConvexError(
        "Ownership assignment requires separate reviewed recovery",
      );
    assertDelegable(auth, effectiveTemplateCapabilities(template));
    const existing = await ctx.db
      .query("membershipRoleAssignments")
      .withIndex("by_membership_and_role", (q) =>
        q.eq("membershipId", target._id).eq("roleTemplateId", template._id),
      )
      .unique();
    if (existing) return { success: true };
    await ctx.db.insert("membershipRoleAssignments", {
      membershipId: target._id,
      roleTemplateId: template._id,
      roleTemplateKey: template.code,
      assignedBy: auth.personId,
      assignedAt: Date.now(),
    });
    await ctx.db.patch(target._id, {
      permissionsManagedAt: target.permissionsManagedAt ?? Date.now(),
      updatedAt: Math.max(Date.now(), target.updatedAt + 1),
    });
    await auditChange(ctx, auth, target._id, "role_assigned", undefined, {
      afterSummary: `Assigned template ${template._id} (${template.code})`,
    });
    return { success: true };
  },
});

const directArgs = {
  schoolId: v.id("schools"),
  targetMembershipId: v.id("branchMemberships"),
  capability: v.string(),
  reason: v.optional(v.string()),
};
async function setDirect(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    targetMembershipId: Id<"branchMemberships">;
    capability: string;
    reason?: string;
  },
  restrict: boolean,
) {
  const { auth, target } = await editableTarget(
    ctx,
    args.schoolId,
    args.targetMembershipId,
    false,
    Date.now(),
  );
  const [capability] = canonicalCapabilities([args.capability]);
  assertDelegable(auth, [capability]);
  const rows = await permissionRows(ctx, target._id);
  for (const row of [...rows.grants, ...rows.restrictions])
    if (normalizeCapability(row.capability) === capability)
      await ctx.db.delete(row._id);
  if (restrict)
    await ctx.db.insert("membershipDirectRestrictions", {
      membershipId: target._id,
      capability,
      restrictedBy: auth.personId,
      restrictedAt: Date.now(),
      reason: args.reason?.slice(0, 240),
    });
  else
    await ctx.db.insert("membershipDirectGrants", {
      membershipId: target._id,
      capability,
      grantedBy: auth.personId,
      grantedAt: Date.now(),
      reason: args.reason?.slice(0, 240),
    });
  await ctx.db.patch(target._id, {
    permissionsManagedAt: target.permissionsManagedAt ?? Date.now(),
    updatedAt: Math.max(Date.now(), target.updatedAt + 1),
  });
  await auditChange(
    ctx,
    auth,
    target._id,
    restrict ? "direct_restriction_configured" : "direct_grant_configured",
    args.reason,
    { afterSummary: `${capability}: ${restrict ? "restricted" : "granted"}` },
  );
  return { success: true };
}
export const grantDirectCapability = mutation({
  args: directArgs,
  handler: (ctx, args) => setDirect(ctx, args, false),
});
export const restrictDirectCapability = mutation({
  args: directArgs,
  handler: (ctx, args) => setDirect(ctx, args, true),
});

export const setDelegationCeiling = mutation({
  args: {
    schoolId: v.id("schools"),
    targetMembershipId: v.id("branchMemberships"),
    allowedCapabilities: v.array(v.string()),
    expectedRevision: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { auth, target } = await editableTarget(
      ctx,
      args.schoolId,
      args.targetMembershipId,
    );
    if (
      args.expectedRevision !== undefined &&
      args.expectedRevision !== target.updatedAt
    )
      throw new ConvexError("CONFLICT: Access changed since preview");
    if (
      args.reason !== undefined &&
      (args.reason.trim().length < 8 || args.reason.length > 240)
    )
      throw new ConvexError("Provide a concise review reason");
    if (!auth.owner)
      throw new ConvexError(
        "Forbidden: Only the School Proprietor can configure delegation ceilings",
      );
    const allowedCapabilities = canonicalCapabilities(args.allowedCapabilities);
    // Manager authority itself is never delegable, even when explicitly requested in a ceiling.
    if (allowedCapabilities.includes("staff.permissions.manage"))
      throw new ConvexError(
        "Permission-manager authority cannot be delegated through a ceiling",
      );
    const existing = await ctx.db
      .query("delegationCeilings")
      .withIndex("by_membership", (q) => q.eq("membershipId", target._id))
      .unique();
    const value = {
      allowedCapabilities,
      updatedBy: auth.personId,
      updatedAt: Date.now(),
    };
    if (existing) await ctx.db.patch(existing._id, value);
    else
      await ctx.db.insert("delegationCeilings", {
        membershipId: target._id,
        ...value,
      });
    await ctx.db.patch(target._id, {
      permissionsManagedAt: target.permissionsManagedAt ?? Date.now(),
      updatedAt: Math.max(Date.now(), target.updatedAt + 1),
    });
    await auditChange(
      ctx,
      auth,
      target._id,
      "delegation_ceiling_updated",
      args.reason,
      {
        beforeSummary: JSON.stringify(existing?.allowedCapabilities ?? []),
        afterSummary: JSON.stringify(allowedCapabilities),
      },
    );
    return { success: true };
  },
});
