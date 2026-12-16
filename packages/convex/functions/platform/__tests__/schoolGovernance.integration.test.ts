import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import { FACTORY_ROLE_DEFINITIONS, normalizeCapability } from "../../academic/rbac";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const platform = api.functions.platform.schoolGovernance;
const rbac = api.functions.academic.rbac;
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://auth.melo.test|${subject}`, issuer: "https://auth.melo.test" });

async function fixture(status: "pending" | "active" = "active") {
  const t = convexTest(schema, modules);
  const now = 1;
  const dates = { createdAt: now, updatedAt: now };
  const { schoolId, operatorId } = await t.run(async ctx => ({
    schoolId: await ctx.db.insert("schools", { name: "School", slug: "school-governance", status, ...dates }),
    operatorId: await ctx.db.insert("platformAdmins", {
      authId: "operator", authTokenIdentifier: identity("operator").tokenIdentifier,
      email: "operator@example.test", name: "Platform operator", isActive: true, ...dates,
    }),
  }));
  async function addStaff(name: string, role: "admin" | "teacher" | "staff" = "admin") {
    const authTokenIdentifier = identity(name).tokenIdentifier;
    return t.run(async ctx => {
      const contact = { name, email: `${name}@school.test`, authTokenIdentifier };
      const personId = await ctx.db.insert("persons", { ...contact, ...dates, status: "active" });
      const userId = await ctx.db.insert("users", { ...contact, ...dates, schoolId, personId, role, authId: name });
      const membershipId = await ctx.db.insert("branchMemberships", {
        schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now,
      });
      return { userId, personId, membershipId };
    });
  }
  return { t, schoolId, operatorId, operator: t.withIdentity(identity("operator")), addStaff, dates };
}

describe("standalone school governance", () => {
  it.each([undefined, "primary_admin", "proprietor"] as const)("provisions managed access with starting authority %s", async startingAuthority => {
    const { t, schoolId } = await fixture("pending");
    const adminIdentity = identity("new-admin");
    const displayTitle = startingAuthority === "proprietor" ? ` ${"x".repeat(101)} ` : "  Head of IT  ";
    await t.mutation(internal.functions.platform.index.assignSchoolAdminInternal, {
      schoolId, adminName: "New Admin", adminEmail: "admin@school.test", authId: adminIdentity.subject,
      authTokenIdentifier: adminIdentity.tokenIdentifier, actorEmail: "operator@example.test", startingAuthority, displayTitle,
    });
    const admin = t.withIdentity(adminIdentity);
    const workspace = await admin.query(rbac.getPermissionWorkspace, { schoolId });
    const [member] = workspace.members;
    const proprietor = startingAuthority === "proprietor";
    expect(member).toMatchObject({ isProprietor: proprietor, legacyBaseline: false,
      displayTitle: proprietor ? "x".repeat(100) : "Head of IT",
      roleNames: [FACTORY_ROLE_DEFINITIONS[proprietor ? "proprietor" : "principal"].name],
    });
    const config = await admin.query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: member.membershipId });
    expect(config.effective).toContain("staff.permissions.manage");
    if (!proprietor) {
      const operationalRoles = Object.entries(FACTORY_ROLE_DEFINITIONS).filter(([code]) => code !== "proprietor");
      expect(config.grants).toEqual(["staff.permissions.manage"]);
      expect(config.ceiling).toEqual(expect.arrayContaining(operationalRoles.flatMap(([, role]) => role.capabilities.map(normalizeCapability))));
      expect(config.ceiling).not.toContain("staff.permissions.manage");
      expect(config.ceiling).not.toContain("system.tenant.recover");
    }
  });

  it("reviews, audits and replays upgrades and transfers without restoring the former owner's legacy access", async () => {
    const { t, schoolId, operatorId, operator, addStaff } = await fixture();
    const itAdmin = await addStaff("it-admin");
    const departing = await addStaff("first-owner");
    const successor = await addStaff("next-owner");
    const teacher = await addStaff("teacher", "teacher");
    await expect(t.withIdentity(identity("it-admin")).query(platform.getSchoolGovernanceStaff, { schoolId, cursor: null })).rejects.toThrow(/Unauthorized|Platform admin/);
    expect((await operator.query(platform.getSchoolGovernanceStaff, { schoolId, cursor: null }))?.staff)
      .toContainEqual(expect.objectContaining({ _id: teacher.userId, administrator: false }));
    async function reviewed(userId: Id<"users">, startingAuthority: "primary_admin" | "proprietor") {
      const selection = { schoolId, userId, startingAuthority, ...(startingAuthority === "primary_admin" ? { displayTitle: "Head of IT" } : {}) };
      const plan = await operator.query(platform.previewStandaloneSchoolGovernanceRole, selection);
      return { ...selection, review: plan.review, reason: "Verified school request", confirmation: "CONFIRM" as const, idempotencyKey: `review-${userId}` };
    }
    const upgrade = await reviewed(itAdmin.userId, "primary_admin");
    const result = await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, upgrade);
    expect(await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, upgrade)).toEqual(result);
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, { ...upgrade, reason: "Changed request details" })).rejects.toThrow("already been used");
    const initialOwnership = await reviewed(departing.userId, "proprietor");
    const stale = await reviewed(successor.userId, "proprietor");
    await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, initialOwnership);
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, stale)).rejects.toThrow("access changed");
    const transfer = await reviewed(successor.userId, "proprietor");
    const audit = await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, transfer);
    const workspace = await t.withIdentity(identity("next-owner")).query(rbac.getPermissionWorkspace, { schoolId });
    expect(workspace.members.filter(member => member.isProprietor).map(member => member.membershipId)).toEqual([successor.membershipId]);
    expect(workspace.members.find(member => member.membershipId === itAdmin.membershipId)).toMatchObject({ displayTitle: "Head of IT", legacyBaseline: false });
    const old = await t.withIdentity(identity("next-owner")).query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: departing.membershipId });
    expect(old).toMatchObject({ effective: [], legacyBaseline: false });
    const events = await t.run(ctx => ctx.db.query("auditEvents").collect());
    expect(events.filter(event => event.action === "standalone_school_governance_assigned")).toHaveLength(3);
    expect(events.find(event => event._id === audit.auditEventId)).toMatchObject({
      actorPlatformAdminId: operatorId, actorKind: "platform_admin", correlationId: transfer.idempotencyKey,
      beforeSummary: expect.stringContaining(departing.membershipId), safeSummary: expect.stringContaining(transfer.reason),
    });
  });

  it("rejects grouped schools on both preview and write", async () => {
    const { t, operator, schoolId, addStaff, dates } = await fixture();
    const admin = await addStaff("branch-admin");
    const standaloneOwner = await addStaff("local-owner");
    const selection = { schoolId, userId: admin.userId, startingAuthority: "proprietor" as const };
    const initial = { ...selection, userId: standaloneOwner.userId };
    const initialPreview = await operator.query(platform.previewStandaloneSchoolGovernanceRole, initial);
    await operator.mutation(platform.assignStandaloneSchoolGovernanceRole, {
      ...initial, review: initialPreview.review, reason: "Verified school request", confirmation: "CONFIRM", idempotencyKey: "standalone-ownership",
    });
    const { review } = await operator.query(platform.previewStandaloneSchoolGovernanceRole, selection);
    await t.run(async ctx => {
      const groupId = await ctx.db.insert("schoolGroups", { name: "Group", slug: "grouped", proprietorPersonId: admin.personId, status: "active", ...dates });
      await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: true, linkedAt: 1 });
    });
    await expect(operator.query(platform.previewStandaloneSchoolGovernanceRole, selection)).rejects.toThrow("/groups");
    await expect(operator.mutation(platform.assignStandaloneSchoolGovernanceRole, {
      ...selection, review, reason: "Verified school request", confirmation: "CONFIRM", idempotencyKey: "group-ownership",
    })).rejects.toThrow("/groups");
    const groupOwner = t.withIdentity(identity("branch-admin"));
    const workspace = await groupOwner.query(rbac.getPermissionWorkspace, { schoolId });
    expect(workspace.members.find(member => member.membershipId === standaloneOwner.membershipId)).toMatchObject({ isProprietor: false, roleNames: [] });
    const access = await groupOwner.query(rbac.getMemberPermissionConfiguration, { schoolId, membershipId: standaloneOwner.membershipId });
    expect(access).toMatchObject({ effective: [], roleTemplateIds: [], legacyBaseline: false });
  });
});
