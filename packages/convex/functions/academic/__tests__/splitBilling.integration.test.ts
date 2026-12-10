import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { handlePaymentWebhookRequest } from "../../billingWebhooks";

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
      "finance.settlements.view",
      "finance.bank_details.manage",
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

    await ctx.db.insert("schoolBillingSettings", {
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

describe("Mode B split billing, webhooks, receivables & edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env.MELO_PAYSTACK_TEST_SECRET_KEY;
    delete process.env.MELO_PAYSTACK_LIVE_SECRET_KEY;
    delete process.env.BILLING_PROVIDER_SECRET_ENCRYPTION_KEY;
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

    const link = await parent.action(billingApi.initializePortalOnlinePayment, {
      invoiceId: ids.invoiceA,
    });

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
    const link = await parent.action(billingApi.initializePortalOnlinePayment, {
      invoiceId: ids.invoiceA,
      requestedAmount: 10_000,
    });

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
      amountReceived: 10_253.81,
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

    // Platform clears school's ₦3,000 bank transfer -> Net Owed drops to ₦0
    await platform.mutation(splitApi.recordManualSchoolSaasPayment, {
      schoolId: ids.schoolId,
      amountKobo: 300_000,
      reference: "NIP-BANK-CLEAR-01",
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
    const tab1 = await parent.action(billingApi.initializePortalOnlinePayment, {
      invoiceId: ids.invoiceA,
    });
    const tab2 = await parent.action(billingApi.initializePortalOnlinePayment, {
      invoiceId: ids.invoiceA,
    });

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
      amountReceived: 22_436.55,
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
      amountReceived: 22_436.55,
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

    // Now full refund webhook arrives for Tab 1 -> appends refund leg AND reopens student SaaS ledger!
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
      amountReceived: 22_436.55,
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
    expect(ledgerAfterRefund?.remainingKobo).toBe(200_000);
    expect(ledgerAfterRefund?.status).toBe("unpaid");

    const legs = await t.run((ctx) =>
      ctx.db
        .query("settlementLegs")
        .withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId))
        .collect(),
    );
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({
      kind: "refund",
      amountMinor: -2_243_655,
      evidenceReference: "paystack:refund.processed:tab1-refund",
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
    let initBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        initBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: true,
            data: { authorization_url: "https://checkout.paystack.com/melo-direct", access_code: "MELO_DIR" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const checkout = await admin.action(splitApi.initializeSchoolMeloBalancePayment, {
      schoolId: ids.schoolId,
    });
    expect(checkout.reference.startsWith("melo_")).toBe(true);
    expect(checkout.amountKobo).toBe(300_000);
    const capturedInitBody = initBody as Record<string, unknown> | null;
    expect(capturedInitBody).toMatchObject({ amount: 300_000 });
    expect(capturedInitBody?.subaccount).toBeUndefined();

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

    const afterPay = await admin.query(splitApi.getSchoolReceivablesStatement, {
      schoolId: ids.schoolId,
    });
    expect(afterPay.directPaymentsPaidKobo).toBe(300_000);
    expect(afterPay.netBalanceOwedKobo).toBe(0);
  }, 30_000);
});
