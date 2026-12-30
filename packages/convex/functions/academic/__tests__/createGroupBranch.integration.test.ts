import { NEW_SCHOOL_MODULE_DEFAULTS } from "@school/shared/product-modules";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import schema from "../../../schema";
import { CAPABILITY_CATALOG, ensureFactoryRoleTemplateForAssignment } from "../rbac";
import "../../auth";

const auth = vi.hoisted(() => ({
  findUserByEmail: vi.fn(), createUser: vi.fn(), linkAccount: vi.fn(),
  updatePassword: vi.fn(), deleteSessions: vi.fn(), deleteAccount: vi.fn(), deleteUser: vi.fn(),
}));
vi.mock("../../../betterAuth", async importOriginal => ({
  ...await importOriginal<typeof import("../../../betterAuth")>(),
  createAuth: () => ({ $context: Promise.resolve({
    password: { config: { minPasswordLength: 8, maxPasswordLength: 128 }, hash: async () => "mock-hash" },
    internalAdapter: auth,
  }) }),
}));

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const groups = api.functions.academic.groups;
const viewerAccess = api.functions.auth.getViewerAccess;
const viewerContext = api.functions.auth.getViewerContext;
const issuer = "https://deployment-auth.test";
const reserved = ["finance.bank_details.manage", "settings.domains.manage", "assets.group_share.manage", "audit.group.view", "system.tenant.recover"];
const stamp = { createdAt: 1, updatedAt: 1 };
const adminArgs = { adminName: "New Principal", adminEmail: "  NEW@EXAMPLE.TEST ", displayTitle: "  Campus Head  " };
const temporaryPassword = "Synthetic!123";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-branch-creation-test-secret");
  auth.findUserByEmail.mockResolvedValue(null);
  auth.createUser.mockResolvedValue({ id: "new-admin" });
});
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const hq = await ctx.db.insert("schools", {
      name: "School HQ", slug: "school-hq", status: "active",
      features: { ...NEW_SCHOOL_MODULE_DEFAULTS, billing: true }, ...stamp,
    });
    async function addStaff(subject: string, name: string) {
      const authTokenIdentifier = `${issuer}|${subject}`;
      const email = `${subject}@example.test`;
      const personId = await ctx.db.insert("persons", {
        name, email, authTokenIdentifier, identityReconciliationState: "resolved", status: "active", primarySchoolId: hq, ...stamp,
      });
      const userId = await ctx.db.insert("users", {
        schoolId: hq, personId, name, email, authTokenIdentifier, authId: subject, role: "admin", isSchoolAdmin: true, ...stamp,
      });
      const membershipId = await ctx.db.insert("branchMemberships", {
        schoolId: hq, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1,
      });
      return { personId, userId, membershipId };
    }
    const owner = await addStaff("owner", "Group Owner");
    const staff = await addStaff("staff", "Head Principal");
    const principal = await ensureFactoryRoleTemplateForAssignment(ctx, "principal");
    await ctx.db.insert("membershipRoleAssignments", {
      membershipId: staff.membershipId, roleTemplateId: principal._id, roleTemplateKey: principal.code, assignedAt: 1,
    });
    const groupId = await ctx.db.insert("schoolGroups", { name: "School Group", slug: "school-group", proprietorPersonId: owner.personId, status: "active", ...stamp });
    await ctx.db.insert("schoolGroupBranches", { schoolId: hq, groupId, isHeadquarters: true, linkedAt: 1 });
    const operatorId = await ctx.db.insert("platformAdmins", {
      authId: "operator", authTokenIdentifier: `${issuer}|operator`, name: "Platform Operator",
      email: "operator@example.test", isActive: true, ...stamp,
    });
    return { hq, owner, staff, groupId, operatorId };
  });
  const signIn = (subject: string) => t.withIdentity({ issuer, subject, tokenIdentifier: `${issuer}|${subject}` });
  const branch = { groupId: ids.groupId, name: "  School New Campus  ", slug: "  NEW-CAMPUS  ", confirmation: "new-campus", branchLabel: "  Main Street  " };
  const createArgs = { ...branch, initialAccess: { kind: "proprietor_only" as const } };
  const existingStaff = { kind: "existing_staff" as const, sourceSchoolId: ids.hq, personId: ids.staff.personId, role: "admin" as const, displayTitle: "  Principal  " };
  const snapshot = () => t.run(async ctx => Promise.all([
    ctx.db.query("schools").collect(), ctx.db.query("schoolGroupBranches").collect(), ctx.db.query("users").collect(),
    ctx.db.query("persons").collect(), ctx.db.query("branchMemberships").collect(), ctx.db.query("membershipRoleAssignments").collect(),
    ctx.db.query("schoolEnrollmentCounts").collect(), ctx.db.query("staffServiceEvents").collect(), ctx.db.query("auditEvents").collect(),
    ctx.db.query("groupBranchCreationRequests").collect(),
  ]));
  return { t, ...ids, signIn, operator: signIn("operator"), branch, createArgs, existingStaff, snapshot };
}

describe("Platform group branch creation", () => {
  it("creates a branch with safe defaults, immediate proprietor access, and statutory audit evidence", async () => {
    const f = await fixture();
    const { schoolId, branchLinkId, slug } = await f.operator.mutation(groups.createGroupBranch, f.createArgs);
    expect(slug).toBe("new-campus");
    const owner = f.signIn("owner");
    const branches = await owner.query(groups.listUserBranches, { schoolId: f.hq });
    expect(branches).toMatchObject([
      { schoolId: f.hq, isHeadquarters: true },
      { schoolId, isHeadquarters: false, branchLabel: "Main Street", membershipRoleTitle: "Proprietor", groupId: f.groupId },
    ]);
    expect(await owner.query(viewerAccess, {})).toMatchObject({ state: "ready", branch: { schoolId: f.hq }, membership: { isProprietor: true } });
    expect(await owner.query(viewerAccess, { schoolId })).toMatchObject({
      state: "ready", branch: { schoolId }, membership: { isProprietor: true }, effectiveCapabilities: [...CAPABILITY_CATALOG],
    });
    expect(await owner.query(viewerContext, { schoolId, capability: "finance.bank_details.manage" })).toMatchObject({ schoolId, role: "admin" });
    expect(await owner.query(groups.listGroupBranches, { groupId: f.groupId })).toContainEqual(expect.objectContaining({ schoolId, slug }));
    expect(await f.signIn("staff").query(groups.listUserBranches, {})).toMatchObject([{ schoolId: f.hq }]);

    const [school, link, count, member, audit, joined, alert] = await f.t.run(async ctx => Promise.all([
      ctx.db.get(schoolId), ctx.db.get(branchLinkId),
      ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
      ctx.db.query("branchMemberships").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
      ctx.db.query("auditEvents").withIndex("by_school_and_timestamp", q => q.eq("schoolId", schoolId)).unique(),
      ctx.db.query("staffServiceEvents").collect(), ctx.db.query("auditAlerts").unique(),
    ]));
    expect(school).toMatchObject({ name: "School New Campus", slug, branchLabel: "Main Street", status: "active", features: NEW_SCHOOL_MODULE_DEFAULTS });
    expect(link).toMatchObject({ groupId: f.groupId, schoolId, isHeadquarters: false });
    expect(count?.currentStudentCount).toBe(0);
    const projectionId = member?.legacyUserId;
    if (!member || !projectionId) throw new Error("Missing proprietor membership or projection");
    expect(member).toMatchObject({ personId: f.owner.personId, status: "active", isDefaultBranch: false, permissionsManagedAt: expect.any(Number) });
    const projection = await f.t.run(ctx => ctx.db.get(projectionId));
    expect(projection).toMatchObject({
      personId: f.owner.personId, schoolId, authId: "owner", authTokenIdentifier: `${issuer}|owner`,
      name: "Group Owner", email: "owner@example.test", role: "admin", isSchoolAdmin: true, employmentStatus: "active",
    });
    const role = await f.t.run(ctx => ctx.db.query("membershipRoleAssignments").withIndex("by_membership", q => q.eq("membershipId", member._id)).unique());
    expect(role?.roleTemplateKey).toBe("proprietor");
    expect(role?.standaloneOwnership).toBeUndefined();
    expect(audit).toMatchObject({
      schoolId, groupId: f.groupId, actorKind: "platform_admin", actorPlatformAdminId: f.operatorId,
      action: "group.branch_create", targetId: schoolId, retentionClass: "permanent_statutory", alertTier: "tier1_critical",
    });
    expect(alert).toMatchObject({ eventId: audit?._id, tier: "tier1_critical", targetRecipientPersonIds: [f.owner.personId] });
    expect(joined).toMatchObject([{ schoolId, type: "joined", personId: f.owner.personId, membershipId: member._id, afterStatus: "active" }]);
  });

  it("projects the existing principal without copying authority or changing the default branch", async () => {
    const f = await fixture();
    const { schoolId } = await f.operator.mutation(groups.createGroupBranch, { ...f.branch, initialAccess: f.existingStaff });
    const session = f.signIn("staff");
    expect(await session.query(groups.listUserBranches, {})).toMatchObject([
      { schoolId: f.hq }, { schoolId, legacyRole: "admin", membershipRoleTitle: "Principal" },
    ]);
    expect(await session.query(viewerAccess, {})).toMatchObject({ state: "ready", branch: { schoolId: f.hq } });
    const access = await session.query(viewerAccess, { schoolId });
    expect(access).toMatchObject({ state: "ready", branch: { schoolId }, membership: { isProprietor: false }, displayTitle: "Principal" });
    if (access.state !== "ready") throw new Error("Branch access is not ready");
    expect(access.effectiveCapabilities).toContain("academic.classes.manage");
    for (const capability of reserved) expect(access.effectiveCapabilities).not.toContain(capability);
    await expect(session.query(viewerContext, { schoolId, capability: "finance.bank_details.manage" })).rejects.toThrow(/capability/);
    await expect(session.query(groups.getGroupOverview, { groupId: f.groupId })).rejects.toThrow(/Group audit authority/);
    await expect(f.signIn("owner").query(viewerAccess, { schoolId })).resolves.toMatchObject({ state: "ready", membership: { isProprietor: true } });
    const joined = await f.t.run(ctx => ctx.db.query("staffServiceEvents").collect());
    expect(joined).toMatchObject([
      { schoolId, personId: f.owner.personId, type: "joined" }, { schoolId, personId: f.staff.personId, type: "joined" },
    ]);
  });

  it("pages eligible source staff before a target branch exists", async () => {
    const f = await fixture();
    const picker = groups.listGroupBranchCreationCandidates;
    const args = { groupId: f.groupId, sourceSchoolId: f.hq };
    const first = await f.operator.query(picker, { ...args, paginationOpts: { cursor: null, numItems: 1 } });
    expect(first).toMatchObject({ page: [], isDone: false }); // HQ proprietor is excluded.
    const next = await f.operator.query(picker, { ...args, paginationOpts: { cursor: first.continueCursor, numItems: 1 } });
    expect(next.page).toMatchObject([{ personId: f.staff.personId, name: "Head Principal", currentRole: "admin", identityReady: true }]);
    await expect(f.signIn("owner").query(picker, { ...args, paginationOpts: { cursor: null, numItems: 50 } })).rejects.toThrow(/Platform admin/);
    await f.t.run(ctx => ctx.db.patch(f.staff.personId, { identityReconciliationState: "reconciliation_required" }));
    const reviewed = await f.operator.query(picker, { ...args, paginationOpts: { cursor: null, numItems: 50 } });
    expect(reviewed.page).toEqual([]);
  });

  it("assigns existing staff the operational Primary Admin role without granting ownership", async () => {
    const f = await fixture();
    const { schoolId } = await f.operator.mutation(groups.createGroupBranch, {
      ...f.branch, initialAccess: { ...f.existingStaff, startingAuthority: "primary_admin", displayTitle: "  Branch Administrator " },
    });
    const session = f.signIn("staff");
    expect(await session.query(viewerAccess, {})).toMatchObject({ state: "ready", branch: { schoolId: f.hq } });
    const access = await session.query(viewerAccess, { schoolId });
    expect(access).toMatchObject({ state: "ready", displayTitle: "Branch Administrator", membership: { isProprietor: false } });
    if (access.state !== "ready") throw new Error("Branch access is not ready");
    expect(access.effectiveCapabilities).toEqual(expect.arrayContaining(["staff.permissions.manage", "academic.classes.manage", "finance.reports.view"]));
    for (const capability of reserved) expect(access.effectiveCapabilities).not.toContain(capability);
  });

  it("accepts a published group-scoped role for the initial grant without enabling branch-wide inheritance", async () => {
    const f = await fixture();
    const roleTemplateId = await f.t.run(ctx => ctx.db.insert("roleTemplates", {
      name: "Applications reviewer", code: "group_applications", scope: "group", groupId: f.groupId,
      capabilities: ["enrollment.documents.review"], ...stamp,
    }));
    const request = { ...f.branch, initialAccess: { ...f.existingStaff, roleTemplateId } };
    await expect(f.operator.mutation(groups.createGroupBranch, request)).rejects.toThrow(/published group defaults/);
    await f.t.run(ctx => ctx.db.insert("groupSettingVersions", {
      groupId: f.groupId, domain: "role_templates", value: { templateIds: [roleTemplateId] },
      version: 1, allowBranchOverride: true, createdAt: 1, createdBy: f.owner.personId,
    }));
    const { schoolId } = await f.operator.mutation(groups.createGroupBranch, request);
    expect(await f.signIn("staff").query(viewerAccess, { schoolId })).toMatchObject({
      state: "ready", effectiveCapabilities: ["enrollment.documents.review"], membership: { isProprietor: false },
    });
    expect(await f.t.run(ctx => ctx.db.query("branchSettingOverrides").collect())).toEqual([]);
  });

  it("replays a committed branch mutation and rejects a different write using the same key", async () => {
    const f = await fixture();
    const request = { ...f.createArgs, idempotencyKey: "create-new-branch" };
    const result = await f.operator.mutation(groups.createGroupBranch, request);
    const committed = await f.snapshot();
    expect(await f.operator.mutation(groups.createGroupBranch, request)).toEqual(result);
    await expect(f.operator.mutation(groups.createGroupBranch, { ...request, initialAccess: f.existingStaff })).rejects.toThrow(/request key has already been used/);
    await expect(f.operator.mutation(groups.createGroupBranch, { ...request, slug: "other-campus", confirmation: "other-campus" })).rejects.toThrow(/request key has already been used/);
    expect(await f.snapshot()).toEqual(committed);
  });

  it("uses the chosen assignable role rather than the legacy admin baseline", async () => {
    const f = await fixture();
    const template = await f.t.run(ctx => ensureFactoryRoleTemplateForAssignment(ctx, "registrar"));
    const { schoolId } = await f.operator.mutation(groups.createGroupBranch, {
      ...f.branch, initialAccess: { ...f.existingStaff, roleTemplateId: template._id, displayTitle: "Admissions Lead" },
    });
    const access = await f.signIn("staff").query(viewerAccess, { schoolId });
    expect(access).toMatchObject({ state: "ready", displayTitle: "Admissions Lead", membership: { isProprietor: false } });
    if (access.state !== "ready") throw new Error("Branch access is not ready");
    expect(access.effectiveCapabilities).toContain("enrollment.intakes.manage");
    expect(access.effectiveCapabilities).not.toContain("academic.classes.manage");
  });

  it.each(["principal", "primary_admin"] as const)("commits the provisioned %s as a new-branch-only administrator", async startingAuthority => {
    const f = await fixture();
    const { schoolId } = await f.operator.mutation(internal.functions.academic.groups.createGroupBranchWithProvisionedAdminInternal, {
      ...f.branch, ...adminArgs, startingAuthority, authId: "new-admin",
    });
    auth.findUserByEmail.mockResolvedValue({ user: { id: "new-admin" }, accounts: [{ id: "credential" }] });
    await expect(f.operator.action(api.functions.platform.index.resetSchoolAdminPassword, {
      schoolId, newPassword: "Replacement!456",
    })).resolves.toMatchObject({ success: true, adminEmail: "new@example.test" });
    expect(auth.updatePassword.mock.calls).toEqual([["new-admin", "mock-hash"]]);
    expect(auth.deleteSessions.mock.calls).toEqual([["new-admin"]]);

    const session = f.signIn("new-admin");
    expect(await session.query(groups.listUserBranches, {})).toMatchObject([
      { schoolId, membershipRoleTitle: "Campus Head", legacyRole: "admin", isHeadquarters: false },
    ]);
    const access = await session.query(viewerAccess, {});
    expect(access).toMatchObject({ state: "ready", branch: { schoolId }, membership: { isProprietor: false }, displayTitle: "Campus Head" });
    if (access.state !== "ready") throw new Error("New admin access is not ready");
    expect(access.effectiveCapabilities).toContain("academic.classes.manage");
    expect(access.effectiveCapabilities.includes("staff.permissions.manage")).toBe(startingAuthority === "primary_admin");
    for (const capability of reserved) expect(access.effectiveCapabilities).not.toContain(capability);
    expect(await session.query(viewerContext, { schoolId: f.hq })).toBeNull();
    await expect(session.query(groups.listUserBranches, { schoolId: f.hq })).rejects.toThrow(/does not have an active membership/);
    await expect(f.signIn("owner").query(viewerAccess, { schoolId })).resolves.toMatchObject({ state: "ready", membership: { isProprietor: true } });
    const newPerson = await f.t.run(ctx => ctx.db.query("persons").withIndex("by_email", q => q.eq("email", "new@example.test")).unique());
    if (!newPerson) throw new Error("Missing provisioned person");
    expect(newPerson).toMatchObject({ primarySchoolId: schoolId, identityReconciliationState: "resolved", status: "active" });
    const [memberships, events, audit] = await f.t.run(ctx => Promise.all([
      ctx.db.query("branchMemberships").withIndex("by_person_and_status", q => q.eq("personId", newPerson._id)).collect(),
      ctx.db.query("staffServiceEvents").collect(), ctx.db.query("auditEvents").unique(),
    ]));
    expect(memberships).toMatchObject([{ schoolId, isDefaultBranch: true, status: "active", permissionsManagedAt: expect.any(Number) }]);
    expect(events).toMatchObject([{ schoolId, type: "joined", personId: f.owner.personId }, { schoolId, type: "joined", personId: newPerson._id }]);
    expect(audit).toMatchObject({ schoolId, action: "group.branch_create", alertTier: "tier1_critical", retentionClass: "permanent_statutory" });
  });

  it.each([
    [{ slug: "school-hq", confirmation: "school-hq" }, /slug already exists/],
    [{ slug: "branch--name" }, /valid lowercase branch slug/],
    [{ slug: "a".repeat(81) }, /valid lowercase branch slug/],
    [{ confirmation: "NEW-CAMPUS" }, /Confirm the target branch slug/],
    [{ name: "   " }, /branch name/],
    [{ branchLabel: "x".repeat(61) }, /60 characters/],
  ] as const)("rejects invalid branch input without writes (%j)", async (input, message) => {
    const f = await fixture();
    const before = await f.snapshot();
    await expect(f.operator.mutation(groups.createGroupBranch, { ...f.createArgs, ...input })).rejects.toThrow(message);
    expect(await f.snapshot()).toEqual(before);
  });

  it("rejects unauthenticated callers and group proprietors on both public entry points", async () => {
    const f = await fixture();
    const before = await f.snapshot();
    for (const session of [f.t, f.signIn("owner")]) {
      await expect(session.mutation(groups.createGroupBranch, f.createArgs)).rejects.toThrow(/Unauthorized|Platform admin/);
      await expect(session.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword })).rejects.toThrow(/Unauthorized|Platform admin/);
    }
    expect(auth.findUserByEmail).not.toHaveBeenCalled();
    expect(await f.snapshot()).toEqual(before);
  });

  it("requires an active group and reviewed headquarters proprietor", async () => {
    const f = await fixture();
    await f.t.run(ctx => ctx.db.patch(f.groupId, { status: "archived" }));
    await expect(f.operator.mutation(groups.createGroupBranch, f.createArgs)).rejects.toThrow(/not active/);
    await f.t.run(async ctx => {
      await ctx.db.patch(f.groupId, { status: "active" });
      await ctx.db.patch(f.owner.personId, { identityReconciliationState: "reconciliation_required" });
    });
    const before = await f.snapshot();
    await expect(f.operator.mutation(groups.createGroupBranch, f.createArgs)).rejects.toThrow(/Proprietor.*reviewed/);
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword })).rejects.toThrow(/Proprietor.*reviewed/);
    expect(auth.findUserByEmail).not.toHaveBeenCalled();
    expect(await f.snapshot()).toEqual(before);
  });

  it("rejects out-of-group source staff, departed staff, and selecting the proprietor twice", async () => {
    const f = await fixture();
    const standalone = await f.t.run(ctx => ctx.db.insert("schools", { name: "Other School", slug: "standalone", status: "active", ...stamp }));
    await f.t.run(ctx => ctx.db.patch(f.staff.userId, { employmentStatus: "departed" }));
    const before = await f.snapshot();
    for (const [access, error] of [
      [{ sourceSchoolId: standalone }, /not an active branch of this group/],
      [{ personId: f.owner.personId }, /other than the group proprietor/],
      [{}, /departed/],
    ] as const) {
      await expect(f.operator.mutation(groups.createGroupBranch, { ...f.branch, initialAccess: { ...f.existingStaff, ...access } })).rejects.toThrow(error);
    }
    expect(await f.snapshot()).toEqual(before);
  });

  it.each([
    ["proprietor", []], ["custom", ["finance.bank_details.manage"]], ["custom", ["settings.domains.manage"]],
  ] as const)("rolls back all rows for the disallowed staff template %s %j", async (code, capabilities) => {
    const f = await fixture();
    const roleTemplateId = await f.t.run(ctx => ctx.db.insert("roleTemplates", { name: "Ineligible role", code, scope: "global", isSystem: false, capabilities: [...capabilities], ...stamp }));
    const before = await f.snapshot();
    await expect(f.operator.mutation(groups.createGroupBranch, { ...f.branch, initialAccess: { ...f.existingStaff, roleTemplateId } }))
      .rejects.toThrow(/Proprietorship requires|reserved for the school owner/);
    expect(await f.snapshot()).toEqual(before);
  });

  it("allows the hundredth link but rejects the next branch", async () => {
    const f = await fixture();
    await f.t.run(async ctx => {
      for (let i = 0; i < 98; i++) {
        const schoolId = await ctx.db.insert("schools", { name: `School ${i}`, slug: `campus-${i}`, status: "active", ...stamp });
        await ctx.db.insert("schoolGroupBranches", { groupId: f.groupId, schoolId, isHeadquarters: false, linkedAt: 1 });
      }
    });
    await f.operator.mutation(groups.createGroupBranch, f.createArgs);
    const before = await f.snapshot();
    await expect(f.operator.mutation(groups.createGroupBranch, { ...f.createArgs, slug: "one-too-many", confirmation: "one-too-many" })).rejects.toThrow(/directory size/);
    expect(await f.snapshot()).toEqual(before);
  });
});

describe("group branch Better Auth provisioning", () => {
  it("uses the existing auth provisioning path and normalizes credentials and title", async () => {
    const f = await fixture();
    const result = await f.operator.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword });
    expect(auth.createUser.mock.calls).toEqual([[{ email: "new@example.test", name: "New Principal", emailVerified: false }]]);
    expect(auth.linkAccount.mock.calls).toEqual([[{ userId: "new-admin", providerId: "credential", accountId: "new-admin", password: "mock-hash" }]]);
    expect(await f.signIn("new-admin").query(viewerContext, {})).toMatchObject({ schoolId: result.schoolId, email: "new@example.test", role: "admin" });
  });

  it("replays a new-admin action without touching Better Auth and rejects parameter conflicts", async () => {
    const f = await fixture();
    const request = { ...f.branch, ...adminArgs, temporaryPassword, idempotencyKey: "new-branch-admin" };
    const result = await f.operator.action(groups.createGroupBranchWithNewAdmin, request);
    const committed = await f.snapshot();
    expect(await f.operator.action(groups.createGroupBranchWithNewAdmin, request)).toEqual(result);
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...request, displayTitle: "Different title" })).rejects.toThrow(/request key has already been used/);
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...request, temporaryPassword: "Different!456" })).rejects.toThrow(/request key has already been used/);
    await expect(f.operator.mutation(groups.createGroupBranch, { ...f.createArgs, idempotencyKey: request.idempotencyKey })).rejects.toThrow(/request key has already been used/);
    expect(auth.findUserByEmail).toHaveBeenCalledTimes(1);
    expect(auth.createUser).toHaveBeenCalledTimes(1);
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(await f.snapshot()).toEqual(committed);
  });

  it("checks branch and local email uniqueness before contacting Better Auth", async () => {
    const f = await fixture();
    const input = { ...f.branch, ...adminArgs, temporaryPassword };
    const before = await f.snapshot();
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...input, slug: "school-hq", confirmation: "school-hq" })).rejects.toThrow(/slug already exists/);
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...input, adminEmail: " OWNER@EXAMPLE.TEST " })).rejects.toThrow(/email or login already exists/);
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...input, adminEmail: "invalid" })).rejects.toThrow(/valid admin email/);
    expect(auth.findUserByEmail).not.toHaveBeenCalled();
    expect(await f.snapshot()).toEqual(before);
  });

  it("does not reuse or delete an auth-only login", async () => {
    const f = await fixture();
    auth.findUserByEmail.mockResolvedValue({ user: { id: "pre-existing" } });
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword })).rejects.toThrow(/already exists in authentication/);
    expect(auth.createUser).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });

  it("rejects standalone provisioning while the same login is being provisioned for a branch", async () => {
    const f = await fixture();
    const schoolId = await f.t.run(ctx => ctx.db.insert("schools", {
      name: "Pending standalone school", slug: "standalone", status: "pending", ...stamp,
    }));
    const request = { ...f.branch, ...adminArgs, temporaryPassword, idempotencyKey: "in-flight-branch-admin" };
    auth.linkAccount.mockImplementationOnce(async () => {
      // Better Auth already has the login, but the branch mutation has not linked it yet.
      auth.findUserByEmail.mockResolvedValue({ user: { id: "new-admin" }, accounts: [{ id: "credential" }] });
      await expect(f.operator.action(api.functions.platform.index.provisionSchoolAdmin, {
        schoolId, adminName: "Standalone Admin", adminEmail: "new@example.test", adminPassword: temporaryPassword,
      })).rejects.toThrow(/already exists in authentication/);
    });

    const branch = await f.operator.action(groups.createGroupBranchWithNewAdmin, request);
    expect(await f.operator.action(groups.createGroupBranchWithNewAdmin, request)).toEqual(branch);
    expect(auth.createUser).toHaveBeenCalledTimes(1);
    expect(auth.deleteSessions).not.toHaveBeenCalled();
    expect(auth.deleteAccount).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
    await expect(f.signIn("new-admin").query(viewerContext, {})).resolves.toMatchObject({ schoolId: branch.schoolId });
  });

  it("preserves a login that became linked to a canonical person before the final mutation", async () => {
    const f = await fixture();
    auth.linkAccount.mockImplementationOnce(async () => {
      await f.t.run(ctx => ctx.db.insert("persons", {
        name: "Canonical account", email: "different@example.test", authTokenIdentifier: `${issuer}|new-admin`, status: "active", ...stamp,
      }));
    });
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword })).rejects.toThrow(/account remains linked/);
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(await f.t.run(ctx => ctx.db.query("schools").collect())).toMatchObject([{ _id: f.hq }]);
  });

  it("removes the freshly provisioned account when the branch transaction loses a slug race", async () => {
    const f = await fixture();
    auth.linkAccount.mockImplementationOnce(async () => {
      await f.t.run(ctx => ctx.db.insert("schools", { name: "Concurrent school", slug: "new-campus", status: "pending", ...stamp }));
    });
    auth.findUserByEmail.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { id: "new-admin" }, accounts: [{ id: "credential" }] });
    await expect(f.operator.action(groups.createGroupBranchWithNewAdmin, { ...f.branch, ...adminArgs, temporaryPassword })).rejects.toThrow(/slug already exists/);
    expect(auth.deleteSessions.mock.calls).toEqual([["new-admin"]]);
    expect(auth.deleteAccount.mock.calls).toEqual([["credential"]]);
    expect(auth.deleteUser.mock.calls).toEqual([["new-admin"]]);
    const schools = await f.t.run(ctx => ctx.db.query("schools").collect());
    expect(schools.filter(school => school.slug === "new-campus")).toMatchObject([{ name: "Concurrent school", status: "pending" }]);
    expect(await f.signIn("new-admin").query(groups.listUserBranches, {})).toEqual([]);
    expect(await f.t.run(ctx => ctx.db.query("auditEvents").collect())).toEqual([]);
  });
});
