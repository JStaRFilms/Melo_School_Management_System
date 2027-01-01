import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import schema from "../../../schema";
import type { Id } from "../../../_generated/dataModel";
import type { FunctionArgs } from "convex/server";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const service = api.functions.academic.academicSetup;
const ownerIdentity = { subject: "owner", issuer: "https://auth.test", tokenIdentifier: "https://auth.test|owner" };
const page = { numItems: 100, cursor: null };

async function fixture(role: "teacher" | "admin" | "staff" = "staff", canonical = true) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "Branch A", slug: "branch-a", status: "active", createdAt: 1, updatedAt: 1 });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Branch B", slug: "branch-b", status: "active", createdAt: 1, updatedAt: 1 });
    const ownerPersonId = await ctx.db.insert("persons", { authTokenIdentifier: ownerIdentity.tokenIdentifier, name: "Owner", email: "owner@test.invalid", status: "active", identityReconciliationState: "resolved", createdAt: 1, updatedAt: 1 });
    const ownerId = await ctx.db.insert("users", { schoolId, personId: ownerPersonId, authId: "owner", authTokenIdentifier: ownerIdentity.tokenIdentifier, name: "Owner", email: "owner@test.invalid", role: "admin", createdAt: 1, updatedAt: 1 });
    const ownerMembershipId = await ctx.db.insert("branchMemberships", { schoolId, personId: ownerPersonId, legacyUserId: ownerId, status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1 });
    const ownerTemplate = await ctx.db.insert("roleTemplates", { code: "proprietor", name: "Proprietor", scope: "global", capabilities: ["staff.permissions.manage"], isSystem: true, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("membershipRoleAssignments", { membershipId: ownerMembershipId, roleTemplateId: ownerTemplate, assignedAt: 1 });
    await ctx.db.insert("schoolAdminLeadership", { schoolId, leadAdminUserId: ownerId, createdAt: 1, updatedAt: 1, updatedBy: ownerId });
    const identity = { subject: "employee", issuer: "https://auth.test", tokenIdentifier: "https://auth.test|employee" };
    const personId = canonical ? await ctx.db.insert("persons", { authTokenIdentifier: identity.tokenIdentifier, name: "Employee", email: "employee@test.invalid", status: "active", identityReconciliationState: "resolved", createdAt: 2, updatedAt: 2 }) : undefined;
    const userId = await ctx.db.insert("users", { schoolId, personId, authId: "employee", authTokenIdentifier: identity.tokenIdentifier, name: "Employee", email: "employee@test.invalid", role, createdAt: 2, updatedAt: 2 });
    const membershipId = personId ? await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, displayTitle: "Employee", status: "active", isDefaultBranch: true, permissionsManagedAt: 2, joinedAt: 2, updatedAt: 2 }) : undefined;
    const otherUserId = personId ? await ctx.db.insert("users", { schoolId: otherSchoolId, personId, authId: "employee", authTokenIdentifier: identity.tokenIdentifier, name: "Employee", email: "employee@test.invalid", role, createdAt: 2, updatedAt: 2 }) : undefined;
    const otherMembershipId = personId ? await ctx.db.insert("branchMemberships", { schoolId: otherSchoolId, personId, legacyUserId: otherUserId, status: "active", isDefaultBranch: false, permissionsManagedAt: 2, joinedAt: 2, updatedAt: 2 }) : undefined;
    if (membershipId) await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "staff.list.view", grantedAt: 2, reason: "Previous reviewed access" });
    return { schoolId, otherSchoolId, ownerId, ownerPersonId, ownerMembershipId, userId, personId, membershipId, otherMembershipId, otherUserId, identity };
  });
  const actor = t.withIdentity(ownerIdentity);
  const depart = (extra: Partial<FunctionArgs<typeof service.transitionStaffService>> = {}) => actor.mutation(service.transitionStaffService, { schoolId: ids.schoolId, userId: ids.userId, action: "depart", reason: "Employment ended", expectedRevision: 0, operationKey: "depart-1", effectiveDay: "2026-01-01", ...extra });
  async function review(revision = 1, replace = false) {
    const previous = await actor.query(service.previewStaffRehirePermissions, { schoolId: ids.schoolId, userId: ids.userId });
    const decision = { mode: replace ? "replace" as const : "retain" as const, displayTitle: previous.previous.displayTitle,
      roleTemplateIds: replace ? [] : previous.previous.roleTemplateIds, grants: replace ? [] : previous.previous.grants, restrictions: replace ? [] : previous.previous.restrictions };
    const preview = await actor.query(service.previewStaffRehirePermissions, { schoolId: ids.schoolId, userId: ids.userId, decision });
    return actor.mutation(service.confirmStaffRehireReview, { schoolId: ids.schoolId, userId: ids.userId, expectedRevision: revision, operationKey: `review-${revision}`, reason: "Reviewed previous access", decision, expectedPermissionState: preview.permissionState });
  }
  const rehire = (reviewId: Id<"staffServiceEvents">, revision = 2, key = "rehire-1") => actor.mutation(service.transitionStaffService, { schoolId: ids.schoolId, userId: ids.userId, action: "rehire", reason: "Returning to service", effectiveDay: "2026-02-01", expectedRevision: revision, operationKey: key, reviewedEventId: reviewId });
  return { t, ids, actor, depart, review, rehire };
}

async function duplicatedFixture(role: "teacher" | "admin" | "staff", canonical = true, returned = false) {
  const f = await fixture(role, canonical);
  await f.t.run(async ctx => {
    await ctx.db.patch(f.ids.schoolId, { slug: "obhis-fedrah" });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "Current year", startDate: 1, endDate: 2, isActive: true, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId, name: "Current term", startDate: 1, endDate: 2, isActive: true, createdAt: 1, updatedAt: 1 });
  });
  await f.depart();
  if (returned) await f.rehire((await f.review()).eventId);
  const membershipId = f.ids.membershipId;
  const sourceFacts = () => f.t.run(async ctx => ({
    user: await ctx.db.get(f.ids.userId),
    person: f.ids.personId ? await ctx.db.get(f.ids.personId) : null,
    membership: f.ids.membershipId ? await ctx.db.get(f.ids.membershipId) : null,
    events: await ctx.db.query("staffServiceEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
    periods: await ctx.db.query("staffServicePeriods").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
    grants: membershipId ? await ctx.db.query("membershipDirectGrants").withIndex("by_membership", q => q.eq("membershipId", membershipId)).collect() : [],
  }));
  const before = await sourceFacts();
  const split = internal.functions.academic.branchSplitV2;
  const state = await f.t.mutation(split.initBranchSplit, {});
  expect((await f.t.mutation(split.initBranchSplit, {})).stateId).toBe(state.stateId);
  let done = false;
  for (let batch = 0; batch < 100 && !done; batch++) {
    done = (await f.t.mutation(split.duplicateBatch, { stateId: state.stateId })).done;
  }
  expect(done).toBe(true);
  const rows = await f.t.run(async ctx => ({
    users: await ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", state.targetSchoolId)).collect(),
    events: await ctx.db.query("staffServiceEvents").withIndex("by_school", q => q.eq("schoolId", state.targetSchoolId)).collect(),
    periods: await ctx.db.query("staffServicePeriods").withIndex("by_school", q => q.eq("schoolId", state.targetSchoolId)).collect(),
  }));
  expect(await f.t.mutation(split.duplicateBatch, { stateId: state.stateId })).toMatchObject({ done: true });
  expect((await f.t.mutation(split.initBranchSplit, {})).stateId).toBe(state.stateId);
  expect(await f.t.run(ctx => ctx.db.query("staffServiceEvents").withIndex("by_school", q => q.eq("schoolId", state.targetSchoolId)).collect())).toEqual(rows.events);
  expect(await f.t.run(ctx => ctx.db.query("staffServicePeriods").withIndex("by_school", q => q.eq("schoolId", state.targetSchoolId)).collect())).toEqual(rows.periods);
  expect(await sourceFacts()).toEqual(before);
  const user = rows.users.find(row => row.authId === "employee");
  const owner = rows.users.find(row => row.authId === "owner");
  if (!user || !owner) throw new Error("Split did not copy staff and operator");
  const identity = internal.functions.academic.identityMigration;
  await f.t.mutation(identity.reconcileLegacyUserIdentity, { userId: owner._id, authTokenIdentifier: ownerIdentity.tokenIdentifier });
  // Target permission authority is provisioned independently, never copied from source evidence.
  await f.t.run(async ctx => {
    const membership = await ctx.db.query("branchMemberships").withIndex("by_legacy_user", q => q.eq("legacyUserId", owner._id)).unique();
    const template = await ctx.db.query("roleTemplates").withIndex("by_code", q => q.eq("code", "proprietor")).unique();
    if (!membership || !template) throw new Error("Missing target operator authority fixture");
    await ctx.db.insert("membershipRoleAssignments", { membershipId: membership._id, roleTemplateId: template._id, assignedAt: 3 });
  });
  const target = { schoolId: state.targetSchoolId, userId: user._id };
  async function reviewAndRehire(revision: number) {
    const preview = await f.actor.query(service.previewStaffRehirePermissions, target);
    const decision = { mode: "retain" as const, displayTitle: preview.previous.displayTitle,
      roleTemplateIds: preview.previous.roleTemplateIds, grants: preview.previous.grants, restrictions: preview.previous.restrictions };
    const reviewed = await f.actor.query(service.previewStaffRehirePermissions, { ...target, decision });
    const review = await f.actor.mutation(service.confirmStaffRehireReview, { ...target, expectedRevision: revision,
      operationKey: "target-review", reason: "Reviewed target branch access", decision, expectedPermissionState: reviewed.permissionState });
    const args = { ...target, action: "rehire" as const, expectedRevision: revision + 1, operationKey: "target-rehire",
      reason: "Returning in target branch", reviewedEventId: review.eventId };
    const result = await f.actor.mutation(service.transitionStaffService, args);
    expect(await f.actor.mutation(service.transitionStaffService, args)).toEqual(result);
    return result;
  }
  return { ...f, target, user, rows, before, sourceFacts, reviewAndRehire };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe("staff service registered functions", () => {
  for (const role of ["teacher", "admin", "staff"] as const) {
    it(`${role}: actual branch duplication clears source membership authority from departed canonical history`, async () => {
      const f = await duplicatedFixture(role);
      expect(f.before.membership).toMatchObject({ status: "suspended", lifecycleSuspendedByEventId: f.before.events[0]._id });
      expect(f.rows.events).toHaveLength(1);
      expect(f.rows.periods).toHaveLength(1);
      const event = f.rows.events[0], period = f.rows.periods[0];
      expect(event.membershipId).toBeUndefined();
      expect(period.membershipId).toBeUndefined();
      expect(event.suspendedMembershipRevision).toBeUndefined();
      expect(event).toMatchObject({ ...f.target, personId: f.ids.personId, type: "departed", periodId: period._id });
      expect(period).toMatchObject({ ...f.target, personId: f.ids.personId, closedByEventId: event._id, endDay: "2026-01-01" });
      expect(event.actorUserId).toBe(f.rows.users.find(u => u.authId === "owner")?._id);
      expect(event.sessionId).not.toBe(f.before.events[0].sessionId);
      expect(event.termId).not.toBe(f.before.events[0].termId);
      expect(period.sessionId).toBe(event.sessionId);
      expect(period.termId).toBe(event.termId);
      expect(f.user).toMatchObject({ personId: f.ids.personId, employmentStatus: "departed", serviceRevision: 1 });
      expect(f.user.currentServicePeriodId).toBeUndefined();
      await expect(f.actor.query(service.previewStaffRehirePermissions, f.target)).rejects.toThrow(/reconciliation/);
      await f.t.mutation(internal.functions.academic.identityMigration.reconcileLegacyUserIdentity, {
        userId: f.user._id, authTokenIdentifier: f.ids.identity.tokenIdentifier,
      });
      const membership = await f.t.run(ctx => ctx.db.query("branchMemberships").withIndex("by_legacy_user", q => q.eq("legacyUserId", f.user._id)).unique());
      const personId = f.ids.personId;
      if (!membership || !personId) throw new Error("Missing reconciled target membership");
      expect(membership).toMatchObject({ schoolId: f.target.schoolId, status: "active" });
      expect(membership.lifecycleSuspendedByEventId).toBeUndefined();
      // Linking is not a target lifecycle suspension or authorization to restore access.
      await expect(f.actor.query(service.previewStaffRehirePermissions, f.target)).rejects.toThrow(/Independent branch/);
      await f.t.run(ctx => ctx.db.patch(membership._id, { status: "suspended", updatedAt: membership.updatedAt + 1 }));
      const restricted = await f.t.run(ctx => ctx.db.get(membership._id));
      await expect(f.actor.query(service.previewStaffRehirePermissions, f.target)).rejects.toThrow(/Independent branch/);
      expect(await f.t.run(ctx => ctx.db.get(membership._id))).toEqual(restricted);
      expect(await f.sourceFacts()).toEqual(f.before);
      await f.t.run(ctx => ctx.db.patch(personId, { status: "suspended" }));
      await expect(f.actor.query(service.previewStaffRehirePermissions, f.target)).rejects.toThrow(/Global identity restriction/);
      expect(await f.t.run(ctx => ctx.db.get(membership._id))).toEqual(restricted);
      expect(await f.t.run(ctx => ctx.db.get(f.user._id))).toMatchObject({ employmentStatus: "departed", serviceRevision: 1 });
    }, 60000);
  }



  for (const role of ["teacher", "admin", "staff"] as const) {
  }

  it("joins teacher and genuine generic staff through registered canonical provisioning records; admin joins canonically too", async () => {
    const f = await fixture();
    vi.stubEnv("CONVEX_SITE_URL", "https://auth.test");
    for (const role of ["teacher", "staff"] as const) {
      const { teacherId: userId, membershipId } = await f.t.mutation(internal.functions.academic.academicSetup.createTeacherRecordInternal, { schoolId: f.ids.schoolId, name: `New ${role}`, email: `${role}@test.invalid`, authId: `new-${role}`, role, joiningDay: "2026-01-01", createdBy: f.ids.ownerId });
      expect(await f.t.run(ctx => ctx.db.get(userId))).toMatchObject({ role, employmentStatus: "active", serviceRevision: 1, authTokenIdentifier: `https://auth.test|new-${role}` });
      const periods = await f.actor.query(service.getStaffServicePeriods, { schoolId: f.ids.schoolId, userId, paginationOpts: page });
      expect(periods.page[0]).toMatchObject({ startDay: "2026-01-01", startProvenance: "recorded", roleAtStart: role });
      if (role === "staff") {
        expect(await f.t.run(ctx => ctx.db.get(membershipId))).toMatchObject({
          schoolId: f.ids.schoolId, legacyUserId: userId, status: "active",
        });
        const config = await f.actor.query(api.functions.academic.rbac.getMemberPermissionConfiguration, { schoolId: f.ids.schoolId, membershipId });
        expect(config).toMatchObject({ roleTemplateIds: [], grants: [], effective: [] });
      }
    }
    const { adminUserId } = await f.t.mutation(internal.functions.academic.adminLeadershipHelpers.upsertSchoolAdminRecordInternal, { schoolId: f.ids.schoolId, adminName: "New Admin", adminEmail: "new-admin@test.invalid", adminAuthId: "new-admin", managerUserId: f.ids.ownerId, makeLead: false, createdBy: f.ids.ownerId });
    const user = await f.t.run(ctx => ctx.db.get(adminUserId));
    expect(user).toMatchObject({ role: "admin", employmentStatus: "active", serviceRevision: 1, serviceEffectiveDay: new Date().toISOString().slice(0, 10) });
    expect(user?.personId).toBeDefined();
    const history = await f.actor.query(service.getStaffServiceHistory, { schoolId: f.ids.schoolId, userId: adminUserId, paginationOpts: page });
    expect(history.page[0]).toMatchObject({ type: "joined", actorUserId: f.ids.ownerId, afterStatus: "active" });
  });



  it("same-key old replay after return makes no writes; altered payload and stale new state reject", async () => {
    const f = await fixture();
    const original = await f.depart();
    await expect(f.depart({ reason: "Different reason" })).rejects.toThrow(/different intent/);
    await f.rehire((await f.review()).eventId);
    expect(await f.depart()).toEqual(original);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.userId)))?.employmentStatus).toBe("active");
    await expect(f.depart({ operationKey: "stale-new" })).rejects.toThrow(/CONFLICT/);
    expect((await f.actor.query(service.getStaffServiceHistory, { schoolId: f.ids.schoolId, userId: f.ids.userId, paginationOpts: page })).page).toHaveLength(3);
  });


  it("reviewed replacement preserves permission evidence and the no-fallback marker", async () => {
    const f = await fixture("admin");
    await f.depart();
    const review = await f.review(1, true);
    await f.rehire(review.eventId);
    const evidence = await f.t.run(ctx => ctx.db.get(review.eventId));
    expect(evidence?.previousPermissions?.grants).toEqual(["staff.list.view"]);
    expect(evidence?.proposedPermissions?.effective).toEqual([]);
    expect(evidence?.permissionState).toContain("Previous reviewed access");
    expect(await f.t.withIdentity(f.ids.identity).query(api.functions.academic.rbac.previewEffectiveCapabilities, { schoolId: f.ids.schoolId, membershipId: f.ids.membershipId! })).toEqual([]);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.membershipId!)))?.permissionsManagedAt).toBe(2);
  });

  it("revoked grants between review and return invalidate the review, and cannot fall back to admin permissions", async () => {
    const f = await fixture("admin");
    await f.depart(); const review = await f.review();
    await f.t.run(async ctx => {
      const grant = await ctx.db.query("membershipDirectGrants").withIndex("by_membership", q => q.eq("membershipId", f.ids.membershipId!)).unique();
      if (grant) await ctx.db.delete(grant._id);
    });
    await expect(f.rehire(review.eventId)).rejects.toThrow(/CONFLICT/);
    const preview = await f.actor.query(service.previewStaffRehirePermissions, { schoolId: f.ids.schoolId, userId: f.ids.userId });
    expect(preview.previous.effective).toEqual([]);
  });

  for (const restriction of ["global_suspension", "global_archive", "reconciliation", "revoked_membership", "independent_revision", "user_archive"] as const) {
    it(`rehire cannot undo ${restriction}`, async () => {
      const f = await fixture(); await f.depart(); const review = await f.review();
      await f.t.run(async ctx => {
        if (restriction === "global_suspension") await ctx.db.patch(f.ids.personId!, { status: "suspended" });
        if (restriction === "global_archive") await ctx.db.patch(f.ids.personId!, { status: "archived" });
        if (restriction === "reconciliation") await ctx.db.patch(f.ids.personId!, { identityReconciliationState: "reconciliation_required" });
        if (restriction === "revoked_membership") await ctx.db.patch(f.ids.membershipId!, { lifecycleSuspendedByEventId: undefined });
        if (restriction === "independent_revision") await ctx.db.patch(f.ids.membershipId!, { updatedAt: Date.now() + 1 });
        if (restriction === "user_archive") await ctx.db.patch(f.ids.userId, { isArchived: true });
      });
      await expect(f.rehire(review.eventId)).rejects.toThrow();
      expect((await f.t.run(ctx => ctx.db.get(f.ids.userId)))?.employmentStatus).toBe("departed");
    });
  }


  it("rejects tenant/capability denial, self, resolved lead, proprietor and direct reports", async () => {
    const f = await fixture();
    await expect(f.depart({ schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.t.withIdentity(f.ids.identity).mutation(service.transitionStaffService, { schoolId: f.ids.schoolId, userId: f.ids.userId, action: "depart", reason: "Self departure", expectedRevision: 0, operationKey: "self" })).rejects.toThrow();
    await expect(f.depart({ userId: f.ids.ownerId })).rejects.toThrow(/own departure|leadership|Proprietor/);
    await f.t.run(async ctx => { await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "report", name: "Report", email: "report@test.invalid", role: "staff", managerUserId: f.ids.userId, createdAt: 3, updatedAt: 3 }); });
    await expect(f.depart()).rejects.toThrow(/direct reports/);
  });

  for (const role of ["teacher", "admin", "staff"] as const) {
  }


  it("archive/restore does not rehire departed teacher, admin or generic staff", async () => {
    for (const role of ["teacher", "admin", "staff"] as const) {
      const f = await fixture(role); await f.depart();
      if (role === "teacher") {
        await f.actor.mutation(service.archiveTeacher, { teacherId: f.ids.userId }); await f.actor.mutation(service.restoreTeacher, { teacherId: f.ids.userId });
      } else if (role === "admin") {
        await f.actor.mutation(api.functions.academic.adminLeadership.archiveSchoolAdmin, { adminId: f.ids.userId }); await f.actor.mutation(api.functions.academic.adminLeadership.restoreSchoolAdmin, { adminId: f.ids.userId });
      } else {
        await f.actor.mutation(service.setStaffAccountArchive, { schoolId: f.ids.schoolId, userId: f.ids.userId, archived: true });
        const audit = await f.actor.query(api.functions.academic.archiveRecords.listArchivedRecords, {});
        expect(audit.summary.archivedStaff).toBe(1);
        expect(audit.records.find(record => record.recordId === f.ids.userId)).toMatchObject({ type: "staff", detailFields: expect.arrayContaining([{ label: "Service status", value: "departed" }]) });
        await f.actor.mutation(service.setStaffAccountArchive, { schoolId: f.ids.schoolId, userId: f.ids.userId, archived: false });
      }
      expect((await f.t.run(ctx => ctx.db.get(f.ids.userId)))?.employmentStatus).toBe("departed");
      expect((await f.t.run(ctx => ctx.db.get(f.ids.personId!)))?.status).toBe("active");
      expect((await f.t.run(ctx => ctx.db.get(f.ids.membershipId!)))?.status).toBe("suspended");
      await expect(f.t.withIdentity(f.ids.identity).query(api.functions.academic.auth.getActiveMembership, { schoolId: f.ids.schoolId })).rejects.toThrow();
    }
  });

  it("role demotion, promotion, admin upsert and email-linked creation cannot bypass departure", async () => {
    const f = await fixture("admin"); await f.depart();
    await expect(f.actor.mutation(api.functions.academic.adminLeadership.demoteAdminToTeacher, { adminId: f.ids.userId })).rejects.toThrow(/departed/);
    await expect(f.actor.mutation(api.functions.academic.adminLeadership.promoteSchoolAdmin, { adminId: f.ids.userId })).rejects.toThrow(/departed/);
    await expect(f.t.mutation(internal.functions.academic.adminLeadershipHelpers.upsertSchoolAdminRecordInternal, { schoolId: f.ids.schoolId, adminName: "Replacement", adminEmail: "employee@test.invalid", adminAuthId: "second-identity", managerUserId: f.ids.ownerId, makeLead: false, createdBy: f.ids.ownerId })).rejects.toThrow(/departed/);
    vi.stubEnv("CONVEX_SITE_URL", "https://auth.test");
    await expect(f.t.mutation(internal.functions.academic.academicSetup.createTeacherRecordInternal, { schoolId: f.ids.schoolId, name: "Replacement", email: "employee@test.invalid", authId: "second-identity", role: "staff" })).rejects.toThrow(/already exists/);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.userId)))?.authId).toBe("employee");
  });

  it("branch assignment cannot bypass rehire, and another branch remains discoverable", async () => {
    const f = await fixture();
    const groupId = await f.t.run(async ctx => {
      const groupId = await ctx.db.insert("schoolGroups", { name: "Group", slug: "group", proprietorPersonId: f.ids.ownerPersonId, status: "active", createdAt: 1, updatedAt: 1 });
      for (const schoolId of [f.ids.schoolId, f.ids.otherSchoolId]) await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: schoolId === f.ids.schoolId, linkedAt: 1 });
      return groupId;
    });
    const overviewArgs = { groupId, branchId: f.ids.schoolId, startDate: 0, endDate: 1000 };
    const before = await f.actor.query(api.functions.academic.groups.getOperationalOverview, overviewArgs);
    expect(before.branches[0].metrics.find(m => m.key === "staffing")?.value).toBe(2);
    await f.depart();
    const after = await f.actor.query(api.functions.academic.groups.getOperationalOverview, overviewArgs);
    expect(after.branches[0].metrics.find(m => m.key === "staffing")?.value).toBe(1);
    const candidates = await f.actor.query(api.functions.academic.groups.listGroupStaffCandidates, { groupId, sourceSchoolId: f.ids.otherSchoolId, targetSchoolId: f.ids.schoolId, paginationOpts: { numItems: 50, cursor: null } });
    expect(candidates.page).toEqual([]);
    await expect(f.actor.mutation(api.functions.academic.groups.assignUserToBranch, { groupId, sourceSchoolId: f.ids.otherSchoolId, targetSchoolId: f.ids.schoolId, personId: f.ids.personId!, role: "staff", confirmation: "branch-a" })).rejects.toThrow(/departed/);
    expect((await f.t.withIdentity(f.ids.identity).query(api.functions.academic.groups.listUserBranches, {})).map(b => b.schoolId)).toEqual([f.ids.otherSchoolId]);
    // Even an independent active membership patch cannot turn service state into active employment.
    await f.t.run(ctx => ctx.db.patch(f.ids.membershipId!, { status: "active" }));
    await expect(f.t.withIdentity(f.ids.identity).query(api.functions.academic.auth.getActiveMembership, { schoolId: f.ids.schoolId })).rejects.toThrow(/departed/);
    expect((await f.t.withIdentity(f.ids.identity).query(api.functions.academic.groups.listUserBranches, {})).map(b => b.schoolId)).toEqual([f.ids.otherSchoolId]);
    expect((await f.t.withIdentity(f.ids.identity).query(api.functions.foundation.auth.getViewerCapabilities, { schoolId: f.ids.schoolId })).membership).toBeNull();
  });




  it("reviewed import rejects a departed generic staff identity as a student target", async () => {
    const f = await fixture(); await f.depart();
    const classId = await f.t.run(ctx => ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: "Primary 1", level: "Primary", createdAt: 1, updatedAt: 1 }));
    const workspaceId = await f.actor.mutation(api.functions.academic.migrationWorkspace.createWorkspace, { schoolId: f.ids.schoolId, name: "Staff bypass check", mode: "school_admin" });
    await f.actor.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, { schoolId: f.ids.schoolId, workspaceId, records: [{ rowNumber: 1, rawPayload: {}, entityType: "student", parsedData: { firstName: "Test", lastName: "Pupil", admissionNumber: "S001", gender: "Female", className: "Primary 1" } }] });
    const records = await f.actor.query(api.functions.academic.migrationWorkspace.getWorkspaceRecords, { schoolId: f.ids.schoolId, workspaceId, limit: 10 });
    await expect(f.actor.mutation(api.functions.academic.migrationAutosave.reviewStagedRecord, { schoolId: f.ids.schoolId, recordId: records[0]._id, expectedRowRevision: records[0].rowRevision ?? 1, resolutionAction: "create_new", selectedClassId: classId, selectedUserId: f.ids.userId })).rejects.toThrow(/active student user/);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.userId)))?.employmentStatus).toBe("departed");
  });


  for (const role of ["staff", "admin"] as const) {
    it(`${role} current teaching and session-form links block departure without deleting attribution`, async () => {
      const f = await fixture(role);
      const ids = await f.t.run(async ctx => {
        const sessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "2026/2027", isActive: true, startDate: 0, endDate: 1000, createdAt: 1, updatedAt: 1 });
        const classId = await ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: "Primary 1", level: "Primary", createdAt: 1, updatedAt: 1 });
        const subjectId = await ctx.db.insert("subjects", { schoolId: f.ids.schoolId, name: "Mathematics", code: "MAT", createdAt: 1, updatedAt: 1 });
        const offeringId = await ctx.db.insert("classSubjects", { schoolId: f.ids.schoolId, classId, subjectId, teacherId: f.ids.userId, createdAt: 1, updatedAt: 1 });
        const assignmentId = await ctx.db.insert("teacherAssignments", { schoolId: f.ids.schoolId, classId, subjectId, teacherId: f.ids.userId, createdAt: 1, updatedAt: 1 });
        const formId = await ctx.db.insert("classSessionFormTeachers", { schoolId: f.ids.schoolId, classId, sessionId, formTeacherId: f.ids.userId, createdAt: 1, updatedAt: 1, updatedBy: f.ids.ownerId });
        return { offeringId, assignmentId, formId };
      });
      await expect(f.depart()).rejects.toThrow(/Mathematics/);
      expect((await f.t.run(ctx => ctx.db.get(ids.offeringId)))?.teacherId).toBe(f.ids.userId);
      expect((await f.t.run(ctx => ctx.db.get(ids.assignmentId)))?.teacherId).toBe(f.ids.userId);
      expect((await f.t.run(ctx => ctx.db.get(ids.formId)))?.formTeacherId).toBe(f.ids.userId);
    });
  }



  it("expired compatibility grants allow delegated replacement review while retaining audit evidence", async () => {
    const f = await fixture();
    const grantId = await f.t.run(async ctx => {
      const ownerRole = await ctx.db.query("membershipRoleAssignments").withIndex("by_membership", q => q.eq("membershipId", f.ids.ownerMembershipId)).unique();
      if (!ownerRole) throw new Error("Missing fixture owner role");
      await ctx.db.delete(ownerRole._id);
      for (const capability of ["staff.permissions.manage", "staff.account.suspend", "staff.onboard"]) {
        await ctx.db.insert("membershipDirectGrants", { membershipId: f.ids.ownerMembershipId, capability, grantedAt: 3 });
      }
      await ctx.db.insert("delegationCeilings", { membershipId: f.ids.ownerMembershipId, allowedCapabilities: ["staff.list.view"], updatedAt: 3 });
      return ctx.db.insert("schoolCapabilityGrants", { schoolId: f.ids.schoolId, userId: f.ids.userId, capability: "settings.manage", scope: "school", grantedByUserId: f.ids.ownerId, reason: "Expired compatibility access", isBreakGlass: false, createdAt: 1, expiresAt: 2 });
    });
    await f.depart();
    const review = await f.review(1, true);
    await f.rehire(review.eventId);
    const evidence = await f.t.run(ctx => ctx.db.get(review.eventId));
    expect(evidence?.previousPermissions?.compatibilityGrants).toEqual([
      expect.objectContaining({ grantId, expiresAt: 2 }),
    ]);
    expect(evidence?.proposedPermissions?.effective).toEqual([]);
    expect(await f.t.run(ctx => ctx.db.get(grantId))).toMatchObject({ expiresAt: 2 });
    expect((await f.t.withIdentity(f.ids.identity).query(api.functions.foundation.auth.getViewerCapabilities, { schoolId: f.ids.schoolId })).capabilities).toEqual([]);
  });




  it("transfers default branch on departure with multiple remaining memberships and avoids creating a second default on rehire (S5)", async () => {
    const f = await fixture("teacher");
    const thirdMembershipId = await f.t.run(async ctx => {
      const thirdSchoolId = await ctx.db.insert("schools", { name: "Third Branch", slug: "third-branch", status: "active", createdAt: 1, updatedAt: 1 });
      const thirdUserId = await ctx.db.insert("users", {
        schoolId: thirdSchoolId, personId: f.ids.personId!, authId: f.ids.identity.subject,
        authTokenIdentifier: f.ids.identity.tokenIdentifier, name: "Employee", email: "employee@test.invalid",
        role: "teacher", createdAt: 1, updatedAt: 1,
      });
      return ctx.db.insert("branchMemberships", {
        personId: f.ids.personId!, schoolId: thirdSchoolId, legacyUserId: thirdUserId,
        status: "active", isDefaultBranch: false, joinedAt: 1, updatedAt: 1,
      });
    });

    // Depart from the default branch while two other active memberships exist.
    await f.depart();
    const afterDepart = await f.t.run(async ctx =>
      ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", f.ids.personId!)).collect(),
    );
    const suspendedDefault = afterDepart.find(m => m._id === f.ids.membershipId);
    expect(suspendedDefault).toMatchObject({ status: "suspended", isDefaultBranch: false });
    const activeDefaultsAfterDepart = afterDepart.filter(m => m.status === "active" && m.isDefaultBranch);
    expect(activeDefaultsAfterDepart).toHaveLength(1);
    expect([f.ids.otherMembershipId, thirdMembershipId]).toContain(activeDefaultsAfterDepart[0]._id);

    // Default workspace resolution omitting schoolId succeeds cleanly.
    const viewer = await f.t.withIdentity(f.ids.identity).query(api.functions.auth.getViewerContext, {});
    expect(viewer).toMatchObject({ schoolId: activeDefaultsAfterDepart[0].schoolId });

    // Rehire the departed branch and verify there is still exactly one default branch.
    const review = await f.review();
    await f.rehire(review.eventId);
    const afterRehire = await f.t.run(async ctx =>
      ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", f.ids.personId!)).collect(),
    );
    const activeDefaultsAfterRehire = afterRehire.filter(m => m.status === "active" && m.isDefaultBranch);
    expect(activeDefaultsAfterRehire).toHaveLength(1);
    expect(activeDefaultsAfterRehire[0]._id).toBe(activeDefaultsAfterDepart[0]._id);
    expect(afterRehire.find(m => m._id === f.ids.membershipId)).toMatchObject({ status: "active", isDefaultBranch: false });
  });


});
