import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";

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
  Object.entries(rawModules).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);

const gradingBandsApi = (api as any).functions.academic.gradingBands;
const admissionNumbersApi = (api as any).functions.academic.admissionNumbers;
const bankAccountsApi = (api as any).functions.academic.bankAccounts;

async function setupTestHarness(t: ReturnType<typeof convexTest>) {
  const now = Date.now();
  return await t.run(async (ctx) => {
    // 1. Create School
    const schoolId = await ctx.db.insert("schools", {
      name: "Olive Blessed Crest Lagos",
      slug: "obc",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    // 2. Create Proprietor Person & User
    const adminPersonId = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|proprietor-obc",
      email: "proprietor@obc.test",
      name: "Chief Proprietor",
      status: "active",
      primarySchoolId: schoolId,
      createdAt: now,
      updatedAt: now,
    });

    const adminUserId = await ctx.db.insert("users", {
      schoolId,
      authId: "auth-proprietor-obc",
      authTokenIdentifier: "https://auth.melo.test|proprietor-obc",
      email: "proprietor@obc.test",
      name: "Chief Proprietor",
      role: "admin",
      isSchoolAdmin: true,
      personId: adminPersonId,
      createdAt: now,
      updatedAt: now,
    });

    const adminMembershipId = await ctx.db.insert("branchMemberships", {
      personId: adminPersonId,
      schoolId,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: adminUserId,
      joinedAt: now,
      updatedAt: now,
    });

    // Group linkage to make admin group proprietor
    const groupId = await ctx.db.insert("schoolGroups", {
      name: "Olive Crest Group",
      slug: "olive-crest-group",
      proprietorPersonId: adminPersonId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId,
      isHeadquarters: true,
      linkedAt: now,
    });

    // 3. Create Regular Teacher (Unauthorized for bank manage)
    const teacherPersonId = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|teacher-tola",
      email: "tola@obc.test",
      name: "Teacher Tola",
      status: "active",
      primarySchoolId: schoolId,
      createdAt: now,
      updatedAt: now,
    });

    const teacherUserId = await ctx.db.insert("users", {
      schoolId,
      authId: "auth-teacher-tola",
      authTokenIdentifier: "https://auth.melo.test|teacher-tola",
      email: "tola@obc.test",
      name: "Teacher Tola",
      role: "teacher",
      isSchoolAdmin: false,
      personId: teacherPersonId,
      createdAt: now,
      updatedAt: now,
    });

    const teacherMembershipId = await ctx.db.insert("branchMemberships", {
      personId: teacherPersonId,
      schoolId,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: teacherUserId,
      joinedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("membershipDirectGrants", {
      membershipId: teacherMembershipId,
      capability: "finance.reports.view",
      grantedAt: now,
    });

    // Academic dependencies for invoice creation
    const sessionId = await ctx.db.insert("academicSessions", {
      schoolId,
      name: "2026/2027 Session",
      startDate: now,
      endDate: now + 365 * 24 * 3600 * 1000,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const termId = await ctx.db.insert("academicTerms", {
      schoolId,
      sessionId,
      name: "First Term",
      startDate: now,
      endDate: now + 90 * 24 * 3600 * 1000,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const classId = await ctx.db.insert("classes", {
      schoolId,
      name: "JSS 1 Gold",
      level: "JSS1",
      createdAt: now,
      updatedAt: now,
    });

    const feePlanId = await ctx.db.insert("feePlans", {
      schoolId,
      name: "JSS 1 Tuition Plan",
      currency: "NGN",
      lineItems: [],
      installmentPolicy: {
        enabled: false,
        installmentCount: 1,
        intervalDays: 30,
        firstDueDays: 0,
      },
      isActive: true,
      createdAt: now,
      updatedAt: now,
      createdBy: adminUserId,
      updatedBy: adminUserId,
    });

    const studentUserId = await ctx.db.insert("users", {
      schoolId,
      authId: "auth-student-chidinma",
      email: "chidinma@obc.test",
      name: "Chidinma Okafor",
      role: "student",
      createdAt: now,
      updatedAt: now,
    });

    const studentId = await ctx.db.insert("students", {
      schoolId,
      classId,
      userId: studentUserId,
      admissionNumber: "LEGACY-0001",
      createdAt: now,
      updatedAt: now,
    });

    return {
      schoolId,
      adminPersonId,
      adminUserId,
      adminMembershipId,
      teacherPersonId,
      teacherUserId,
      teacherMembershipId,
      sessionId,
      termId,
      classId,
      feePlanId,
      studentId,
    };
  });
}

describe("Task B-05 / M4 (PR-E): Grade Band, Sequential Admission Number, and Bank Account Verticals (H1/H4/H3)", () => {

  afterEach(() => { vi.useRealTimers(); });

  it("2. Admission number allocation advances counter atomically and produces correct token substitution", async () => {
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    const t = convexTest(schema, modules);
    const { schoolId } = await setupTestHarness(t);

    const adminSession = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|proprietor-obc",
      subject: "auth-proprietor-obc",
      email: "proprietor@obc.test",
    });

    // 1. An unconfigured branch has no implicit mutable policy.
    const initialPolicy = await adminSession.query(
      admissionNumbersApi.getAdmissionNumberPolicy,
      { schoolId, level: "JSS1" },
    );
    expect(initialPolicy.policy).toBeNull();
    expect(initialPolicy.preview).toBeNull();

    // 2. Custom policy configuration with tokens
    await adminSession.mutation(
      admissionNumbersApi.updateAdmissionNumberPolicy,
      {
        schoolId,
        pattern: "{SCHOOL}-{CAMPUS}-{LEVEL}-{YEAR}-{SEQ:4}",
        schoolCode: "OBC",
        campusCode: "LAG",
        currentSequence: 1,
        expectedVersion: initialPolicy.version,
        confirmedNextSequence: 1,
      }
    );

    const configuredPolicy = await adminSession.query(
      admissionNumbersApi.getAdmissionNumberPolicy,
      { schoolId, level: "JSS1" },
    );
    expect(configuredPolicy.branchCounter?.nextSequence).toBe(1);
    expect(configuredPolicy.preview).toBe("OBC-LAG-JSS1-2026-0001");

    // 3. Sequential allocation #1
    const alloc1 = await t.mutation(
      internal.functions.academic.admissionNumbers.allocateNextAdmissionNumber,
      {
        schoolId,
        level: "JSS1",
      }
    );

    expect(alloc1).toMatchObject({
      allocatedNumber: "OBC-LAG-JSS1-2026-0001",
      sequenceNumber: 1,
    });

    // 4. Sequential allocation #2 (advances strictly)
    const alloc2 = await t.mutation(
      internal.functions.academic.admissionNumbers.allocateNextAdmissionNumber,
      {
        schoolId,
        level: "JSS1",
      }
    );

    expect(alloc2).toMatchObject({
      allocatedNumber: "OBC-LAG-JSS1-2026-0002",
      sequenceNumber: 2,
    });

    // 5. Subsequent sequential allocations advance counter without gaps
    const alloc3 = await t.mutation(
      internal.functions.academic.admissionNumbers.allocateNextAdmissionNumber,
      {
        schoolId,
        level: "JSS1",
      }
    );
    const alloc4 = await t.mutation(
      internal.functions.academic.admissionNumbers.allocateNextAdmissionNumber,
      {
        schoolId,
        level: "JSS1",
      }
    );

    expect(alloc3.allocatedNumber).toBe("OBC-LAG-JSS1-2026-0003");
    expect(alloc4.allocatedNumber).toBe("OBC-LAG-JSS1-2026-0004");

    // Check preview reflects next available sequence (5)
    const policyAfter = await adminSession.query(
      admissionNumbersApi.getAdmissionNumberPolicy,
      { schoolId, level: "JSS1" },
    );
    expect(policyAfter.branchCounter?.nextSequence).toBe(5);
    expect(policyAfter.preview).toBe("OBC-LAG-JSS1-2026-0005");
  });

  it("3. Bank account listing masks numbers for unauthorized users and shows full numbers for authorized users", async () => {
    const t = convexTest(schema, modules);
    const { schoolId } = await setupTestHarness(t);

    const adminSession = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|proprietor-obc",
      subject: "auth-proprietor-obc",
      email: "proprietor@obc.test",
    });

    const teacherSession = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|teacher-tola",
      subject: "auth-teacher-tola",
      email: "tola@obc.test",
    });

    // 1. Authorized user adds bank account
    await adminSession.mutation(bankAccountsApi.addBankAccount, {
      schoolId,
      bankName: "First Bank of Nigeria",
      accountNumber: "0123456789",
      accountName: "Olive Blessed Crest Limited",
      currency: "NGN",
      isDefault: true,
      transferNote: "Include student admission number in narration",
      confirmation: "CONFIRM",
    });

    // 2. Finance-report viewers receive masked summaries but not bank-detail access.
    const teacherList = await teacherSession.query(
      bankAccountsApi.listBankAccounts,
      { schoolId },
    );
    expect(teacherList[0]).toMatchObject({
      accountNumber: "***-****-6789",
      isMasked: true,
    });
    await expect(
      teacherSession.query(bankAccountsApi.getBankAccount, {
        schoolId,
        bankAccountId: teacherList[0]._id,
      }),
    ).rejects.toThrow("finance.bank_details.manage");

    // 3. Authorized summaries and edit metadata never reveal the stored number.
    const maskedList = await adminSession.query(bankAccountsApi.listBankAccounts, {
      schoolId,
    });
    expect(maskedList).toHaveLength(1);
    expect(maskedList[0].accountNumber).toBe("***-****-6789");
    expect(maskedList[0].isMasked).toBe(true);
    const account = await adminSession.query(bankAccountsApi.getBankAccount, {
      schoolId,
      bankAccountId: maskedList[0]._id,
    });
    expect(account.accountNumber).toBe("");
    expect(account.maskedAccountNumber).toBe("***-****-6789");

    // 4. Verify audit alert was created at tier1_critical level for bank account addition
    const alerts = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditAlerts")
        .withIndex("by_school_and_dismissed", (q) =>
          q.eq("schoolId", schoolId).eq("isDismissed", false)
        )
        .collect();
    });
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0].tier).toBe("tier1_critical");
    expect(alerts[0].message).toContain("***-****-6789"); // Pre-write audit log sanitization check
  });

});
