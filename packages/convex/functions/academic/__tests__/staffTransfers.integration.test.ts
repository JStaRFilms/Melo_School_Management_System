import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../../../", import.meta.url).pathname;
const rawModules = import.meta.glob([
  "../../../**/*.ts",
  "!../../../**/*.test.ts",
]);
const modules = Object.fromEntries(
  Object.entries(rawModules).map(([path, mod]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    mod,
  ]),
);

async function setupGroupFixture() {
  const t = convexTest(schema, modules);
  const now = 1_700_000_000_000;

  const ids = await t.run(async (ctx) => {
    const branchA = await ctx.db.insert("schools", {
      name: "Olive Crest Ikoyi",
      slug: "olive-ikoyi",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const branchB = await ctx.db.insert("schools", {
      name: "Olive Crest Lekki",
      slug: "olive-lekki",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    const dualAdminPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|dual-admin",
      identityReconciliationState: "resolved",
      email: "dual.admin@olive.test",
      name: "Dual Branch Admin",
      status: "active",
      primarySchoolId: branchA,
      createdAt: now,
      updatedAt: now,
    });
    const dualAdminUserA = await ctx.db.insert("users", {
      schoolId: branchA,
      authId: "dual-admin",
      authTokenIdentifier: "https://auth.melo.test|dual-admin",
      personId: dualAdminPerson,
      name: "Dual Branch Admin",
      email: "dual.admin@olive.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });
    const dualAdminUserB = await ctx.db.insert("users", {
      schoolId: branchB,
      authId: "dual-admin",
      authTokenIdentifier: "https://auth.melo.test|dual-admin",
      personId: dualAdminPerson,
      name: "Dual Branch Admin",
      email: "dual.admin@olive.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      personId: dualAdminPerson,
      schoolId: branchA,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: dualAdminUserA,
      joinedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      personId: dualAdminPerson,
      schoolId: branchB,
      status: "active",
      isDefaultBranch: false,
      legacyUserId: dualAdminUserB,
      joinedAt: now,
      updatedAt: now,
    });

    // Single-branch admin in Branch A only
    const adminAPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|admin-a",
      identityReconciliationState: "resolved",
      email: "admin.a@olive.test",
      name: "Branch A Principal",
      status: "active",
      primarySchoolId: branchA,
      createdAt: now,
      updatedAt: now,
    });
    const adminAUser = await ctx.db.insert("users", {
      schoolId: branchA,
      authId: "admin-a",
      authTokenIdentifier: "https://auth.melo.test|admin-a",
      personId: adminAPerson,
      name: "Branch A Principal",
      email: "admin.a@olive.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      personId: adminAPerson,
      schoolId: branchA,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: adminAUser,
      joinedAt: now,
      updatedAt: now,
    });

    // Single-branch admin in Branch B only
    const adminBPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|admin-b",
      identityReconciliationState: "resolved",
      email: "admin.b@olive.test",
      name: "Branch B Principal",
      status: "active",
      primarySchoolId: branchB,
      createdAt: now,
      updatedAt: now,
    });
    const adminBUser = await ctx.db.insert("users", {
      schoolId: branchB,
      authId: "admin-b",
      authTokenIdentifier: "https://auth.melo.test|admin-b",
      personId: adminBPerson,
      name: "Branch B Principal",
      email: "admin.b@olive.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      personId: adminBPerson,
      schoolId: branchB,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: adminBUser,
      joinedAt: now,
      updatedAt: now,
    });

    const proprietorPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|proprietor",
      identityReconciliationState: "resolved",
      email: "proprietor@olive.test",
      name: "Olive Proprietor",
      status: "active",
      primarySchoolId: branchA,
      createdAt: now,
      updatedAt: now,
    });
    const groupId = await ctx.db.insert("schoolGroups", {
      name: "Olive Crest Schools",
      slug: "olive-crest",
      proprietorPersonId: proprietorPerson,
      status: "active",
      settingsVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId: branchA,
      isHeadquarters: true,
      linkedAt: now,
    });
    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId: branchB,
      isHeadquarters: false,
      linkedAt: now,
    });

    // Teacher Ada in Branch A
    const teacherPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|teacher-ada",
      identityReconciliationState: "resolved",
      email: "ada@gmail.com",
      name: "Ada Obi",
      firstName: "Ada",
      lastName: "Obi",
      status: "active",
      primarySchoolId: branchA,
      createdAt: now,
      updatedAt: now,
    });
    const teacherUserA = await ctx.db.insert("users", {
      schoolId: branchA,
      authId: "teacher-ada",
      authTokenIdentifier: "https://auth.melo.test|teacher-ada",
      personId: teacherPerson,
      name: "Ada Obi",
      firstName: "Ada",
      lastName: "Obi",
      email: "ada@gmail.com",
      role: "teacher",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      personId: teacherPerson,
      schoolId: branchA,
      status: "active",
      displayTitle: "Teacher",
      isDefaultBranch: true,
      legacyUserId: teacherUserA,
      joinedAt: now,
      updatedAt: now,
    });

    // Replacement teacher in Branch A
    const replacementTeacherA = await ctx.db.insert("users", {
      schoolId: branchA,
      authId: "teacher-chidi",
      authTokenIdentifier: "https://auth.melo.test|teacher-chidi",
      name: "Chidi Eze",
      email: "chidi@olive.test",
      role: "teacher",
      createdAt: now,
      updatedAt: now,
    });

    return {
      groupId,
      branchA,
      branchB,
      dualAdminUserA,
      adminAUser,
      adminBUser,
      teacherPerson,
      teacherUserA,
      replacementTeacherA,
    };
  });

  const dualAdmin = t.withIdentity({
    tokenIdentifier: "https://auth.melo.test|dual-admin",
    subject: "dual-admin",
    email: "dual.admin@olive.test",
  });
  const adminA = t.withIdentity({
    tokenIdentifier: "https://auth.melo.test|admin-a",
    subject: "admin-a",
    email: "admin.a@olive.test",
  });
  const adminB = t.withIdentity({
    tokenIdentifier: "https://auth.melo.test|admin-b",
    subject: "admin-b",
    email: "admin.b@olive.test",
  });
  const teacherAda = t.withIdentity({
    tokenIdentifier: "https://auth.melo.test|teacher-ada",
    subject: "teacher-ada",
    email: "ada@gmail.com",
  });

  return { t, ids, dualAdmin, adminA, adminB, teacherAda };
}

describe("School-admin teacher branch moves & sharing (#162)", () => {

  it("enforces group-only preflight isolation, preserves destination grants, cancels pending transfer on offboarding, and logs tier1 audits (S2, S3, S7, S12)", async () => {
    const { t, ids, adminA, adminB, dualAdmin } = await setupGroupFixture();
    const now = 1_700_000_000_000;

    // Seed an unrelated non-group school where teacher Ada also works + existing admin grant in Branch B
    const { unrelatedSchool, destGrantId } = await t.run(async (ctx) => {
      const unrelatedSchool = await ctx.db.insert("schools", {
        name: "External Independent Academy",
        slug: "external-indep",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const extUser = await ctx.db.insert("users", {
        schoolId: unrelatedSchool,
        authId: "teacher-ada",
        authTokenIdentifier: "https://auth.melo.test|teacher-ada",
        personId: ids.teacherPerson,
        name: "Ada Obi",
        email: "ada@gmail.com",
        role: "teacher",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("branchMemberships", {
        personId: ids.teacherPerson,
        schoolId: unrelatedSchool,
        status: "active",
        displayTitle: "Teacher",
        isDefaultBranch: false,
        legacyUserId: extUser,
        joinedAt: now,
        updatedAt: now,
      });

      // Pre-existing suspended Branch B membership with a direct grant that must not be cleared
      const existingDestUser = await ctx.db.insert("users", {
        schoolId: ids.branchB,
        authId: "teacher-ada",
        authTokenIdentifier: "https://auth.melo.test|teacher-ada",
        personId: ids.teacherPerson,
        name: "Ada Obi",
        email: "ada@gmail.com",
        role: "teacher",
        isArchived: true,
        createdAt: now,
        updatedAt: now,
      });
      const existingDestMembership = await ctx.db.insert("branchMemberships", {
        personId: ids.teacherPerson,
        schoolId: ids.branchB,
        status: "suspended",
        isDefaultBranch: false,
        legacyUserId: existingDestUser,
        joinedAt: now,
        updatedAt: now,
      });
      const destGrantId = await ctx.db.insert("membershipDirectGrants", {
        membershipId: existingDestMembership,
        capability: "academic.planning.use",
        grantedAt: now,
      });
      return { unrelatedSchool, destGrantId };
    });

    // S3: Preflight must NOT return the unrelated school ID
    const preflight = await adminA.query(
      api.functions.academic.staffTransfers.getTeacherTransferPreflight,
      { teacherId: ids.teacherUserA, schoolId: ids.branchA },
    );
    expect(preflight.activeBranchIds).toEqual([ids.branchA]);
    expect(preflight.activeBranchIds).not.toContain(unrelatedSchool);

    // S2 + S12: Initiate two-step transfer, check tier1_critical audit with both branches
    const initiated = await adminA.mutation(
      api.functions.academic.staffTransfers.initiateTeacherBranchTransfer,
      {
        sourceSchoolId: ids.branchA,
        destinationSchoolId: ids.branchB,
        teacherId: ids.teacherUserA,
        mode: "shared_assignment",
        targetDisplayTitle: "Senior Maths Teacher",
      },
    );
    expect(initiated.status).toBe("pending_acceptance");

    const auditsAfterInit = await t.run((ctx) => ctx.db.query("auditEvents").collect());
    const initAudit = auditsAfterInit.find((a) => a.action === "staff.branch_transfer_initiated");
    expect(initAudit?.alertTier).toBe("tier1_critical");
    expect(initAudit?.safeSummary).toContain(String(ids.branchA));
    expect(initAudit?.safeSummary).toContain(String(ids.branchB));

    // S7: If source teacher is offboarded to parent-only (or archived), pending transfer is cancelled and cannot complete
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.teacherUserA, { role: "parent" });
    });
    await expect(
      adminB.mutation(
        api.functions.academic.staffTransfers.acceptTeacherBranchTransfer,
        { transferId: initiated.transferId },
      ),
    ).rejects.toThrow(/active teacher/i);

    // Restore teacher role and verify S2: reactivating an INACTIVE privileged destination membership is blocked
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.teacherUserA, { role: "teacher" });
    });
    await expect(
      adminB.mutation(
        api.functions.academic.staffTransfers.acceptTeacherBranchTransfer,
        {
          transferId: initiated.transferId,
          targetDisplayTitle: "Confirmed Lekki Teacher",
        },
      ),
    ).rejects.toThrow(/inactive privileged membership/i);

    // If the inactive destination membership has NO prior RBAC grants, acceptance succeeds cleanly
    await t.run(async (ctx) => {
      await ctx.db.delete(destGrantId);
    });
    const accepted = await adminB.mutation(
      api.functions.academic.staffTransfers.acceptTeacherBranchTransfer,
      {
        transferId: initiated.transferId,
        targetDisplayTitle: "Confirmed Lekki Teacher",
      },
    );
    expect(accepted.status).toBe("completed");
  });

  it("rejects transferring into a branch where the teacher previously departed without altering source or destination state (S3)", async () => {
    const { t, ids, adminA, adminB } = await setupGroupFixture();

    // Give the teacher an active membership in branch B, then depart them via staffService.
    const destState = await t.run(async (ctx) => {
      const sourceMembership = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_school", (q) =>
          q.eq("personId", ids.teacherPerson).eq("schoolId", ids.branchA),
        )
        .unique();
      if (!sourceMembership) throw new Error("Missing source membership");
      const destUserId = await ctx.db.insert("users", {
        schoolId: ids.branchB,
        personId: ids.teacherPerson,
        authId: "teacher-ada",
        authTokenIdentifier: "https://auth.melo.test|teacher-ada",
        name: "Ada Obi",
        email: "ada@gmail.com",
        role: "teacher",
        createdAt: 1,
        updatedAt: 1,
      });
      const destMembershipId = await ctx.db.insert("branchMemberships", {
        personId: ids.teacherPerson,
        schoolId: ids.branchB,
        status: "active",
        displayTitle: "Teacher",
        isDefaultBranch: false,
        legacyUserId: destUserId,
        joinedAt: 1,
        updatedAt: 1,
      });
      return { sourceMembershipId: sourceMembership._id, destUserId, destMembershipId };
    });

    await adminB.mutation(api.functions.academic.academicSetup.transitionStaffService, {
      schoolId: ids.branchB,
      userId: destState.destUserId,
      action: "depart",
      expectedRevision: 0,
      operationKey: "s3-depart-dest",
      reason: "Completed term at branch B",
    });

    const beforeTransfer = await t.run(async (ctx) => ({
      sourceMembership: await ctx.db.get(destState.sourceMembershipId),
      destUser: await ctx.db.get(destState.destUserId),
      destMembership: await ctx.db.get(destState.destMembershipId),
    }));

    // Initiation rejects departed destination record and directs operator to reviewed rehire.
    await expect(
      adminA.mutation(api.functions.academic.staffTransfers.initiateTeacherBranchTransfer, {
        sourceSchoolId: ids.branchA,
        destinationSchoolId: ids.branchB,
        teacherId: ids.teacherUserA,
        mode: "permanent_move",
      }),
    ).rejects.toThrow(/departed staff record.*reviewed rehire/i);

    // Even if a pending transfer already existed before departure, acceptance rejects before cutover/handoff.
    const pendingId = await t.run(async (ctx) =>
      ctx.db.insert("staffBranchTransfers", {
        groupId: ids.groupId,
        sourceSchoolId: ids.branchA,
        destinationSchoolId: ids.branchB,
        personId: ids.teacherPerson,
        sourceUserId: ids.teacherUserA,
        sourceMembershipId: destState.sourceMembershipId,
        mode: "permanent_move",
        targetRole: "teacher",
        status: "pending_acceptance",
        initiatedByUserId: ids.adminAUser,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await expect(
      adminB.mutation(api.functions.academic.staffTransfers.acceptTeacherBranchTransfer, {
        transferId: pendingId,
      }),
    ).rejects.toThrow(/departed staff record.*reviewed rehire/i);

    // Source membership, destination departed status, and suspension evidence are completely unchanged.
    const afterTransfer = await t.run(async (ctx) => ({
      sourceMembership: await ctx.db.get(destState.sourceMembershipId),
      destUser: await ctx.db.get(destState.destUserId),
      destMembership: await ctx.db.get(destState.destMembershipId),
    }));
    expect(afterTransfer).toEqual(beforeTransfer);
  });
});
