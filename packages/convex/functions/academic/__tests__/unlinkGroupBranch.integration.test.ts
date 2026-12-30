import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import schema from "../../../schema";
import { ensureFactoryRoleTemplate } from "../rbac";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const groups = api.functions.academic.groups;
const governance = api.functions.platform.schoolGovernance;
const issuer = "https://deployment-auth.test";
const stamp = { createdAt: 1, updatedAt: 1 };
const reason = "Branch will operate independently";
const rate = { currency: "NGN", perStudentMinor: 100, setupMinor: 0, minimumMinor: 0,
  discountBps: 0, bands: [], cadence: "termly", proration: "none" } satisfies Doc<"commercialContracts">["rate"];

async function fixture(withBranch = true) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const hq = await ctx.db.insert("schools", { name: "School HQ", slug: "school-hq", status: "active", ...stamp });
    const branch = await ctx.db.insert("schools", { name: "East Campus", slug: "east-campus", status: "active", ...stamp });
    const owner = await ctx.db.insert("persons", {
      name: "Group Owner", email: "owner@example.test", authTokenIdentifier: `${issuer}|owner`,
      status: "active", primarySchoolId: hq, ...stamp,
    });
    async function membership(schoolId: Id<"schools">, personId: Id<"persons">, subject: string) {
      const user = await ctx.db.insert("users", {
        schoolId, personId, authId: subject, authTokenIdentifier: `${issuer}|${subject}`, role: "admin",
        name: subject, email: `${subject}@example.test`, ...stamp,
      });
      const member = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: user,
        status: "active", isDefaultBranch: schoolId === hq || subject === "local", joinedAt: 1, updatedAt: 1 });
      return { user, member };
    }
    const ownerHq = await membership(hq, owner, "owner");
    const ownerBranch = await membership(branch, owner, "owner");
    const localPerson = await ctx.db.insert("persons", { name: "Local Owner", email: "local@example.test",
      authTokenIdentifier: `${issuer}|local`, status: "active", primarySchoolId: branch, ...stamp });
    const local = await membership(branch, localPerson, "local");
    const groupId = await ctx.db.insert("schoolGroups", { name: "School Group", slug: "school-group",
      proprietorPersonId: owner, status: "active", ...stamp });
    const hqLink = await ctx.db.insert("schoolGroupBranches", { schoolId: hq, groupId, isHeadquarters: true, linkedAt: 1 });
    const branchLink = withBranch ? await ctx.db.insert("schoolGroupBranches", { schoolId: branch, groupId,
      isHeadquarters: false, linkedAt: 2, gradingMode: "inherit", admissionNumberFormat: { mode: "inherit", revision: 1 },
    }) : null;
    for (const subject of ["platform", "other-platform"]) await ctx.db.insert("platformAdmins", {
      authId: subject, authTokenIdentifier: `${issuer}|${subject}`, name: subject,
      email: `${subject}@example.test`, isActive: true, ...stamp,
    });
    const studentUser = await ctx.db.insert("users", { schoolId: branch, authId: "student", role: "student",
      name: "Student", email: "student@example.test", ...stamp });
    const classId = await ctx.db.insert("classes", { schoolId: branch, name: "JSS 1A", level: "JSS 1", ...stamp });
    const studentId = await ctx.db.insert("students", { schoolId: branch, userId: studentUser, classId,
      admissionNumber: "E001", ...stamp });
    const gradeId = await ctx.db.insert("gradingBands", { schoolId: branch, minScore: 0, maxScore: 100, gradeLetter: "A",
      remark: "Pass", isActive: true, version: 1, updatedBy: local.user, ...stamp });
    const now = Date.now();
    const rateVersionId = await ctx.db.insert("commercialRateVersions", { code: "core", name: "Core", version: 1,
      effectiveFrom: now - 1000, rate, createdAt: 1 });
    const contractId = await ctx.db.insert("commercialContracts", { schoolId: branch, rateVersionId,
      rate, code: "core", version: 1, effectiveFrom: now - 1000, effectiveTo: now + 3600_000,
      setupHandling: "waived", setupReason: "Fixture", createdAt: 1 });
    return { hq, branch, owner, local, ownerHq, ownerBranch, groupId, hqLink, branchLink, studentId, classId, gradeId, contractId };
  });
  const signIn = (subject: string) => t.withIdentity({ issuer, subject, tokenIdentifier: `${issuer}|${subject}` });
  const platform = signIn("platform");
  const scope = { groupId: ids.groupId, schoolId: withBranch ? ids.branch : ids.hq };
  const preview = () => platform.query(groups.previewUnlinkBranchFromGroup, scope);
  const args = (review: string) => ({ ...scope, confirmation: withBranch ? "east-campus" : "school-hq", reason,
    idempotencyKey: "unlink-fixture", review });
  const snapshot = () => t.run(ctx => Promise.all(
    [ids.branch, ids.studentId, ids.classId, ids.gradeId, ids.contractId, ids.local.user, ids.local.member,
      ids.ownerBranch.member, ids.ownerBranch.user].map(id => ctx.db.get(id)),
  ));
  return { t, ...ids, scope, platform, signIn, preview, args, snapshot,
    unlink: (review: string) => platform.mutation(groups.unlinkBranchFromGroup, args(review)) };
}

async function assignProprietor(ctx: MutationCtx, membershipId: Id<"branchMemberships">, standalone: boolean) {
  const role = await ensureFactoryRoleTemplate(ctx, "proprietor");
  return ctx.db.insert("membershipRoleAssignments", {
    membershipId, roleTemplateId: role._id, roleTemplateKey: role.code, assignedAt: 1,
    standaloneOwnership: standalone ? true : undefined,
  });
}

test("requires an active Platform operator for preview and confirmation", async () => {
  const f = await fixture();
  for (const [client, error] of [[f.t, "Unauthorized"], [f.signIn("owner"), "Platform admin access required"]] as const) {
    await expect(client.query(groups.previewUnlinkBranchFromGroup, f.scope)).rejects.toThrow(error);
    await expect(client.mutation(groups.unlinkBranchFromGroup, f.args("a".repeat(64)))).rejects.toThrow(error);
  }
});

test("unlinks a branch from group views, preserves school records and its existing standalone owner, and allows relinking", async () => {
  const f = await fixture();
  const roleId = await f.t.run(ctx => assignProprietor(ctx, f.local.member, true));
  const original = await f.snapshot();
  const owner = f.signIn("owner");
  expect(await owner.query(groups.listUserBranches, { schoolId: f.hq })).toHaveLength(2);
  const preview = await f.preview();
  expect(preview).toEqual({ schoolName: "East Campus", schoolSlug: "east-campus", groupName: "School Group",
    groupSlug: "school-group", isHeadquarters: false, remainingBranchCount: 1, willArchiveGroup: false,
    multiBranchStaffCount: 1, clearsGroupInheritance: true, blockers: [], canUnlink: true,
    review: expect.stringMatching(/^[a-f0-9]{64}$/) });
  const result = await f.unlink(preview.review);
  expect(result).toMatchObject({ success: true, archivedGroup: false });
  expect((await f.platform.query(groups.getGroupOverview, { groupId: f.groupId })).branches.map(row => row.schoolId)).toEqual([f.hq]);
  expect((await owner.query(groups.listUserBranches, { schoolId: f.hq })).map(row => row.schoolId)).toEqual([f.hq]);
  expect(await owner.query(groups.listUserBranches, {})).toContainEqual(expect.objectContaining({ schoolId: f.branch, groupId: null }));
  const staff = await f.platform.query(governance.getSchoolGovernanceStaff, { schoolId: f.branch, cursor: null });
  expect(staff?.groupManaged).toBe(false);
  expect(staff?.staff.filter(row => row.currentAuthority === "proprietor").map(row => row._id)).toEqual([f.local.user]);
  expect(await f.snapshot()).toEqual(original);
  expect(await f.t.run(ctx => ctx.db.get(roleId))).toMatchObject({ standaloneOwnership: true });
  expect(await f.t.run(ctx => ctx.db.get(result.auditEventId))).toMatchObject({ action: "group.branch_unlink",
    groupId: f.groupId, schoolId: f.branch, correlationId: "unlink-fixture", safeSummary: expect.stringContaining(reason),
    retentionClass: "permanent_statutory", alertTier: "tier1_critical" });
  await expect(f.preview()).rejects.toThrow("School is not linked to this group");
  await expect(f.platform.mutation(groups.linkBranchToGroup, { ...f.scope, confirmation: "east-campus" })).resolves.toMatchObject({ success: true });
});

test("archives the group when unlinking the last HQ and preserves its proprietor on the standalone school", async () => {
  const f = await fixture(false);
  const plan = await f.preview();
  expect(plan).toMatchObject({ canUnlink: true, isHeadquarters: true, remainingBranchCount: 0, willArchiveGroup: true });
  const result = await f.unlink(plan.review);
  expect(result).toMatchObject({ success: true, archivedGroup: true });
  expect(await f.unlink(plan.review)).toEqual(result);
  expect(await f.t.run(ctx => ctx.db.get(f.groupId))).toMatchObject({ status: "archived" });
  expect(await f.t.run(ctx => ctx.db.get(f.hqLink))).toBeNull();
  expect(await f.t.run(ctx => ctx.db.get(result.auditEventId))).toMatchObject({ action: "group.branch_unlink_and_archive" });
  await expect(f.preview()).rejects.toThrow("School group is not active");
  expect(await f.platform.query(governance.getSchoolGovernanceStaff, { schoolId: f.hq, cursor: null })).toMatchObject({
    groupManaged: false, staff: [expect.objectContaining({ _id: f.ownerHq.user, currentAuthority: "proprietor" })],
  });
});

test("blocks unlinking HQ while another branch remains", async () => {
  const f = await fixture();
  const scope = { groupId: f.groupId, schoolId: f.hq };
  const plan = await f.platform.query(groups.previewUnlinkBranchFromGroup, scope);
  const blocker = "Unlink all other branches before unlinking the headquarters branch.";
  expect(plan).toMatchObject({ canUnlink: false, blockers: [blocker], remainingBranchCount: 1, willArchiveGroup: false });
  await expect(f.platform.mutation(groups.unlinkBranchFromGroup, { ...f.args(plan.review), ...scope,
    confirmation: "school-hq" })).rejects.toThrow(blocker);
});

async function assertBlocker(f: Awaited<ReturnType<typeof fixture>>, review: string, blocker: string) {
  expect(await f.preview()).toMatchObject({ canUnlink: false, blockers: expect.arrayContaining([expect.stringContaining(blocker)]) });
  await expect(f.unlink(review)).rejects.toThrow(blocker);
  expect(await f.t.run(ctx => ctx.db.query("groupBranchUnlinkRequests").take(1))).toEqual([]);
}

test.each([["initiated", true], ["source_released", false]] as const)("blocks %s student transfers involving either side", async (status, outgoing) => {
  const f = await fixture();
  const { review } = await f.preview();
  const id = await f.t.run(ctx => ctx.db.insert("studentTransfers", {
    sourceSchoolId: outgoing ? f.branch : f.hq, destinationSchoolId: outgoing ? f.hq : f.branch,
    groupId: f.groupId, studentId: f.studentId, studentName: "Student", guardianConsentRecorded: true,
    guardianConsentMethod: "fixture", status, ...stamp,
  }));
  await assertBlocker(f, review, "pending student transfers");
  await f.t.run(ctx => ctx.db.patch(id, { status: "cancelled" }));
  expect((await f.preview()).canUnlink).toBe(true);
});

test("blocks a pending incoming staff branch transfer", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(ctx => ctx.db.insert("staffBranchTransfers", { groupId: f.groupId, sourceSchoolId: f.hq,
    destinationSchoolId: f.branch, personId: f.owner, sourceUserId: f.ownerHq.user, sourceMembershipId: f.ownerHq.member,
    mode: "shared_assignment", targetRole: "admin", status: "pending_acceptance", initiatedByUserId: f.ownerHq.user, ...stamp,
  }));
  await assertBlocker(f, review, "pending staff branch transfers");
});

test.each(["shared domain", "email policy", "student login policy"])("blocks a %s dependency", async kind => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(async ctx => {
    const domainId = await ctx.db.insert("schoolEmailDomains", { schoolId: kind === "shared domain" ? f.branch : f.hq,
      sharedGroupId: f.groupId, domain: "school.example.com", status: "verified", dnsTxtRecord: "fixture",
      provider: "none", isDefault: false, verifiedAt: 1, ...stamp });
    if (kind === "email policy") await ctx.db.insert("emailAddressPolicies", { schoolId: f.branch, domainId,
      staffTemplate: "f.lastname", studentTemplate: "firstname.lastname", version: 1, updatedAt: 1 });
    if (kind === "student login policy") await ctx.db.patch(f.branch, { studentLoginDomainId: domainId, studentLoginPolicyVersion: 1 });
  });
  await assertBlocker(f, review, kind === "shared domain" ? "sharing this school's email domains" : "uses an inherited or unavailable domain");
});

test("blocks another branch's policy still referencing this school's domain after sharing was disabled", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(async ctx => {
    const domainId = await ctx.db.insert("schoolEmailDomains", { schoolId: f.branch,
      domain: "school.example.com", status: "verified", dnsTxtRecord: "fixture",
      provider: "none", isDefault: false, verifiedAt: 1, ...stamp });
    await ctx.db.patch(f.hq, { studentLoginDomainId: domainId, studentLoginPolicyVersion: 1 });
  });
  await assertBlocker(f, review, "Another branch still uses this school's email domains");
});

test.each([true, false])("blocks a cross-branch asset grant (outgoing=%s)", async outgoing => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(async ctx => {
    const ownerSchoolId = outgoing ? f.branch : f.hq;
    const recipientSchoolId = outgoing ? f.hq : f.branch;
    const storageId = await ctx.storage.store(new Blob(["fixture"]));
    const metadata = await ctx.db.system.get(storageId);
    if (!metadata) throw new Error("Missing fixture asset metadata");
    const assetId = await ctx.db.insert("schoolAssets", { schoolId: ownerSchoolId, storageId, fileName: "Policy.pdf",
      category: "Policy", mimeType: "application/pdf", scanStatus: "clean", isTrashed: false,
      byteSize: metadata.size, sha256: metadata.sha256, ...stamp });
    await ctx.db.insert("assetBranchShares", { assetId, ownerSchoolId, recipientSchoolId, createdAt: 1 });
  });
  await assertBlocker(f, review, "cross-branch asset share grants");
});

test("blocks active shared entitlements allocated to the branch but not expired pools or local contracts", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  const poolId = await f.t.run(async ctx => {
    const now = Date.now();
    const entitlement = { allowances: [{ meterType: "ai_tokens" as const, baseUnits: 100, graceUnits: 0 }],
      warningPercent: 50, criticalPercent: 70, hardStopPercent: 90, maxFileSizeBytes: 100, maxPagesPerOperation: 1, profiles: [] };
    const entitlementVersionId = await ctx.db.insert("usageEntitlementVersions", { code: "core", name: "Core", version: 1,
      effectiveFrom: now - 1000, entitlement, createdAt: 1 });
    const cycleId = await ctx.db.insert("usageCycles", { schoolId: f.branch, contractId: f.contractId, entitlementVersionId,
      code: "core", version: 1, entitlement, startAt: now - 1000, endAt: now + 3600_000, status: "active", createdAt: 1 });
    const poolId = await ctx.db.insert("usageGroupPools", { groupId: f.groupId, journalSchoolId: f.hq, entitlementVersionId,
      meterType: "ai_tokens", totalUnits: 100, startAt: now - 1000, endAt: now + 3600_000, reason, createdAt: 1 });
    await ctx.db.insert("usageBranchPoolAllocations", { poolId, schoolId: f.branch, cycleId, units: 10, reason, createdAt: 1 });
    return poolId;
  });
  await assertBlocker(f, review, "group usage pools and branch allocations");
  await f.t.run(ctx => ctx.db.patch(poolId, { startAt: 1, endAt: 2 }));
  expect((await f.preview()).canUnlink).toBe(true);
});

test("does not leave invalid group-role assignments or activate multiple local proprietors", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(async ctx => {
    const templateId = await ctx.db.insert("roleTemplates", { groupId: f.groupId, scope: "group", name: "Group role",
      code: "custom", capabilities: [], ...stamp });
    await ctx.db.insert("membershipRoleAssignments", { membershipId: f.local.member, roleTemplateId: templateId, assignedAt: 1 });
    await assignProprietor(ctx, f.ownerBranch.member, false);
    await assignProprietor(ctx, f.local.member, true);
  });
  await assertBlocker(f, review, "group-scoped or out-of-branch staff role assignments");
  await assertBlocker(f, review, "More than one local proprietor");
});

test("blocks unlink when the group still depends on this branch for its grading default", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(ctx => ctx.db.patch(f.groupId, {
    gradingDefault: { schoolId: f.branch, version: 1, allowBranchOverride: true },
  }));
  await assertBlocker(f, review, "grading default from a remaining branch");
});

test("blocks unlink when there is no eligible proprietor to keep standalone ownership", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(ctx => ctx.db.patch(f.ownerBranch.member, { status: "suspended" }));
  await assertBlocker(f, review, "No reviewed active branch proprietor");
});

test("rejects stale reviews even when branch counts and blockers are unchanged", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  await f.t.run(ctx => ctx.db.patch(f.hqLink, { linkedAt: 3 }));
  expect((await f.preview()).canUnlink).toBe(true);
  await expect(f.unlink(review)).rejects.toThrow("Group or branch state changed. Review the unlink check again before confirming.");
  expect(await f.t.run(ctx => ctx.db.query("groupBranchUnlinkRequests").take(1))).toEqual([]);
});

test("validates confirmation and reason and rejects a different actor or request on replay", async () => {
  const f = await fixture();
  const { review } = await f.preview();
  const args = f.args(review);
  for (const [patch, error] of [
    [{ confirmation: " east-campus" }, "Confirm the target branch slug"],
    [{ reason: " short " }, "Enter a reason of 8 to 240 characters"],
    [{ idempotencyKey: "bad" }, "Use a unique request key"],
    [{ review: "bad" }, "review token"],
  ] as const) {
    await expect(f.platform.mutation(groups.unlinkBranchFromGroup, { ...args, ...patch })).rejects.toThrow(error);
  }
  const result = await f.unlink(review);
  expect(await f.unlink(review)).toEqual(result);
  await expect(f.signIn("other-platform").mutation(groups.unlinkBranchFromGroup, args)).rejects.toThrow("request key has already been used");
  await expect(f.platform.mutation(groups.unlinkBranchFromGroup, { ...args, reason: "Different reason" })).rejects.toThrow("request key has already been used");
  await expect(f.platform.mutation(groups.unlinkBranchFromGroup, { ...args, schoolId: f.hq })).rejects.toThrow("request key has already been used");
  expect(await f.t.run(ctx => ctx.db.query("auditEvents").take(2))).toHaveLength(1);
});
