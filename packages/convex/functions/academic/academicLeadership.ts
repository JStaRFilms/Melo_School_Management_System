import { paginationOptsValidator, type WithoutSystemFields } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { requiredText } from "../admissionsOpsSupport";
import { resolveActiveMembershipDetails } from "./auth";
import { recordAuditEventHelper } from "./audit";
import { evaluateMembershipRbacSnapshot, isMembershipPermissionManaged } from "./rbac";
import { getReadableUserName } from "./studentNameCompat";
import {
  activeSectionAssignments, isLeadershipStaff, leadershipDenied, MAX_SCOPE_MEMBERS, MAX_SCOPES_PER_MEMBER, membershipLeadershipAssignments,
} from "./academicLeadershipAccess";
import { departmentProgressArgs, readDepartmentProgress } from "./academicDepartmentProgress";

const MAX_SCOPE_ITEMS = 32;
const schoolArg = { schoolId: v.id("schools") };
const membersArg = { membershipIds: v.array(v.id("branchMemberships")) };
const departmentTarget = { ...schoolArg, scopeId: v.id("academicDepartments") };
const sectionTarget = { ...schoolArg, scopeId: v.id("classSections") };
const departmentSave = v.object({
  ...schoolArg, scopeId: v.optional(departmentTarget.scopeId), ...membersArg,
  name: v.string(), code: v.optional(v.string()), subjectIds: v.array(v.id("subjects")),
});
const sectionSave = v.object({
  ...schoolArg, scopeId: v.optional(sectionTarget.scopeId), ...membersArg,
  name: v.string(), classIds: v.array(v.id("classes")), canCertifyReports: v.boolean(), canPublishReports: v.optional(v.boolean()),
});
const writeArgsValidator = v.object({ reviewedKey: v.string(), idempotencyKey: v.string() });
const writeArgs = writeArgsValidator.fields;
const listArgs = { ...schoolArg, paginationOpts: paginationOptsValidator, archived: v.optional(v.boolean()) };

type Change =
  | ({ kind: "department"; operation: "save" } & Infer<typeof departmentSave>)
  | ({ kind: "section"; operation: "save" } & Infer<typeof sectionSave>)
  | { kind: "department"; operation: "archive"; schoolId: Id<"schools">; scopeId: Id<"academicDepartments"> }
  | { kind: "section"; operation: "archive"; schoolId: Id<"schools">; scopeId: Id<"classSections"> };

async function managementAuthority(ctx: QueryCtx, schoolId: Id<"schools">, kind: Change["kind"], delegatesReportAuthority = false) {
  const { membership, person, user, school } = await resolveActiveMembershipDetails(ctx, schoolId);
  if (!membership || !person) throw leadershipDenied();
  const snapshot = await evaluateMembershipRbacSnapshot(ctx, { membership, person, user, school });
  const capability = kind === "department" ? "academic.subjects.manage" : "academic.classes.manage";
  if (!(snapshot.permissionManaged || snapshot.isProprietor) || !snapshot.effectiveCapabilities.includes(capability) ||
      (delegatesReportAuthority && !snapshot.effectiveCapabilities.includes("academic.report_cards.publish_final"))) {
    throw leadershipDenied();
  }
  return { membership, person, role: user?.role ?? "member" };
}

function scopeMembers(ctx: QueryCtx, schoolId: Id<"schools">, scopeId: NonNullable<Change["scopeId"]>) {
  return ctx.db.query("academicLeadershipAssignments")
    .withIndex("by_school_and_scope", q => q.eq("schoolId", schoolId).eq("scopeId", scopeId)).take(MAX_SCOPE_MEMBERS + 1);
}

function assertListSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 25) throw new ConvexError("Choose a page size from 1 to 25.");
}

export const listDepartments = query({
  args: listArgs,
  handler: async (ctx, { schoolId, archived = false, paginationOpts }) => {
    await managementAuthority(ctx, schoolId, "department");
    assertListSize(paginationOpts.numItems);
    const result = await ctx.db.query("academicDepartments")
      .withIndex("by_school_and_is_archived", q => q.eq("schoolId", schoolId).eq("isArchived", archived)).paginate(paginationOpts);
    return { ...result, page: await Promise.all(result.page.map(async row => ({ ...row,
      hodMembershipIds: (await scopeMembers(ctx, schoolId, row._id)).map(link => link.membershipId),
    }))) };
  },
});

export const listClassSections = query({
  args: listArgs,
  handler: async (ctx, { schoolId, archived = false, paginationOpts }) => {
    await managementAuthority(ctx, schoolId, "section");
    assertListSize(paginationOpts.numItems);
    const result = await ctx.db.query("classSections")
      .withIndex("by_school_and_is_archived", q => q.eq("schoolId", schoolId).eq("isArchived", archived)).paginate(paginationOpts);
    return { ...result, page: await Promise.all(result.page.map(async row => ({ ...row,
      headMembershipIds: (await scopeMembers(ctx, schoolId, row._id)).map(link => link.membershipId),
    }))) };
  },
});

async function eligibleStaff(ctx: QueryCtx, schoolId: Id<"schools">, membership: Doc<"branchMemberships"> | null) {
  if (membership?.schoolId !== schoolId || membership.status !== "active" || !membership.legacyUserId) return null;
  const [person, user] = await Promise.all([ctx.db.get(membership.personId), ctx.db.get(membership.legacyUserId)]);
  return person?.status === "active" && person.identityReconciliationState !== "reconciliation_required" &&
    isLeadershipStaff(user) && user.schoolId === schoolId && (!user.personId || user.personId === person._id) ? user : null;
}

export const listLeadershipCandidates = query({
  args: { ...schoolArg, kind: v.union(v.literal("department"), v.literal("class_section")) },
  returns: v.array(v.object({ membershipId: v.id("branchMemberships"), displayName: v.string(),
    roleLabel: v.string(), permissionManaged: v.boolean() })),
  handler: async (ctx, { schoolId, kind }) => {
    await managementAuthority(ctx, schoolId, kind === "department" ? "department" : "section");
    const limit = 250;
    const memberships = await ctx.db.query("branchMemberships")
      .withIndex("by_school_and_status", q => q.eq("schoolId", schoolId).eq("status", "active")).take(limit + 1);
    if (memberships.length > limit) throw new ConvexError("This staff list is too large to open here.");
    const candidates = await Promise.all(memberships.map(async membership => {
      const user = await eligibleStaff(ctx, schoolId, membership);
      if (!user) return null;
      // Managed memberships normally have a marker. Older ones can still have explicit permissions.
      // Probe for presence rather than loading every candidate's full permission configuration.
      const permissionManaged = membership.permissionsManagedAt !== undefined || (await Promise.all([
        ctx.db.query("membershipRoleAssignments").withIndex("by_membership", q => q.eq("membershipId", membership._id)).first(),
        ctx.db.query("membershipDirectGrants").withIndex("by_membership", q => q.eq("membershipId", membership._id)).first(),
        ctx.db.query("membershipDirectRestrictions").withIndex("by_membership", q => q.eq("membershipId", membership._id)).first(),
        ctx.db.query("delegationCeilings").withIndex("by_membership", q => q.eq("membershipId", membership._id)).first(),
      ])).some(Boolean);
      if (kind === "class_section" && !permissionManaged) return null;
      return { membershipId: membership._id, displayName: getReadableUserName(user).displayName,
        roleLabel: user.role === "teacher" ? "Teacher" : user.role === "admin" ? "Administrator" : "Staff", permissionManaged };
    }));
    return candidates.filter(candidate => candidate !== null).sort((a, b) => a.displayName.localeCompare(b.displayName));
  },
});

function boundedIds<T extends string>(ids: T[], max: number, label: string) {
  if (ids.length > max || new Set(ids).size !== ids.length) throw new ConvexError(`Choose up to ${max} distinct ${label}.`);
  return [...ids].sort();
}

function normalizeChange(change: Change): Change {
  if (change.operation === "archive") return change;
  const name = requiredText(change.name, "Name", 100);
  const membershipIds = boundedIds(change.membershipIds, MAX_SCOPE_MEMBERS, "staff members");
  return change.kind === "department"
    ? { ...change, name, membershipIds, code: change.code?.trim() ? requiredText(change.code, "Code", 24) : undefined,
      subjectIds: boundedIds(change.subjectIds, MAX_SCOPE_ITEMS, "subjects") }
    : { ...change, name, membershipIds, canPublishReports: change.canPublishReports ?? false,
      classIds: boundedIds(change.classIds, MAX_SCOPE_ITEMS, "classes") };
}

async function validateMembers(ctx: QueryCtx, change: Extract<Change, { operation: "save" }>) {
  await Promise.all(change.membershipIds.map(async id => {
    if (!await eligibleStaff(ctx, change.schoolId, await ctx.db.get(id))) {
      throw new ConvexError("Choose active staff members in this school.");
    }
    const links = await membershipLeadershipAssignments(ctx, change.schoolId, id, change.kind);
    if (change.kind === "section" && !await isMembershipPermissionManaged(ctx, id)) {
      throw new ConvexError("Set up permissions for each Section Head before assigning them.");
    }
    if (links.length === MAX_SCOPES_PER_MEMBER && !links.some(link => link.scopeId === change.scopeId)) {
      throw new ConvexError(`A staff member can have at most ${MAX_SCOPES_PER_MEMBER} assignments of each type.`);
    }
  }));
}

function changeIntent(change: Change) {
  return JSON.stringify(change, Object.keys(change).sort());
}

async function prepareChange(ctx: QueryCtx, change: Change) {
  const { schoolId, scopeId, operation } = change;
  const current = scopeId ? await ctx.db.get(scopeId) : null;
  if (scopeId && current?.schoolId !== schoolId) throw new ConvexError("Academic leadership scope not found in this school.");
  const links = scopeId ? await scopeMembers(ctx, schoolId, scopeId) : [];
  if (links.length > MAX_SCOPE_MEMBERS) throw new ConvexError("Too many assigned staff members. Review this scope before saving.");
  if (operation === "save") {
    const ids = change.kind === "department" ? change.subjectIds : change.classIds;
    const items = await Promise.all(ids.map(id => ctx.db.get(id)));
    if (items.some(item => item?.schoolId !== schoolId || item.isArchived)) {
      throw new ConvexError("Choose active subjects or classes in this school.");
    }
    await validateMembers(ctx, change);
  }
  // Bind the dry run to the normalized arguments and the revision it reviewed.
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([changeIntent(change), current?.revision ?? 0])));
  const reviewedKey = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  return { reviewedKey, current, links };
}

function authorityForChange(ctx: QueryCtx, change: Change) {
  const delegates = change.operation === "save" && change.kind === "section" && !!(change.canCertifyReports || change.canPublishReports);
  return managementAuthority(ctx, change.schoolId, change.kind, delegates);
}

async function previewChange(ctx: QueryCtx, input: Change) {
  await authorityForChange(ctx, input);
  const change = normalizeChange(input);
  const { reviewedKey, current, links } = await prepareChange(ctx, change);
  return { reviewedKey, current, change, currentMembershipIds: links.map(link => link.membershipId) };
}

type WriteRequest = Infer<typeof writeArgsValidator>;
async function applyChange(ctx: MutationCtx, input: Extract<Change, { kind: "department" }>, request: WriteRequest): Promise<{ scopeId: Id<"academicDepartments">; replayed: boolean }>;
async function applyChange(ctx: MutationCtx, input: Extract<Change, { kind: "section" }>, request: WriteRequest): Promise<{ scopeId: Id<"classSections">; replayed: boolean }>;
async function applyChange(ctx: MutationCtx, input: Change, request: WriteRequest) {
  const actor = await authorityForChange(ctx, input);
  const change = normalizeChange(input);
  const { schoolId, kind, operation } = change;
  const idempotencyKey = requiredText(request.idempotencyKey, "Request key", 128);
  if (!/^[0-9a-f]{64}$/.test(request.reviewedKey)) throw new ConvexError("Review the change before saving.");
  const intent = JSON.stringify([changeIntent(change), request.reviewedKey]);
  const prior = await ctx.db.query("academicLeadershipRequests")
    .withIndex("by_school_and_idempotency_key", q => q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
  if (prior) {
    if (prior.actorMembershipId !== actor.membership._id || prior.intent !== intent) {
      throw new ConvexError("This request key has already been used for a different request.");
    }
    const replayId = kind === "department" ? ctx.db.normalizeId("academicDepartments", prior.scopeId) : ctx.db.normalizeId("classSections", prior.scopeId);
    if (!replayId) throw new ConvexError("This request key has already been used for a different request.");
    return { scopeId: replayId, replayed: true };
  }
  const { reviewedKey, current, links } = await prepareChange(ctx, change);
  if (reviewedKey !== request.reviewedKey) throw new ConvexError("This scope changed since review. Review it again before saving.");
  const now = Date.now();
  const revision = (current?.revision ?? 0) + 1;
  let scopeId: NonNullable<Change["scopeId"]>;
  if (operation === "archive") {
    scopeId = change.scopeId;
    await ctx.db.patch(scopeId, { isArchived: true, updatedAt: now, revision });
    await Promise.all(links.map(row => ctx.db.delete(row._id)));
  } else {
    const fields = { schoolId, name: change.name, isArchived: false, updatedAt: now, revision };
    if (change.kind === "department") {
      const department = { ...fields, code: change.code, subjectIds: change.subjectIds };
      if (change.scopeId) await ctx.db.patch(change.scopeId, department);
      scopeId = change.scopeId ?? await ctx.db.insert("academicDepartments", { ...department, createdAt: now });
      const departmentId = scopeId;
      await replaceMembers(ctx, links, change.membershipIds, membershipId => ({ schoolId, membershipId, kind: "department", scopeId: departmentId }));
    } else {
      const section = { ...fields, classIds: change.classIds, canCertifyReports: change.canCertifyReports, canPublishReports: change.canPublishReports ?? false };
      if (change.scopeId) await ctx.db.patch(change.scopeId, section);
      scopeId = change.scopeId ?? await ctx.db.insert("classSections", { ...section, createdAt: now });
      const sectionId = scopeId;
      await replaceMembers(ctx, links, change.membershipIds, membershipId => ({ schoolId, membershipId, kind: "section", scopeId: sectionId }));
    }
  }
  await ctx.db.insert("academicLeadershipRequests", { schoolId, scopeId, actorMembershipId: actor.membership._id, idempotencyKey, intent });
  await recordAuditEventHelper(ctx, {
    schoolId, actorKind: "user", actorPersonId: actor.person._id, actorMembershipId: actor.membership._id,
    actorEmailSnapshot: actor.role, module: "academic", action: `academic_leadership.${kind}.${operation}`,
    targetType: kind === "department" ? "academicDepartments" : "classSections", targetId: scopeId, outcome: "success",
    safeSummary: operation === "archive" ? "Archived academic leadership scope and removed its assignments" : "Saved academic leadership scope and assignments",
    beforeSummary: current ? `revision=${current.revision}; assigned staff=${links.length}` : undefined,
    afterSummary: `revision=${revision}; assigned staff=${operation === "archive" ? 0 : change.membershipIds.length}` +
      (operation === "save" && change.kind === "section" ? `; certify=${change.canCertifyReports}; publish=${change.canPublishReports}` : ""),
  });
  return { scopeId, replayed: false };
}

async function replaceMembers(ctx: MutationCtx, links: Doc<"academicLeadershipAssignments">[],
  memberIds: Id<"branchMemberships">[], newLink: (id: Id<"branchMemberships">) => WithoutSystemFields<Doc<"academicLeadershipAssignments">>) {
  await Promise.all(links.filter(link => !memberIds.includes(link.membershipId)).map(link => ctx.db.delete(link._id)));
  await Promise.all(memberIds.filter(id => !links.some(link => link.membershipId === id)).map(id => ctx.db.insert("academicLeadershipAssignments", newLink(id))));
}

export const previewSaveDepartment = query({ args: departmentSave.fields,
  handler: (ctx, args) => previewChange(ctx, { ...args, kind: "department", operation: "save" }) });
export const saveDepartment = mutation({ args: { ...departmentSave.fields, ...writeArgs },
  handler: (ctx, { reviewedKey, idempotencyKey, ...args }) => applyChange(ctx, { ...args, kind: "department", operation: "save" }, { reviewedKey, idempotencyKey }) });
export const previewArchiveDepartment = query({ args: departmentTarget,
  handler: (ctx, args) => previewChange(ctx, { ...args, kind: "department", operation: "archive" }) });
export const archiveDepartment = mutation({ args: { ...departmentTarget, ...writeArgs },
  handler: (ctx, { reviewedKey, idempotencyKey, ...args }) => applyChange(ctx, { ...args, kind: "department", operation: "archive" }, { reviewedKey, idempotencyKey }) });
export const previewSaveClassSection = query({ args: sectionSave.fields,
  handler: (ctx, args) => previewChange(ctx, { ...args, kind: "section", operation: "save" }) });
export const saveClassSection = mutation({ args: { ...sectionSave.fields, ...writeArgs },
  handler: (ctx, { reviewedKey, idempotencyKey, ...args }) => applyChange(ctx, { ...args, kind: "section", operation: "save" }, { reviewedKey, idempotencyKey }) });
export const previewArchiveClassSection = query({ args: sectionTarget,
  handler: (ctx, args) => previewChange(ctx, { ...args, kind: "section", operation: "archive" }) });
export const archiveClassSection = mutation({ args: { ...sectionTarget, ...writeArgs },
  handler: (ctx, { reviewedKey, idempotencyKey, ...args }) => applyChange(ctx, { ...args, kind: "section", operation: "archive" }, { reviewedKey, idempotencyKey }) });

export const getDepartmentProgressOverview = query({ args: departmentProgressArgs.fields, handler: readDepartmentProgress });

export const getMyLeadershipScopes = query({
  args: schoolArg,
  handler: async (ctx, { schoolId }) => {
    const { membership, user } = await resolveActiveMembershipDetails(ctx, schoolId);
    if (!membership || !isLeadershipStaff(user)) throw leadershipDenied();
    const [assignments, sections] = await Promise.all([
      membershipLeadershipAssignments(ctx, schoolId, membership._id, "department"),
      (await isMembershipPermissionManaged(ctx, membership._id)) ? activeSectionAssignments(ctx, schoolId, membership._id) : [],
    ]);
    const departmentDocs = await Promise.all(assignments.map(row => row.kind === "department" ? ctx.db.get(row.scopeId) : null));
    const departments = departmentDocs.filter((row): row is Doc<"academicDepartments"> => row !== null && row.schoolId === schoolId && !row.isArchived);
    // A configured subject or class can later move or be archived. Don't project it as live scope.
    const itemIds = new Set([...departments.flatMap(row => row.subjectIds), ...sections.flatMap(row => row.classIds)]);
    const items = await Promise.all([...itemIds].map(id => ctx.db.get(id)));
    const activeIds = new Set(items.flatMap(item => item?.schoolId === schoolId && !item.isArchived ? [item._id] : []));
    return {
      departments: departments.map(row => ({ ...row, subjectIds: row.subjectIds.filter(id => activeIds.has(id)) })),
      classSections: sections.map(row => ({ ...row, classIds: row.classIds.filter(id => activeIds.has(id)) })),
    };
  },
});
