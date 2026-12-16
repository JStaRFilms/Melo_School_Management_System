import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { handlePaymentWebhookRequest } from "../../billingWebhooks";
import { postLedgerEntry } from "../../billingLedger";

declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]),
  ).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(root.length)}`,
    module,
  ]),
);

const splitApi = api.functions.academic.splitBilling;
const billingApi = api.functions.billing;

async function signPaystackBody(body: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(body)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function seedSplitFixture() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const day = 86_400_000;

  const ids = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", {
      name: "Melo Split Academy",
      slug: "melo-split-academy",
      status: "active",
      features: ALL_SCHOOL_MODULE_FEATURES,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("platformAdmins", {
      authId: "platform-op",
      authTokenIdentifier: "test|platform-op",
      name: "Platform Operator",
      email: "platform@melo.test",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const adminPersonId = await ctx.db.insert("persons", {
      name: "School Bursar",
      email: "bursar@split.test",
      authTokenIdentifier: "test|bursar",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const adminUserId = await ctx.db.insert("users", {
      schoolId,
      personId: adminPersonId,
      authId: "bursar",
      authTokenIdentifier: "test|bursar",
      name: "School Bursar",
      email: "bursar@split.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });
    const adminMembershipId = await ctx.db.insert("branchMemberships", {
      schoolId,
      personId: adminPersonId,
      legacyUserId: adminUserId,
      isDefaultBranch: true,
      status: "active",
      joinedAt: now,
      updatedAt: now,
    });
    for (const cap of [
      "finance.reports.view",
      "finance.invoices.issue",
      "finance.payments.record_manual",
      "finance.waivers.approve",
      "finance.settlements.view",
      "finance.bank_details.manage",
      "enrollment.intakes.manage",
    ]) {
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: adminMembershipId,
        capability: cap,
        grantedAt: now,
      });
    }

    const sessionId = await ctx.db.insert("academicSessions", {
      schoolId,
      name: "2026/2027",
      startDate: now - 10 * day,
      endDate: now + 90 * day,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const termId = await ctx.db.insert("academicTerms", {
      schoolId,
      sessionId,
      name: "First Term",
      startDate: now - 10 * day,
      endDate: now + 60 * day,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const classId = await ctx.db.insert("classes", {
      schoolId,
      name: "JSS 1",
      gradeName: "JSS 1",
      level: "Junior Secondary",
      createdAt: now,
      updatedAt: now,
    });

    const makeStudent = async (name: string, email: string, admNo: string) => {
      const userId = await ctx.db.insert("users", {
        schoolId,
        authId: admNo,
        name,
        email,
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      return await ctx.db.insert("students", {
        schoolId,
        classId,
        userId,
        admissionNumber: admNo,
        enrollmentStatus: "active",
        createdAt: now,
        updatedAt: now,
      });
    };

    const studentA = await makeStudent("Ada Okafor", "ada@split.test", "ADM-001");
    const studentB = await makeStudent("Chidi Bello", "chidi@split.test", "ADM-002");

    // Parent user linked to studentA via family
    const parentPersonId = await ctx.db.insert("persons", {
      name: "Mrs Okafor",
      email: "parent@split.test",
      authTokenIdentifier: "test|parent",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const parentUserId = await ctx.db.insert("users", {
      schoolId,
      personId: parentPersonId,
      authId: "parent",
      authTokenIdentifier: "test|parent",
      name: "Mrs Okafor",
      email: "parent@split.test",
      role: "parent",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("branchMemberships", {
      schoolId,
      personId: parentPersonId,
      legacyUserId: parentUserId,
      isDefaultBranch: true,
      status: "active",
      joinedAt: now,
      updatedAt: now,
    });
    const familyId = await ctx.db.insert("families", {
      schoolId,
      name: "Okafor Family",
      createdAt: now,
      updatedAt: now,
      createdBy: adminUserId,
      updatedBy: adminUserId,
    });
    await ctx.db.insert("familyMembers", {
      schoolId,
      familyId,
      parentUserId,
      relationship: "mother",
      isPrimaryContact: true,
      createdAt: now,
      updatedAt: now,
      createdBy: adminUserId,
      updatedBy: adminUserId,
    });
    await ctx.db.patch(studentA, { familyId });

    const bankAccountId = await ctx.db.insert("schoolBankAccounts", {
      schoolId,
      bankName: "Guaranty Trust Bank",
      bankCode: "058",
      accountName: "Melo Split Academy",
      accountNumber: "0123456789",
      currency: "NGN",
      isDefault: true,
      status: "active",
      paystackTestSubaccountCode: "ACCT_test_school_01",
      verifiedAccountName: "MELO SPLIT ACADEMY",
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const settingsId = await ctx.db.insert("schoolBillingSettings", {
      schoolId,
      invoicePrefix: "MSA",
      defaultCurrency: "NGN",
      defaultDueDays: 14,
      preferredProvider: "paystack",
      paymentProviderMode: "test",
      allowManualPayments: true,
      allowOnlinePayments: true,
      createdAt: now,
      updatedAt: now,
      updatedBy: adminUserId,
    });

    const feePlanId = await ctx.db.insert("feePlans", {
      schoolId,
      name: "Term 1 Tuition",
      currency: "NGN",
      billingMode: "class_default",
      targetClassIds: [classId],
      lineItems: [
        { id: "tuition-1", label: "Tuition", amount: 20_000, category: "tuition", order: 0 },
      ],
      installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 30, firstDueDays: 14 },
      isActive: true,
      createdAt: now,
      updatedAt: now,
      createdBy: adminUserId,
      updatedBy: adminUserId,
    });

    const invoiceA = await ctx.db.insert("studentInvoices", {
      schoolId,
      feePlanId,
      studentId: studentA,
      classId,
      sessionId,
      termId,
      invoiceNumber: "MSA-001",
      feePlanNameSnapshot: "Term 1 Tuition",
      currency: "NGN",
      lineItems: [
        { id: "tuition-1", label: "Tuition", amount: 20_000, category: "tuition", order: 0 },
      ],
      installmentSchedule: [],
      subtotal: 20_000,
      waiverAmount: 0,
      discountAmount: 0,
      totalAmount: 20_000,
      amountPaid: 0,
      balanceDue: 20_000,
      status: "issued",
      dueDate: now + 14 * day,
      issuedAt: now,
      issuedBy: adminUserId,
      createdAt: now,
      updatedAt: now,
    });

    return {
      schoolId,
      sessionId,
      termId,
      classId,
      studentA,
      studentB,
      bankAccountId,
      settingsId,
      invoiceA,
      adminUserId,
      feePlanId,
    };
  });

  const platform = t.withIdentity({
    subject: "platform-op",
    issuer: "test",
    tokenIdentifier: "test|platform-op",
    email: "platform@melo.test",
  });
  const admin = t.withIdentity({
    subject: "bursar",
    issuer: "test",
    tokenIdentifier: "test|bursar",
    email: "bursar@split.test",
  });
  const parent = t.withIdentity({
    subject: "parent",
    issuer: "test",
    tokenIdentifier: "test|parent",
    email: "parent@split.test",
  });

  return { t, ids, platform, admin, parent };
}

async function openQuotedCheckout(
  parent: Awaited<ReturnType<typeof seedSplitFixture>>["parent"],
  invoiceId: Id<"studentInvoices">,
  requestedAmount?: number,
) {
  const preview = await parent.query(splitApi.getInvoiceSplitPreview, { invoiceId, requestedAmount });
  if (!preview?.quote) throw new Error("Missing fixture checkout quote");
  return parent.action(billingApi.initializePortalOnlinePayment, { invoiceId, requestedAmount, quote: preview.quote });
}

describe("Mode B split billing, webhooks, receivables & edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env.MELO_PAYSTACK_TEST_SECRET_KEY;
    delete process.env.MELO_PAYSTACK_LIVE_SECRET_KEY;
    delete process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY;
  });

  it.each([
    { contractRateKobo: undefined, expectedRateKobo: 200_000 },
    { contractRateKobo: 100_000, expectedRateKobo: 100_000 },
  ])("quotes $expectedRateKobo kobo per student with a configured rate of $contractRateKobo", async ({
    contractRateKobo,
    expectedRateKobo,
  }) => {
    const { ids, platform, parent, admin } = await seedSplitFixture();
    const { schoolId, invoiceA } = ids;
    if (contractRateKobo !== undefined) {
      await platform.mutation(splitApi.updateSchoolCommercialRouting, {
        schoolId,
        routingMode: "mode_b_split",
        billingCadence: "termly",
        saasFeePerStudentKobo: contractRateKobo,
        convenienceFeeBps: 100,
        convenienceFeeCapKobo: 50_000,
        allowPartialPayments: true,
        confirmation: "CONFIRM",
      });
    }

    expect(await admin.query(splitApi.getSchoolCommercialRouting, { schoolId })).toMatchObject({
      routingMode: "mode_b_split",
      billingCadence: "termly",
      isExplicitConfig: contractRateKobo !== undefined,
      saasFeePerStudentKobo: expectedRateKobo,
    });
    expect(await parent.query(splitApi.getInvoiceSplitPreview, { invoiceId: invoiceA })).toMatchObject({
      error: null,
      breakdown: { meloSaasFeeKobo: expectedRateKobo, meloConvenienceFeeKobo: 0 },
    });
  });

  it("reports live Mode B payments ready without verified school merchant keys", async () => {
    const { t, ids, platform, admin } = await seedSplitFixture();
    const { schoolId, settingsId, bankAccountId, adminUserId: userId } = ids;
    process.env.MELO_PAYSTACK_LIVE_SECRET_KEY = "sk_live_melo_fixture";
    process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY = "billing-encryption-fixture";
    await t.run(async ctx => {
      await ctx.db.patch(settingsId, { paymentProviderMode: "live" });
      await ctx.db.patch(bankAccountId, { paystackLiveSubaccountCode: "ACCT_live_school_01" });
    });
    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 150_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    const readGateway = async () => (await admin.query(billingApi.getBillingDashboard, { schoolId })).paymentGateway;
    expect(await readGateway()).toMatchObject({
      activeMode: "live",
      readyForPayments: true,
      modes: { live: { status: "not_configured", readyForPayments: false } },
    });

    const providers = internal.functions.billingProviders;
    await t.mutation(providers.saveSchoolPaystackGatewayConfigInternal, {
      schoolId, userId, mode: "live", publicKey: null, secretKey: "sk_live_school_fixture",
    });
    expect(await readGateway()).toMatchObject({
      readyForPayments: true,
      modes: { live: { status: "rotation_pending", readyForPayments: false } },
    });

    await t.mutation(providers.markSchoolPaystackGatewayConfigReadyInternal, {
      schoolId, userId, mode: "live", successMessage: "Verified fixture",
    });
    delete process.env.MELO_PAYSTACK_LIVE_SECRET_KEY;
    expect(await readGateway()).toMatchObject({
      readyForPayments: false,
      modes: { live: { status: "ready", readyForPayments: true } },
    });
  });

  it.each([
    { missing: "online payments enabled", allowOnlinePayments: false, liveSubaccount: "ACCT_live_school_01", liveKey: "sk_live_melo_fixture" },
    { missing: "a live subaccount", allowOnlinePayments: true, liveSubaccount: undefined, liveKey: "sk_live_melo_fixture" },
    { missing: "the live master key", allowOnlinePayments: true, liveSubaccount: "ACCT_live_school_01", liveKey: "" },
  ])("reports live Mode B payments not ready without $missing", async ({ allowOnlinePayments, liveSubaccount, liveKey }) => {
    const { t, ids, admin } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_fixture";
    process.env.MELO_PAYSTACK_LIVE_SECRET_KEY = liveKey;
    await t.run(async ctx => {
      await ctx.db.patch(ids.settingsId, { paymentProviderMode: "live", allowOnlinePayments });
      await ctx.db.patch(ids.bankAccountId, { paystackLiveSubaccountCode: liveSubaccount });
    });

    const { paymentGateway } = await admin.query(billingApi.getBillingDashboard, { schoolId: ids.schoolId });
    expect(paymentGateway).toMatchObject({ activeMode: "live", readyForPayments: false });
  });

  it("uses only school merchant readiness for legacy Mode A", async () => {
    const { t, ids, admin } = await seedSplitFixture();
    const { schoolId, adminUserId: userId } = ids;
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_fixture";
    process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY = "billing-encryption-fixture";
    const providers = internal.functions.billingProviders;
    await t.mutation(providers.saveSchoolPaystackGatewayConfigInternal, {
      schoolId, userId, mode: "test", publicKey: null, secretKey: "sk_test_school_fixture",
    });

    const readGateway = async () => (await admin.query(billingApi.getBillingDashboard, { schoolId })).paymentGateway;
    expect(await readGateway()).toMatchObject({
      readyForPayments: false,
      modes: { test: { status: "rotation_pending", readyForPayments: false } },
    });

    delete process.env.MELO_PAYSTACK_TEST_SECRET_KEY;
    await t.mutation(providers.markSchoolPaystackGatewayConfigReadyInternal, {
      schoolId, userId, mode: "test", successMessage: "Verified fixture",
    });
    expect(await readGateway()).toMatchObject({
      readyForPayments: true,
      modes: { test: { status: "ready", readyForPayments: true } },
    });
  });

  it("pages active schools and keeps Live collections separate from Test", async () => {
    const { t, ids, platform, admin } = await seedSplitFixture();
    const { schoolId, termId } = ids;
    await t.run(async ctx => {
      const now = Date.now();
      const timestamps = { createdAt: now, updatedAt: now };
      const settings = await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
      if (!settings) throw new Error("Missing fixture settings");
      await ctx.db.patch(settings._id, { paymentProviderMode: "live" });
      const aggregate = {
        cadence: "termly", saasFeePerStudentKobo: 100_000, autoCollectedSplitsKobo: 20_000,
        directPaymentsPaidKobo: 30_000, overcollectedCreditKobo: 10_000, settledStudentCount: 0,
        partiallySettledStudentCount: 0, convenienceMarginKobo: 2_500, paystackFeeVarianceKobo: 900, updatedAt: now,
      } as const;
      await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        ...aggregate, schoolId, billingPeriodKey: `term:${termId}`, providerMode: "live",
      });
      await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        ...aggregate, schoolId, billingPeriodKey: `term:${termId}`, providerMode: "test", directPaymentsPaidKobo: 999_000,
      });
      const testSchoolId = await ctx.db.insert("schools", { name: "Test school", slug: "test-school", status: "active", ...timestamps });
      const testSessionId = await ctx.db.insert("academicSessions", {
        schoolId: testSchoolId, name: "Test session", startDate: now - 1_000, endDate: now + 86_400_000, isActive: true, ...timestamps,
      });
      const testTermId = await ctx.db.insert("academicTerms", {
        schoolId: testSchoolId, sessionId: testSessionId, name: "Test term", startDate: now - 1_000, endDate: now + 86_400_000, isActive: true, ...timestamps,
      });
      await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        ...aggregate, schoolId: testSchoolId, billingPeriodKey: `term:${testTermId}`, providerMode: "test",
        directPaymentsPaidKobo: 70_000, convenienceMarginKobo: 4_000,
      });
      for (let i = 0; i < 4; i++) {
        await ctx.db.insert("schools", { name: `School ${i}`, slug: `school-${i}`, status: "active", ...timestamps });
      }
      await ctx.db.insert("schools", { name: "Suspended", slug: "suspended", status: "suspended", ...timestamps });
    });

    const query = splitApi.getPlatformRevenueOverviewPage;
    const paginationOpts = { cursor: null, numItems: 50 };
    await expect(admin.query(query, { paginationOpts })).rejects.toThrow(/Platform authority required/);
    const first = await platform.query(query, { paginationOpts });
    expect(first.isDone).toBe(false);
    expect(first.page).toMatchObject([
      { mode: "live", schoolCount: 0, collectedKobo: 0, convenienceMarginKobo: 0 },
      { mode: "test", schoolCount: 5, activeBillableStudents: 0, expectedSaasKobo: 0, collectedKobo: 90_000, netBalanceOwedKobo: 0, convenienceMarginKobo: 4_000, incompleteSchoolCount: 0 },
    ]);
    const last = await platform.query(query, { paginationOpts: { ...paginationOpts, cursor: first.continueCursor } });
    expect(last.isDone).toBe(true);
    expect(last.page).toMatchObject([
      { mode: "live", schoolCount: 1, activeBillableStudents: 2, expectedSaasKobo: 200_000, collectedKobo: 50_000, netBalanceOwedKobo: 140_000, convenienceMarginKobo: 2_500, incompleteSchoolCount: 0 },
      { mode: "test", schoolCount: 0, collectedKobo: 0, convenienceMarginKobo: 0 },
    ]);
  });

  it("reports a zero effective rate without losing billable or excluded student counts", async () => {
    const { t, ids, platform } = await seedSplitFixture();
    const { schoolId, termId, studentB } = ids;
    await t.run(async ctx => {
      await ctx.db.patch(studentB, { enrollmentStatus: "withdrawn" });
      await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        schoolId, billingPeriodKey: `term:${termId}`, providerMode: "test", cadence: "termly", saasFeePerStudentKobo: 0,
        autoCollectedSplitsKobo: 0, directPaymentsPaidKobo: 1_000, overcollectedCreditKobo: 0,
        settledStudentCount: 0, partiallySettledStudentCount: 0, convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0, updatedAt: Date.now(),
      });
    });
    expect(await platform.query(splitApi.getSchoolReceivablesStatement, { schoolId })).toMatchObject({
      routing: { saasFeePerStudentKobo: 0 }, activeBillableStudents: 1, excludedStudents: 1,
      balanceComplete: true, expectedSaasKobo: 0,
    });
    const { page } = await platform.query(splitApi.getPlatformRevenueOverviewPage, { paginationOpts: { cursor: null, numItems: 5 } });
    expect(page.find(row => row.mode === "test")).toMatchObject({ activeBillableStudents: 1, expectedSaasKobo: 0, incompleteSchoolCount: 0 });
  });

  it.each([50, 100])("repairs an old active snapshot with %i legacy records without publishing a partial balance", async (legacyCount) => {
    const { t, ids, platform, admin } = await seedSplitFixture();
    const { schoolId, classId, termId, studentA, studentB } = ids;
    const now = Date.now();
    const aggregateId = await t.run(async (ctx) => {
      await ctx.db.patch(studentA, { enrollmentStatus: undefined });
      await ctx.db.patch(studentB, { enrollmentStatus: "withdrawn" });
      for (let index = 0; index < legacyCount; index += 1) {
        const userId = await ctx.db.insert("users", {
          schoolId, authId: `legacy-${index}`, name: `Legacy student ${index}`,
          email: `legacy-${index}@example.test`, role: "student", createdAt: now, updatedAt: now,
        });
        await ctx.db.insert("students", {
          schoolId, classId, userId, admissionNumber: `LEGACY-${index}`,
          isArchived: index === 0, createdAt: now, updatedAt: now,
        });
      }
      return await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        schoolId, billingPeriodKey: `term:${termId}`, providerMode: "test", cadence: "termly",
        saasFeePerStudentKobo: 100_000, billableStudentCount: 0, excludedStudentCount: legacyCount + 2,
        autoCollectedSplitsKobo: 0, overcollectedCreditKobo: 0, settledStudentCount: 0,
        partiallySettledStudentCount: 0, convenienceMarginKobo: 0, paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0, updatedAt: now,
      });
    });
    const manuallyEnrolledId = await admin.mutation(api.functions.academic.studentEnrollment.createStudent, {
      classId, admissionNumber: "NEW-001", firstName: "New", lastName: "Student", gender: "Female",
    });
    expect(await t.run((ctx) => ctx.db.get(manuallyEnrolledId))).toMatchObject({ enrollmentStatus: "active" });

    const activeBillableStudents = legacyCount + 1;
    const expectedSaasKobo = activeBillableStudents * 200_000;
    const balance = { activeBillableStudents, expectedSaasKobo, netBalanceOwedKobo: expectedSaasKobo };
    expect(await admin.query(splitApi.getSchoolReceivablesStatement, { schoolId })).toMatchObject({
      ...balance, excludedStudents: 2, balanceComplete: true,
    });
    expect((await platform.query(splitApi.getPlatformReceivablesSummary, {})).rows).toMatchObject([
      legacyCount === 50
        ? { schoolId, ...balance, rosterCountComplete: true }
        : { schoolId, activeBillableStudents: null, netBalanceOwedKobo: null, rosterCountComplete: false },
    ]);
    expect(await t.run((ctx) => ctx.db.get(aggregateId))).toMatchObject({ billableStudentCount: 0 });

    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId, amountKobo: 100_000, reference: "LEGACY-SNAPSHOT-PAYMENT", providerMode: "test", confirmation: "CONFIRM",
    });
    expect(await t.run((ctx) => ctx.db.get(aggregateId))).toMatchObject({
      billableStudentCount: activeBillableStudents, excludedStudentCount: 2, directPaymentsPaidKobo: 100_000,
    });
    expect((await platform.query(splitApi.getPlatformReceivablesSummary, {})).rows).toMatchObject([
      { schoolId, ...balance, netBalanceOwedKobo: expectedSaasKobo - 100_000, rosterCountComplete: true },
    ]);
  });

  it("counts active students created by a demo seed batch on both balance surfaces", async () => {
    const { t, platform } = await seedSplitFixture();
    const { runId, schoolId } = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "Seeded School", slug: "seeded-school", status: "active", createdAt: now, updatedAt: now,
      });
      const logoStorageId = await ctx.storage.store(new Blob(["demo logo"]));
      const runId = await ctx.db.insert("demoSeedRuns", {
        schoolId, seedProfile: "demo", status: "running", phase: "foundation", studentCursor: 0,
        assessmentCursor: 0, billingCursor: 0, authIssuer: "https://demo.example.test",
        adminAuthId: "seed-admin", teacherAuthId: "seed-teacher", portalAuthId: "seed-parent",
        logoStorageId, portraitStorageIds: [], createdAt: now, updatedAt: now,
      });
      return { runId, schoolId };
    });
    const seed = internal.functions.academic.seed;
    await t.mutation(seed.populateDemoFoundationInternal, { runId });
    await t.mutation(seed.populateDemoStudentsBatchInternal, { runId });
    const students = await t.run((ctx) => ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(13));
    expect(students.map((student) => student.enrollmentStatus)).toEqual(Array(12).fill("active"));
    expect(await platform.query(splitApi.getSchoolReceivablesStatement, { schoolId })).toMatchObject({
      activeBillableStudents: 12, excludedStudents: 0, balanceComplete: true,
    });
    const summary = await platform.query(splitApi.getPlatformReceivablesSummary, {});
    expect(summary.rows.find((row) => row.schoolId === schoolId)).toMatchObject({
      activeBillableStudents: 12, rosterCountComplete: true,
    });
  });

  it("requires a fresh quote when a partial payment credits less at the same gross", async () => {
    const { t, ids, parent, platform } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_quote_fixture";
    const routing = {
      schoolId: ids.schoolId, routingMode: "mode_b_split" as const, billingCadence: "termly" as const,
      convenienceFeeBps: 100, convenienceFeeCapKobo: 50_000, allowPartialPayments: true, confirmation: "CONFIRM",
    };
    await platform.mutation(splitApi.updateSchoolCommercialRouting, { ...routing, saasFeePerStudentKobo: 200_000 });
    const options = { invoiceId: ids.invoiceA, requestedAmount: 10_000 };
    const first = await parent.query(splitApi.getInvoiceSplitPreview, options);
    if (!first?.quote) throw new Error("Missing initial quote");
    await platform.mutation(splitApi.updateSchoolCommercialRouting, { ...routing, saasFeePerStudentKobo: 250_000 });
    const changed = await parent.query(splitApi.getInvoiceSplitPreview, options);
    if (!changed?.quote) throw new Error("Missing updated quote");
    expect(changed.breakdown.grossAmountKobo).toBe(first.breakdown.grossAmountKobo);
    expect(changed.breakdown.schoolAmountKobo).toBeLessThan(first.breakdown.schoolAmountKobo);
    expect(changed.breakdown.portalServiceFeeKobo).toBeGreaterThan(first.breakdown.portalServiceFeeKobo);
    expect(changed.breakdown.invoiceBalanceAfterKobo).toBeGreaterThan(first.breakdown.invoiceBalanceAfterKobo);

    const otherInvoiceId = await t.run(async ctx => {
      const invoice = await ctx.db.get("studentInvoices", ids.invoiceA);
      if (!invoice) throw new Error("Missing fixture invoice");
      const { _id, _creationTime, ...fields } = invoice;
      return ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "MSA-other" });
    });
    const fetchGateway = vi.fn(async () => Response.json({
      status: true, data: { authorization_url: "https://checkout.paystack.com/confirmed-quote" },
    }));
    vi.stubGlobal("fetch", fetchGateway);
    await expect(parent.action(billingApi.initializePortalOnlinePayment, { invoiceId: ids.invoiceA }))
      .rejects.toThrow(/QUOTE_CHANGED/);
    await expect(parent.action(billingApi.initializePortalOnlinePayment, options))
      .rejects.toThrow(/QUOTE_CHANGED/);
    await expect(parent.action(billingApi.initializePortalOnlinePayment, { ...options, quote: first.quote }))
      .rejects.toThrow(/QUOTE_CHANGED/);
    await expect(parent.action(billingApi.initializePortalOnlinePayment, { ...options, invoiceId: otherInvoiceId, quote: changed.quote }))
      .rejects.toThrow(/QUOTE_CHANGED/);
    expect(fetchGateway).not.toHaveBeenCalled();
    await parent.action(billingApi.initializePortalOnlinePayment, { ...options, quote: changed.quote });
    expect(fetchGateway).toHaveBeenCalledTimes(1);
    const attempt = await t.run(ctx => ctx.db.query("billingPaymentAttempts").unique());
    expect(attempt).toMatchObject({ schoolAmountKobo: changed.breakdown.schoolAmountKobo });
  });

  it.each([["webhook", "termly"], ["return", "annually"]] as const)("keeps receipt split fields immutable when %s posts first (%s)", async (first, cadence) => {
    const { t, ids, parent, platform } = await seedSplitFixture();
    const routing = { schoolId: ids.schoolId, routingMode: "mode_b_split" as const, saasFeePerStudentKobo: 200_000,
      convenienceFeeBps: 100, convenienceFeeCapKobo: 50_000, allowPartialPayments: true, confirmation: "CONFIRM" };
    await platform.mutation(splitApi.updateSchoolCommercialRouting, { ...routing, billingCadence: cadence });
    const secret = "sk_test_receipt_fixture";
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = secret;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      status: true, data: { authorization_url: "https://checkout.paystack.com/immutable-receipt" },
    })));
    const { reference } = await openQuotedCheckout(parent, ids.invoiceA);
    const attempt = await t.run(ctx => ctx.db.query("billingPaymentAttempts").unique());
    if (!attempt?.grossAmountKobo) throw new Error("Missing fixture checkout attempt");
    expect(attempt).toMatchObject({ checkoutOrigin: "family_portal",
      checkoutPeriod: { termId: ids.termId, sessionId: ids.sessionId, cadence },
      billingPeriodKey: cadence === "termly" ? `term:${ids.termId}` : `session:${ids.sessionId}` });
    const paymentReturn = () => parent.query(api.functions.portal.getOwnPaymentReturn, { reference, accountId: "parent" });
    expect(await paymentReturn()).toMatchObject({ state: "pending", receipt: null, balanceMinor: null });
    const data = { id: 501, reference, domain: "test", currency: "NGN", status: "success", amount: attempt.grossAmountKobo };
    const sendWebhook = async (fees?: number) => {
      const body = JSON.stringify({ event: "charge.success", data: { ...data, fees } });
      const signature = await signPaystackBody(body, secret);
      expect((await t.fetch("/webhooks/payment", { method: "POST", body, headers: { "x-paystack-signature": signature } })).status).toBe(200);
    };
    const verifyReturn = async (fees?: number) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: true, data: { ...data, fees } })));
      const result = await parent.action(billingApi.verifyPortalOnlinePaymentByReference, { reference });
      expect(result.paymentRecorded).toBe(true);
    };
    await (first === "webhook" ? sendWebhook() : verifyReturn());
    const receipts = () => t.run(ctx => ctx.db.query("billingPayments").collect());
    const posted = await receipts();
    expect(posted).toEqual([expect.objectContaining({ routingMode: "mode_b_split", grossAmountKobo: data.amount })]);
    expect(posted[0]).not.toHaveProperty("paystackFeeKobo");
    const paid = await paymentReturn();
    expect(paid).toMatchObject({ state: "paid_in_full", balanceMinor: 0,
      receipt: { paymentId: posted[0]._id, reference, appliedMinor: 2_000_000 } });
    const ledgerPayment = await t.run(ctx => ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q =>
      q.eq("paymentId", posted[0]._id).eq("kind", "payment")).unique());
    expect(ledgerPayment?.closingInvoiceVersion).toBe(1);
    const laterFee = 40_123;
    await (first === "webhook" ? verifyReturn(laterFee) : sendWebhook(laterFee));
    expect(await receipts()).toEqual(posted);
    const newerTerm = await t.run(async ctx => {
      await ctx.db.patch("academicTerms", ids.termId, { isActive: false });
      return ctx.db.insert("academicTerms", { schoolId: ids.schoolId, sessionId: ids.sessionId, name: "Next term",
        startDate: 1, endDate: 100, isActive: true, createdAt: 1, updatedAt: 1 });
    });
    await t.run(async ctx => {
      const storedRouting = await ctx.db.query("schoolCommercialRouting").withIndex("by_school", q => q.eq("schoolId", ids.schoolId)).unique();
      if (!storedRouting) throw new Error("Missing fixture routing");
      await ctx.db.patch("schoolCommercialRouting", storedRouting._id, { billingCadence: cadence === "termly" ? "annually" : "termly" });
    });
    expect(await paymentReturn()).toEqual(paid);
    await t.run(ctx => ctx.db.patch("billingPaymentAttempts", attempt._id, { billingPeriodKey: `term:${newerTerm}` }));
    expect(await paymentReturn()).toMatchObject({ state: "not_confirmed", receipt: null, balanceMinor: null });
    await t.run(ctx => ctx.db.patch("billingPaymentAttempts", attempt._id, { billingPeriodKey: attempt.billingPeriodKey }));
    expect(await paymentReturn()).toEqual(paid);
    expect(await t.run(ctx => ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q =>
      q.eq("paymentId", posted[0]._id).eq("kind", "payment")).take(2))).toEqual([ledgerPayment]);
    const events = await t.run(ctx => ctx.db.query("paymentGatewayEvents").collect());
    expect(events).toHaveLength(2);
    expect(events.map(event => JSON.parse(event.rawBody))).toContainEqual(expect.objectContaining({
      data: expect.objectContaining({ fees: laterFee }),
    }));
    if (!ledgerPayment) throw new Error("Missing posted payment");
    if (first === "webhook") {
      for (const amountMinor of [500, -500]) {
        await t.run(async ctx => {
          const invoice = await ctx.db.get("studentInvoices", ids.invoiceA);
          if (!invoice) throw new Error("Missing bill");
          await postLedgerEntry(ctx, { schoolId: ids.schoolId, kind: "adjustment", invoice, lineItems: invoice.lineItems, amountMinor,
            actor: { role: "test" }, reason: "Synthetic adjustment", request: String(amountMinor), idempotencyKey: `adjust:${amountMinor}` });
        });
      }
      expect(await paymentReturn()).toMatchObject({ state: "applied", balanceMinor: 0, receipt: paid?.receipt });
    }
    const correction = { schoolId: ids.schoolId, reversesEntryId: ledgerPayment._id, actor: { role: "test" }, reason: "Synthetic correction" };
    await t.run(ctx => postLedgerEntry(ctx, { ...correction, kind: "payment_refund", cumulativeRefundMinor: 125,
      request: "partial refund", idempotencyKey: "partial refund" }));
    expect(await paymentReturn()).toMatchObject({ state: "refunded", balanceMinor: 125, receipt: paid?.receipt });
    await t.run(ctx => postLedgerEntry(ctx, { ...correction, kind: "reversal", request: "reverse", idempotencyKey: "reverse" }));
    expect(await paymentReturn()).toMatchObject({ state: "reversed", balanceMinor: 2_000_000, receipt: paid?.receipt });
    expect(await receipts()).toEqual(posted);
  });

  it("never repoints the winning provider code when a concurrent bank relink loses", async () => {
    const { t, ids, admin } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_relink_fixture";
    process.env.MELO_PAYSTACK_LIVE_SECRET_KEY = "sk_live_relink_fixture";
    await t.run(async ctx => {
      const settings = await ctx.db.query("schoolBillingSettings").unique();
      if (!settings) throw new Error("Missing fixture settings");
      await ctx.db.patch(settings._id, { paymentProviderMode: undefined });
      await ctx.db.patch(ids.bankAccountId, { paystackLiveSubaccountCode: "ACCT_old_live" });
    });
    const destinations = new Map([["ACCT_test_school_01", "058"]]);
    const loserStarted = Promise.withResolvers<void>();
    const releaseLoser = Promise.withResolvers<void>();
    const fetchGateway = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://api.paystack.co/bank/resolve?")) {
        return Response.json({ status: true, data: { account_name: "Fixture Account" } });
      }
      const body: { settlement_bank: string } = JSON.parse(String(init?.body));
      const bank = body.settlement_bank;
      if (bank === "011") {
        loserStarted.resolve();
        await releaseLoser.promise;
      }
      // A PUT mutates the old provider code even if the local mutation later rejects.
      const code = init?.method === "PUT" ? url.split("/").at(-1)! : `ACCT_new_${bank}`;
      destinations.set(code, bank);
      return Response.json({ status: true, data: { subaccount_code: code } });
    });
    vi.stubGlobal("fetch", fetchGateway);
    const args = { schoolId: ids.schoolId, bankAccountId: ids.bankAccountId, confirmation: "CONFIRM" };
    const losingLink = admin.action(splitApi.linkBankAccountPaystackSubaccount, { ...args, bankCode: "011" });
    const rejected = expect(losingLink).rejects.toThrow(/changed while linking/);
    await loserStarted.promise;
    try {
      const winner = await admin.action(splitApi.linkBankAccountPaystackSubaccount, { ...args, bankCode: "044" });
      expect(winner).toMatchObject({ testSubaccountCode: "ACCT_new_044", liveSubaccountCode: null });
    } finally {
      releaseLoser.resolve();
      await rejected;
    }
    const routing = await admin.query(splitApi.getSchoolCommercialRouting, { schoolId: ids.schoolId });
    expect(routing.testSubaccountCode).toBe("ACCT_new_044");
    expect(destinations.get("ACCT_new_044")).toBe("044");
    expect(destinations.get("ACCT_test_school_01")).toBe("058");
    expect(fetchGateway.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization")))
      .toEqual(Array(4).fill("Bearer sk_test_relink_fixture"));
    expect(fetchGateway.mock.calls.filter(([, init]) => init?.method === "PUT")).toEqual([]);
  });

  it("does not activate a payout link if the school changes Paystack mode during linking", async () => {
    const { t, ids, admin } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_relink_fixture";
    process.env.MELO_PAYSTACK_LIVE_SECRET_KEY = "sk_live_relink_fixture";
    const settings = await t.run(ctx => ctx.db.query("schoolBillingSettings").unique());
    if (!settings) throw new Error("Missing fixture settings");
    await t.run(ctx => ctx.db.patch(settings._id, { paymentProviderMode: "live" }));
    const bankBefore = await t.run(ctx => ctx.db.get(ids.bankAccountId));
    const fetchGateway = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.startsWith("https://api.paystack.co/bank/resolve?")) {
        return Response.json({ status: true, data: { account_name: "Fixture Account" } });
      }
      await t.run(ctx => ctx.db.patch(settings._id, { paymentProviderMode: "test" }));
      return Response.json({ status: true, data: { subaccount_code: "ACCT_unused_live" } });
    });
    vi.stubGlobal("fetch", fetchGateway);

    await expect(admin.action(splitApi.linkBankAccountPaystackSubaccount, {
      schoolId: ids.schoolId, bankAccountId: ids.bankAccountId, bankCode: "044", confirmation: "CONFIRM",
    })).rejects.toThrow(/Paystack mode changed/);
    expect(fetchGateway.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization")))
      .toEqual(["Bearer sk_live_relink_fixture", "Bearer sk_live_relink_fixture"]);
    expect(await t.run(ctx => ctx.db.get(ids.bankAccountId))).toEqual(bankBefore);
  });

  it("enforces Platform-only routing config, runs Mode B full checkout, credits only school cut, and reconciles webhook with master key", async () => {
    const { t, ids, platform, admin, parent } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_master_123";

    // Non-platform admin cannot change commercial routing
    await expect(
      admin.mutation(splitApi.updateSchoolCommercialRouting, {
        schoolId: ids.schoolId,
        routingMode: "mode_a_direct",
        billingCadence: "termly",
        saasFeePerStudentKobo: 200_000,
        convenienceFeeBps: 100,
        convenienceFeeCapKobo: 50_000,
        allowPartialPayments: true,
        confirmation: "CONFIRM",
      }),
    ).rejects.toThrow(/Platform authority/);

    // Platform configures ₦2,000 termly SaaS + 1% convenience capped at ₦500
    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 200_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    // Mock Paystack /transaction/initialize and capture payload
    let paystackInitBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        paystackInitBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: true,
            data: {
              authorization_url: "https://checkout.paystack.com/test-full",
              access_code: "ACCESS_FULL",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const link = await openQuotedCheckout(parent, ids.invoiceA);

    // Verify exact Paystack split arguments: ₦22,436.55 gross, ACCT_test_school_01, bearer=account, transaction_charge=₦2,436.55
    expect(paystackInitBody).toMatchObject({
      amount: 2_243_655,
      subaccount: "ACCT_test_school_01",
      bearer: "account",
      transaction_charge: 243_655,
    });

    // Simulate Paystack charge.success webhook signed with MELO_PAYSTACK_TEST_SECRET_KEY (including actual Paystack fee!)
    const webhookBody = JSON.stringify({
      event: "charge.success",
      data: {
        id: 9001,
        reference: link.reference,
        domain: "test",
        amount: 2_243_655,
        fees: 43_655,
        currency: "NGN",
        customer: { email: "parent@split.test", name: "Mrs Okafor" },
      },
    });
    const signature = await signPaystackBody(webhookBody, "sk_test_melo_master_123");

    const response = await t.run(async () => null).then(async () => {
      // Invoke webhook handler via action ctx shim wired to convexTest
      const actionCtx = {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any;
      return await handlePaymentWebhookRequest(
        actionCtx,
        new Request("https://melo.convex.site/webhooks/payment", {
          method: "POST",
          headers: { "x-paystack-signature": signature },
          body: webhookBody,
        }),
      );
    });
    expect(response.status).toBe(200);

    // Invoice must be credited EXACTLY ₦20,000 (never overpaid by ₦2,436.55!)
    const updatedInvoice = await t.run((ctx) => ctx.db.get(ids.invoiceA));
    expect(updatedInvoice?.amountPaid).toBe(20_000);
    expect(updatedInvoice?.balanceDue).toBe(0);
    expect(updatedInvoice?.status).toBe("paid");

    // Student SaaS ledger must be settled for studentA
    const ledgerRows = await t.run((ctx) =>
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect(),
    );
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0]).toMatchObject({
      studentId: ids.studentA,
      targetKobo: 200_000,
      collectedViaSplitKobo: 200_000,
      remainingKobo: 0,
      status: "settled",
    });

    // School has 2 active students (₦4,000 expected), 1 settled via split (₦2,000), 1 unpaid -> ₦2,000 owed to Melo!
    const statement = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(statement.activeBillableStudents).toBe(2);
    expect(statement.expectedSaasKobo).toBe(400_000);
    expect(statement.autoCollectedSplitsKobo).toBe(200_000);
    expect(statement.netBalanceOwedKobo).toBe(200_000);
    expect(statement.settledStudentCount).toBe(1);
    expect(statement.offlineOrUnpaidStudentCount).toBe(1);

    const refund = (eventId: string, amountMinor: number, providerMode: "test" | "live" = "test") =>
      t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
        schoolId: ids.schoolId,
        provider: "paystack",
        providerMode,
        eventId,
        eventType: "refund.processed",
        reference: link.reference,
        amountMinor,
        currency: "NGN",
        rawBody: "{}",
        payload: {},
        signatureValid: true,
      });
    const charge = await t.run((ctx) => ctx.db.query("ledgerEntries")
      .withIndex("by_school_and_provider_and_external_settlement_ref", (q) =>
        q.eq("schoolId", ids.schoolId).eq("provider", "paystack").eq("externalSettlementRef", link.reference),
      ).unique());
    if (!charge?.paymentId) throw new Error("Missing Paystack receipt");
    const { paymentId } = charge;
    const readBalance = () => t.run((ctx) => ctx.db.get(ids.invoiceA));
    const readReceipt = () => t.run((ctx) => ctx.db.get(paymentId));
    const receiptBefore = await readReceipt();
    expect((await refund("wrong-mode-refund", 500_000, "live")).event.verificationStatus).toBe("ignored");
    expect((await readBalance())?.balanceDue).toBe(0);

    await refund("school-refund-a", 1);
    await refund("school-refund-b", 4);
    await refund("school-refund-b", 4);
    expect(await readBalance()).toMatchObject({ amountPaid: 19_999.96, balanceDue: 0.04, status: "partially_paid" });
    await refund("school-refund-c", 448_726);
    expect(await readBalance()).toMatchObject({ amountPaid: 16_000, balanceDue: 4_000 });
    expect(await admin.query(api.functions.billingCredits.previewLedgerReversal, {
      schoolId: ids.schoolId, entryId: charge._id,
    })).toMatchObject({ alreadyReversed: false, invoiceBalanceChangeMinor: 1_600_000 });
    expect((await t.run((ctx) => ctx.db.get(ledgerRows[0]._id)))?.collectedViaSplitKobo).toBe(200_000);

    await refund("school-refund-rest", 1_794_924);
    await refund("school-refund-rest", 1_794_924);
    expect(await readBalance()).toMatchObject({ amountPaid: 0, balanceDue: 20_000, collectionFundingMinor: { family: 0 } });
    expect(await readReceipt()).toEqual(receiptBefore);
    const reversals = await t.run((ctx) => ctx.db.query("ledgerEntries")
      .withIndex("by_reverses_entry_id", (q) => q.eq("reversesEntryId", charge._id)).collect());
    expect(reversals.map((entry) => [entry.kind, entry.amountMinor])).toEqual([
      ["payment_refund", -1], ["payment_refund", -3], ["payment_refund", -399_996], ["reversal", -1_600_000],
    ]);
  }, 30_000);

  it("handles 50% proportional partial online payment + manual cash clearance and tracks remaining Melo balance", async () => {
    const { t, ids, platform, admin, parent } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_master_456";

    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 200_000, // ₦2,000/student
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    let initBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        initBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: true,
            data: {
              authorization_url: "https://checkout.paystack.com/test-partial",
              access_code: "ACCESS_PARTIAL",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    // Parent pays ₦10,000 (50% of ₦20,000)
    const link = await openQuotedCheckout(parent, ids.invoiceA, 10_000);

    // Paystack receives ₦10,253.81 gross, transaction_charge = ₦1,253.81 (₦1,000 Melo + ₦253.81 Paystack)
    expect(initBody).toMatchObject({
      amount: 1_025_381,
      subaccount: "ACCT_test_school_01",
      bearer: "account",
      transaction_charge: 125_381,
    });

    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:partial-1",
      eventType: "charge.success",
      reference: link.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: link.reference,
      amountMinor: 1_025_381,
      amountReceived: 10_253.81,
      currency: "NGN",
      actualPaystackFeeKobo: 25_381,
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });

    // Invoice credited by exact ₦9,000 school share; balance is ₦11,000
    const afterPartial = await t.run((ctx) => ctx.db.get(ids.invoiceA));
    expect(afterPartial?.amountPaid).toBe(9_000);
    expect(afterPartial?.balanceDue).toBe(11_000);
    expect(afterPartial?.status).toBe("partially_paid");

    // Parent now walks into bursar office and clears remaining ₦11,000 in cash
    await admin.mutation(billingApi.recordManualPayment, {
      invoiceId: ids.invoiceA,
      reference: "CASH-BAL-001",
      amountReceived: 11_000,
      paymentMethod: "cash",
    });

    const clearedInvoice = await t.run((ctx) => ctx.db.get(ids.invoiceA));
    expect(clearedInvoice?.status).toBe("paid");
    expect(clearedInvoice?.balanceDue).toBe(0);

    // School receivables show: Expected ₦4,000 (2 students), Auto-Collected ₦1,000 (from partial split), Net Owed ₦3,000!
    const statement = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(statement.expectedSaasKobo).toBe(400_000);
    expect(statement.autoCollectedSplitsKobo).toBe(100_000);
    expect(statement.netBalanceOwedKobo).toBe(300_000);
    expect(statement.partiallySettledStudentCount).toBe(1);

    // Platform clears school's ₦3,000 bank transfer -> live receivables stay isolated from test splits,
    // while clearing in test mode drops test owed balance to ₦0.
    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 300_000,
      reference: "NIP-BANK-CLEAR-01",
      providerMode: "test",
      notes: "Cleared offline balance",
      confirmation: "CONFIRM",
    });

    const afterClear = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(afterClear.directPaymentsPaidKobo).toBe(300_000);
    expect(afterClear.netBalanceOwedKobo).toBe(0);
  }, 30_000);

  it("credits school automatically on concurrent double-pay race condition and reopens student SaaS ledger on full refund", async () => {
    const { t, ids, platform, admin, parent } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_master_race";

    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 200_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: true,
            data: { authorization_url: "https://checkout.paystack.com/race", access_code: "RACE" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    // Parent opens two browser tabs before either finishes -> both snapshots include ₦2,000 Melo fee
    const tab1 = await openQuotedCheckout(parent, ids.invoiceA);
    const tab2 = await openQuotedCheckout(parent, ids.invoiceA);

    // Tab 1 settles
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:tab1",
      eventType: "charge.success",
      reference: tab1.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: tab1.reference,
      amountMinor: 2_243_655,
      amountReceived: 22_436.55,
      currency: "NGN",
      actualPaystackFeeKobo: 43_655,
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });

    // Tab 2 also settles -> duplicate ₦2,000 must be recorded in overcollectedKobo (credits school!)
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:tab2",
      eventType: "charge.success",
      reference: tab2.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: tab2.reference,
      amountMinor: 2_243_655,
      amountReceived: 22_436.55,
      currency: "NGN",
      actualPaystackFeeKobo: 43_655,
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });

    const ledgerAfterRace = await t.run((ctx) =>
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .unique(),
    );
    expect(ledgerAfterRace?.collectedViaSplitKobo).toBe(200_000);
    expect(ledgerAfterRace?.overcollectedKobo).toBe(200_000);

    // School's Net Balance Owed is automatically reduced by the ₦2,000 duplicate credit (400k - 200k - 200k = 0)!
    const statementAfterRace = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(statementAfterRace.overcollectedCreditKobo).toBe(200_000);
    expect(statementAfterRace.netBalanceOwedKobo).toBe(0);

    // Refunding Tab 2 (the duplicate) via two cumulative partial refunds reverses ONLY overcollectedKobo
    // and keeps studentA settled (S9).
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:refund.processed:tab2-part1",
      eventType: "refund.processed",
      reference: tab2.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: tab2.reference,
      amountMinor: 1_000_000,
      amountReceived: 10_000,
      currency: "NGN",
      financialOutcome: "refunded",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    const midRefundLedger = await t.run((ctx) =>
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .unique(),
    );
    expect(midRefundLedger?.overcollectedKobo).toBe(200_000);
    // The duplicate payment was never applied, so its refund cannot reopen the invoice.
    expect(await t.run((ctx) => ctx.db.get(ids.invoiceA))).toMatchObject({ amountPaid: 20_000, balanceDue: 0 });

    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:refund.processed:tab2-part2",
      eventType: "refund.processed",
      reference: tab2.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: tab2.reference,
      amountMinor: 1_243_655,
      amountReceived: 12_436.55,
      currency: "NGN",
      financialOutcome: "refunded",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });

    const ledgerAfterDupRefund = await t.run((ctx) =>
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .unique(),
    );
    expect(ledgerAfterDupRefund?.collectedViaSplitKobo).toBe(200_000);
    expect(ledgerAfterDupRefund?.overcollectedKobo).toBe(0);
    expect(ledgerAfterDupRefund?.status).toBe("settled");

    // Now full refund webhook arrives for Tab 1 -> appends refund leg, reverses invoice ledger, AND reopens student SaaS ledger!
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:refund.processed:tab1-refund",
      eventType: "refund.processed",
      reference: tab1.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: tab1.reference,
      amountMinor: 2_243_655,
      amountReceived: 22_436.55,
      currency: "NGN",
      financialOutcome: "refunded",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });

    const ledgerAfterRefund = await t.run((ctx) =>
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .unique(),
    );
    expect(ledgerAfterRefund?.collectedViaSplitKobo).toBe(0);
    expect(ledgerAfterRefund?.overcollectedKobo).toBe(0);
    expect(ledgerAfterRefund?.remainingKobo).toBe(200_000);
    expect(ledgerAfterRefund?.status).toBe("unpaid");

    const legs = await t.run((ctx) =>
      ctx.db
        .query("settlementLegs")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect(),
    );
    expect(legs).toHaveLength(3);
    expect(legs.find((l) => l.evidenceReference === "paystack:refund.processed:tab1-refund")).toMatchObject({
      kind: "refund",
      amountMinor: -2_243_655,
    });
  }, 30_000);

  it("supports Mode A school-owned webhook secret coexistence and direct School -> Melo Paystack balance checkout", async () => {
    const { t, ids, platform, admin } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_master_789";

    // Platform puts school on Mode A direct/manual
    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_a_direct",
      billingCadence: "termly",
      saasFeePerStudentKobo: 150_000, // ₦1,500/student -> 2 students = ₦3,000 owed
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    const beforePay = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(beforePay.expectedSaasKobo).toBe(300_000);
    expect(beforePay.autoCollectedSplitsKobo).toBe(0);
    expect(beforePay.netBalanceOwedKobo).toBe(300_000);

    // School clicks "Pay Melo Balance" -> zero-split Paystack checkout to Melo master key
    const fetchGateway = vi.fn(async (_url: string, _init?: RequestInit) => new Response(
      JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/melo-direct", access_code: "MELO_DIR" } }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchGateway);
    const returnOrigin = "https://admin.example.test";
    vi.stubEnv("MELO_ADMIN_PAYMENT_RETURN_ORIGIN", returnOrigin);
    const billingPeriodKey = beforePay.period.billingPeriodKey;
    if (!billingPeriodKey) throw new Error("Missing fixture period");
    const reviewedBalance = { amountKobo: 300_000, billingPeriodKey, providerMode: "test" as const };
    const args = { schoolId: ids.schoolId, reviewedBalance, returnOrigin };
    for (const change of [{ providerMode: "live" as const }, { billingPeriodKey: "term:older" }]) {
      await expect(admin.action(splitApi.initializeSchoolMeloBalancePayment, { ...args, reviewedBalance: { ...reviewedBalance, ...change } })).rejects.toThrow(/MELO_BALANCE_CHANGED/);
    }
    for (const origin of ["https://untrusted.example.test", `${returnOrigin}/elsewhere`, `${returnOrigin}/?reference=x`, `${returnOrigin}/#return`]) {
      await expect(admin.action(splitApi.initializeSchoolMeloBalancePayment, { ...args, returnOrigin: origin })).rejects.toThrow(/MELO_CHECKOUT_UNAVAILABLE/);
    }
    await expect(admin.action(splitApi.initializeSchoolMeloBalancePayment, { ...args, amountKobo: 300_000 })).rejects.toThrow(/Review the full school balance/);
    expect(fetchGateway).not.toHaveBeenCalled();
    const checkout = await admin.action(splitApi.initializeSchoolMeloBalancePayment, args);
    expect(checkout.reference).toMatch(/^melo_[a-f0-9]{32}$/);
    expect(checkout.amountKobo).toBe(300_000);
    expect(fetchGateway).toHaveBeenCalledTimes(1);
    const capturedInitBody = JSON.parse(String(fetchGateway.mock.calls[0][1]?.body));
    expect(capturedInitBody).toMatchObject({ amount: 300_000, reference: checkout.reference,
      callback_url: `${returnOrigin}/billing/subscription`, metadata: { billingPeriodKey, paymentDomain: "melo_saas" } });
    expect(capturedInitBody.subaccount).toBeUndefined();
    const saved = await t.query(internal.functions.academic.splitBilling.getMeloDirectPaymentByReferenceInternal, { reference: checkout.reference });
    expect(saved).toMatchObject({ schoolId: ids.schoolId, billingPeriodKey, providerMode: "test", currency: "NGN", status: "pending" });
    const verifyArgs = { schoolId: ids.schoolId, reference: checkout.reference };
    const exactArgs = { schoolId: ids.schoolId, paymentReference: checkout.reference };
    const foreignReference = `melo_${"c".repeat(32)}`;
    const anotherSchool = await t.run(ctx => ctx.db.insert("schools", {
      name: "Other School", slug: "other-direct-checkout", status: "active", createdAt: 1, updatedAt: 1,
    }));
    await t.mutation(internal.functions.academic.splitBilling.createPendingMeloDirectPaymentInternal, {
      schoolId: anotherSchool, reference: foreignReference, providerMode: "test", billingPeriodKey, amountKobo: 300_000,
    });
    expect((await admin.query(splitApi.getSchoolReceivablesStatement, { ...exactArgs, paymentReference: foreignReference })).exactPayment).toBeNull();
    expect((await admin.query(splitApi.getSchoolReceivablesStatement, exactArgs)).exactPayment).toEqual({
      reference: checkout.reference, amountKobo: 300_000, providerMode: "test", billingPeriodKey, recordedStatus: "pending",
    });
    const observation = { reference: checkout.reference, currency: "NGN", amount: 300_000, status: "reversed" };
    for (const mismatch of [{ reference: foreignReference }, { currency: "USD" }, { currency: undefined }, { amount: 299_999 }]) {
      fetchGateway.mockResolvedValueOnce(Response.json({ status: true, data: { ...observation, ...mismatch } }));
      await expect(admin.action(splitApi.verifySchoolMeloBalancePayment, verifyArgs)).rejects.toThrow(/did not match|response was incomplete/);
    }
    fetchGateway.mockResolvedValueOnce(Response.json({ status: true, data: observation }));
    expect(await admin.action(splitApi.verifySchoolMeloBalancePayment, verifyArgs)).toMatchObject({
      status: "reversed", providerStatus: "reversed", recordedStatus: "pending",
    });
    expect((await admin.query(splitApi.getSchoolReceivablesStatement, exactArgs)).netBalanceOwedKobo).toBe(300_000);

    // Webhook signed with Melo master key clears the school's balance
    const body = JSON.stringify({
      event: "charge.success",
      data: {
        id: 7771,
        reference: checkout.reference,
        domain: "test",
        amount: 300_000,
        fees: 14_500,
        currency: "NGN",
      },
    });
    const sig = await signPaystackBody(body, "sk_test_melo_master_789");
    const res = await handlePaymentWebhookRequest(
      {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any,
      new Request("https://melo.convex.site/webhooks/payment", {
        method: "POST",
        headers: { "x-paystack-signature": sig },
        body,
      }),
    );
    expect(res.status).toBe(200);

    await t.run(async ctx => {
      for (let i = 0; i < 26; i++) await ctx.db.insert("platformSchoolPayments", {
        schoolId: ids.schoolId, billingPeriodKey, providerMode: "test", provider: "paystack", status: "pending",
        reference: `newer-${i}`, amountKobo: 1, currency: "NGN", createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    const afterPay = await admin.query(splitApi.getSchoolReceivablesStatement, exactArgs);
    expect(afterPay.directPaymentsPaidKobo).toBe(300_000);
    expect(afterPay.netBalanceOwedKobo).toBe(0);
    expect(afterPay.recentPayments.some(payment => payment.reference === checkout.reference)).toBe(false);
    expect(afterPay.exactPayment?.recordedStatus).toBe("paid");
    const confirmed = await admin.action(splitApi.verifySchoolMeloBalancePayment, verifyArgs);
    expect(confirmed).toMatchObject({ reference: checkout.reference, status: "paid", recordedStatus: "paid", providerMode: "test", billingPeriodKey });
    expect(await admin.action(splitApi.verifySchoolMeloBalancePayment, verifyArgs)).toEqual(confirmed);
    expect(fetchGateway).toHaveBeenCalledTimes(6);

    // S3: Test-mode Melo payment MUST NOT reduce live receivables!
    const liveStatement = await admin.query(splitApi.getSchoolReceivablesStatement, { ...exactArgs, providerMode: "live" });
    expect(liveStatement).toMatchObject({ activeMode: "live", directPaymentsPaidKobo: 0, netBalanceOwedKobo: 300_000,
      exactPayment: { recordedStatus: "paid", providerMode: "test" } });

    // S10: Failed refund and merchant-won dispute must NOT reverse a paid Melo payment;
    // verified refund reverses monotonically and blocks subsequent charge.success replay.
    const failedRefundBody = JSON.stringify({
      event: "refund.failed",
      data: {
        id: 7772,
        transaction_reference: checkout.reference,
        domain: "test",
        amount: "300000",
        currency: "NGN",
      },
    });
    const failedSig = await signPaystackBody(failedRefundBody, "sk_test_melo_master_789");
    await handlePaymentWebhookRequest(
      {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any,
      new Request("https://melo.convex.site/webhooks/payment", {
        method: "POST",
        headers: { "x-paystack-signature": failedSig },
        body: failedRefundBody,
      }),
    );
    const afterFailedRefund = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(afterFailedRefund.netBalanceOwedKobo).toBe(0);

    const wonDisputeBody = JSON.stringify({
      event: "charge.dispute.resolve",
      data: {
        id: 7773,
        resolution: "declined",
        transaction: { reference: checkout.reference, domain: "test", amount: 300_000, currency: "NGN" },
      },
    });
    const wonSig = await signPaystackBody(wonDisputeBody, "sk_test_melo_master_789");
    await handlePaymentWebhookRequest(
      {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any,
      new Request("https://melo.convex.site/webhooks/payment", {
        method: "POST",
        headers: { "x-paystack-signature": wonSig },
        body: wonDisputeBody,
      }),
    );
    const afterWonDispute = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(afterWonDispute.netBalanceOwedKobo).toBe(0);

    // Verified refund (with string amount per Paystack docs) reverses the payment monotonically
    const realRefundBody = JSON.stringify({
      event: "refund.processed",
      data: {
        id: 7774,
        transaction_reference: checkout.reference,
        domain: "test",
        amount: "300000",
        currency: "NGN",
      },
    });
    const realRefundSig = await signPaystackBody(realRefundBody, "sk_test_melo_master_789");
    await handlePaymentWebhookRequest(
      {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any,
      new Request("https://melo.convex.site/webhooks/payment", {
        method: "POST",
        headers: { "x-paystack-signature": realRefundSig },
        body: realRefundBody,
      }),
    );
    const afterRealRefund = await admin.query(splitApi.getSchoolReceivablesStatement, exactArgs);
    expect(afterRealRefund).toMatchObject({ directPaymentsPaidKobo: 0, netBalanceOwedKobo: 300_000, exactPayment: { recordedStatus: "reversed" } });

    // Replaying charge.success after verified refund MUST NOT re-credit the school
    await handlePaymentWebhookRequest(
      {
        runQuery: (ref: any, args: any) => t.query(ref, args),
        runMutation: (ref: any, args: any) => t.mutation(ref, args),
      } as any,
      new Request("https://melo.convex.site/webhooks/payment", {
        method: "POST",
        headers: { "x-paystack-signature": sig },
        body,
      }),
    );
    const afterReplay = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(afterReplay.netBalanceOwedKobo).toBe(300_000);
  }, 30_000);

  it("enforces S1 preview authz, S2 legacy Mode A preservation, S4 bank invalidation, S5 mismatch guard, S6 manual match split, S8 out-of-order refund, S11 non-tuition pricing, S13 period lock, S15 fee variance, and S16 preview/reversal", async () => {
    const { t, ids, platform, admin, parent } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_master_hardening";

    // S1: Unrelated authenticated caller gets null from getInvoiceSplitPreview; authorized parent gets payoutReady without subaccountCode
    const stranger = t.withIdentity({
      subject: "stranger-parent",
      issuer: "test",
      tokenIdentifier: "test|stranger-parent",
      email: "stranger@other.test",
    });
    const strangerPreview = await stranger.query(splitApi.getInvoiceSplitPreview, {
      invoiceId: ids.invoiceA,
    });
    expect(strangerPreview).toBeNull();

    const authorizedPreview = await parent.query(splitApi.getInvoiceSplitPreview, {
      invoiceId: ids.invoiceA,
    });
    expect(authorizedPreview).not.toBeNull();
    expect(authorizedPreview?.payoutReady).toBe(true);
    expect("subaccountCode" in (authorizedPreview ?? {})).toBe(false);

    // S11: Non-tuition invoice (transport only) uses 1% convenience fee capped at ₦500, NOT per-student SaaS fee
    const transportInvoiceId = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("studentInvoices", {
        schoolId: ids.schoolId,
        feePlanId: ids.feePlanId,
        studentId: ids.studentA,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        invoiceNumber: "MSA-BUS-001",
        feePlanNameSnapshot: "School Bus",
        currency: "NGN",
        lineItems: [
          { id: "bus-1", label: "School Bus", amount: 15_000, category: "transport", order: 0 },
        ],
        installmentSchedule: [],
        subtotal: 15_000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 15_000,
        amountPaid: 0,
        balanceDue: 15_000,
        status: "issued",
        dueDate: now + 86_400_000,
        issuedAt: now,
        issuedBy: ids.adminUserId,
        createdAt: now,
        updatedAt: now,
      });
    });
    const busPreview = await parent.query(splitApi.getInvoiceSplitPreview, {
      invoiceId: transportInvoiceId,
    });
    expect(busPreview?.transactionKind).toBe("non_tuition");
    expect(busPreview?.breakdown.meloSaasFeeKobo).toBe(0);
    expect(busPreview?.breakdown.meloConvenienceFeeKobo).toBe(15_000); // 1% of ₦15,000 = ₦150

    // S2: Legacy Mode A school stays mode_a_direct even after saving a Paystack subaccount on its bank account
    const bankBefore = await t.run((ctx) => ctx.db.get(ids.bankAccountId));
    await t.run(async (ctx) => {
      await ctx.db.insert("schoolPaymentProviders", {
        schoolId: ids.schoolId,
        provider: "paystack",
        mode: "test",
        isEnabled: true,
        status: "ready",
        publicKey: "pk_test_legacy",
        publicKeyMasked: "pk_test_***",
        publicKeyFingerprint: "fp-pub",
        activeSecretMasked: "sk_test_***",
        pendingSecretMasked: null,
        activeSecretId: null,
        pendingSecretId: null,
        activeSecretFingerprint: "fp-sec",
        pendingSecretFingerprint: null,
        lastValidatedAt: Date.now(),
        lastValidationMessage: "Valid",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdBy: ids.adminUserId,
        updatedBy: ids.adminUserId,
      });
    });
    await t.mutation(internal.functions.academic.splitBilling.saveBankAccountSubaccountInternal, {
      schoolId: ids.schoolId,
      bankAccountId: ids.bankAccountId,
      expectedUpdatedAt: bankBefore!.updatedAt,
      expectedAccountNumber: bankBefore!.accountNumber,
      bankCode: "058",
      verifiedAccountName: "MELO SPLIT ACADEMY",
      expectedProviderMode: "test",
      subaccountCode: "ACCT_test_school_01",
      actorEmail: "bursar@split.test",
    });
    const legacyRouting = await admin.query(splitApi.getSchoolCommercialRouting, {
      schoolId: ids.schoolId,
    });
    expect(legacyRouting.routingMode).toBe("mode_a_direct");

    // S4: Editing bank details invalidates subaccount codes; stale expectedUpdatedAt fails version check
    const bankAfterLink = await t.run((ctx) => ctx.db.get(ids.bankAccountId));
    await admin.mutation(api.functions.academic.bankAccounts.editBankAccount, {
      schoolId: ids.schoolId,
      bankAccountId: ids.bankAccountId,
      bankName: "Access Bank",
      bankCode: "044",
      accountName: "Melo Split Academy",
      accountNumber: "0987654321",
      currency: "NGN",
      expectedUpdatedAt: bankAfterLink!.updatedAt,
      confirmation: "CONFIRM",
    });
    const routingAfterBankEdit = await admin.query(splitApi.getSchoolCommercialRouting, {
      schoolId: ids.schoolId,
    });
    expect(routingAfterBankEdit.testSubaccountCode).toBeNull();
    await expect(
      t.mutation(internal.functions.academic.splitBilling.saveBankAccountSubaccountInternal, {
        schoolId: ids.schoolId,
        bankAccountId: ids.bankAccountId,
        expectedUpdatedAt: bankAfterLink!.updatedAt, // stale!
        expectedAccountNumber: bankAfterLink!.accountNumber,
        bankCode: "058",
        verifiedAccountName: "MELO SPLIT ACADEMY",
        expectedProviderMode: "test",
        subaccountCode: "ACCT_stale",
        actorEmail: "bursar@split.test",
      }),
    ).rejects.toThrow(/changed while linking/);

    // Re-verify bank account & switch explicitly to Mode B via Platform
    const bankEdited = await t.run((ctx) => ctx.db.get(ids.bankAccountId));
    await t.mutation(internal.functions.academic.splitBilling.saveBankAccountSubaccountInternal, {
      schoolId: ids.schoolId,
      bankAccountId: ids.bankAccountId,
      expectedUpdatedAt: bankEdited!.updatedAt,
      expectedAccountNumber: bankEdited!.accountNumber,
      bankCode: "044",
      verifiedAccountName: "MELO SPLIT ACADEMY",
      expectedProviderMode: "test",
      subaccountCode: "ACCT_test_school_02",
      actorEmail: "bursar@split.test",
    });
    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 200_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: true,
            data: { authorization_url: "https://checkout.paystack.com/hardening", access_code: "HARD" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    // S5: Mismatched gross amount on Mode B webhook is queued instead of auto-crediting the invoice
    const attemptMismatch = await openQuotedCheckout(parent, ids.invoiceA);
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:mismatch-1",
      eventType: "charge.success",
      reference: attemptMismatch.reference,
      invoiceId: ids.invoiceA,
      invoiceNumber: "MSA-001",
      gatewayReference: attemptMismatch.reference,
      amountMinor: 1_500_000, // wrong gross!
      amountReceived: 15_000,
      currency: "NGN",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    const invoiceAfterMismatch = await t.run((ctx) => ctx.db.get(ids.invoiceA));
    expect(invoiceAfterMismatch?.amountPaid).toBe(0);

    // S6 + S15:
    // Mode B payment enters manual matching (e.g. webhook arrived without invoice linkage)
    // and preserves splitBreakdown; matching credits ONLY schoolAmountKobo and reconciles SaaS ledger with signed variance.
    const attemptQueued = await openQuotedCheckout(parent, ids.invoiceA);
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:queued-modeb",
      eventType: "charge.success",
      reference: attemptQueued.reference,
      gatewayReference: attemptQueued.reference,
      amountMinor: 2_243_655,
      amountReceived: 22_436.55,
      currency: "NGN",
      // S15: higher actual Paystack fee (e.g. international card ₦2,600) creates positive variance & negative Melo net
      actualPaystackFeeKobo: 260_000,
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    const unmatched = await t.run((ctx) =>
      ctx.db
        .query("unmatchedBillingTransfers")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect(),
    );
    const modeBTransfer = unmatched.find((u) => u.externalSettlementRef === attemptQueued.reference);
    expect(modeBTransfer?.splitBreakdown?.schoolAmountKobo).toBe(2_000_000);

    await admin.mutation(api.functions.billingReconciliation.matchUnmatchedTransfer, {
      schoolId: ids.schoolId,
      transferId: modeBTransfer!._id,
      invoiceId: ids.invoiceA,
      idempotencyKey: "match-modeb-s6",
      reason: "Matched in-flight test split payment",
    });

    const invoiceAfterMatch = await t.run((ctx) => ctx.db.get(ids.invoiceA));
    expect(invoiceAfterMatch?.amountPaid).toBe(20_000); // school share only, NOT 22,436.55!
    const settlementAfterMatch = await t.run((ctx) =>
      ctx.db
        .query("settlementLedgers")
        .withIndex("by_school_and_ref", (q) =>
          q.eq("schoolId", ids.schoolId).eq("transactionRef", attemptQueued.reference),
        )
        .unique(),
    );
    expect(settlementAfterMatch?.feeVarianceKobo).toBe(260_000 - 43_655);
    expect(settlementAfterMatch?.platformFeeKobo).toBe(2_243_655 - 260_000 - 2_000_000); // negative preserved!

    // S13: Mid-period rate/cadence change after verified activity defers to next billing period
    const updatedRouting = await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: ids.schoolId,
      routingMode: "mode_b_split",
      billingCadence: "annually",
      saasFeePerStudentKobo: 500_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });
    expect(updatedRouting.billingCadence).toBe("termly");
    expect(updatedRouting.saasFeePerStudentKobo).toBe(200_000);
    expect(updatedRouting.pendingPeriodTerms).toMatchObject({
      billingCadence: "annually",
      saasFeePerStudentKobo: 500_000,
    });

    // S16: Preview manual clearance, detect conflict on different period, clear, and reverse with audit
    const previewManual = await platform.query(splitApi.previewManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 400_000,
      reference: "NIP-S16-001",
      providerMode: "live",
    });
    expect(previewManual.conflict).toBeNull();
    expect(previewManual.currentOwedKobo).toBe(400_000);
    expect(previewManual.afterOwedKobo).toBe(0);

    const manualPaymentId = await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 400_000,
      reference: "NIP-S16-001",
      providerMode: "live",
      confirmation: "CONFIRM",
    });
    // Conflicting billingPeriodKey on same reference must fail
    await expect(
      platform.mutation(splitApi.recordManualSchoolSaasPayment, {
        schoolId: ids.schoolId,
        amountKobo: 400_000,
        reference: "NIP-S16-001",
        billingPeriodKey: "term:different",
        providerMode: "live",
        confirmation: "CONFIRM",
      }),
    ).rejects.toThrow(/different clearing details/);

    // Reverse cleared manual payment -> restores owed balance
    await platform.mutation(splitApi.reverseManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      paymentId: manualPaymentId,
      reason: "Cleared against wrong period",
      idempotencyKey: "rev-s16-001",
      confirmation: "CONFIRM",
    });
    const liveAfterReverse = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
      providerMode: "live",
    });
    expect(liveAfterReverse.directPaymentsPaidKobo).toBe(0);
    expect(liveAfterReverse.netBalanceOwedKobo).toBe(400_000);

    // S8: Out-of-order refund arriving BEFORE charge.success drains when charge.success arrives and reverses invoice
    await t.run(async (ctx) => {
      const s = await ctx.db
        .query("schoolBillingSettings")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .unique();
      await ctx.db.patch(s!._id, { paymentProviderMode: "test" });
    });
    const invoiceB = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("studentInvoices", {
        schoolId: ids.schoolId,
        feePlanId: ids.feePlanId,
        studentId: ids.studentB,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        invoiceNumber: "MSA-002",
        feePlanNameSnapshot: "Term 1 Tuition",
        currency: "NGN",
        lineItems: [
          { id: "tuition-1", label: "Tuition", amount: 20_000, category: "tuition", order: 0 },
        ],
        installmentSchedule: [],
        subtotal: 20_000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 20_000,
        amountPaid: 0,
        balanceDue: 20_000,
        status: "issued",
        dueDate: now + 86_400_000,
        issuedAt: now,
        issuedBy: ids.adminUserId,
        createdAt: now,
        updatedAt: now,
      });
    });
    const attemptOutOfOrder = await admin.action(billingApi.initializeOnlinePayment, {
      schoolId: ids.schoolId,
      invoiceId: invoiceB,
      amount: 20_000,
      email: "chidi@split.test",
      description: "Term 1 Tuition for Chidi",
    });
    // The first installment of the refund arrives before the charge.
    const earlyRefund = {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:refund.processed:ooo-1",
      eventType: "refund.processed",
      reference: attemptOutOfOrder.reference,
      invoiceId: invoiceB,
      invoiceNumber: "MSA-002",
      gatewayReference: attemptOutOfOrder.reference,
      amountMinor: 448_731,
      amountReceived: 4_487.31,
      currency: "NGN",
      financialOutcome: "refunded",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    } as const;
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, earlyRefund);
    // Posting the delayed charge applies the queued partial refund atomically.
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:ooo-1",
      eventType: "charge.success",
      reference: attemptOutOfOrder.reference,
      invoiceId: invoiceB,
      invoiceNumber: "MSA-002",
      gatewayReference: attemptOutOfOrder.reference,
      amountMinor: 2_243_655,
      amountReceived: 22_436.55,
      currency: "NGN",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    expect(await t.run((ctx) => ctx.db.get(invoiceB))).toMatchObject({ amountPaid: 16_000, balanceDue: 4_000 });
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      ...earlyRefund,
      eventId: "paystack:refund.processed:ooo-2",
      amountMinor: 1_794_924,
      amountReceived: 17_949.24,
    });
    const invoiceBAfterOoo = await t.run((ctx) => ctx.db.get(invoiceB));
    expect(invoiceBAfterOoo?.balanceDue).toBe(20_000); // reversed!
    expect(invoiceBAfterOoo?.status).toBe("issued");
    // S15: Missing actualPaystackFeeKobo stays unset
    const settlementB = await t.run((ctx) =>
      ctx.db
        .query("settlementLedgers")
        .withIndex("by_school_and_ref", (q) =>
          q.eq("schoolId", ids.schoolId).eq("transactionRef", attemptOutOfOrder.reference),
        )
        .unique(),
    );
    expect(settlementB?.actualPaystackFeeKobo).toBeUndefined();
    expect(settlementB?.feeVarianceKobo).toBeUndefined();
  }, 30_000);

  it("enforces Round 2 fixes: S4 archive clear, S8 Mode A manual reversal drain, S13 cross-mode unlocked rate, S15 manual fee unset, S16 period validation, S17 mismatch match block, S18 student scope match block, and S19 pre-aggregate baseline seeding", async () => {
    const { t, ids, platform, admin, parent } = await seedSplitFixture();
    process.env.MELO_PAYSTACK_TEST_SECRET_KEY = "sk_test_melo_r2";

    // S19: Seed historical split ledger & paid direct payment WITHOUT any schoolReceivablesPeriodAggregates row
    const termPeriodKey = `term:${ids.termId}`;
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("studentPlatformFeeLedger", {
        schoolId: ids.schoolId,
        studentId: ids.studentA,
        billingPeriodKey: termPeriodKey,
        providerMode: "live",
        cadence: "termly",
        sessionId: ids.sessionId,
        termId: ids.termId,
        targetKobo: 200_000,
        collectedViaSplitKobo: 150_000,
        remainingKobo: 50_000,
        overcollectedKobo: 0,
        status: "partially_paid",
        lastPaymentRef: "legacy-split-1",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("platformSchoolPayments", {
        schoolId: ids.schoolId,
        reference: "LEGACY-MANUAL-001",
        provider: "bank_transfer",
        providerMode: "live",
        billingPeriodKey: termPeriodKey,
        amountKobo: 50_000,
        currency: "NGN",
        status: "paid",
        paidAt: now,
        createdAt: now,
        updatedAt: now,
      });
    });

    // Read path (no aggregate yet) must include historical split (150k) + paid direct transfer (50k)
    const beforeAggStatement = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
      providerMode: "live",
    });
    expect(beforeAggStatement.autoCollectedSplitsKobo).toBe(150_000);
    expect(beforeAggStatement.directPaymentsPaidKobo).toBe(50_000);

    // First write creates the aggregate and MUST preserve historical 150k + 50k + new 25k = 75k direct
    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 25_000,
      reference: "NEW-MANUAL-002",
      providerMode: "live",
      confirmation: "CONFIRM",
    });
    const afterFirstWriteStatement = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
      providerMode: "live",
    });
    expect(afterFirstWriteStatement.autoCollectedSplitsKobo).toBe(150_000);
    expect(afterFirstWriteStatement.directPaymentsPaidKobo).toBe(75_000);

    // S16: Unsupported billing period is rejected in both preview and mutation; real historical term previews its own balance
    const bogusPreview = await platform.query(splitApi.previewManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 10_000,
      reference: "BOGUS-PERIOD-REF",
      billingPeriodKey: "term:nonexistent",
      providerMode: "live",
    });
    expect(bogusPreview.conflict).toMatch(/Unsupported billing period/);
    await expect(
      platform.mutation(splitApi.recordManualSchoolSaasPayment, {
        schoolId: ids.schoolId,
        amountKobo: 10_000,
        reference: "BOGUS-PERIOD-REF",
        billingPeriodKey: "term:nonexistent",
        providerMode: "live",
        confirmation: "CONFIRM",
      }),
    ).rejects.toThrow(/Unsupported billing period/);

    const historicalTermId = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("academicTerms", {
        schoolId: ids.schoolId,
        sessionId: ids.sessionId,
        name: "Previous Term",
        startDate: now - 90 * 86_400_000,
        endDate: now - 30 * 86_400_000,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
    });
    const histPreviewNoSnapshot = await platform.query(splitApi.previewManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 100_000,
      reference: "HIST-TERM-REF",
      billingPeriodKey: `term:${historicalTermId}`,
      providerMode: "live",
    });
    expect(histPreviewNoSnapshot.conflict).toBeNull();
    // S16: Historical term without saved roster snapshot reports unavailable instead of substituting today's live roster!
    expect(histPreviewNoSnapshot.balanceUnavailable).toBe(true);
    expect(histPreviewNoSnapshot.currentOwedKobo).toBeNull();
    expect(histPreviewNoSnapshot.afterOwedKobo).toBeNull();

    // The historical snapshot supplies the 5-student roster, not today's 2 students.
    // Without verified activity, its old rate is unlocked and the current fallback applies.
    const historicalAggregateId = await t.run(async (ctx) => {
      return await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        schoolId: ids.schoolId,
        billingPeriodKey: `term:${historicalTermId}`,
        providerMode: "live",
        cadence: "termly",
        saasFeePerStudentKobo: 100_000,
        billableStudentCount: 5,
        excludedStudentCount: 0,
        autoCollectedSplitsKobo: 0,
        overcollectedCreditKobo: 0,
        settledStudentCount: 0,
        partiallySettledStudentCount: 0,
        convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0,
        updatedAt: Date.now(),
      });
    });
    const histPreviewWithSnapshot = await platform.query(splitApi.previewManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 100_000,
      reference: "HIST-TERM-REF",
      billingPeriodKey: `term:${historicalTermId}`,
      providerMode: "live",
    });
    expect(histPreviewWithSnapshot.balanceUnavailable).toBe(false);
    expect(histPreviewWithSnapshot.currentOwedKobo).toBe(1_000_000);
    expect(histPreviewWithSnapshot.afterOwedKobo).toBe(900_000);
    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId, amountKobo: 100_000, reference: "HIST-TERM-REF", providerMode: "live",
      billingPeriodKey: `term:${historicalTermId}`, confirmation: "CONFIRM",
    });
    expect(await t.run((ctx) => ctx.db.get(historicalAggregateId))).toMatchObject({
      billableStudentCount: 5, excludedStudentCount: 0, directPaymentsPaidKobo: 100_000,
    });

    // S20: Legacy admissions settlement without billingPeriodKey MUST NOT bleed into another period's baseline
    await t.run(async (ctx) => {
      await ctx.db.insert("settlementLedgers", {
        schoolId: ids.schoolId,
        transactionRef: "adm_legacy_unscoped",
        providerMode: "live",
        routingMode: "mode_b_split",
        grossAmountKobo: 105_000,
        paystackFeeKobo: 4_000,
        platformFeeKobo: 1_000,
        netPayoutKobo: 100_000,
        meloSaasFeeKobo: 0,
        meloConvenienceFeeKobo: 1_000,
        estimatedPaystackFeeKobo: 4_000,
        actualPaystackFeeKobo: 4_000,
        feeVarianceKobo: 0,
        transactionKind: "admissions",
        currency: "NGN",
        clearingCycle: "unavailable",
        status: "pending_clearing",
        createdAt: Date.now(),
      });
    });
    const nextTermId = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("academicTerms", {
        schoolId: ids.schoolId,
        sessionId: ids.sessionId,
        name: "Second Term",
        startDate: now + 70 * 86_400_000,
        endDate: now + 140 * 86_400_000,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
    });
    const newPeriodMetrics = await t.run(async (ctx) => {
      // Ensure no aggregate for nextTermId yet -> baseline should NOT absorb unscoped admissions margin
      const agg = await ctx.db
        .query("schoolReceivablesPeriodAggregates")
        .withIndex("by_school_and_period_and_mode", (q) =>
          q
            .eq("schoolId", ids.schoolId)
            .eq("billingPeriodKey", `term:${nextTermId}`)
            .eq("providerMode", "live"),
        )
        .unique();
      return agg;
    });
    expect(newPeriodMetrics).toBeNull();
    // Clearing a manual transfer on nextTermId seeds its aggregate from baseline -> convenienceMarginKobo must be 0, NOT 1_000!
    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 10_000,
      reference: "NEXT-TERM-SEED-001",
      billingPeriodKey: `term:${nextTermId}`,
      providerMode: "live",
      confirmation: "CONFIRM",
    });
    const nextTermAgg = await t.run((ctx) =>
      ctx.db
        .query("schoolReceivablesPeriodAggregates")
        .withIndex("by_school_and_period_and_mode", (q) =>
          q
            .eq("schoolId", ids.schoolId)
            .eq("billingPeriodKey", `term:${nextTermId}`)
            .eq("providerMode", "live"),
        )
        .unique(),
    );
    expect(nextTermAgg?.convenienceMarginKobo).toBe(0);
    // S16: Writing a manual transfer against a non-active period MUST NOT stamp today's live roster onto its aggregate!
    expect(nextTermAgg?.billableStudentCount).toBeUndefined();
    const nextTermPreview = await platform.query(splitApi.previewManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 10_000,
      reference: "NEXT-TERM-PREVIEW-002",
      billingPeriodKey: `term:${nextTermId}`,
      providerMode: "live",
    });
    expect(nextTermPreview.balanceUnavailable).toBe(true);
    expect(nextTermPreview.currentOwedKobo).toBeNull();

    // S13: Unlocked test aggregate updates when routing rate changes (even when created before rate change)
    const school2 = await t.run(async (ctx) => {
      const now = Date.now();
      const sId = await ctx.db.insert("schools", {
        name: "Rate Sync School",
        slug: "rate-sync-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const sessId = await ctx.db.insert("academicSessions", {
        schoolId: sId,
        name: "2026/2027",
        startDate: now - 86_400_000,
        endDate: now + 90 * 86_400_000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const tId = await ctx.db.insert("academicTerms", {
        schoolId: sId,
        sessionId: sessId,
        name: "First Term",
        startDate: now - 86_400_000,
        endDate: now + 60 * 86_400_000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("schoolReceivablesPeriodAggregates", {
        schoolId: sId,
        billingPeriodKey: `term:${tId}`,
        providerMode: "live",
        cadence: "termly",
        saasFeePerStudentKobo: 100_000,
        autoCollectedSplitsKobo: 0,
        overcollectedCreditKobo: 0,
        settledStudentCount: 0,
        partiallySettledStudentCount: 0,
        convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0,
        updatedAt: now,
      });
      return { sId, tId };
    });
    await platform.mutation(splitApi.updateSchoolCommercialRouting, {
      schoolId: school2.sId,
      routingMode: "mode_b_split",
      billingCadence: "termly",
      saasFeePerStudentKobo: 250_000,
      convenienceFeeBps: 100,
      convenienceFeeCapKobo: 50_000,
      allowPartialPayments: true,
      confirmation: "CONFIRM",
    });
    const liveStatementS2 = await platform.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: school2.sId,
      providerMode: "live",
    });
    expect(liveStatementS2.routing.saasFeePerStudentKobo).toBe(250_000);

    // S17 + S18 + S15: Mode B mismatch blocked from ordinary match; valid Mode B queued transfer blocked from matching wrong student & leaves paystackFeeKobo unset when missing
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: true,
            data: { authorization_url: "https://checkout.paystack.com/r2", access_code: "R2" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    const invoiceB = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("studentInvoices", {
        schoolId: ids.schoolId,
        feePlanId: ids.feePlanId,
        studentId: ids.studentB,
        classId: ids.classId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        invoiceNumber: "MSA-R2-B",
        feePlanNameSnapshot: "Term 1 Tuition",
        currency: "NGN",
        lineItems: [
          { id: "tuition-1", label: "Tuition", amount: 20_000, category: "tuition", order: 0 },
        ],
        installmentSchedule: [],
        subtotal: 20_000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 20_000,
        amountPaid: 0,
        balanceDue: 20_000,
        status: "issued",
        dueDate: now + 86_400_000,
        issuedAt: now,
        issuedBy: ids.adminUserId,
        createdAt: now,
        updatedAt: now,
      });
    });

    // S17: Even with the exact quoted amount, a different invoice requires reconciliation.
    const mismatchAttempt = await openQuotedCheckout(parent, ids.invoiceA);
    const quotedGross = await t.run(async (ctx) => {
      const attempt = await ctx.db.query("billingPaymentAttempts")
        .withIndex("by_school_and_reference", (q) =>
          q.eq("schoolId", ids.schoolId).eq("reference", mismatchAttempt.reference),
        ).unique();
      if (attempt?.grossAmountKobo === undefined) throw new Error("Missing split checkout quote");
      return attempt.grossAmountKobo;
    });
    const mismatchResult = await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:s17-mismatch",
      eventType: "charge.success",
      reference: mismatchAttempt.reference,
      invoiceId: invoiceB,
      invoiceNumber: "MSA-R2-B",
      gatewayReference: mismatchAttempt.reference,
      amountMinor: quotedGross,
      amountReceived: quotedGross / 100,
      currency: "NGN",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    expect(mismatchResult.payment).toBeNull();
    const transfersAfterS17 = await t.run((ctx) =>
      ctx.db
        .query("unmatchedBillingTransfers")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect(),
    );
    const s17Transfer = transfersAfterS17.find(
      (u) => u.externalSettlementRef === mismatchAttempt.reference,
    );
    expect(s17Transfer?.modeBMismatchReason).toBe("MODE_B_QUOTE_MISMATCH");
    await expect(
      admin.mutation(api.functions.billingReconciliation.matchUnmatchedTransfer, {
        schoolId: ids.schoolId,
        transferId: s17Transfer!._id,
        invoiceId: ids.invoiceA,
        idempotencyKey: "s17-block-match",
        reason: "Should be blocked",
      }),
    ).rejects.toThrow(/did not match checkout quote/);

    // S18 + S15: Valid Mode B queued transfer cannot match studentB's invoice; matching studentA omits unset paystackFeeKobo
    const validAttempt = await openQuotedCheckout(parent, ids.invoiceA);
    const validAttemptDoc = await t.run((ctx) =>
      ctx.db
        .query("billingPaymentAttempts")
        .withIndex("by_school_and_reference", (q) =>
          q.eq("schoolId", ids.schoolId).eq("reference", validAttempt.reference),
        )
        .unique(),
    );
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:s18-queued",
      eventType: "charge.success",
      reference: validAttempt.reference,
      gatewayReference: validAttempt.reference,
      amountMinor: validAttemptDoc!.grossAmountKobo!,
      amountReceived: validAttemptDoc!.grossAmountKobo! / 100,
      currency: "NGN",
      // intentionally omit actualPaystackFeeKobo (S15)
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    const s18Transfer = (
      await t.run((ctx) =>
        ctx.db
          .query("unmatchedBillingTransfers")
          .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
          .collect(),
      )
    ).find((u) => u.externalSettlementRef === validAttempt.reference);
    // Cross-student match must fail (S18)
    await expect(
      admin.mutation(api.functions.billingReconciliation.matchUnmatchedTransfer, {
        schoolId: ids.schoolId,
        transferId: s18Transfer!._id,
        invoiceId: invoiceB,
        idempotencyKey: "s18-wrong-student",
        reason: "Wrong student",
      }),
    ).rejects.toThrow(/original checkout student/);

    const matchedPaymentId = await admin.mutation(
      api.functions.billingReconciliation.matchUnmatchedTransfer,
      {
        schoolId: ids.schoolId,
        transferId: s18Transfer!._id,
        invoiceId: ids.invoiceA,
        idempotencyKey: "s18-right-student",
        reason: "Correct student match",
      },
    );
    const matchedPayment = await t.run((ctx) => ctx.db.get(matchedPaymentId));
    expect(matchedPayment?.paystackFeeKobo).toBeUndefined(); // S15

    // S8: Queued Mode A transfer with prior full refund drains reversal upon manual match
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:charge.success:modea-queued",
      eventType: "charge.success",
      reference: "modea_queued_ref_1",
      gatewayReference: "modea_queued_ref_1",
      amountMinor: 2_000_000,
      amountReceived: 20_000,
      actualPaystackFeeKobo: 40_000,
      currency: "NGN",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    });
    // A verified partial refund arrives before the operator matches the Mode A transfer.
    const refundBeforeMatch = {
      schoolId: ids.schoolId,
      provider: "paystack",
      providerMode: "test",
      eventId: "paystack:refund.processed:modea-queued-ref",
      eventType: "refund.processed",
      reference: "modea_queued_ref_1",
      gatewayReference: "modea_queued_ref_1",
      amountMinor: 500_000,
      amountReceived: 5_000,
      currency: "NGN",
      financialOutcome: "refunded",
      rawBody: "{}",
      payload: {},
      signatureValid: true,
      attemptReconciliationSource: "webhook",
      receivedAt: Date.now(),
    } as const;
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, refundBeforeMatch);
    const modeATransfer = (
      await t.run((ctx) =>
        ctx.db
          .query("unmatchedBillingTransfers")
          .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
          .collect(),
      )
    ).find((u) => u.externalSettlementRef === "modea_queued_ref_1");
    await admin.mutation(api.functions.billingReconciliation.matchUnmatchedTransfer, {
      schoolId: ids.schoolId,
      transferId: modeATransfer!._id,
      invoiceId: invoiceB,
      idempotencyKey: "modea-match-after-refund",
      reason: "Match queued Mode A transfer",
    });
    expect(await t.run((ctx) => ctx.db.get(invoiceB))).toMatchObject({ amountPaid: 15_000, balanceDue: 5_000 });
    await t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
      ...refundBeforeMatch,
      eventId: "paystack:refund.processed:modea-queued-rest",
      amountMinor: 1_500_000,
      amountReceived: 15_000,
    });
    expect((await t.run((ctx) => ctx.db.get(invoiceB)))?.balanceDue).toBe(20_000);
    const modeASettlement = await t.run((ctx) =>
      ctx.db.query("settlementLedgers").withIndex("by_school_and_ref", (q) =>
        q.eq("schoolId", ids.schoolId).eq("transactionRef", "modea_queued_ref_1"),
      ).unique(),
    );
    expect(modeASettlement).toMatchObject({
      grossAmountKobo: 2_000_000,
      actualPaystackFeeKobo: 40_000,
      netPayoutKobo: 1_960_000,
    });

    // S21: Non-Paystack transfer match with colliding reference MUST NOT consume a pending Paystack reversal!
    const collidingRef = "shared_ref_999";
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("pendingSettlementReversals", {
        schoolId: ids.schoolId,
        transactionRef: collidingRef,
        providerMode: "test",
        kind: "refund",
        refundedAmountKobo: 2_000_000,
        evidenceReference: "paystack:refund:shared-999",
        status: "pending",
        createdAt: now,
      });
      const flwEventId = await ctx.db.insert("paymentGatewayEvents", {
        schoolId: ids.schoolId,
        provider: "flutterwave",
        providerMode: "test",
        eventId: "flw:charge.success:shared-999",
        eventType: "charge.success",
        reference: collidingRef,
        signatureValid: true,
        verificationStatus: "verified",
        rawBody: "{}",
        payload: {},
        receivedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("unmatchedBillingTransfers", {
        schoolId: ids.schoolId,
        provider: "flutterwave",
        providerMode: "test",
        externalSettlementRef: collidingRef,
        amountMinor: 2_000_000,
        currency: "NGN",
        gatewayEventId: flwEventId,
        receivedAt: now,
      });
    });
    const flwTransfer = (
      await t.run((ctx) =>
        ctx.db
          .query("unmatchedBillingTransfers")
          .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
          .collect(),
      )
    ).find((u) => u.provider === "flutterwave" && u.externalSettlementRef === collidingRef);
    await admin.mutation(api.functions.billingReconciliation.matchUnmatchedTransfer, {
      schoolId: ids.schoolId,
      transferId: flwTransfer!._id,
      invoiceId: invoiceB,
      idempotencyKey: "flw-match-s21",
      reason: "Match Flutterwave transfer",
    });
    const invoiceBAfterFlw = await t.run((ctx) => ctx.db.get(invoiceB));
    expect(invoiceBAfterFlw?.balanceDue).toBe(0); // Flutterwave payment stays paid!
    const pendingPaystackStillPending = await t.run((ctx) =>
      ctx.db
        .query("pendingSettlementReversals")
        .withIndex("by_school_and_evidence", (q) =>
          q.eq("schoolId", ids.schoolId).eq("evidenceReference", "paystack:refund:shared-999"),
        )
        .unique(),
    );
    expect(pendingPaystackStillPending?.status).toBe("pending"); // Untouched!

    // S22: Stale displayed balance quote rejects with BALANCE_CHANGED; incomplete balance rejects even when expectedBalanceOwedKobo is sent
    await expect(
      admin.action(splitApi.initializeSchoolMeloBalancePayment, {
        schoolId: ids.schoolId,
        expectedBalanceOwedKobo: 999_999,
      }),
    ).rejects.toThrow(/BALANCE_CHANGED/);

    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < 251; i += 1) {
        await ctx.db.insert("classes", {
          schoolId: ids.schoolId,
          name: `Extra Class ${i}`,
          gradeName: `Extra ${i}`,
          level: "Junior Secondary",
          createdAt: now,
          updatedAt: now,
        });
      }
    });
    await expect(
      admin.action(splitApi.initializeSchoolMeloBalancePayment, {
        schoolId: ids.schoolId,
        expectedBalanceOwedKobo: 100_000,
      }),
    ).rejects.toThrow(/cannot be computed completely/);
    await expect(
      admin.action(splitApi.initializeSchoolMeloBalancePayment, {
        schoolId: ids.schoolId,
      }),
    ).rejects.toThrow(/cannot be computed completely/);

    // S4: Archiving a verified bank account clears its verification and subaccount fields on the record
    await admin.mutation(api.functions.academic.bankAccounts.archiveBankAccount, {
      schoolId: ids.schoolId,
      bankAccountId: ids.bankAccountId,
      confirmation: "CONFIRM",
    });
    const archivedBank = await t.run((ctx) => ctx.db.get(ids.bankAccountId));
    expect(archivedBank?.status).toBe("archived");
    expect(archivedBank?.verifiedAt).toBeUndefined();
    expect(archivedBank?.verifiedAccountName).toBeUndefined();
    expect(archivedBank?.paystackTestSubaccountCode).toBeUndefined();
    expect(archivedBank?.paystackLiveSubaccountCode).toBeUndefined();
  }, 30_000);
});
