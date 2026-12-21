import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { expect, test, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { summarizeCollections } from "@school/shared/collections-totals";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { postLedgerEntry } from "./billingLedger";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../**/*.ts")).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const finance = api.functions;
const paginationOpts = { cursor: null, numItems: 10 };
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://auth.school.test|${subject}` });

async function fixture(mode?: "mode_a_direct" | "mode_b_split", cadence: "termly" | "annually" = "termly") {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const times = { createdAt: now, updatedAt: now };
    const schoolId = await ctx.db.insert("schools", { name: "Ledger School", slug: "ledger-school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...times });
    async function addUser(subject: string, role: "admin" | "student" | "parent") {
      return ctx.db.insert("users", { schoolId, ...times, role, name: subject, email: `${subject}@example.test`,
        authId: subject, authTokenIdentifier: identity(subject).tokenIdentifier });
    }
    const adminId = await addUser("maker", "admin");
    await addUser("checker", "admin");
    if (mode) {
      const bankId = mode === "mode_b_split" ? await ctx.db.insert("schoolBankAccounts", { schoolId, bankName: "Example", accountName: "Ledger School",
        accountNumber: "1234567890", status: "active", currency: "NGN", isDefault: true, verifiedAt: now,
        paystackTestSubaccountCode: "ACCT_fixture", ...times }) : undefined;
      await ctx.db.insert("schoolCommercialRouting", { schoolId, routingMode: mode, billingCadence: cadence, payoutBankAccountId: bankId,
        saasFeePerStudentKobo: 100_000, convenienceFeeBps: 100, convenienceFeeCapKobo: 50_000, allowPartialPayments: true, ...times });
    }
    const parentUserId = await addUser("parent", "parent");
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", gradeName: "Primary 1", level: "Primary", ...times });
    const dates = { startDate: now - 1, endDate: now + 86400000, isActive: true, ...times };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/2027", ...dates });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First Term", ...dates });
    const familyId = await ctx.db.insert("families", { schoolId, name: "Test household", createdBy: adminId, updatedBy: adminId, ...times });
    await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, isPrimaryContact: true, createdBy: adminId, updatedBy: adminId, ...times });
    const studentIds = [];
    for (const name of ["student-one", "student-two"]) {
      const userId = await addUser(name, "student");
      studentIds.push(await ctx.db.insert("students", { schoolId, classId, familyId, userId, admissionNumber: name, ...times }));
    }
    const feePlanId = await ctx.db.insert("feePlans", { schoolId, name: "Old fees", currency: "NGN", lineItems: [],
      installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 30, firstDueDays: 1 }, isActive: true,
      createdBy: adminId, updatedBy: adminId, ...times });
    const invoiceIds = [];
    for (const [index, studentId] of studentIds.entries()) {
      invoiceIds.push(await ctx.db.insert("studentInvoices", {
        schoolId, classId, studentId, feePlanId, sessionId, termId, invoiceNumber: `V1-${index}`, feePlanNameSnapshot: "Old fees",
        currency: "NGN", lineItems: [], installmentSchedule: [], subtotal: 100, waiverAmount: 0, discountAmount: 0,
        totalAmount: 100, amountPaid: 0, balanceDue: 100, status: "issued", dueDate: dates.endDate, issuedAt: now, issuedBy: adminId, ...times,
      }));
    }
    return { schoolId, classId, sessionId, termId, studentIds, invoiceIds, adminId, dueDate: dates.endDate };
  });
  const maker = t.withIdentity(identity("maker"));
  const checker = t.withIdentity(identity("checker"));
  const parent = t.withIdentity(identity("parent"));
  const invoice = (id: Id<"studentInvoices">) => t.run(ctx => ctx.db.get("studentInvoices", id));
  const ledger = () => t.run(ctx => ctx.db.query("ledgerEntries").collect());
  const otherSchool = () => t.run(ctx => ctx.db.insert("schools", {
    name: "Other School", slug: "other-school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, createdAt: 1, updatedAt: 1,
  }));
  return { t, ...ids, maker, checker, parent, invoice, ledger, otherSchool };
}

test("manual reversal previews and restores the exact balance without editing the original receipt", async () => {
  const f = await fixture();
  const { schoolId } = f;
  const [invoiceId] = f.invoiceIds;
  const { recordManualPayment, previewManualPaymentReversal, reverseManualPayment, listStudentInvoicesAndPayments } = finance.billing;
  const { payment } = await f.maker.mutation(recordManualPayment, { schoolId, invoiceId,
    paymentMethod: "bank_transfer", amountReceived: 60.25, reference: "desk-reversal" });
  const target = { schoolId, paymentId: payment._id };
  const before = await f.t.run(ctx => ctx.db.get("billingPayments", payment._id));
  const original = (await f.ledger()).find(entry => entry.paymentId === payment._id);
  const preview = await f.maker.query(previewManualPaymentReversal, target);
  expect(preview).toMatchObject({ blockedReason: null, entryId: original?._id, amountMinor: 6025, invoiceNumber: "V1-0",
    current: { amountPaid: 60.25, balanceDue: 39.75, status: "partially_paid" },
    projected: { amountPaid: 0, balanceDue: 100, status: "issued" } });
  const args = { ...target, reason: "  Applied to the wrong bill  ", idempotencyKey: "desk-undo", expectedInvoiceVersion: preview.reviewedVersion };
  await expect(f.parent.query(previewManualPaymentReversal, target)).rejects.toThrow();
  await expect(f.parent.mutation(reverseManualPayment, args)).rejects.toThrow();
  await expect(f.maker.query(previewManualPaymentReversal, { ...target, schoolId: await f.otherSchool() })).rejects.toThrow();
  await expect(f.maker.mutation(reverseManualPayment, { ...args, reason: "short" })).rejects.toThrow(/8 to 240/);
  await expect(f.maker.mutation(reverseManualPayment, { ...args, expectedInvoiceVersion: "stale" })).rejects.toThrow(/invoice changed/);
  const entryId = await f.maker.mutation(reverseManualPayment, args);
  expect(await f.maker.mutation(reverseManualPayment, args)).toBe(entryId);
  await expect(f.maker.mutation(reverseManualPayment, { ...args, reason: "A different reason" })).rejects.toThrow(/different details/);
  await expect(f.maker.mutation(reverseManualPayment, { ...args, idempotencyKey: "desk-undo-again" })).rejects.toThrow(/already been reversed/);
  expect(await f.maker.query(previewManualPaymentReversal, target)).toMatchObject({ blockedReason: expect.stringMatching(/already been reversed/) });
  expect(await f.invoice(invoiceId)).toMatchObject(preview.projected ?? {});
  expect(await f.t.run(ctx => ctx.db.get("billingPayments", payment._id))).toEqual(before);
  const ledger = await f.ledger();
  expect(ledger.find(entry => entry._id === original?._id)).toEqual(original);
  expect(ledger.find(entry => entry._id === entryId)).toMatchObject({ kind: "reversal", reversesEntryId: original?._id, amountMinor: -6025 });
  const result = await f.maker.query(listStudentInvoicesAndPayments, { studentId: f.studentIds[0] });
  expect(result.payments.find(row => row.payment._id === payment._id)?.payment.status).toBe("reversed");
  const events = await f.t.run(ctx => ctx.db.query("auditEvents").filter(q => q.eq(q.field("action"), "billing.manual_payment_reversed")).take(2));
  expect(events).toMatchObject([{ actorKind: "user", actorEmailSnapshot: "maker@example.test", targetId: payment._id,
    correlationId: entryId, safeSummary: JSON.stringify({ paymentReference: payment.reference, invoiceNumber: "V1-0", amountMinor: 6025, reason: "Applied to the wrong bill" }) }]);
});

test("manual reversal excludes provider receipts and sponsor allocations", async () => {
  const f = await fixture();
  const { schoolId } = f;
  const [invoiceId] = f.invoiceIds;
  const { recordManualPayment, previewManualPaymentReversal, reverseManualPayment } = finance.billing;
  const gateway = await f.maker.mutation(recordManualPayment, { schoolId, invoiceId, reference: "provider-desk-payment",
    paymentMethod: "bank_transfer", settlementProvider: "paystack", amountReceived: 20 });
  const sponsorCreditId = await f.maker.mutation(finance.billingCredits.recordSponsorCredit, { schoolId, amountMinor: 500,
    paymentMethod: "cash", reason: "Sponsor deposit", reference: "sponsor-reversal", idempotencyKey: "deposit" });
  const allocation = { schoolId, sponsorCreditId, targets: [{ invoiceId, amountMinor: 500 }] };
  const review = await f.maker.query(finance.billingCredits.previewSponsorAllocation, allocation);
  const [entryId] = await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, { ...allocation, reviewedVersion: review.version,
    reason: "Sponsor named learner", idempotencyKey: "allocation" });
  const sponsor = await f.t.run(ctx => ctx.db.get("ledgerEntries", entryId));
  if (!sponsor?.paymentId) throw new Error("Missing sponsor receipt");
  for (const paymentId of [gateway.payment._id, sponsor.paymentId]) {
    const target = { schoolId, paymentId };
    await expect(f.maker.query(previewManualPaymentReversal, target)).resolves.toMatchObject({ blockedReason: expect.stringMatching(/Only recorded manual/) });
    await expect(f.maker.mutation(reverseManualPayment, { ...target, reason: "Wrong invoice", idempotencyKey: "wrong-kind" })).rejects.toThrow(/Only recorded manual/);
  }
  const { payment } = await f.maker.mutation(recordManualPayment, { schoolId, invoiceId, reference: "linked-transfer",
    paymentMethod: "bank_transfer", amountReceived: 10 });
  await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, gatewayEvent(schoolId, payment.reference, 1000, invoiceId));
  const linked = { schoolId, paymentId: payment._id };
  await expect(f.maker.query(previewManualPaymentReversal, linked)).resolves.toMatchObject({ blockedReason: expect.stringMatching(/verified provider/) });
  await expect(f.maker.mutation(reverseManualPayment, { ...linked, reason: "Wrong invoice", idempotencyKey: "linked" })).rejects.toThrow(/verified provider/);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 35, balanceDue: 65 });
});

test("documented arrears class repair audits only in-school changes and skips replays", async () => {
  const f = await fixture();
  const { schoolId, classId } = f;
  const [invoiceId, ordinaryInvoice] = f.invoiceIds;
  const foreignSchool = await f.otherSchool();
  const { oldClassId, revokedInvoice, foreignInvoice } = await f.t.run(async ctx => {
    const oldClassId = await ctx.db.insert("classes", { schoolId, name: "Stale class", gradeName: "Primary 2", level: "Primary", createdAt: 1, updatedAt: 1 });
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...fields } = invoice;
    const arrears = { classId: oldClassId, invoiceNumber: "OF-STALE", manualOutstandingFee: { sourceReference: "REGISTER-REPAIR", asOf: 1 } };
    await ctx.db.patch("studentInvoices", invoiceId, arrears);
    const revokedInvoice = await ctx.db.insert("studentInvoices", { ...fields, ...arrears, status: "cancelled", revokedAt: 2 });
    const foreignInvoice = await ctx.db.insert("studentInvoices", { ...fields, ...arrears, schoolId: foreignSchool });
    return { oldClassId, revokedInvoice, foreignInvoice };
  });
  const { previewDocumentedArrearsInvoiceClassRepair, repairDocumentedArrearsInvoiceClass } = internal.functions.billingClassBills;
  const target = { schoolId, invoiceIds: [invoiceId, ordinaryInvoice, revokedInvoice, foreignInvoice] };
  const preview = await f.t.query(previewDocumentedArrearsInvoiceClassRepair, target);
  expect(preview.changes).toEqual([{ invoiceId, invoiceNumber: "OF-STALE", oldClassId, newClassId: classId }]);
  expect(preview.skipped.map(row => row.invoiceId)).toEqual([ordinaryInvoice, revokedInvoice, foreignInvoice]);
  expect(await f.invoice(invoiceId)).toMatchObject({ classId: oldClassId });
  const args = { ...target, reason: "Repair class from enrollment history" };
  expect(await f.t.mutation(repairDocumentedArrearsInvoiceClass, args)).toEqual({ repaired: preview.changes, skipped: preview.skipped });
  const fixed = await f.invoice(invoiceId);
  expect(fixed).toMatchObject({ classId, balanceDue: 100 });
  expect(await f.t.mutation(repairDocumentedArrearsInvoiceClass, args)).toMatchObject({ repaired: [] });
  expect(await f.invoice(invoiceId)).toEqual(fixed);
  await expect(f.t.mutation(repairDocumentedArrearsInvoiceClass, { ...args, invoiceIds: Array(51).fill(invoiceId) })).rejects.toThrow(/1 to 50/);
  const audits = await f.t.run(ctx => ctx.db.query("auditEvents").filter(q => q.eq(q.field("action"), "billing.documented_arrears_class_repaired")).take(2));
  expect(audits).toMatchObject([{ targetId: invoiceId, actorKind: "system", beforeSummary: JSON.stringify({ classId: oldClassId }),
    afterSummary: JSON.stringify({ classId }), safeSummary: JSON.stringify({ invoiceNumber: "OF-STALE", reason: args.reason }) }]);
});

async function enableTestCheckout(f: Awaited<ReturnType<typeof fixture>>) {
  return f.t.run(ctx => ctx.db.insert("schoolBillingSettings", { schoolId: f.schoolId, invoicePrefix: "LEDGER", defaultCurrency: "NGN",
    defaultDueDays: 14, allowOnlinePayments: true, allowManualPayments: true, preferredProvider: "paystack",
    paymentProviderMode: "test", updatedBy: f.adminId, createdAt: 1, updatedAt: 1 }));
}

test("billing class links use reporting authority and the exact invoice scope", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId } = f;
  const query = finance.billing.getBillingClassContext;
  const tuple = { schoolId, classId, sessionId, termId };
  await expect(f.maker.query(query, tuple)).resolves.toEqual({ className: "Primary 1", sessionName: "2026/2027", termName: "First Term" });
  await expect(f.parent.query(query, tuple)).rejects.toThrow();
  await expect(f.maker.query(query, { ...tuple, schoolId: await f.otherSchool() })).rejects.toThrow();
  const anotherSession = await f.t.run(ctx => ctx.db.insert("academicSessions", {
    schoolId, name: "Another year", isActive: false, startDate: 1, endDate: 2, createdAt: 1, updatedAt: 1,
  }));
  await expect(f.maker.query(query, { ...tuple, sessionId: anotherSession })).resolves.toBeNull();
  const dashboard = await f.maker.query(finance.billing.getBillingDashboard, { classId, sessionId, termId });
  expect(dashboard.invoices.map(row => row.invoice._id).sort()).toEqual([...f.invoiceIds].sort());
});

test("class payments project only in-scope allocations even when the receipt anchor is in another class", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId } = f;
  await f.t.run(async ctx => {
    const otherClass = await ctx.db.insert("classes", { schoolId, name: "Primary 2", gradeName: "Primary 2", level: "Primary", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch("studentInvoices", f.invoiceIds[0], { classId: otherClass });
    const paymentId = await ctx.db.insert("billingPayments", { schoolId, invoiceId: f.invoiceIds[0], reference: "SPLIT-1", gatewayReference: "GATEWAY-1", paymentMethod: "online",
      amountReceived: 100, amountApplied: 80, unappliedAmount: 20, status: "successful", applicationStatus: "partial",
      allocationSplit: [{ invoiceId: f.invoiceIds[0], invoiceNumber: "V1-0", amountMinor: 5500 }, { invoiceId: f.invoiceIds[1], invoiceNumber: "V1-1", amountMinor: 2500 }],
      receivedAt: 1, recordedBy: f.adminId, reconciliationStatus: "unreconciled", reconciledBy: null, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("paymentAllocations", { schoolId, invoiceId: f.invoiceIds[1], paymentId, amountApplied: 25, createdAt: 1, createdBy: f.adminId });
    await ctx.db.patch("studentInvoices", f.invoiceIds[1], { amountPaid: 25, balanceDue: 75, status: "partially_paid" });
  });
  const query = finance.billing.listClassBillingPayments;
  const args = { schoolId, classId, sessionId, termId, paginationOpts };
  const result = await f.maker.query(query, args);
  expect(result.page).toHaveLength(1);
  expect(result.page[0]).toMatchObject({ reference: "SPLIT-1", reversed: false,
    allocations: [{ invoiceNumber: "V1-1", currency: "NGN", amountMinor: 2500 }] });
  expect(result.page[0]).not.toHaveProperty("amountReceived");
  expect((await f.maker.query(query, { ...args, search: "V1-0" })).page).toEqual([]);
  expect((await f.maker.query(query, { ...args, search: "gateway-1" })).page).toHaveLength(1);
  await expect(f.maker.query(query, { ...args, schoolId: await f.otherSchool() })).rejects.toThrow();
  await expect(f.parent.query(query, args)).rejects.toThrow();
  const studentFees = finance.billingCollections.getStudentTermFees;
  const feeScope = { schoolId, sessionId, termId, studentId: f.studentIds[1], currency: "NGN" };
  const fees = await f.maker.query(studentFees, feeScope);
  expect(fees.invoices.map(row => row.number)).toEqual(["V1-1"]);
  expect(fees.payments).toEqual([{ id: expect.any(String), reference: "SPLIT-1", receivedAt: 1, amountMinor: 2500 }]);
  expect(fees.totals).toMatchObject({ collectedMinor: 2500, unpaidMinor: 7500 });
  const otherTerm = await f.t.run(ctx => ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Second Term",
    startDate: f.dueDate + 1, endDate: f.dueDate + 2, isActive: false, createdAt: 1, updatedAt: 1 }));
  expect(await f.maker.query(studentFees, { ...feeScope, termId: otherTerm })).toMatchObject({ invoices: [], payments: [] });
  await expect(f.parent.query(studentFees, feeScope)).rejects.toThrow();
  await expect(f.maker.query(studentFees, { ...feeScope, schoolId: await f.otherSchool() })).rejects.toThrow();
  await f.t.run(ctx => ctx.db.patch("schools", schoolId, { features: { ...ALL_SCHOOL_MODULE_FEATURES, collectionsV2: false } }));
  await expect(f.maker.query(studentFees, feeScope)).rejects.toThrow();
});

test("student fees split original bills and sum past-due invoices before discounts and waivers", async () => {
  const f = await fixture();
  const { schoolId, sessionId, termId } = f;
  const [invoiceId] = f.invoiceIds;
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...bill } = invoice;
    await ctx.db.patch("studentInvoices", invoiceId, { subtotal: 100.23, discountAmount: 10.02, waiverAmount: 0.01, totalAmount: 90.20, balanceDue: 90.20 });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "PAST-DUE-1",
      manualOutstandingFee: { sourceReference: "REGISTER-1", asOf: 1 }, subtotal: 40.12, totalAmount: 40.12, balanceDue: 40.12 });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "OF-LEGACY", subtotal: 30.15, totalAmount: 30.15, balanceDue: 30.15 });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "OF-DRAFT", status: "draft" });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "OF-USD", currency: "USD" });
  });
  const { totals } = await f.maker.query(finance.billingCollections.getStudentTermFees, {
    schoolId, sessionId, termId, studentId: f.studentIds[0], currency: "NGN",
  });
  expect(totals).toMatchObject({ termAndRegularBilledMinor: 10023, pastDueBilledMinor: 7027, discountMinor: 1002, expectedMinor: 16047 });
  expect(totals.termAndRegularBilledMinor + totals.pastDueBilledMinor - totals.discountMinor - totals.fundingMinor.waiver).toBe(totals.expectedMinor);
});

test("family term fees sum only issued invoice balances, net bills, and applied payments per student", async () => {
  const f = await fixture();
  const { schoolId, sessionId, termId, studentIds: [anchorStudentId, siblingId], invoiceIds: [anchorInvoiceId, siblingInvoiceId] } = f;
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", anchorInvoiceId);
    if (!invoice) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...bill } = invoice;
    await ctx.db.patch("studentInvoices", anchorInvoiceId, {
      discountAmount: 10, waiverAmount: 5, totalAmount: 85, amountPaid: 35.25, balanceDue: 49.75, status: "partially_paid",
    });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "SECOND-ISSUED", totalAmount: 20.25, subtotal: 20.25, balanceDue: 20.25 });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "DRAFT", status: "draft" });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "CANCELLED", status: "cancelled" });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "OTHER-CURRENCY", currency: "USD" });
    const earlierTerm = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Earlier term",
      startDate: 1, endDate: 2, isActive: false, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("studentInvoices", { ...bill, invoiceNumber: "OTHER-TERM", termId: earlierTerm });
    await ctx.db.patch("studentInvoices", siblingInvoiceId, { status: "cancelled" });
  });
  const query = finance.billingCollections.getFamilyTermAppliedFees;
  const args = { schoolId, anchorStudentId, sessionId, termId, currency: "NGN" };
  const result = await f.maker.query(query, args);
  expect(result.currency).toBe("NGN");
  expect(result.students).toHaveLength(2);
  expect(result.students).toEqual(expect.arrayContaining([
    { studentId: anchorStudentId, hasIssuedInvoices: true, collectedMinor: 3525, outstandingMinor: 7000, billedMinor: 10525 },
    { studentId: siblingId, hasIssuedInvoices: false, collectedMinor: 0, outstandingMinor: 0, billedMinor: 0 },
  ]));
  await expect(f.parent.query(query, args)).rejects.toThrow();
});

test("billing guide reads the selected routing and environment without exposing payout details", async () => {
  const direct = await fixture("mode_a_direct");
  expect(await direct.maker.query(finance.billing.getBillingGuideContext, {})).toEqual({ routingMode: "mode_a_direct", mode: "test",
    onlinePaymentsEnabled: false, partialPaymentsAllowed: true, billingEmailEnabled: false, oldestFirstEnabled: false });
  const split = await fixture("mode_b_split");
  const settingsId = await enableTestCheckout(split);
  await split.t.run(ctx => ctx.db.patch("schoolBillingSettings", settingsId, { paymentProviderMode: "live" }));
  expect(await split.maker.query(finance.billing.getBillingGuideContext, {})).toMatchObject({ routingMode: "mode_b_split", mode: "live", onlinePaymentsEnabled: true });
  expect(Object.keys(await split.maker.query(finance.billing.getBillingGuideContext, {})).sort()).toEqual([
    "billingEmailEnabled", "mode", "oldestFirstEnabled", "onlinePaymentsEnabled", "partialPaymentsAllowed", "routingMode",
  ]);
  await expect(split.parent.query(finance.billing.getBillingGuideContext, {})).rejects.toThrow();
});

test.each(["mode_a_direct", "mode_b_split"] as const)("%s quotes and checkout enforce snapshotted minima, including after reversals", async mode => {
  const f = await fixture(mode);
  await enableTestCheckout(f);
  const [invoiceId] = f.invoiceIds;
  const scope = { schoolId: f.schoolId, invoiceId };
  const quote = (requestedAmount?: number) => f.parent.query(finance.academic.splitBilling.getInvoiceSplitPreview, { invoiceId, requestedAmount });
  const checkout = (requestedAmount?: number) => f.t.query(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, { ...scope, requestedAmount });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { balanceDue: 6000, subtotal: 6000, totalAmount: 6000,
    lineItems: [{ id: "tuition", label: "Tuition", amount: 6000, order: 0, category: "tuition" }], allowPartialPayments: true, firstPaymentMinMinor: 230_000 }));
  expect(await quote()).toMatchObject({ breakdown: { minimumPartialPaymentKobo: 230_000 }, error: null });
  expect(await quote(1500)).toMatchObject({ quote: null, error: expect.stringMatching(/2,300/) });
  await expect(checkout(1500)).rejects.toThrow(/2,300/);
  await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId, requestedAmount: 1500 })).rejects.toThrow(/2,300/);
  expect((await checkout(2300))?.pricing.requestedAmountKobo).toBe(230_000);

  const posted = await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId, amountReceived: 100, reference: "paid-manually", paymentMethod: "cash" });
  expect(posted.invoice.amountPaid).toBe(100);
  expect(await quote()).toMatchObject({ breakdown: { minimumPartialPaymentKobo: 100_000 } });
  expect(await quote(999.99)).toMatchObject({ quote: null });
  await expect(checkout(999.99)).rejects.toThrow(/1,000/);
  expect((await checkout(1000))?.pricing.requestedAmountKobo).toBe(100_000);
  const manualEntry = (await f.ledger()).find(entry => entry.kind === "payment" && entry.invoiceId === invoiceId);
  if (!manualEntry) throw new Error("Missing payment");
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { schoolId: f.schoolId, entryId: manualEntry._id,
    reason: "Correct manual payment", idempotencyKey: "reverse-first-payment" });
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0 });
  await expect(checkout(1000)).rejects.toThrow(/2,300/);

  const sponsor = await f.maker.mutation(finance.billingCredits.recordSponsorCredit, { schoolId: f.schoolId, amountMinor: 100,
    paymentMethod: "cash", reason: "Sponsor deposit", reference: "sponsor-minimum", idempotencyKey: "sponsor-minimum" });
  const allocation = { schoolId: f.schoolId, sponsorCreditId: sponsor, targets: [{ invoiceId, amountMinor: 100 }] };
  const review = await f.maker.query(finance.billingCredits.previewSponsorAllocation, allocation);
  const [entryId] = await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, { ...allocation, reviewedVersion: review.version,
    reason: "Sponsor named learner", idempotencyKey: "sponsor-allocation" });
  expect(await quote(1000)).toMatchObject({ error: null });
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { schoolId: f.schoolId, entryId,
    reason: "Sponsor corrected allocation", idempotencyKey: "reverse-minimum-allocation" });
  expect(await quote(1000)).toMatchObject({ quote: null });

  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { firstPaymentMinMinor: 9_000_000 }));
  expect(await quote()).toMatchObject({ breakdown: { minimumPartialPaymentKobo: null }, error: null });
  expect((await checkout())?.pricing.breakdown.schoolAmountKobo).toBe(600_000);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { allowPartialPayments: false, firstPaymentMinMinor: undefined,
    balanceDue: 1200, totalAmount: 1200, subtotal: 1200 }));
  expect(await quote(1100)).toMatchObject({ allowPartialPayments: false, quote: null });
  await expect(checkout(1100)).rejects.toThrow(/full remaining balance/);
  expect((await checkout())?.pricing.breakdown.schoolAmountKobo).toBe(120_000);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { allowPartialPayments: true, firstPaymentMinMinor: 230_000,
    balanceDue: 395, totalAmount: 395, subtotal: 395 }));
  expect(await quote()).toMatchObject({ breakdown: { minimumPartialPaymentKobo: null }, error: null });
  expect((await checkout())?.pricing.breakdown.schoolAmountKobo).toBe(39_500);
});

test("batch cancellation reviews one issuance, keeps paid and in-flight bills, and replays its exact outcome", async () => {
  const f = await fixture("mode_a_direct");
  await enableTestCheckout(f);
  const [pendingId, paidId] = f.invoiceIds;
  const { batchId, planId, unpaid, draft, other } = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", pendingId);
    if (!invoice?.feePlanId) throw new Error("Missing invoice and plan");
    const { _id, _creationTime, ...fields } = invoice;
    const planId = invoice.feePlanId;
    const batch = { schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, classId: f.classId, feePlanId: planId,
      skippedInvoiceCount: 0, createdAt: 1, updatedAt: 1, createdBy: f.adminId };
    const batchId = await ctx.db.insert("feePlanApplications", { ...batch, studentCount: 4, createdInvoiceCount: 4 });
    const otherClassId = await ctx.db.insert("classes", { schoolId: f.schoolId, name: "Primary 2", gradeName: "Primary 2", level: "Primary", createdAt: 1, updatedAt: 1 });
    const otherBatchId = await ctx.db.insert("feePlanApplications", { ...batch, classId: otherClassId, studentCount: 1, createdInvoiceCount: 1 });
    await ctx.db.patch("studentInvoices", pendingId, { feePlanApplicationId: batchId });
    await ctx.db.patch("studentInvoices", paidId, { feePlanApplicationId: batchId });
    const unpaid = await ctx.db.insert("studentInvoices", { ...fields, feePlanApplicationId: batchId, invoiceNumber: "BATCH-UNPAID" });
    const draft = await ctx.db.insert("studentInvoices", { ...fields, feePlanApplicationId: batchId, invoiceNumber: "BATCH-DRAFT", status: "draft" });
    const other = await ctx.db.insert("studentInvoices", { ...fields, classId: otherClassId, feePlanApplicationId: otherBatchId, invoiceNumber: "OTHER-BATCH" });
    return { batchId, planId, unpaid, draft, other };
  });
  await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId: paidId, amountReceived: 10, reference: "keep-payment", paymentMethod: "cash" });
  const input = { feePlanApplicationId: batchId, sendNotices: true };
  const preview = () => f.maker.query(finance.billing.previewCancelFeePlanBatch, input);
  await expect(f.parent.query(finance.billing.previewCancelFeePlanBatch, input)).rejects.toThrow();
  const initial = await preview();
  expect(initial).toMatchObject({ counts: { cancellable: 3, paid: 1, in_flight: 0 }, noticeCount: 0, noticesAvailable: false });
  const context = await f.t.query(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, { schoolId: f.schoolId, invoiceId: pendingId });
  if (!context) throw new Error("Missing checkout context");
  await f.t.mutation(internal.functions.billing.reserveInvoicePaymentLinkInternal, { schoolId: f.schoolId, invoiceId: pendingId,
    reference: "pending-initialize", quote: context.quote });
  const args = { ...input, reason: "Wrong batch", reviewedVersion: initial.reviewedVersion, idempotencyKey: "cancel-reviewed-batch" };
  await expect(f.maker.mutation(finance.billing.cancelFeePlanBatch, args)).rejects.toThrow(/batch changed/i);
  const updated = await preview();
  expect(updated.counts).toEqual({ cancellable: 2, paid: 1, in_flight: 1, already_cancelled: 0, unchanged: 0 });
  const cancel = { ...args, reviewedVersion: updated.reviewedVersion };
  expect(await f.maker.mutation(finance.billing.cancelFeePlanBatch, cancel)).toEqual({ cancelledCount: 2, noticeCount: 0 });
  expect(await f.maker.mutation(finance.billing.cancelFeePlanBatch, cancel)).toEqual({ cancelledCount: 2, noticeCount: 0 });
  expect(await f.invoice(unpaid)).toMatchObject({ status: "cancelled" });
  expect(await f.invoice(draft)).toMatchObject({ status: "cancelled" });
  expect(await f.invoice(paidId)).toMatchObject({ status: "partially_paid", amountPaid: 10 });
  expect(await f.invoice(pendingId)).toMatchObject({ status: "issued" });
  expect(await f.invoice(other)).toMatchObject({ status: "issued" });
  expect(await f.t.run(ctx => ctx.db.query("commsCampaigns").collect())).toEqual([]);
  expect(await f.t.run(ctx => ctx.db.get("feePlans", planId))).toMatchObject({ isActive: true });
  await f.maker.mutation(finance.billing.archiveFeePlan, { feePlanId: planId });
  expect(await f.invoice(other)).toMatchObject({ status: "issued" });
});

test("Collections term selection is school-scoped and requires finance access", async () => {
  const f = await fixture();
  const otherSchoolId = await f.t.run(async ctx => {
    const term = await ctx.db.get("academicTerms", f.termId);
    if (!term) throw new Error("Missing fixture term");
    const { _id, _creationTime, ...fields } = term;
    await ctx.db.insert("academicTerms", { ...fields, name: "Archived term", isArchived: true });
    return ctx.db.insert("schools", { name: "Other School", slug: "other-school", status: "active", createdAt: 1, updatedAt: 1 });
  });
  await expect(f.maker.query(finance.billingCollections.listCollectionTerms, { schoolId: f.schoolId })).resolves.toEqual({
    currency: "NGN",
    terms: [{ sessionId: f.sessionId, sessionName: "2026/2027", termId: f.termId, termName: "First Term", active: true }],
  });
  await expect(f.parent.query(finance.billingCollections.listCollectionTerms, { schoolId: f.schoolId })).rejects.toThrow();
  await expect(f.maker.query(finance.billingCollections.listCollectionTerms, { schoolId: otherSchoolId })).rejects.toThrow();
});

test("Collections validates the linked class against finance access and the active school", async () => {
  const f = await fixture();
  const endpoint = finance.billingCollections.getCollectionClass;
  const scope = { schoolId: f.schoolId, classId: f.classId };
  await expect(f.maker.query(endpoint, scope)).resolves.toMatchObject({ id: f.classId });
  await expect(f.maker.query(endpoint, { ...scope, classId: "bad link" })).resolves.toBeNull();
  await expect(f.parent.query(endpoint, scope)).rejects.toThrow();
  const otherSchool = await f.otherSchool();
  const otherClass = await f.t.run(async ctx => {
    const row = await ctx.db.get(f.classId);
    if (!row) throw new Error("Missing fixture class");
    const { _id, _creationTime, ...fields } = row;
    await ctx.db.patch(f.classId, { isArchived: true });
    return ctx.db.insert("classes", { ...fields, schoolId: otherSchool });
  });
  await expect(f.maker.query(endpoint, { ...scope, classId: otherClass })).resolves.toBeNull();
  await expect(f.maker.query(endpoint, scope)).resolves.toBeNull();
});

test("outstanding fees review applies kobo oldest-first, binds the whole exact set, and does not post", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const { oldest, next, untouched } = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    const { _id, _creationTime, ...fields } = invoice;
    await ctx.db.patch("studentInvoices", invoiceId, { subtotal: 50_000, totalAmount: 50_000, balanceDue: 50_000 });
    const current = await ctx.db.get("academicTerms", f.termId);
    if (!current) throw new Error("Missing fixture term");
    const { _id: termId, _creationTime: termCreationTime, ...term } = current;
    const prior = await ctx.db.insert("academicTerms", { ...term, name: "Prior term", startDate: current.startDate - 100, endDate: current.startDate - 1, isActive: false });
    const future = await ctx.db.insert("academicTerms", { ...term, name: "Future term", startDate: current.endDate + 1, endDate: current.endDate + 100, isActive: false });
    const addPrior = (invoiceNumber: string, balanceDue: number, dueDate: number) => ctx.db.insert("studentInvoices", {
      ...fields, invoiceNumber, termId: prior, status: "partially_paid", subtotal: 40_000, totalAmount: 40_000,
      amountPaid: 40_000 - balanceDue, balanceDue, dueDate,
    });
    const next = await addPrior("PRIOR-2", 8000, current.startDate - 10);
    const oldest = await addPrior("PRIOR-1", 12_000, current.startDate - 20);
    for (const [i, excluded] of [
      { status: "draft" as const }, { status: "cancelled" as const }, { status: "paid" as const, amountPaid: 100, balanceDue: 0 },
      { termId: future }, { termId: prior, currency: "USD" },
    ].entries()) await ctx.db.insert("studentInvoices", { ...fields, ...excluded, invoiceNumber: `excluded-${i}` });
    const untouched = await ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "CURRENT-2", dueDate: invoice.dueDate + 1 });
    return { oldest, next, untouched };
  });
  const preview = (amountMinor: number) => f.maker.query(finance.billingOutstandingFees.previewOldestFirstPayment, { schoolId: f.schoolId, invoiceId, amountMinor });
  const first = await preview(1_000_000);
  expect(first).toMatchObject({ currency: "NGN", studentId: f.studentIds[0], amountMinor: 1_000_000,
    totalBeforeMinor: 7_010_000, totalAfterMinor: 6_010_000, rows: [
    { invoiceId: oldest, group: "outstanding", beforeMinor: 1_200_000, appliedMinor: 1_000_000, afterMinor: 200_000,
      dueDate: expect.any(Number), sessionName: expect.any(String), manuallyRecorded: false },
    { invoiceId: next, group: "outstanding", beforeMinor: 800_000, appliedMinor: 0 },
    { invoiceId, group: "current", beforeMinor: 5_000_000, appliedMinor: 0 },
    { invoiceId: untouched, group: "current", appliedMinor: 0 },
  ] });
  const split = await preview(2_500_001);
  expect(split.rows.map(row => [row.invoiceId, row.appliedMinor, row.afterMinor])).toEqual([
    [oldest, 1_200_000, 0], [next, 800_000, 0], [invoiceId, 500_001, 4_499_999], [untouched, 0, 10_000],
  ]);
  expect(await preview(2_500_001)).toEqual(split);
  await expect(preview(0.5)).rejects.toThrow(/whole kobo/);
  await expect(preview(7_010_001)).rejects.toThrow(/exceeds the unpaid fees/);
  await expect(f.parent.query(finance.billingOutstandingFees.previewOldestFirstPayment, {
    schoolId: f.schoolId, invoiceId, amountMinor: 1,
  })).rejects.toThrow();
  await f.t.run(ctx => ctx.db.patch("studentInvoices", untouched, { updatedAt: 1, subtotal: 101, totalAmount: 101, balanceDue: 101 }));
  expect((await preview(2_500_001)).reviewedVersion).not.toBe(split.reviewedVersion);
  expect(await f.ledger()).toEqual([]);
  expect(await f.t.run(async ctx => Promise.all([
    ctx.db.query("billingPayments").take(1), ctx.db.query("paymentAllocations").take(1), ctx.db.query("auditEvents").take(1),
  ]))).toEqual([[], [], []]);
});

test("outstanding fees review rejects foreign scope, ambiguous and duplicate bills, and incomplete history", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const preview = (id = invoiceId) => f.maker.query(finance.billingOutstandingFees.previewOldestFirstPayment, { schoolId: f.schoolId, invoiceId: id, amountMinor: 1 });
  const fixtureRows = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    const current = await ctx.db.get("academicTerms", f.termId);
    if (!invoice || !current) throw new Error("Missing fixture bill or term");
    const { _id, _creationTime, ...fields } = invoice;
    const { _id: termId, _creationTime: termCreationTime, ...term } = current;
    const foreignSchool = await ctx.db.insert("schools", { name: "Foreign", slug: "foreign-arrears", status: "active", createdAt: 1, updatedAt: 1 });
    const foreignId = await ctx.db.insert("studentInvoices", { ...fields, schoolId: foreignSchool });
    const overlap = await ctx.db.insert("academicTerms", { ...term, name: "Overlapping term", isActive: false });
    const candidate = await ctx.db.insert("studentInvoices", { ...fields, termId: overlap, invoiceNumber: "Other bill" });
    return { candidate, foreignId, fields };
  });
  await expect(preview(fixtureRows.foreignId)).rejects.toThrow(/Invoice not found/);
  await expect(preview()).rejects.toThrow(/overlapping terms/);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", fixtureRows.candidate, { termId: f.termId, invoiceNumber: fixtureRows.fields.invoiceNumber }));
  await expect(preview()).rejects.toThrow(/duplicate references/);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", fixtureRows.candidate, { sessionId: f.sessionId, amountPaid: 1, invoiceNumber: "Other bill" }));
  await expect(preview()).rejects.toThrow(/inconsistent invoice balances/);
  await f.t.run(async ctx => {
    await ctx.db.patch("studentInvoices", fixtureRows.candidate, { status: "draft" });
    for (let i = 0; i < 99; i++) await ctx.db.insert("studentInvoices", { ...fixtureRows.fields, status: "draft", invoiceNumber: `Draft-${i}` });
  });
  await expect(preview()).rejects.toThrow(/invoice history is too large/);
});

test("an offline Mode A school without Family Portal can review and record documented arrears for a student with no invoice", async () => {
  const f = await fixture("mode_a_direct");
  const features = { ...ALL_SCHOOL_MODULE_FEATURES, familyPortal: false };
  await f.t.run(async ctx => {
    await ctx.db.patch("schools", f.schoolId, { features });
    await ctx.db.delete("studentInvoices", f.invoiceIds[0]);
  });
  const options = finance.billingClassBills.getDocumentedArrearsOptions;
  const selection = { schoolId: f.schoolId, admissionNumber: " student-one " };
  await expect(f.parent.query(options, selection)).rejects.toThrow();
  const result = await f.maker.query(options, selection);
  expect(result).toMatchObject({ student: { id: f.studentIds[0], name: "Student-One" },
    sessions: [{ id: f.sessionId, terms: [{ id: f.termId }] }] });
  const { previewDocumentedArrears, confirmDocumentedArrears } = finance.billingClassBills;
  const args = { schoolId: f.schoolId, studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.termId,
    sourceReference: "REGISTER-NO-INVOICE", asOf: Date.now() - 10_000, dueDate: f.dueDate, amountMinor: 1200, reason: "Verified fees register" };
  vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "false");
  try {
    const preview = await f.maker.query(previewDocumentedArrears, args);
    expect(preview).toMatchObject({ classId: f.classId, existingBills: [], canRecord: true, bankTransferAccount: null });
    const confirmed = { ...args, reviewedVersion: preview.reviewedVersion, confirmedNotAlreadyBilled: true as const, idempotencyKey: "offline-arrears" };
    await expect(f.parent.query(previewDocumentedArrears, args)).rejects.toThrow();
    await expect(f.parent.mutation(confirmDocumentedArrears, confirmed)).rejects.toThrow();
    const otherScope = { schoolId: await f.otherSchool() };
    await expect(f.maker.query(previewDocumentedArrears, { ...args, ...otherScope })).rejects.toThrow();
    await expect(f.maker.mutation(confirmDocumentedArrears, { ...confirmed, ...otherScope })).rejects.toThrow();
    for (const module of ["billing", "collectionsV2"] as const) {
      await f.t.run(ctx => ctx.db.patch("schools", f.schoolId, { features: { ...features, [module]: false } }));
      await expect(f.maker.query(previewDocumentedArrears, args)).rejects.toThrow(/MODULE_DISABLED/);
      await expect(f.maker.mutation(confirmDocumentedArrears, confirmed)).rejects.toThrow(/MODULE_DISABLED/);
    }
    expect(await f.ledger()).toEqual([]);
    await f.t.run(ctx => ctx.db.patch("schools", f.schoolId, { features }));
    await expect(f.maker.mutation(confirmDocumentedArrears, confirmed)).resolves.toMatchObject({ invoiceNumber: expect.stringMatching(/^OF-/) });
    const [charge] = await f.ledger();
    expect(charge).toMatchObject({ kind: "charge", amountMinor: 1200, externalReference: args.sourceReference });
    if (!charge.invoiceId) throw new Error("Missing arrears bill");
    const invoice = await f.invoice(charge.invoiceId);
    expect(invoice).toMatchObject({ classId: f.classId, status: "issued", balanceDue: 12, amountPaid: 0 });
    expect(invoice?.paymentInstructionsSnapshot).toBeUndefined();
    expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(1))).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

test.each(["default", "explicit"] as const)("documented arrears review and snapshot the %s bank account", async choice => {
  const f = await fixture();
  const foreignSchool = await f.otherSchool();
  const { schoolId, sessionId, termId, dueDate } = f;
  const [defaultId, explicitId, inactiveId, wrongCurrencyId, foreignId] = await f.t.run(async ctx => {
    const account = { schoolId, bankName: "Example Bank", accountName: "Ledger School", accountNumber: "1234567890",
      currency: "NGN", status: "active" as const, isDefault: false, createdAt: 1, updatedAt: 1 };
    return [await ctx.db.insert("schoolBankAccounts", { ...account, isDefault: true }),
      await ctx.db.insert("schoolBankAccounts", { ...account, accountNumber: "9876543210", label: "Fees" }),
      await ctx.db.insert("schoolBankAccounts", { ...account, status: "suspended" }),
      await ctx.db.insert("schoolBankAccounts", { ...account, currency: "USD" }),
      await ctx.db.insert("schoolBankAccounts", { ...account, schoolId: foreignSchool })];
  });
  const bankAccountId = choice === "explicit" ? explicitId : undefined;
  const expectedId = bankAccountId ?? defaultId;
  const args = { schoolId, studentId: f.studentIds[0], sessionId, termId, dueDate, bankAccountId,
    sourceReference: "REGISTER-BANK", asOf: Date.now() - 10_000, amountMinor: 1200, reason: "Verified fees register" };
  const preview = (overrides: Partial<typeof args> = {}) =>
    f.maker.query(finance.billingClassBills.previewDocumentedArrears, { ...args, ...overrides });
  const confirm = (reviewedVersion: string, overrides: Partial<typeof args> = {}) =>
    f.maker.mutation(finance.billingClassBills.confirmDocumentedArrears, { ...args, ...overrides, reviewedVersion,
      confirmedNotAlreadyBilled: true, idempotencyKey: "arrears-bank" });
  const review = await preview();
  expect(review.bankTransferAccount).toMatchObject({ bankAccountId: expectedId, bankName: "Example Bank",
    maskedAccountNumber: choice === "default" ? "***-****-7890" : "***-****-3210", isDefault: choice === "default" });
  expect(review.bankTransferAccount).not.toHaveProperty("accountNumber");
  for (const invalidId of [inactiveId, wrongCurrencyId, foreignId]) {
    await expect(preview({ bankAccountId: invalidId })).rejects.toThrow(/Select an active school account/);
    await expect(confirm(review.reviewedVersion, { bankAccountId: invalidId })).rejects.toThrow(/Select an active school account/);
  }
  if (choice === "default") {
    await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", defaultId, { status: "suspended" }));
    await expect(preview()).rejects.toThrow(/Select an active school account/);
    await expect(confirm(review.reviewedVersion)).rejects.toThrow(/Select an active school account/);
  }
  await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", expectedId, { accountNumber: "1111222233", status: "active" }));
  await expect(confirm(review.reviewedVersion)).rejects.toThrow(/bank transfer details were updated/);
  expect(await f.ledger()).toEqual([]);
  await confirm((await preview()).reviewedVersion);
  const [entry] = await f.ledger();
  if (!entry.invoiceId) throw new Error("Missing arrears bill");
  expect((await f.invoice(entry.invoiceId))?.paymentInstructionsSnapshot).toMatchObject({
    bankAccountId: expectedId, accountNumber: "1111222233", currency: "NGN",
  });
});

test("documented arrears options search by name, admission number and class within the school", async () => {
  const f = await fixture();
  const foreignSchool = await f.otherSchool();
  const { schoolId, classId, studentIds } = f;
  await f.t.run(async ctx => {
    const [first, second] = await Promise.all(studentIds.map(id => ctx.db.get("students", id)));
    if (!first || !second) throw new Error("Missing student fixtures");
    await ctx.db.patch("users", first.userId, { name: "Zara Lillian Okafor", firstName: "Zara", middleName: "Lillian", lastName: "Okafor" });
    await ctx.db.patch("users", second.userId, { name: "Ada Okafor" });
    const times = { createdAt: 1, updatedAt: 1 };
    const otherClassId = await ctx.db.insert("classes", { schoolId: foreignSchool, name: "Primary 1", gradeName: "Primary 1", level: "Primary", ...times });
    const otherUserId = await ctx.db.insert("users", { schoolId: foreignSchool, role: "student", name: "Farah Okafor", email: "farah@example.test", authId: "farah", ...times });
    const row = { schoolId, classId, userId: first.userId, ...times };
    await ctx.db.insert("students", { ...row, admissionNumber: "student-archived", isArchived: true });
    await ctx.db.insert("students", { ...row, admissionNumber: "student-foreign", schoolId: foreignSchool, classId: otherClassId, userId: otherUserId });
    await ctx.db.insert("students", { ...row, admissionNumber: "student-foreign-user", userId: otherUserId });
    await ctx.db.insert("students", { ...row, admissionNumber: "student-foreign-class", classId: otherClassId });
  });
  const options = finance.billingClassBills.getDocumentedArrearsOptions;
  const search = async (value: string) => (await f.maker.query(options, { schoolId, search: value })).students.map(row => row.id);
  await expect(search("  LILL OKAF  ")).resolves.toEqual([studentIds[0]]);
  await expect(search("udent-on")).resolves.toEqual([studentIds[0]]);
  await expect(search("primary 1")).resolves.toEqual([studentIds[1], studentIds[0]]);
  await expect(search("primary 1 lill")).resolves.toEqual([studentIds[0]]);
  await expect(search("student-one")).resolves.toEqual([studentIds[0]]);
  await expect(search("STUDENT-ONE")).resolves.toEqual([studentIds[0]]);
  await expect(search("o")).resolves.toEqual([]);
  await expect(f.maker.query(options, { schoolId, search: "Lillian", includePeriods: false })).resolves.toMatchObject({
    sessions: [], periodsUnavailable: false, students: [{ id: studentIds[0] }],
  });
  await expect(f.maker.query(options, { schoolId, admissionNumber: " student-one " })).resolves.toMatchObject({
    student: { id: studentIds[0] }, students: [{ id: studentIds[0] }],
  });
  await expect(f.parent.query(options, { schoolId, search: "Okafor" })).rejects.toThrow();
});

test("documented arrears search, review and Collections use the billed session's promoted class", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId, adminId } = f;
  const times = { createdAt: 1, updatedAt: 1 };
  const next = await f.t.run(async ctx => {
    await ctx.db.patch("academicSessions", sessionId, { isActive: false });
    const dates = { startDate: f.dueDate + 1, endDate: f.dueDate + 86400000, isActive: true, ...times };
    const nextSession = await ctx.db.insert("academicSessions", { schoolId, name: "2027/2028", ...dates });
    const nextTerm = await ctx.db.insert("academicTerms", { schoolId, sessionId: nextSession, name: "First Term", ...dates });
    for (let i = 3; i <= 8; i++) {
      await ctx.db.insert("classes", { schoolId, name: `Junior ${i}`, gradeName: `Junior ${i}`, level: "Junior", ...times });
    }
    const nextClass = await ctx.db.insert("classes", { schoolId, name: "Junior Two", gradeName: "Junior Two", level: "Junior", ...times });
    const userId = await ctx.db.insert("users", { schoolId, role: "student", name: "Zara Okafor", email: "zara@example.test", authId: "zara", ...times });
    // The promoted student must be discoverable beyond the bounded directory sample.
    for (let i = 0; i < 400; i++) {
      await ctx.db.insert("students", { schoolId, classId, userId, admissionNumber: `archived-${i}`, isArchived: true, ...times });
    }
    const studentId = await ctx.db.insert("students", { schoolId, classId, userId, admissionNumber: "PROMOTED", ...times });
    return { nextSession, nextTerm, nextClass, studentId };
  });
  const { getDocumentedArrearsOptions, previewDocumentedArrears, confirmDocumentedArrears } = finance.billingClassBills;
  const scope = { schoolId, sessionId: next.nextSession, termId: next.nextTerm };
  const args = { ...scope, studentId: next.studentId, sourceReference: "PROMOTED-ARREARS",
    asOf: Date.now() - 10_000, dueDate: f.dueDate, amountMinor: 1200, reason: "Verified fees register" };
  const staleReview = await f.maker.query(previewDocumentedArrears, args);
  expect(staleReview.classId).toBe(classId);
  await f.t.run(ctx => ctx.db.insert("studentPromotions", {
    schoolId, studentId: next.studentId, fromClassId: classId, toClassId: next.nextClass, fromSessionId: sessionId,
    toSessionId: next.nextSession, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0, batchKey: "promotion",
    createdAt: 1, createdBy: adminId,
  }));
  const search = { schoolId, includePeriods: false, search: "Junior Two" };
  const match = { id: next.studentId, className: "Junior Two" };
  await expect(f.maker.query(getDocumentedArrearsOptions, search)).resolves.toMatchObject({ students: [match] });
  await expect(f.maker.query(getDocumentedArrearsOptions, { ...search, sessionId: next.nextSession })).resolves
    .toMatchObject({ students: [match] });
  await expect(f.maker.query(getDocumentedArrearsOptions, { ...search, sessionId })).resolves.toMatchObject({ students: [] });
  const otherSchool = await f.otherSchool();
  const foreignSession = await f.t.run(ctx => ctx.db.insert("academicSessions", {
    schoolId: otherSchool, name: "Other session", startDate: 1, endDate: 2, isActive: true, ...times,
  }));
  await expect(f.maker.query(getDocumentedArrearsOptions, { ...search, sessionId: foreignSession })).rejects.toThrow(/session in this school/);
  const confirm = (reviewedVersion: string) => f.maker.mutation(confirmDocumentedArrears, {
    ...args, reviewedVersion, confirmedNotAlreadyBilled: true, idempotencyKey: "promoted-arrears",
  });
  await expect(confirm(staleReview.reviewedVersion)).rejects.toThrow(/Review again/);
  const review = await f.maker.query(previewDocumentedArrears, args);
  expect(review.classId).toBe(next.nextClass);
  await confirm(review.reviewedVersion);
  const [charge] = await f.ledger();
  if (!charge.invoiceId) throw new Error("Missing arrears bill");
  expect(await f.invoice(charge.invoiceId)).toMatchObject({ ...scope, classId: next.nextClass });
  const overview = finance.billingCollections.getCollectionsOverview;
  const collections = { ...scope, currency: "NGN" };
  await expect(f.maker.query(overview, { ...collections, classId: next.nextClass })).resolves.toMatchObject({
    classes: [{ classId: next.nextClass }], students: [{ studentId: next.studentId }],
  });
  await expect(f.maker.query(overview, { ...collections, classId })).resolves.toMatchObject({ students: [] });

  await f.t.run(ctx => ctx.db.patch("students", next.studentId, { classId: next.nextClass }));
  await expect(f.maker.query(previewDocumentedArrears, { ...args, sessionId, termId, sourceReference: "PRIOR-ARREARS" }))
    .resolves.toMatchObject({ classId });
  await expect(f.maker.query(getDocumentedArrearsOptions, { schoolId, sessionId, admissionNumber: "PROMOTED", search: "" }))
    .resolves.toMatchObject({ student: { id: next.studentId, className: "Primary 1" } });
});

test("documented arrears post one charge, keep both references and reject duplicate or stale records", async () => {
  const f = await fixture();
  const args = { schoolId: f.schoolId, studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.termId,
    sourceReference: "REGISTER-14", asOf: Date.now() - 10_000, dueDate: f.dueDate, amountMinor: 1200, reason: "Verified fees register" };
  const preview = (overrides: Partial<typeof args> = {}) => f.maker.query(finance.billingClassBills.previewDocumentedArrears, { ...args, ...overrides });
  const initial = await preview();
  expect(initial.existingBills).toMatchObject([{ invoiceId: f.invoiceIds[0], invoiceNumber: "V1-0", balanceDue: 100 }]);
  expect(await f.ledger()).toEqual([]);
  await expect(preview({ sourceReference: "v1-0" })).rejects.toThrow(/already appears/);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.invoiceIds[0], { dueDate: f.dueDate + 1, updatedAt: 2 }));
  const mutation = internal.functions.billingClassBills.recordDocumentedArrears;
  const write = { ...args, confirmedNotAlreadyBilled: true as const, idempotencyKey: "arrears-1", reviewedVersion: initial.reviewedVersion };
  await expect(f.maker.mutation(mutation, write)).rejects.toThrow(/existing fees changed/);
  await expect(f.parent.mutation(mutation, write)).rejects.toThrow();
  const reviewed = { ...write, reviewedVersion: (await preview()).reviewedVersion };
  const [entryId] = await f.maker.mutation(mutation, reviewed);
  expect(await f.maker.mutation(mutation, reviewed)).toEqual([entryId]);
  await expect(f.maker.mutation(mutation, { ...reviewed, amountMinor: 1300 })).rejects.toThrow(/different details/);
  await expect(preview({ sourceReference: " register-14 " })).rejects.toThrow(/already appears/);
  const [entry] = await f.ledger();
  expect(entry).toMatchObject({ _id: entryId, kind: "charge", amountMinor: 1200, externalReference: "REGISTER-14", reason: args.reason });
  if (!entry.invoiceId) throw new Error("Missing charge invoice");
  expect(await f.invoice(entry.invoiceId)).toMatchObject({ invoiceNumber: expect.stringMatching(/^OF-/),
    feePlanNameSnapshot: "Manually recorded fees", manualOutstandingFee: { sourceReference: "REGISTER-14", asOf: args.asOf },
    balanceDue: 12, amountPaid: 0 });
  expect(await f.invoice(f.invoiceIds[0])).toMatchObject({ balanceDue: 100, amountPaid: 0 });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(1))).toEqual([]);
});

test("arrears references are claimed school-wide and released atomically when an unpaid bill is cancelled", async () => {
  const f = await fixture();
  const { schoolId, sessionId, termId, dueDate } = f;
  const arrears = finance.billingClassBills;
  const billing = finance.billing;
  const args = { schoolId, sessionId, termId, dueDate, studentId: f.studentIds[0], sourceReference: "REG-REUSE",
    asOf: Date.now() - 10_000, amountMinor: 1200, reason: "Verified fees register" };
  const second = { ...args, studentId: f.studentIds[1], sourceReference: " reg-reuse " };
  const check = (studentId: Id<"students">, sourceReference: string) => f.maker.query(arrears.checkDocumentedArrearsReference,
    { schoolId, studentId, sourceReference });
  expect(await check(second.studentId, "v1-0")).toEqual({ available: false });
  await expect(f.maker.query(arrears.previewDocumentedArrears, { ...second, sourceReference: "v1-0" })).rejects.toThrow(/already appears/);
  expect(await check(second.studentId, second.sourceReference)).toEqual({ available: true });
  const firstPreview = await f.maker.query(arrears.previewDocumentedArrears, args);
  const secondPreview = await f.maker.query(arrears.previewDocumentedArrears, second);
  const record = (input: typeof args, reviewedVersion: string, idempotencyKey: string) =>
    f.maker.mutation(arrears.confirmDocumentedArrears, { ...input, reviewedVersion, idempotencyKey, confirmedNotAlreadyBilled: true });
  const recorded = await record(args, firstPreview.reviewedVersion, "first-record");
  expect(await check(second.studentId, second.sourceReference)).toEqual({ available: false });
  await expect(f.maker.query(arrears.previewDocumentedArrears, second)).rejects.toThrow(/already appears/);
  await expect(record(second, secondPreview.reviewedVersion, "corrected-record")).rejects.toThrow(/already appears/);

  const [charge] = await f.ledger();
  if (!charge.invoiceId) throw new Error("Missing arrears bill");
  const target = { schoolId, invoiceId: charge.invoiceId };
  const preview = await f.maker.query(billing.previewCancelSingleInvoice, target);
  expect(preview).toMatchObject({ blockedReason: null, invoiceNumber: recorded.invoiceNumber, sourceReference: args.sourceReference });
  const cancel = { ...target, reason: "Entered by mistake", reviewedVersion: preview.reviewedVersion, idempotencyKey: "cancel-first-record" };
  await expect(f.parent.query(billing.previewCancelSingleInvoice, target)).rejects.toThrow();
  await expect(f.parent.query(arrears.checkDocumentedArrearsReference, { schoolId, studentId: args.studentId, sourceReference: args.sourceReference })).rejects.toThrow();
  await expect(f.parent.mutation(billing.cancelSingleInvoice, cancel)).rejects.toThrow();
  await expect(f.maker.query(billing.previewCancelSingleInvoice, { ...target, schoolId: await f.otherSchool() })).rejects.toThrow();
  // A managed Principal with invoice authority does not need the separate fee-plan capability.
  await f.t.run(async ctx => {
    const token = identity("checker").tokenIdentifier;
    const user = await ctx.db.query("users").withIndex("by_auth_token_identifier", q => q.eq("authTokenIdentifier", token)).first();
    if (!user) throw new Error("Missing checker user");
    const personId = await ctx.db.insert("persons", { authTokenIdentifier: token, name: "Principal", email: user.email,
      status: "active", identityReconciliationState: "resolved", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch("users", user._id, { personId });
    const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: user._id,
      displayTitle: "Principal", status: "active", isDefaultBranch: true, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "finance.invoices.issue", reason: "Billing authority", grantedAt: 1 });
  });
  expect(await f.checker.query(billing.previewCancelSingleInvoice, target)).toEqual(preview);
  expect(await f.checker.mutation(billing.cancelSingleInvoice, cancel)).toEqual({ cancelled: true });
  expect(await f.checker.mutation(billing.cancelSingleInvoice, cancel)).toEqual({ cancelled: true });
  await expect(f.parent.mutation(billing.cancelSingleInvoice, cancel)).rejects.toThrow();
  await expect(f.maker.mutation(billing.cancelSingleInvoice, { ...cancel, reason: "Different reason" })).rejects.toThrow(/different details/);
  expect(await f.invoice(target.invoiceId)).toMatchObject({ status: "cancelled", revokedBy: expect.any(String),
    revokedAt: expect.any(Number), revocationReason: cancel.reason, manualOutstandingFee: { sourceReference: args.sourceReference } });
  expect(await f.ledger()).toMatchObject([charge, { kind: "adjustment", amountMinor: -1200, invoiceId: target.invoiceId }]);
  expect(await f.t.run(async ctx => (await ctx.db.query("auditEvents").collect()).filter(row => row.action === "cancel_single_invoice")))
    .toMatchObject([{ targetId: target.invoiceId, outcome: "success" }]);
  expect(await check(args.studentId, args.sourceReference)).toEqual({ available: true });
  expect(await check(second.studentId, recorded.invoiceNumber)).toEqual({ available: true });
  expect((await f.maker.query(arrears.previewDocumentedArrears, args)).existingBills.map(bill => bill.invoiceId)).not.toContain(target.invoiceId);
  await record(second, secondPreview.reviewedVersion, "corrected-record");
  expect(await f.t.run(ctx => ctx.db.query("documentedArrearsReferences").collect())).toMatchObject([
    { invoiceId: target.invoiceId, normalizedReference: "reg-reuse", status: "released" },
    { normalizedReference: "reg-reuse", status: "active" },
  ]);
  expect(await check(args.studentId, args.sourceReference)).toEqual({ available: false });
});

test("single bill cancellation rechecks a reviewed ad hoc bill and blocks payments, checkouts, reductions and fee plans", async () => {
  const f = await fixture("mode_a_direct");
  await enableTestCheckout(f);
  const { schoolId, classId, sessionId, termId, dueDate } = f;
  const billing = finance.billing;
  const entries = await f.maker.mutation(finance.billingClassBills.issueAdHocClassBill, { schoolId, classId, sessionId, termId, dueDate,
    studentIds: f.studentIds, name: "School trip", lineItems: [{ label: "Transport", amountMinor: 1200, category: "transport" }], idempotencyKey: "school-trip" });
  const [paidId, pendingId] = await f.t.run(async ctx => Promise.all(entries.map(async id => (await ctx.db.get("ledgerEntries", id))?.invoiceId)));
  if (!paidId || !pendingId) throw new Error("Missing ad hoc bills");
  const preview = (invoiceId: Id<"studentInvoices">) => f.maker.query(billing.previewCancelSingleInvoice, { schoolId, invoiceId });
  const cancel = (invoiceId: Id<"studentInvoices">, reviewedVersion: string) => f.maker.mutation(billing.cancelSingleInvoice,
    { schoolId, invoiceId, reviewedVersion, reason: "Wrong charge", idempotencyKey: `cancel-${invoiceId}` });
  expect((await preview(f.invoiceIds[0])).blockedReason).toMatch(/only individual/i);
  const initialPaid = await preview(paidId);
  const initialPending = await preview(pendingId);
  expect(initialPending.blockedReason).toBeNull();
  await f.t.run(ctx => ctx.db.patch("studentInvoices", pendingId, { discountAmount: 1, totalAmount: 11, balanceDue: 11 }));
  const reduced = await preview(pendingId);
  expect(reduced.blockedReason).toMatch(/fee reduction/i);
  await expect(cancel(pendingId, reduced.reviewedVersion)).rejects.toThrow(/fee reduction/i);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", pendingId, { discountAmount: 0, totalAmount: 12, balanceDue: 12 }));
  await f.maker.mutation(billing.recordManualPayment, { invoiceId: paidId, amountReceived: 12, reference: "trip-payment", paymentMethod: "cash" });
  const ctx = await f.t.query(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, { schoolId, invoiceId: pendingId });
  if (!ctx) throw new Error("Missing checkout context");
  await f.t.mutation(internal.functions.billing.reserveInvoicePaymentLinkInternal, { schoolId, invoiceId: pendingId,
    quote: ctx.quote, reference: "pending-trip" });
  await expect(cancel(paidId, initialPaid.reviewedVersion)).rejects.toThrow(/bill or its payments changed/i);
  await expect(cancel(pendingId, initialPending.reviewedVersion)).rejects.toThrow(/bill or its payments changed/i);
  for (const [id, message] of [[paidId, /payment on record/i], [pendingId, /payment may still be in progress/i]] as const) {
    const blocked = await preview(id);
    expect(blocked.blockedReason).toMatch(message);
    await expect(cancel(id, blocked.reviewedVersion)).rejects.toThrow(message);
  }
  expect(await f.invoice(paidId)).toMatchObject({ status: "paid" });
  expect(await f.invoice(pendingId)).toMatchObject({ status: "issued" });
});

test("single bill cancellation blocks an oldest-first checkout stored on another session's bill", async () => {
  const f = await fixture();
  const { schoolId } = f;
  const [invoiceId] = f.invoiceIds;
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    await ctx.db.patch("studentInvoices", invoiceId, {
      manualOutstandingFee: { sourceReference: "REG-OLD", asOf: 1 },
      lineItems: [baseTuition, optionalCardigan],
    });
    const dates = { startDate: f.dueDate + 1, endDate: f.dueDate + 1000, isActive: false, createdAt: 1, updatedAt: 1 };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Next year", ...dates });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Next term", ...dates });
    const { _id, _creationTime, ...fields } = invoice;
    const anchorId = await ctx.db.insert("studentInvoices", { ...fields, sessionId, termId, invoiceNumber: "NEWER-BILL" });
    await ctx.db.insert("billingPaymentAttempts", { schoolId, invoiceId: anchorId, provider: "paystack", providerMode: "test",
      reference: "pending-oldest-first", amount: 150, currency: "NGN", status: "link_generated", reconciliationSource: null,
      gatewayReference: null, authorizationUrl: null, accessCode: null, checkoutPayload: {}, callbackUrl: null, paymentId: null,
      gatewayEventId: null, lastCheckedAt: null, resolvedAt: null, resolutionMessage: null, createdAt: 1, updatedAt: 1,
      oldestFirstReview: { amountMinor: 15_000, reviewedVersion: "frozen", scopeInvoiceId: anchorId,
        multiBucket: true, sessionId, termId, studentId: invoice.studentId } });
  });
  const preview = await f.maker.query(finance.billing.previewCancelSingleInvoice, { schoolId, invoiceId });
  expect(preview.blockedReason).toMatch(/payment may still be in progress/i);
  await expect(f.maker.mutation(finance.billing.cancelSingleInvoice, { schoolId, invoiceId, reason: "Wrong charge",
    reviewedVersion: preview.reviewedVersion, idempotencyKey: "blocked-by-checkout" })).rejects.toThrow(/payment may still be in progress/i);
  await expect(f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem,
    { invoiceId, lineItemId: optionalCardigan.id, isSelected: true })).rejects.toThrow(/payment may still be in progress/i);
});

test("one attempt-bound settlement posts an immutable split and reverses the remainder after a partial refund", async () => {
  const f = await fixture("mode_a_direct");
  const [invoiceId] = f.invoiceIds;
  const olderBill = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    const { _id, _creationTime, ...fields } = invoice;
    return ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "OLD", dueDate: invoice.dueDate - 1 });
  });
  const amountMinor = 15_002;
  const reference = "original-verified-ref";
  const quote = () => f.maker.query(finance.billingOutstandingFees.previewOldestFirstPayment, { schoolId: f.schoolId, invoiceId, amountMinor });
  const { reviewedVersion } = await quote();
  const open = internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal;
  const attemptInput = { schoolId: f.schoolId, invoiceId, reference, provider: "paystack" as const, providerMode: "test" as const,
    currency: "NGN", checkoutPayload: {}, status: "link_generated" as const, schoolAmountKobo: amountMinor, amount: 150.02,
    grossAmountKobo: amountMinor, billingPeriodKey: `term:${f.termId}`,
    oldestFirstReview: { amountMinor, reviewedVersion, studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.termId } };
  await expect(f.t.mutation(open, { ...attemptInput, oldestFirstReview: { ...attemptInput.oldestFirstReview, reviewedVersion: "not-current" } }))
    .rejects.toThrow(/reviewed fee split changed/);
  const attempt = await f.t.mutation(open, attemptInput);
  const post = (key = "verified-event", providerMode: "test" | "live" = "test") => f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    return postLedgerEntry(ctx, { kind: "payment", schoolId: f.schoolId, invoice, provider: "paystack", providerMode,
      externalSettlementRef: reference, amountMinor, fundingSource: "family", oldestFirstAttemptId: attempt._id,
      actor: { role: "paystack" }, reason: "Synthetic verified payment", idempotencyKey: key, request: JSON.stringify([reference, amountMinor, providerMode]),
      allowUnapplied: true, receipt: { reference, paymentMethod: "online", receivedAt: 1, reconciliationStatus: "reconciled" } });
  });
  await expect(post("wrong-mode", "live")).rejects.toThrow(/does not match/);
  // Change a reviewed row before applying. No receipt, allocation or opening balance may survive a stale request.
  const old = await f.invoice(olderBill);
  if (!old) throw new Error("Missing fixture bill");
  await f.t.run(ctx => ctx.db.patch("studentInvoices", olderBill, { updatedAt: old.updatedAt + 1 }));
  await expect(post()).rejects.toThrow(/reviewed fee split changed/);
  expect(await f.ledger()).toEqual([]);
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(1))).toEqual([]);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", olderBill, { updatedAt: old.updatedAt }));
  const event = gatewayEvent(f.schoolId, reference, amountMinor, invoiceId);
  const posted = await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event);
  expect(posted.payment).toMatchObject({ reference, allocationSplit: [
    { invoiceId: olderBill, invoiceNumber: "OLD", amountMinor: 10_000 }, { invoiceId, invoiceNumber: "V1-0", amountMinor: 5002 },
  ] });
  expect((await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] })).payments)
    .toMatchObject([{ reference, allocationSplit: posted.payment?.allocationSplit }]);
  const statementScope = { schoolId: f.schoolId, invoiceId };
  const statement = () => f.maker.query(finance.billing.getPrintableStudentStatement, statementScope);
  await expect(f.parent.query(finance.billing.getPrintableStudentStatement, statementScope)).rejects.toThrow();
  await expect(f.maker.query(finance.billing.getPrintableStudentStatement, { ...statementScope, schoolId: await f.otherSchool() })).rejects.toThrow();
  const printed = await statement();
  expect(printed.reconciled).toBe(true);
  expect(printed.invoices).toHaveLength(2);
  expect(printed.activity).toMatchObject([{ kind: "Payment", reference, invoiceNumbers: ["OLD", "V1-0"], amountMinor }]);
  expect((await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event)).payment?._id).toBe(posted.payment?._id);
  expect((await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, { ...event, eventId: "return-after-webhook" })).payment?._id).toBe(posted.payment?._id);
  const originalPayment = (await f.ledger()).find(entry => entry.kind === "payment");
  if (!originalPayment) throw new Error("Missing original ledger entry");
  const entryId = originalPayment._id;
  const [receipt] = await f.t.run(ctx => ctx.db.query("billingPayments").take(2));
  expect(receipt).toMatchObject({ reference, amountApplied: 150.02, amountReceived: 150.02 });
  expect(await f.t.run(ctx => ctx.db.query("paymentAllocations").withIndex("by_payment", q => q.eq("paymentId", receipt._id)).take(3)))
    .toMatchObject([{ invoiceId: olderBill, amountApplied: 100 }, { invoiceId, amountApplied: 50.02 }]);
  const original = await f.t.run(ctx => ctx.db.get("ledgerEntries", entryId));
  expect(original).toMatchObject({ paymentId: receipt._id, allocationSplit: [
    { invoiceId: olderBill, invoiceNumber: "OLD", amountMinor: 10_000 }, { invoiceId, invoiceNumber: "V1-0", amountMinor: 5002 },
  ] });
  const correction = { schoolId: f.schoolId, reversesEntryId: entryId, actor: { role: "paystack" }, reason: "Synthetic correction" };
  await f.t.run(ctx => postLedgerEntry(ctx, { ...correction, kind: "payment_refund", cumulativeRefundMinor: 5001,
    idempotencyKey: "refund", request: "refund" }));
  expect(await f.invoice(olderBill)).toMatchObject({ balanceDue: 0 });
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 99.99 });
  const previewReversal = () => f.checker.query(finance.billingCredits.previewLedgerReversal, { schoolId: f.schoolId, entryId });
  expect(await previewReversal()).toMatchObject({ invoiceBalanceChangeMinor: null, invoiceBalanceChanges: [
    { invoiceId: olderBill, changeMinor: 10_000 }, { invoiceId, changeMinor: 1 },
  ] });
  const reversal = { schoolId: f.schoolId, entryId, idempotencyKey: "reverse", reason: "Remaining amount reversed" };
  const reversalId = await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reversal);
  expect(await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reversal)).toBe(reversalId);
  expect(await f.invoice(olderBill)).toMatchObject({ balanceDue: 100 });
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 100 });
  expect(await previewReversal()).toMatchObject({ alreadyReversed: true, invoiceBalanceChanges: [] });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(2))).toEqual([receipt]);
  expect(await f.t.run(ctx => ctx.db.get("ledgerEntries", entryId))).toEqual(original);
  await expect(statement()).resolves.toMatchObject({ reconciled: true, activity: [
    { kind: "Payment", amountMinor: 15_002 }, { kind: "Refund", amountMinor: -5001, invoiceNumbers: ["V1-0"] },
    { kind: "Reversal", amountMinor: -10_001, invoiceNumbers: ["OLD", "V1-0"] },
  ] });
  // Even an offsetting pair of import discrepancies cannot pass account reconciliation.
  await f.t.run(async ctx => {
    await ctx.db.patch("studentInvoices", invoiceId, { balanceDue: 99 });
    await ctx.db.patch("studentInvoices", olderBill, { balanceDue: 101 });
  });
  await expect(statement()).resolves.toMatchObject({ reconciled: false });
});

test("a verified stale checkout stays unapplied until an authorized fresh split review posts the original reference", async () => {
  const f = await fixture("mode_a_direct");
  const [invoiceId, otherStudentBill] = f.invoiceIds;
  const olderBill = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    const { _id, _creationTime, ...fields } = invoice;
    return ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "OLDER", dueDate: invoice.dueDate - 1 });
  });
  const reference = "held-original-ref";
  const scope = { schoolId: f.schoolId, invoiceId };
  const amountMinor = 15_000;
  const { reviewedVersion } = await f.maker.query(finance.billingOutstandingFees.previewOldestFirstPayment, { ...scope, amountMinor });
  await f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
    ...scope, reference, provider: "paystack", providerMode: "test", currency: "NGN", checkoutPayload: {}, status: "link_generated",
    schoolAmountKobo: amountMinor, grossAmountKobo: amountMinor, amount: 150, billingPeriodKey: `term:${f.termId}`,
    oldestFirstReview: { amountMinor, reviewedVersion, studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.termId },
  });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", olderBill, { subtotal: 80, totalAmount: 80, balanceDue: 80, updatedAt: 1 }));
  const event = gatewayEvent(f.schoolId, reference, amountMinor, invoiceId);
  const verify = () => f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event);
  expect(await verify()).toMatchObject({ event: { verificationStatus: "verified", reference }, payment: null });
  expect(await verify()).toMatchObject({ payment: null });
  expect(await f.ledger()).toEqual([]);
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  expect(transfer.externalSettlementRef).toBe(reference);
  const match = { ...scope, transferId: transfer._id };
  const preview = await f.maker.query(finance.billingReconciliation.previewUnmatchedTransfer, match);
  expect(preview).toMatchObject({ conflict: null, oldestFirst: { rows: [
    { invoiceId: olderBill, appliedMinor: 8000 }, { invoiceId, appliedMinor: 7000 },
  ] } });
  const request = { ...match, idempotencyKey: "apply-original", reason: "Reviewed the original payment" };
  await expect(f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, request)).rejects.toThrow(/Review the current fee split/);
  await expect(f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, { ...request, invoiceId: otherStudentBill }))
    .rejects.toThrow(/original fee checkout/);
  if (!preview.oldestFirst) throw new Error("Missing allocation review");
  const approved = { ...request, reviewedVersion: preview.oldestFirst.reviewedVersion };
  await expect(f.parent.mutation(finance.billingReconciliation.matchUnmatchedTransfer, approved)).rejects.toThrow();
  const paymentId = await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, approved);
  expect(await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, approved)).toBe(paymentId);
  expect((await verify()).payment?._id).toBe(paymentId);
  expect(await f.invoice(olderBill)).toMatchObject({ balanceDue: 0 });
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 30 });
  expect(await f.invoice(otherStudentBill)).toMatchObject({ balanceDue: 100 });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(2))).toMatchObject([{ _id: paymentId, reference, amountApplied: 150 }]);
});

async function twoTermModeB(cadence: "termly" | "annually") {
  const f = await fixture("mode_b_split", cadence);
  const [invoiceId] = f.invoiceIds;
  const { oldest, second, priorTermId } = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    const term = await ctx.db.get("academicTerms", f.termId);
    if (!invoice || !term) throw new Error("Missing fixture bill or term");
    const { _id, _creationTime, ...fields } = invoice;
    const { _id: _term, _creationTime: _time, ...termFields } = term;
    const priorTermId = await ctx.db.insert("academicTerms", { ...termFields, name: "Prior term", isActive: false,
      startDate: term.startDate - 100, endDate: term.startDate - 1 });
    const make = (invoiceNumber: string, balanceDue: number, dueDate: number) => ctx.db.insert("studentInvoices", { ...fields,
      invoiceNumber, termId: priorTermId, balanceDue, totalAmount: balanceDue, subtotal: balanceDue, dueDate });
    const oldest = await make("EARLY-1", 6000, term.startDate - 20);
    const second = await make("EARLY-2", 2000, term.startDate - 10);
    await ctx.db.patch("studentInvoices", invoiceId, { subtotal: 20_000, totalAmount: 20_000, balanceDue: 20_000 });
    return { oldest, second, priorTermId };
  });
  const preview = (amountMinor: number) => f.maker.query(finance.billingOutstandingFees.previewOldestFirstCheckout, { schoolId: f.schoolId, invoiceId, amountMinor });
  return { ...f, invoiceId, oldest, second, priorTermId, preview };
}

test("same-term mixed-origin fees use due date then issue date, including for the first Mode B group", async () => {
  const f = await fixture("mode_b_split");
  const [invoiceId] = f.invoiceIds;
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture bill");
    const { _id, _creationTime, ...fields } = invoice;
    await ctx.db.patch("studentInvoices", invoiceId, { subtotal: 8000, totalAmount: 8000, balanceDue: 8000 });
    const manual = { ...fields, origin: "adhoc" as const, subtotal: 2000, totalAmount: 2000, balanceDue: 2000,
      lineItems: [{ id: "recorded", label: "Manually recorded fees", amount: 2000, category: "other" as const, order: 0 }] };
    await ctx.db.insert("studentInvoices", { ...manual, invoiceNumber: "DUE-LATER", dueDate: invoice.dueDate + 1,
      issuedAt: invoice.issuedAt - 1, manualOutstandingFee: { sourceReference: "LATER", asOf: invoice.issuedAt - 2 } });
    await ctx.db.insert("studentInvoices", { ...manual, invoiceNumber: "ISSUED-LATER", issuedAt: invoice.issuedAt + 1,
      manualOutstandingFee: { sourceReference: "SAME-DUE", asOf: invoice.issuedAt - 2 } });
  });
  const review = await f.maker.query(finance.billingOutstandingFees.previewOldestFirstCheckout, { schoolId: f.schoolId, invoiceId, amountMinor: 1_200_000 });
  // Full multi-bucket payment covers tuition (₦8,000 + ₦1,000 SaaS) and both non-tuition manual arrears (₦4,000 + ₦40 convenience) in one checkout.
  expect(review).toMatchObject({ amountMinor: 1_200_000, totalAfterMinor: 0, checkout: { feeMinor: 134_010, grossMinor: 1_334_010 }, rows: [
    { invoiceNumber: "V1-0", manuallyRecorded: false, appliedMinor: 800_000, afterMinor: 0 },
    { invoiceNumber: "ISSUED-LATER", manuallyRecorded: true, appliedMinor: 200_000, afterMinor: 0 },
    { invoiceNumber: "DUE-LATER", manuallyRecorded: true, appliedMinor: 200_000, afterMinor: 0 },
  ] });
  // Over-max amount is rejected cleanly instead of silently clamping.
  await expect(f.maker.query(finance.billingOutstandingFees.previewOldestFirstCheckout, {
    schoolId: f.schoolId, invoiceId, amountMinor: 1_200_001,
  })).rejects.toThrow(/cannot exceed the total unpaid balance/i);
});

test("Mode B starts in the oldest term, freezes the net split and refunds the original period", async () => {
  const f = await twoTermModeB("termly");
  expect(await f.preview(400_000)).toMatchObject({ amountMinor: 350_000, rows: [
    { invoiceId: f.oldest, appliedMinor: 350_000 }, { invoiceId: f.second, appliedMinor: 0 }, { invoiceId: f.invoiceId, appliedMinor: 0 },
  ] });
  const reviewed = await f.preview(800_000);
  expect(reviewed).toMatchObject({ amountMinor: 800_000, totalAfterMinor: 2_000_000, checkout: {
    termName: "Prior term", annually: false, requestedMinor: 800_000, feeMinor: 123_858, grossMinor: 923_858,
  }, rows: [ { invoiceId: f.oldest, appliedMinor: 600_000 }, { invoiceId: f.second, appliedMinor: 200_000 }, { invoiceId: f.invoiceId, appliedMinor: 0 } ] });
  const open = internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal;
  const input = { schoolId: f.schoolId, invoiceId: f.oldest, reference: "period-first", provider: "paystack" as const,
    providerMode: "test" as const, routingMode: "mode_b_split" as const, subaccountCode: "ACCT_fixture", status: "link_generated" as const,
    currency: "NGN", checkoutPayload: {}, amount: 9238.58, schoolAmountKobo: 800_000, grossAmountKobo: 923_858,
    meloSaasFeeKobo: 100_000, meloConvenienceFeeKobo: 0, estimatedPaystackFeeKobo: 23_858, isPartialPayment: false,
    billingPeriodKey: `term:${f.priorTermId}`, oldestFirstReview: { amountMinor: reviewed.amountMinor, reviewedVersion: reviewed.reviewedVersion,
      studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.priorTermId, scopeInvoiceId: f.invoiceId,
      requestedAmountMinor: 800_000, meloSaasTargetKobo: 100_000, transactionKind: "tuition_invoice" as const,
      multiBucket: true, periodAllocations: [{ billingPeriodKey: `term:${f.priorTermId}`, sessionId: f.sessionId, termId: f.priorTermId,
        cadence: "termly" as const, targetKobo: 100_000, schoolAmountKobo: 800_000, meloSaasFeeKobo: 100_000 }] } };
  await expect(f.t.mutation(open, { ...input, invoiceId: f.invoiceId, billingPeriodKey: `term:${f.termId}` })).rejects.toThrow(/oldest billing period/);
  await expect(f.t.mutation(open, { ...input, meloSaasFeeKobo: 0 })).rejects.toThrow(/oldest billing period/);
  const attempt = await f.t.mutation(open, input);
  expect((await f.t.mutation(open, input))._id).toBe(attempt._id);
  const changeCadence = (billingCadence: "termly" | "annually", saasFeePerStudentKobo: number) => f.t.run(async ctx => {
    const routing = await ctx.db.query("schoolCommercialRouting").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique();
    if (!routing) throw new Error("Missing commercial routing");
    await ctx.db.patch("schoolCommercialRouting", routing._id, { billingCadence, saasFeePerStudentKobo });
  });
  await changeCadence("annually", 300_000);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.invoiceId, { updatedAt: 1 }));
  const event = gatewayEvent(f.schoolId, input.reference, input.grossAmountKobo, f.oldest);
  const post = internal.functions.billing.recordVerifiedGatewayEventInternal;
  expect(await f.t.mutation(post, event)).toMatchObject({ event: { verificationStatus: "verified" }, payment: null });
  expect(await f.ledger()).toEqual([]);
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  const match = { schoolId: f.schoolId, transferId: transfer._id, invoiceId: f.oldest };
  const setOldTermPaid = (paid: boolean) => f.t.run(async ctx => {
    for (const [id, balance] of [[f.oldest, 6000], [f.second, 2000]] as const) {
      await ctx.db.patch("studentInvoices", id, { status: paid ? "paid" : "issued", amountPaid: paid ? balance : 0, balanceDue: paid ? 0 : balance });
    }
  });
  await setOldTermPaid(true);
  expect(await f.maker.query(finance.billingReconciliation.previewUnmatchedTransfer, match))
    .toMatchObject({ conflict: "The original payment cannot be allocated to the current unpaid fees", appliedMinor: 0 });
  await setOldTermPaid(false);
  const recovery = await f.maker.query(finance.billingReconciliation.previewUnmatchedTransfer, match);
  expect(recovery).toMatchObject({ conflict: null, oldestFirst: { rows: [{ appliedMinor: 600_000 }, { appliedMinor: 200_000 }, { appliedMinor: 0 }] } });
  const request = { ...match, idempotencyKey: "recover-oldest-term", reason: "Reviewed the original payment", reviewedVersion: recovery.oldestFirst?.reviewedVersion };
  await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, request);
  const paid = await f.t.mutation(post, { ...event, eventId: "replay-after-recovery" });
  expect(paid.payment).toMatchObject({ allocationSplit: [ { invoiceId: f.oldest, amountMinor: 600_000 }, { invoiceId: f.second, amountMinor: 200_000 } ] });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(2))).toHaveLength(1);
  expect(await f.invoice(f.invoiceId)).toMatchObject({ balanceDue: 20_000 });
  expect(await f.t.run(ctx => ctx.db.query("settlementLedgers").take(2))).toMatchObject([
    { billingPeriodKey: input.billingPeriodKey, netPayoutKobo: 800_000, appliedSaasFeeKobo: 100_000, status: "pending_clearing" },
  ]);
  const feeCredit = () => f.t.run(ctx => ctx.db.query("studentPlatformFeeLedger").take(2));
  expect(await feeCredit()).toMatchObject([{ billingPeriodKey: input.billingPeriodKey, cadence: "termly", termId: f.priorTermId, targetKobo: 100_000, remainingKobo: 0 }]);
  await changeCadence("termly", 100_000);
  expect(await f.preview(2_000_000)).toMatchObject({ checkout: { termName: "First Term" }, rows: [{ invoiceId: f.invoiceId, appliedMinor: 2_000_000 }] });
  expect(await f.t.run(ctx => ctx.db.query("billingPaymentAttempts").take(2))).toHaveLength(1);
  const refund = { ...event, eventType: "refund.processed", financialOutcome: "refunded" as const };
  await f.t.mutation(post, { ...refund, eventId: "partial-period-refund", amountMinor: 100_000 });
  expect(await f.invoice(f.oldest)).toMatchObject({ balanceDue: 0 });
  expect((await f.invoice(f.second))?.balanceDue).toBeGreaterThan(0);
  expect(await feeCredit()).toMatchObject([{ remainingKobo: 0 }]);
  await f.t.mutation(post, { ...refund, eventId: "finish-period-refund", amountMinor: 823_858 });
  expect(await f.invoice(f.oldest)).toMatchObject({ balanceDue: 6000 });
  expect(await f.invoice(f.second)).toMatchObject({ balanceDue: 2000 });
  expect(await f.invoice(f.invoiceId)).toMatchObject({ balanceDue: 20_000 });
  expect(await feeCredit()).toMatchObject([{ billingPeriodKey: input.billingPeriodKey, remainingKobo: 100_000 }]);
});

test("family oldest-first confirmation reserves one mocked checkout and returns the original reference and receipt", async () => {
  const f = await twoTermModeB("termly");
  await f.t.run(ctx => ctx.db.insert("schoolBillingSettings", { schoolId: f.schoolId, invoicePrefix: "LEDGER", defaultCurrency: "NGN",
    defaultDueDays: 14, allowOnlinePayments: true, allowManualPayments: true, preferredProvider: "paystack", paymentProviderMode: "test", updatedBy: f.adminId, createdAt: 1, updatedAt: 1 }));
  const amountMinor = 800_000;
  const invoiceId = f.invoiceId;
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/backlog" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "false");
  vi.stubEnv("MELO_PAYSTACK_TEST_SECRET_KEY", "sk_test_oldest_first_fixture");
  try {
    const preview = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId, amountMinor });
    expect(preview).toMatchObject({ canStart: false, amountMinor: 800_000, requestedMinor: 800_000, totalPayableMinor: 2_800_000,
      grossMinor: 923_858, totalAfterMinor: 2_000_000 });
    await expect(f.maker.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId, amountMinor })).rejects.toThrow();
    const args = { invoiceId, oldestFirst: { amountMinor, confirmation: preview.confirmation } };
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, args)).rejects.toThrow(/not available/);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "true");
    const routing = await f.t.run(ctx => ctx.db.query("schoolCommercialRouting").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique());
    if (!routing?.payoutBankAccountId) throw new Error("Missing checkout routing");
    const bankId = routing.payoutBankAccountId;
    await f.t.run(ctx => ctx.db.patch("schoolCommercialRouting", routing._id, { routingMode: "mode_a_direct" }));
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, args)).rejects.toThrow(/payment review is not available/);
    await f.t.run(async ctx => {
      await ctx.db.patch("schoolCommercialRouting", routing._id, { routingMode: "mode_b_split" });
      await ctx.db.patch("schoolBankAccounts", bankId, { status: "suspended" });
    });
    const noSubaccount = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId, amountMinor });
    expect(noSubaccount.canStart).toBe(false);
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId, oldestFirst: { amountMinor, confirmation: noSubaccount.confirmation } }))
      .rejects.toThrow(/checkout is not available for this school/);
    expect(fetchMock).not.toHaveBeenCalled();
    await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", bankId, { status: "active" }));
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId })).rejects.toThrow(/oldest unpaid bills/);
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { ...args, oldestFirst: { ...args.oldestFirst, confirmation: "changed" } }))
      .rejects.toThrow(/QUOTE_CHANGED/);
    const submissions = await Promise.allSettled([f.parent.action(finance.billing.initializePortalOnlinePayment, args),
      f.parent.action(finance.billing.initializePortalOnlinePayment, args)]);
    const accepted = submissions.find(row => row.status === "fulfilled");
    if (!accepted) throw new Error(JSON.stringify(submissions));
    const reference = accepted.value.reference;
    for (const submission of submissions) if (submission.status === "fulfilled") expect(submission.value.reference).toBe(reference);
    expect((await f.parent.action(finance.billing.initializePortalOnlinePayment, args)).reference).toBe(reference);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const lookup = () => f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" });
    const event = gatewayEvent(f.schoolId, reference, preview.grossMinor, f.oldest);
    const post = internal.functions.billing.recordVerifiedGatewayEventInternal;
    await f.t.mutation(post, { ...event, eventType: "payment.abandoned" });
    expect(await lookup()).toMatchObject({ resumeCheckout: { authorizationUrl: "https://checkout.paystack.com/backlog", grossMinor: preview.grossMinor } });
    expect((await f.parent.action(finance.billing.initializePortalOnlinePayment, args)).reference).toBe(reference);
    await f.t.run(async ctx => {
      const routing = await ctx.db.query("schoolCommercialRouting").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique();
      if (!routing) throw new Error("Missing routing");
      await ctx.db.patch("schoolCommercialRouting", routing._id, { saasFeePerStudentKobo: 110_000 });
    });
    const shifted = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId, amountMinor });
    expect(shifted.grossMinor).not.toBe(preview.grossMinor);
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { ...args, oldestFirst: { amountMinor, confirmation: shifted.confirmation } }))
      .rejects.toThrow(/Check the original payment/);
    expect(await lookup()).toMatchObject({ resumeCheckout: { grossMinor: preview.grossMinor } });
    await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { status: "paid", balanceDue: 0, amountPaid: 20_000, updatedAt: 2 }));
    await expect(f.preview(amountMinor)).rejects.toThrow(/unpaid balance/);
    expect(await lookup()).toMatchObject({ resumeCheckout: null });
    await f.t.mutation(post, event);
    expect(await lookup()).toMatchObject({ state: "verified_unapplied", receipt: null });
    expect(await lookup()).not.toHaveProperty("resumeCheckout");
    const recovery = await f.maker.query(finance.billingReconciliation.lookupOldestFirstRecovery, { schoolId: f.schoolId, reference });
    if (!recovery?.oldestFirst) throw new Error("Missing recovery review");
    expect(await f.parent.query(finance.billingReconciliation.lookupOldestFirstRecovery, { schoolId: f.schoolId, reference }).catch(() => null)).toBeNull();
    const match = { schoolId: f.schoolId, invoiceId: recovery.invoiceId, transferId: recovery.transferId,
      reviewedVersion: recovery.oldestFirst.reviewedVersion, reason: "Reviewed the original payment", idempotencyKey: "family-recovery" };
    const posted = await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match);
    expect(await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match)).toBe(posted);
    expect(await lookup()).toMatchObject({ state: "applied", balanceMinor: null, receipt: { reference, appliedMinor: 800_000, allocations: [
      { invoiceId: f.oldest, amountMinor: 600_000, balanceAfterMinor: 0 }, { invoiceId: f.second, amountMinor: 200_000, balanceAfterMinor: 0 },
    ] } });
    expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 0, amountPaid: 20_000 });
    expect(await f.t.run(ctx => ctx.db.query("billingPaymentAttempts").take(2))).toHaveLength(1);
    const arrears = { schoolId: f.schoolId, studentId: f.studentIds[0], sessionId: f.sessionId, termId: f.termId,
      asOf: Date.now() - 10_000, dueDate: f.dueDate, amountMinor: 1200, sourceReference: "REGISTER-236", reason: "Reviewed the original school record" };
    const charge = await f.maker.query(finance.billingClassBills.previewDocumentedArrears, arrears);
    expect(charge.canRecord).toBe(true);
    const confirm = { ...arrears, reviewedVersion: charge.reviewedVersion, confirmedNotAlreadyBilled: true as const, idempotencyKey: "confirm-236" };
    const recorded = await f.maker.mutation(finance.billingClassBills.confirmDocumentedArrears, confirm);
    expect(recorded).toMatchObject({ invoiceNumber: expect.stringMatching(/^OF-/) });
    expect(await f.maker.mutation(finance.billingClassBills.confirmDocumentedArrears, confirm)).toEqual(recorded);
    const [chargeEntry] = (await f.ledger()).filter(entry => entry.kind === "charge");
    if (!chargeEntry?.invoiceId) throw new Error("Missing arrears bill");
    const adminBills = await f.maker.query(finance.billing.listStudentInvoicesAndPayments, { studentId: f.studentIds[0] });
    const adminBill = adminBills.invoices.find(row => row.invoice._id === chargeEntry.invoiceId)?.invoice;
    expect(adminBill).toMatchObject({ requiresOldestFirstPayment: true });
    expect(adminBill).not.toHaveProperty("manualOutstandingFee");
    const familyBills = await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] });
    expect(familyBills.invoices.find(row => row.invoiceId === chargeEntry.invoiceId)).toMatchObject({ canPayOnline: false });
    await expect(f.maker.mutation(finance.billing.recordManualPayment, { invoiceId: chargeEntry.invoiceId,
      reference: "wrong-path", amountReceived: 12, paymentMethod: "bank_transfer", settlementProvider: "paystack" }))
      .rejects.toThrow(/original reviewed fee checkout/);
    expect(await f.t.run(ctx => ctx.db.query("billingPayments").take(2))).toHaveLength(1);
    const manual = await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId: chargeEntry.invoiceId,
      reference: "cash-arrears", amountReceived: 12, paymentMethod: "cash" });
    expect(manual.payment).toMatchObject({ provider: "manual", amountApplied: 12, status: "successful" });
    expect(manual.invoice).toMatchObject({ invoiceNumber: recorded.invoiceNumber, amountPaid: 12, balanceDue: 0, status: "paid" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});

test.each([400, 503, "network"] as const)("oldest-first checkout handles provider failure %s without losing recovery", async failure => {
  const f = await twoTermModeB("termly");
  await enableTestCheckout(f);
  vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "true");
  vi.stubEnv("MELO_PAYSTACK_TEST_SECRET_KEY", "sk_test_rejected_oldest_first");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({
    status: true, data: { authorization_url: "https://checkout.paystack.com/retry" },
  })));
  if (failure === "network") fetchMock.mockRejectedValueOnce(new Error("network disconnected"));
  else fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: false, message: "Invalid checkout" }), { status: failure }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const invoiceId = f.invoiceId;
    const preview = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId });
    const args = { invoiceId, oldestFirst: { amountMinor: preview.requestedMinor, confirmation: preview.confirmation } };
    const checkout = () => f.parent.action(finance.billing.initializePortalOnlinePayment, args);
    const attempts = () => f.t.run(ctx => ctx.db.query("billingPaymentAttempts").take(2));
    if (failure === 400) {
      await expect(checkout()).rejects.toThrow(/Paystack rejected this checkout/);
      expect(await attempts()).toEqual([]);
      await expect(checkout()).resolves.toMatchObject({ authorizationUrl: "https://checkout.paystack.com/retry" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } else {
      await expect(checkout()).rejects.toThrow(/CHECK_ORIGINAL_PAYMENT/);
      const [attempt] = await attempts();
      expect(attempt).toMatchObject({ oldestFirstReview: expect.any(Object) });
      expect(attempt.authorizationUrl).toBeFalsy();
      await expect(checkout()).rejects.toThrow(/Check the original payment/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await attempts()).toEqual([attempt]);
    }
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});

test("oldest-first can stop at a full-pay bill within the same tuition bucket", async () => {
  const f = await twoTermModeB("termly");
  await f.t.run(ctx => ctx.db.patch(f.oldest, { allowPartialPayments: false }));
  const preview = (amountMinor?: number) => f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, {
    invoiceId: f.invoiceId, amountMinor,
  });
  expect(await preview()).toMatchObject({ allowPartialPayments: true, minimumPartialMinor: 600_000 });
  await expect(preview(599_999)).rejects.toThrow(/full remaining balance/);
  expect(await preview(600_000)).toMatchObject({
    amountMinor: 600_000, rows: [
      { invoiceId: f.oldest, appliedMinor: 600_000, afterMinor: 0 },
      { invoiceId: f.second, appliedMinor: 0, afterMinor: 200_000 },
      { invoiceId: f.invoiceId, appliedMinor: 0 },
    ],
  });
  expect(await preview(700_000)).toMatchObject({
    amountMinor: 700_000, rows: [
      { invoiceId: f.oldest, appliedMinor: 600_000, afterMinor: 0 },
      { invoiceId: f.second, appliedMinor: 100_000, afterMinor: 100_000 },
      { invoiceId: f.invoiceId, appliedMinor: 0 },
    ],
  });
});

test("a same-bucket spill into an invoice without overrides must meet the default minimum", async () => {
  const f = await twoTermModeB("termly");
  await expect(f.preview(650_000)).rejects.toThrow(/Part payments start at/);
  await expect(f.preview(700_000)).resolves.toMatchObject({ rows: [
    { invoiceId: f.oldest, appliedMinor: 600_000 }, { invoiceId: f.second, appliedMinor: 100_000 },
    { invoiceId: f.invoiceId, appliedMinor: 0 },
  ] });
});

test("an exact one-bill oldest-first checkout retains the paid-in-full proof until that proof changes", async () => {
  const f = await twoTermModeB("termly");
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.second, { status: "paid", balanceDue: 0, amountPaid: 2000 }));
  const quote = await f.preview(600_000);
  if (!quote.checkout) throw new Error("Missing fixture quote");
  const reference = "one-bill-closure";
  const gross = quote.checkout.grossMinor;
  await f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
    schoolId: f.schoolId, invoiceId: f.oldest, reference, gatewayReference: reference, provider: "paystack", providerMode: "test",
    routingMode: "mode_b_split", subaccountCode: "ACCT_fixture", status: "link_generated", currency: "NGN", checkoutPayload: {},
    amount: gross / 100, schoolAmountKobo: 600_000, grossAmountKobo: gross, meloSaasFeeKobo: 100_000, meloConvenienceFeeKobo: 0,
    estimatedPaystackFeeKobo: gross - 700_000, isPartialPayment: false, billingPeriodKey: `term:${f.priorTermId}`,
    checkoutOrigin: "family_portal", checkoutPeriod: { sessionId: f.sessionId, termId: f.priorTermId, cadence: "termly" },
    oldestFirstReview: { amountMinor: 600_000, reviewedVersion: quote.reviewedVersion, studentId: f.studentIds[0], sessionId: f.sessionId,
      termId: f.priorTermId, scopeInvoiceId: f.invoiceId, requestedAmountMinor: 600_000, meloSaasTargetKobo: 100_000, transactionKind: "tuition_invoice",
      multiBucket: true, periodAllocations: [{ billingPeriodKey: `term:${f.priorTermId}`, sessionId: f.sessionId, termId: f.priorTermId,
        cadence: "termly", targetKobo: 100_000, schoolAmountKobo: 600_000, meloSaasFeeKobo: 100_000 }] },
  });
  const event = gatewayEvent(f.schoolId, reference, gross, f.oldest);
  const post = internal.functions.billing.recordVerifiedGatewayEventInternal;
  await f.t.mutation(post, event);
  const lookup = () => f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" });
  expect(await lookup()).toMatchObject({ state: "paid_in_full", balanceMinor: 0, receipt: { allocations: [{ invoiceId: f.oldest, amountMinor: 600_000 }] } });
  const posting = (await f.ledger()).find(row => row.kind === "payment");
  const closed = await f.invoice(f.oldest);
  expect(posting?.closingInvoiceVersion).toBe(closed?.ledgerVersion);
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.oldest, { ledgerVersion: (closed?.ledgerVersion ?? 0) + 1 }));
  expect(await lookup()).toMatchObject({ state: "applied" });
  const refund = { ...event, eventType: "refund.processed", financialOutcome: "refunded" as const };
  await f.t.mutation(post, { ...refund, eventId: "closure-partial-refund", amountMinor: 10_000 });
  expect(await lookup()).toMatchObject({ state: "refunded" });
  await f.t.mutation(post, { ...refund, eventId: "closure-full-refund", amountMinor: gross - 10_000 });
  expect(await lookup()).toMatchObject({ state: "reversed" });
});

test("Mode B annual review includes mixed-kind bills across two terms without double-charging annual SaaS", async () => {
  const f = await twoTermModeB("annually");
  expect(await f.preview(2_800_000)).toMatchObject({ amountMinor: 2_800_000, totalAfterMinor: 0, checkout: { annually: true, grossMinor: 2_954_315 },
    rows: [{ invoiceId: f.oldest, appliedMinor: 600_000 }, { invoiceId: f.second, appliedMinor: 200_000 }, { invoiceId: f.invoiceId, appliedMinor: 2_000_000 }] });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", f.second, { lineItems: [{ id: "transport", label: "Transport", category: "transport", amount: 2000, order: 0 }] }));
  // Annual SaaS (₦1,000) is charged once for the session; transport carries 1% convenience (₦20); single Paystack gross-up across ₦29,020 net -> ₦29,563.45.
  expect(await f.preview(2_800_000)).toMatchObject({ amountMinor: 2_800_000, totalAfterMinor: 0,
    checkout: { annually: true, feeMinor: 156_345, grossMinor: 2_956_345 },
    rows: [{ invoiceId: f.oldest, appliedMinor: 600_000 }, { invoiceId: f.second, appliedMinor: 200_000 }, { invoiceId: f.invoiceId, appliedMinor: 2_000_000 }] });
  expect(await f.ledger()).toEqual([]);
});

test("multi-bucket oldest-first checkout clears same-term non-tuition arrears and tuition in one transaction and enforces partial and over-max rules", async () => {
  const f = await fixture("mode_b_split");
  await enableTestCheckout(f);
  const [tuitionId] = f.invoiceIds;
  const arrearsId = await f.t.run(async ctx => {
    const tuition = await ctx.db.get("studentInvoices", tuitionId);
    if (!tuition) throw new Error("Missing tuition invoice");
    const { _id, _creationTime, ...fields } = tuition;
    await ctx.db.patch("studentInvoices", tuitionId, {
      subtotal: 64_500, totalAmount: 64_500, balanceDue: 64_500,
      lineItems: [{ id: "tuition", label: "School fees", amount: 64_500, category: "tuition", order: 0 }],
      allowPartialPayments: true, firstPaymentMinMinor: 1_000_000,
    });
    return ctx.db.insert("studentInvoices", {
      ...fields, origin: "adhoc", invoiceNumber: "ARR-95K",
      subtotal: 95_000, totalAmount: 95_000, balanceDue: 95_000,
      dueDate: tuition.dueDate - 86_400_000, issuedAt: tuition.issuedAt - 86_400_000,
      lineItems: [{ id: "arrears", label: "Documented arrears", amount: 95_000, category: "other", order: 0 }],
      manualOutstandingFee: { sourceReference: "REG-95K", asOf: tuition.issuedAt - 100_000 },
    });
  });

  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/multi-bucket" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "true");
  vi.stubEnv("MELO_PAYSTACK_TEST_SECRET_KEY", "sk_test_multi_bucket");
  try {
    // Omitting amountMinor defaults to the full combined balance (₦95,000 arrears + ₦64,500 tuition = ₦159,500).
    const fullPreview = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId: tuitionId });
    expect(fullPreview).toMatchObject({
      amountMinor: 15_950_000,
      requestedMinor: 15_950_000,
      totalPayableMinor: 15_950_000,
      totalAfterMinor: 0,
      allowPartialPayments: true,
      minimumPartialMinor: 100_000,
      isPartialPayment: false,
      // ₦1,000 SaaS + ₦500 convenience cap + ₦2,000 single Paystack cap = ₦3,500 total checkout fees.
      feeMinor: 350_000,
      grossMinor: 16_300_000,
      canStart: true,
      rows: [
        { invoiceId: arrearsId, invoiceNumber: "ARR-95K", appliedMinor: 9_500_000, afterMinor: 0 },
        { invoiceId: tuitionId, appliedMinor: 6_450_000, afterMinor: 0 },
      ],
    });

    // Reject over-max amounts cleanly instead of silently clamping.
    await expect(f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, {
      invoiceId: tuitionId, amountMinor: 10_000_000_000,
    })).rejects.toThrow(/cannot exceed the total unpaid balance/i);
    await expect(f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, {
      invoiceId: tuitionId, amountMinor: 15_950_001,
    })).rejects.toThrow(/cannot exceed the total unpaid balance/i);

    // Partial remainder spilling onto the tuition bill below its ₦10,000 firstPaymentMinMinor is rejected.
    await expect(f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, {
      invoiceId: tuitionId, amountMinor: 9_900_000,
    })).rejects.toThrow(/10,000/);

    // Valid partial payment spanning arrears (full) + tuition (partial >= ₦10,000) applies proportional SaaS slice.
    const partialPreview = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, {
      invoiceId: tuitionId, amountMinor: 12_000_000,
    });
    expect(partialPreview).toMatchObject({
      requestedMinor: 12_000_000,
      amountMinor: 11_961_240,
      isPartialPayment: true,
      rows: [
        { invoiceId: arrearsId, appliedMinor: 9_500_000, afterMinor: 0 },
        { invoiceId: tuitionId, appliedMinor: 2_461_240, afterMinor: 3_988_760 },
      ],
    });

    // Start ONE Paystack checkout for the full combined balance and settle atomically.
    const { reference } = await f.parent.action(finance.billing.initializePortalOnlinePayment, {
      invoiceId: tuitionId,
      oldestFirst: { amountMinor: fullPreview.requestedMinor, confirmation: fullPreview.confirmation },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const post = internal.functions.billing.recordVerifiedGatewayEventInternal;
    await f.t.mutation(post, gatewayEvent(f.schoolId, reference, fullPreview.grossMinor, arrearsId));

    expect(await f.invoice(arrearsId)).toMatchObject({ status: "paid", balanceDue: 0, amountPaid: 95_000 });
    expect(await f.invoice(tuitionId)).toMatchObject({ status: "paid", balanceDue: 0, amountPaid: 64_500 });
    expect(await f.t.run(ctx => ctx.db.query("studentPlatformFeeLedger").collect())).toMatchObject([
      { billingPeriodKey: `term:${f.termId}`, targetKobo: 100_000, collectedViaSplitKobo: 100_000, remainingKobo: 0, status: "settled" },
    ]);
    expect(await f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" })).toMatchObject({
      state: "applied",
      receipt: {
        reference,
        appliedMinor: 15_950_000,
        allocations: [
          { invoiceId: arrearsId, invoiceNumber: "ARR-95K", amountMinor: 9_500_000, balanceAfterMinor: 0 },
          { invoiceId: tuitionId, amountMinor: 6_450_000, balanceAfterMinor: 0 },
        ],
      },
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

test("multi-term oldest-first checkout settles and reverses per-period SaaS ledgers and aggregates atomically", async () => {
  const f = await twoTermModeB("termly");
  await enableTestCheckout(f);
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/multi-term" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("MELO_OLDEST_FIRST_ENABLED", "true");
  vi.stubEnv("MELO_PAYSTACK_TEST_SECRET_KEY", "sk_test_multi_term");
  try {
    const preview = await f.parent.query(finance.billingOutstandingFees.previewOwnOldestFirstCheckout, { invoiceId: f.invoiceId });
    expect(preview).toMatchObject({
      amountMinor: 2_800_000,
      requestedMinor: 2_800_000,
      totalPayableMinor: 2_800_000,
      totalAfterMinor: 0,
      feeMinor: 255_838,
      grossMinor: 3_055_838,
      coveredPeriods: ["Prior term · 2026/2027", "First Term · 2026/2027"],
      rows: [
        { invoiceId: f.oldest, appliedMinor: 600_000, afterMinor: 0 },
        { invoiceId: f.second, appliedMinor: 200_000, afterMinor: 0 },
        { invoiceId: f.invoiceId, appliedMinor: 2_000_000, afterMinor: 0 },
      ],
    });

    const { reference } = await f.parent.action(finance.billing.initializePortalOnlinePayment, {
      invoiceId: f.invoiceId,
      oldestFirst: { amountMinor: preview.requestedMinor, confirmation: preview.confirmation },
    });
    const post = internal.functions.billing.recordVerifiedGatewayEventInternal;
    const charge = gatewayEvent(f.schoolId, reference, preview.grossMinor, f.oldest);
    await f.t.mutation(post, charge);

    expect(await f.invoice(f.oldest)).toMatchObject({ status: "paid", balanceDue: 0 });
    expect(await f.invoice(f.second)).toMatchObject({ status: "paid", balanceDue: 0 });
    expect(await f.invoice(f.invoiceId)).toMatchObject({ status: "paid", balanceDue: 0 });

    const saasLedgers = await f.t.run(ctx => ctx.db.query("studentPlatformFeeLedger").collect());
    expect(saasLedgers).toHaveLength(2);
    expect(saasLedgers).toEqual(expect.arrayContaining([
      expect.objectContaining({ billingPeriodKey: `term:${f.priorTermId}`, collectedViaSplitKobo: 100_000, remainingKobo: 0, status: "settled" }),
      expect.objectContaining({ billingPeriodKey: `term:${f.termId}`, collectedViaSplitKobo: 100_000, remainingKobo: 0, status: "settled" }),
    ]));

    const aggregates = await f.t.run(ctx => ctx.db.query("schoolReceivablesPeriodAggregates").collect());
    expect(aggregates).toEqual(expect.arrayContaining([
      expect.objectContaining({ billingPeriodKey: `term:${f.priorTermId}`, autoCollectedSplitsKobo: 100_000, settledStudentCount: 1 }),
      expect.objectContaining({ billingPeriodKey: `term:${f.termId}`, autoCollectedSplitsKobo: 100_000, settledStudentCount: 1 }),
    ]));

    expect(await f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" })).toMatchObject({
      state: "applied",
      receipt: {
        reference,
        appliedMinor: 2_800_000,
        allocations: [
          { invoiceId: f.oldest, amountMinor: 600_000, balanceAfterMinor: 0 },
          { invoiceId: f.second, amountMinor: 200_000, balanceAfterMinor: 0 },
          { invoiceId: f.invoiceId, amountMinor: 2_000_000, balanceAfterMinor: 0 },
        ],
      },
    });

    // Partial refund reopens only the newest bill first while keeping both SaaS ledgers settled.
    const refund = { ...charge, eventType: "refund.processed", financialOutcome: "refunded" as const };
    await f.t.mutation(post, { ...refund, eventId: "multi-term-partial-refund", amountMinor: 500_000 });
    expect(await f.invoice(f.oldest)).toMatchObject({ balanceDue: 0 });
    expect(await f.invoice(f.second)).toMatchObject({ balanceDue: 0 });
    expect((await f.invoice(f.invoiceId))?.balanceDue).toBeGreaterThan(0);

    // Full refund reopens all 3 bills and reverses BOTH periods' SaaS ledgers and receivables aggregates.
    await f.t.mutation(post, { ...refund, eventId: "multi-term-full-refund", amountMinor: preview.grossMinor - 500_000 });
    expect(await f.invoice(f.oldest)).toMatchObject({ balanceDue: 6000 });
    expect(await f.invoice(f.second)).toMatchObject({ balanceDue: 2000 });
    expect(await f.invoice(f.invoiceId)).toMatchObject({ balanceDue: 20_000 });

    const reopenedLedgers = await f.t.run(ctx => ctx.db.query("studentPlatformFeeLedger").collect());
    expect(reopenedLedgers).toEqual(expect.arrayContaining([
      expect.objectContaining({ billingPeriodKey: `term:${f.priorTermId}`, collectedViaSplitKobo: 0, remainingKobo: 100_000, status: "unpaid" }),
      expect.objectContaining({ billingPeriodKey: `term:${f.termId}`, collectedViaSplitKobo: 0, remainingKobo: 100_000, status: "unpaid" }),
    ]));

    const reopenedAggregates = await f.t.run(ctx => ctx.db.query("schoolReceivablesPeriodAggregates").collect());
    expect(reopenedAggregates).toEqual(expect.arrayContaining([
      expect.objectContaining({ billingPeriodKey: `term:${f.priorTermId}`, autoCollectedSplitsKobo: 0, settledStudentCount: 0 }),
      expect.objectContaining({ billingPeriodKey: `term:${f.termId}`, autoCollectedSplitsKobo: 0, settledStudentCount: 0 }),
    ]));
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

test("a guardian can read line items on an issued upcoming-term tuition invoice", async () => {
  const f = await fixture();
  const termId = await f.t.run(ctx => ctx.db.insert("academicTerms", {
    schoolId: f.schoolId, sessionId: f.sessionId, name: "Second Term",
    startDate: f.dueDate + 1, endDate: f.dueDate + 86_400_000, isActive: false,
    createdAt: Date.now(), updatedAt: Date.now(),
  }));
  const plan = await f.maker.mutation(finance.billing.createFeePlan, {
    name: "Next-term tuition", targetClassIds: [f.classId],
    lineItems: [{ label: "Tuition", amount: 12500, category: "tuition", isOptional: false }],
  });
  expect(await f.maker.mutation(finance.billing.applyFeePlanToClassStudents, {
    feePlanId: plan._id, classId: f.classId, sessionId: f.sessionId, termId,
  })).toMatchObject({ createdCount: 2 });
  const admin = await f.maker.query(finance.billing.getBillingDashboard, { termId });
  const issued = admin.invoices.find(({ invoice }) => invoice.studentId === f.studentIds[0])?.invoice;
  expect(issued?.lineItems[0]).toMatchObject({ isOptional: false });
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] });
  const visible = portal.invoices.find(invoice => invoice.invoiceId === issued?._id);
  expect(visible).toMatchObject({ totalAmount: 12500, amountPaid: 0, balanceDue: 12500, status: "issued" });
  expect(visible?.lineItems).toEqual([{
    id: issued?.lineItems[0].id, label: "Tuition", amount: 12500, category: "tuition", order: 0, isOptional: false, isSelected: true,
  }]);
});

type FinanceFixture = Awaited<ReturnType<typeof fixture>>;
const paystackKey = (mode: "test" | "live") => `sk_${mode}_synthetic_finance_fixture`;

async function configurePaystack(f: FinanceFixture, mode: "test" | "live" = "test") {
  vi.stubEnv("BILLING_PROVIDER_SECRET_ENCRYPTION_KEY", "synthetic-encryption-key-for-convex-test");
  await f.t.mutation(internal.functions.billingProviders.saveSchoolPaystackGatewayConfigInternal, {
    schoolId: f.schoolId, userId: f.adminId, mode, publicKey: `pk_${mode}_synthetic`, secretKey: paystackKey(mode),
  });
  await f.t.mutation(internal.functions.billingProviders.markSchoolPaystackGatewayConfigReadyInternal, {
    schoolId: f.schoolId, userId: f.adminId, mode, successMessage: "Fixture ready",
  });
}

function sendPaystackWebhook(f: FinanceFixture, mode: "test" | "live", reference: string, signingMode = mode, event = "charge.success") {
  return postPaystackWebhook(f, mode, { event, data: { reference, amount: 5000, currency: "NGN", domain: mode } }, signingMode);
}

async function postPaystackWebhook(f: FinanceFixture, mode: "test" | "live", payload: object, signingMode = mode) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(paystackKey(signingMode)), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const body = JSON.stringify(payload);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  const signature = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  return f.t.fetch(`/webhooks/payment/${f.schoolId}/${mode}`, { method: "POST",
    headers: { "x-paystack-signature": signature }, body });
}

test("signed school webhooks hold an early Mode A refund until the original transfer is matched", async () => {
  const f = await fixture();
  await configurePaystack(f);
  const reference = "early-refund-charge";
  const refund = {
    event: "refund.processed",
    data: { id: 401, amount: 1200, transaction: { reference, domain: "test", currency: "NGN" } },
  };
  const otherSchool = await f.t.run(ctx => ctx.db.insert("schools", {
    name: "Other School", slug: "other-school", status: "active", createdAt: 1, updatedAt: 1,
  }));
  expect((await postPaystackWebhook(f, "test", { ...refund, schoolId: otherSchool })).status).toBe(400);
  expect((await postPaystackWebhook(f, "test", { ...refund, data: { id: 401, amount: 1200, reference } })).status).toBe(400);
  expect((await postPaystackWebhook(f, "live", refund)).status).toBe(400);
  expect((await postPaystackWebhook(f, "test", refund, "live")).status).toBe(401);
  expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").collect())).toEqual([]);

  expect((await postPaystackWebhook(f, "test", refund)).status).toBe(200);
  expect((await postPaystackWebhook(f, "test", refund)).status).toBe(200);
  expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").collect())).toEqual([
    expect.objectContaining({ schoolId: f.schoolId, providerMode: "test", transactionRef: reference, status: "pending" }),
  ]);
  expect(await f.ledger()).toEqual([]);

  expect((await sendPaystackWebhook(f, "test", reference)).status).toBe(200);
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  const [invoiceId] = f.invoiceIds;
  await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, {
    schoolId: f.schoolId, invoiceId, transferId: transfer._id, idempotencyKey: "match-early-refund", reason: "Matched verified transfer",
  });
  expect((await postPaystackWebhook(f, "test", refund)).status).toBe(200);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 38, balanceDue: 62 });
  expect((await f.ledger()).map(row => [row.kind, row.amountMinor])).toEqual([
    ["opening_balance", 10_000], ["payment", 5000], ["payment_refund", -1200],
  ]);
  expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").collect())).toEqual([
    expect.objectContaining({ status: "applied" }),
  ]);
  vi.unstubAllEnvs();
});

test("legacy Portal clients can pay the Mode A balance without a quote, but any submitted quote must match", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  try {
    await configurePaystack(f);
    await f.maker.mutation(finance.billing.upsertBillingSettings, {
      invoicePrefix: "LEDGER", defaultCurrency: "NGN", defaultDueDays: 14, allowOnlinePayments: true,
      allowManualPayments: true, paymentProviderMode: "test",
    });
    const fetchGateway = vi.fn(async () => Response.json({
      status: true, data: { authorization_url: "https://checkout.paystack.com/legacy-portal" },
    }));
    vi.stubGlobal("fetch", fetchGateway);

    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId, requestedAmount: 50 }))
      .rejects.toThrow(/full remaining balance/);
    for (const options of [{ quote: "" }, { requestedAmount: 100 }]) {
      await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId, ...options }))
        .rejects.toThrow(/QUOTE_CHANGED/);
    }
    expect(fetchGateway).not.toHaveBeenCalled();
    await expect(f.parent.action(finance.billing.initializePortalOnlinePayment, { invoiceId }))
      .resolves.toMatchObject({ authorizationUrl: "https://checkout.paystack.com/legacy-portal" });
    expect(fetchGateway).toHaveBeenCalledTimes(1);
    expect(await f.t.run(ctx => ctx.db.query("billingPaymentAttempts").unique())).toMatchObject({
      invoiceId, routingMode: "mode_a_direct", grossAmountKobo: 10_000,
    });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("legacy Mode A refunds consume unapplied credit first and append only the verified cumulative delta", async () => {
  const f = await fixture();
  await configurePaystack(f);
  await configurePaystack(f, "live");
  const [invoiceId] = f.invoiceIds;
  const reference = "legacy-mode-a-charge";
  const entryId = await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice) throw new Error("Missing fixture invoice");
    return postLedgerEntry(ctx, {
      schoolId: f.schoolId, invoice, kind: "payment", amountMinor: 12_500, provider: "paystack", providerMode: "test",
      fundingSource: "family", externalSettlementRef: reference, idempotencyKey: reference, request: reference,
      actor: { role: "paystack" }, reason: "Verified legacy charge", allowUnapplied: true,
      receipt: { reference, paymentMethod: "online", reconciliationStatus: "reconciled", receivedAt: Date.now() },
    });
  });
  const receipts = () => f.t.run(ctx => ctx.db.query("billingPayments").collect());
  const original = await receipts();
  const refund = (id: number, amount: number, mode: "test" | "live" = "test", currency = "NGN") => postPaystackWebhook(f, mode, {
    event: "refund.processed", data: { id, amount, transaction: { reference, domain: mode, currency } },
  });
  expect((await refund(1, 2000, "live")).status).toBe(200);
  expect((await refund(1, 2000, "test", "USD")).status).toBe(200);
  expect(await f.ledger()).toHaveLength(2);
  // Replay a partial that had already been left pending by the old refund handler.
  await f.t.run(ctx => ctx.db.insert("pendingSettlementReversals", {
    schoolId: f.schoolId, transactionRef: reference, providerMode: "test", kind: "refund",
    refundedAmountKobo: 2000, evidenceReference: "paystack:refund.processed:2", status: "pending", createdAt: Date.now(),
  }));
  expect((await refund(2, 2000)).status).toBe(200);
  expect((await refund(2, 2000)).status).toBe(200);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 100, balanceDue: 0 });
  expect((await refund(3, 3000)).status).toBe(200);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 75, balanceDue: 25 });
  expect((await refund(4, 7500)).status).toBe(200);
  expect((await refund(4, 7500)).status).toBe(200);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  expect((await f.ledger()).filter(row => row.reversesEntryId === entryId).map(row => [row.kind, row.amountMinor])).toEqual([
    ["payment_refund", -2000], ["payment_refund", -3000], ["reversal", -7500],
  ]);
  expect(await receipts()).toEqual(original);
  expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").collect())).toEqual([
    expect.objectContaining({ evidenceReference: "paystack:refund.processed:2", status: "applied" }),
  ]);
  expect(await f.t.run(ctx => ctx.db.query("settlementLedgers").collect())).toEqual([]);
  vi.unstubAllEnvs();
});

function checkoutAttempt(f: Awaited<ReturnType<typeof fixture>>, reference: string, invoiceId: Id<"studentInvoices">) {
  return f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
    schoolId: f.schoolId, invoiceId, reference, provider: "paystack", providerMode: "test",
    amount: 100, currency: "NGN", checkoutPayload: {}, status: "awaiting_payer_return",
  });
}

function gatewayEvent(schoolId: Id<"schools">, reference: string, amountMinor: number, invoiceId?: Id<"studentInvoices">) {
  return { schoolId, provider: "paystack" as const, providerMode: "test" as const, reference, invoiceId, amountMinor,
    currency: "NGN", eventId: `event:${reference}`, eventType: "charge.success", rawBody: "{}", payload: {},
    signatureValid: true, attemptReconciliationSource: "webhook" as const };
}

test("Portal payment return fails closed for legacy, ambiguous and foreign references, and a later zero is not closing proof", async () => {
  const f = await fixture();
  const [first, second] = f.invoiceIds;
  const recordAttempt = (reference: string, invoiceId: Id<"studentInvoices">, amount: number, portal: boolean) =>
    f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
      schoolId: f.schoolId, invoiceId, reference, gatewayReference: reference, provider: "paystack", providerMode: "test",
      amount, currency: "NGN", checkoutPayload: {}, status: "link_generated", ...(portal ? {
        checkoutOrigin: "family_portal" as const, billingPeriodKey: `term:${f.termId}`,
        checkoutPeriod: { sessionId: f.sessionId, termId: f.termId, cadence: "termly" as const },
      } : {}),
    });
  const post = (reference: string, invoiceId: Id<"studentInvoices">, amount: number) => f.t.mutation(
    internal.functions.billing.recordVerifiedGatewayEventInternal, gatewayEvent(f.schoolId, reference, amount, invoiceId));
  const get = (reference: string) => f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" });
  const partial = "portal-part-payment";
  await recordAttempt(partial, first, 40, true);
  expect(await get(partial)).toMatchObject({ state: "pending", balanceMinor: null, receipt: null });
  const partPosted = await post(partial, first, 4000);
  expect(await get(partial)).toMatchObject({ state: "applied", balanceMinor: 6000,
    receipt: { paymentId: partPosted.payment?._id, appliedMinor: 4000, reference: partial } });
  expect(await get("wrong-reference")).toBeNull();
  expect(await f.maker.query(finance.portal.getOwnPaymentReturn, { reference: partial, accountId: "maker" })).toBeNull();
  expect(await f.parent.query(finance.portal.getOwnPaymentReturn, { reference: partial, accountId: "another-account" })).toBeNull();
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", first);
    if (!invoice) throw new Error("Missing bill");
    await postLedgerEntry(ctx, { schoolId: f.schoolId, kind: "adjustment", invoice, amountMinor: -6000,
      actor: { role: "test" }, lineItems: [], request: "adjust", idempotencyKey: "adjust", reason: "Test adjustment" });
  });
  expect(await f.invoice(first)).toMatchObject({ status: "paid", lastPaymentId: partPosted.payment?._id });
  expect(await get(partial)).toMatchObject({ state: "applied", balanceMinor: 0 });

  const adminReference = "admin-same-reference";
  const legacy = await recordAttempt(adminReference, second, 100, false);
  expect((await recordAttempt(adminReference, second, 100, true))._id).toBe(legacy._id);
  const unchangedAttempt = await f.t.run(ctx => ctx.db.get("billingPaymentAttempts", legacy._id));
  expect(unchangedAttempt?.checkoutOrigin).toBeUndefined();
  expect(unchangedAttempt?.checkoutPeriod).toBeUndefined();
  await post(adminReference, second, 10_000);
  expect(await f.invoice(second)).toMatchObject({ balanceDue: 0, status: "paid" });
  expect(await get(adminReference)).toMatchObject({ state: "not_confirmed", balanceMinor: null, receipt: null });
  expect((await f.ledger()).filter(entry => entry.kind === "payment").every(entry => entry.closingInvoiceVersion === undefined)).toBe(true);
  const unapplied = "portal-received-unapplied";
  await recordAttempt(unapplied, second, 10, true);
  await post(unapplied, second, 1000);
  expect(await get(unapplied)).toMatchObject({ state: "unapplied", receipt: null });

  const foreign = await f.t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "Another School", slug: "other-return", status: "active", createdAt: 1, updatedAt: 1 });
    const target = await ctx.db.get("studentInvoices", first);
    const attempt = await ctx.db.get("billingPaymentAttempts", legacy._id);
    if (!target || !attempt) throw new Error("Missing fixtures");
    const { _id, _creationTime, ...fields } = target;
    const invoiceId = await ctx.db.insert("studentInvoices", { ...fields, schoolId });
    const { _id: attemptId, _creationTime: attemptTime, ...attemptFields } = attempt;
    await ctx.db.insert("billingPaymentAttempts", { ...attemptFields, schoolId, invoiceId });
    await ctx.db.insert("billingPaymentAttempts", { ...attemptFields, schoolId, invoiceId, reference: "foreign-ref" });
    return "foreign-ref";
  });
  expect(await get(foreign)).toBeNull();
  expect(await get(adminReference)).toBeNull();
});

test.each(["missing key", "wrong term", "annual invoice moved to another term"] as const)(
  "Portal return suppresses confirmation without blocking the payment: %s", async issue => {
    const f = await fixture();
    const [invoiceId] = f.invoiceIds;
    const reference = "wrong-checkout-period";
    const anotherTerm = await f.t.run(ctx => ctx.db.insert("academicTerms", {
      schoolId: f.schoolId, sessionId: f.sessionId, name: "Another term", startDate: f.dueDate + 1,
      endDate: f.dueDate + 10, isActive: false, createdAt: 1, updatedAt: 1,
    }));
    const annually = issue === "annual invoice moved to another term";
    await f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
      schoolId: f.schoolId, invoiceId, reference, gatewayReference: reference, provider: "paystack", providerMode: "test",
      checkoutOrigin: "family_portal", checkoutPeriod: { sessionId: f.sessionId, termId: f.termId, cadence: annually ? "annually" : "termly" },
      billingPeriodKey: issue === "missing key" ? undefined : annually ? `session:${f.sessionId}` : `term:${anotherTerm}`,
      amount: 100, currency: "NGN", checkoutPayload: {}, status: "link_generated",
    });
    if (annually) await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { termId: anotherTerm }));
    const { payment } = await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal,
      gatewayEvent(f.schoolId, reference, 10_000, invoiceId));
    expect(payment).toMatchObject({ amountApplied: 100, reference });
    expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 0, status: "paid" });
    expect((await f.ledger()).find(entry => entry.kind === "payment")?.closingInvoiceVersion).toBeUndefined();
    expect(await f.parent.query(finance.portal.getOwnPaymentReturn, { reference, accountId: "parent" }))
      .toMatchObject({ state: "not_confirmed", balanceMinor: null, receipt: null });
  },
);

test("concurrent webhook and manual recording converge on one receipt, then both replay without another payment", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const manual = { invoiceId, idempotencyKey: "front-desk", reference: "settlement-race", settlementProvider: "paystack" as const,
    amountReceived: 100, paymentMethod: "bank_transfer" as const };
  const event = gatewayEvent(f.schoolId, manual.reference, 10_000, invoiceId);
  const [a, b] = await Promise.all([
    f.maker.mutation(finance.billing.recordManualPayment, manual),
    f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event),
  ]);
  expect(a.payment._id).toBe(b.payment?._id);
  expect((await f.maker.mutation(finance.billing.recordManualPayment, manual)).payment._id).toBe(a.payment._id);
  expect((await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event)).payment?._id).toBe(a.payment._id);
  await expect(f.maker.mutation(finance.billing.recordManualPayment, { ...manual, reference: "different" })).rejects.toThrow(/different payment details/);
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 0, amountPaid: 100 });
  expect((await f.ledger()).map(row => [row.kind, row.amountMinor])).toEqual([["opening_balance", 10_000], ["payment", 10_000]]);
  expect(await f.t.run(ctx => ctx.db.query("paymentAllocations").collect())).toHaveLength(1);
});

test("sponsor profiles support reviewed linked-student changes, school isolation, search and audited archive/restore", async () => {
  const f = await fixture();
  const profiles = finance.billingSponsorProfiles;
  const schoolId = f.schoolId;
  const [first, second] = f.studentIds;
  const draft = { schoolId, name: "  Blue River Foundation ", sponsorType: "foundation" as const,
    contactEmail: " CONTACT@blueriver.example ", notes: "Annual sponsorship", linkedStudentIds: [first] };
  const save = { ...draft, idempotencyKey: "create-sponsor" };
  const list = (status?: "active" | "archived", search?: string) => f.maker.query(profiles.listSponsorProfiles, { schoolId, status, search, paginationOpts });
  const preview = await f.maker.query(profiles.previewSaveSponsorProfile, draft);
  expect(preview).toMatchObject({ name: "Blue River Foundation", addedStudentIds: [first], removedStudentIds: [] });
  expect((await list()).page).toEqual([]);
  await expect(f.parent.mutation(profiles.saveSponsorProfile, save)).rejects.toThrow();
  await expect(f.parent.query(profiles.listSponsorProfiles, { schoolId, paginationOpts })).rejects.toThrow();
  const sponsorProfileId = await f.maker.mutation(profiles.saveSponsorProfile, save);
  expect(await f.maker.mutation(profiles.saveSponsorProfile, save)).toBe(sponsorProfileId);
  await expect(f.maker.mutation(profiles.saveSponsorProfile, { ...save, notes: "Different" })).rejects.toThrow(/different details/);
  const scope = { schoolId, sponsorProfileId };
  const detail = () => f.maker.query(profiles.getSponsorProfileDetail, scope);
  expect(await detail()).toMatchObject({ profile: { contactEmail: "contact@blueriver.example", notes: draft.notes, createdBy: f.adminId },
    linkedStudents: [{ studentId: first, classId: f.classId, className: "Primary 1", status: "active" }], history: { page: [] } });
  expect((await list("active", "blue riv")).page).toEqual([
    { _id: sponsorProfileId, name: "Blue River Foundation", sponsorType: "foundation", status: "active", linkedStudentCount: 1, totalCreditRecordedMinor: 0 },
  ]);
  const otherSchoolId = await f.otherSchool();
  const foreign = await f.t.run(async ctx => {
    const userId = await ctx.db.insert("users", { schoolId: otherSchoolId, authId: "other-admin", name: "Other Admin", email: "admin@other.example",
      role: "admin", authTokenIdentifier: identity("other-admin").tokenIdentifier, createdAt: 1, updatedAt: 1 });
    const student = await ctx.db.get("students", first);
    if (!student) throw new Error("Missing fixture student");
    return ctx.db.insert("students", { schoolId: otherSchoolId, userId, classId: student.classId, admissionNumber: "FOREIGN", createdAt: 1, updatedAt: 1 });
  });
  const outsider = f.t.withIdentity(identity("other-admin"));
  await expect(outsider.query(profiles.getSponsorProfileDetail, scope)).rejects.toThrow();
  expect(await outsider.query(profiles.getSponsorProfileDetail, { ...scope, schoolId: otherSchoolId })).toBeNull();
  await expect(outsider.mutation(profiles.saveSponsorProfile, { ...save, ...scope, schoolId: otherSchoolId })).rejects.toThrow(/not found/);
  await expect(f.maker.query(profiles.previewSaveSponsorProfile, { ...draft, linkedStudentIds: [foreign] })).rejects.toThrow(/from this school/);
  await expect(f.maker.mutation(profiles.saveSponsorProfile, { ...save, idempotencyKey: "foreign", linkedStudentIds: [foreign] })).rejects.toThrow(/from this school/);
  await expect(f.maker.query(profiles.previewSaveSponsorProfile, { ...draft, linkedStudentIds: [first, first] })).rejects.toThrow(/different students/);
  const update = { ...scope, name: "River Foundation", sponsorType: "foundation" as const, notes: " ", linkedStudentIds: [second] };
  expect(await f.maker.query(profiles.previewSaveSponsorProfile, update)).toMatchObject({ addedStudentIds: [second], removedStudentIds: [first] });
  expect(await f.maker.mutation(profiles.saveSponsorProfile, { ...update, idempotencyKey: "update" })).toBe(sponsorProfileId);
  expect((await detail())?.profile.notes).toBeUndefined();
  expect((await detail())?.profile.contactEmail).toBe("contact@blueriver.example");
  const archive = { ...scope, status: "archived" as const };
  expect(await f.maker.query(profiles.previewSetSponsorProfileStatus, archive)).toMatchObject({ currentStatus: "active", linkedStudentCount: 1 });
  const archiveRequest = { ...archive, idempotencyKey: "archive" };
  await f.maker.mutation(profiles.setSponsorProfileStatus, archiveRequest);
  expect((await list("active")).page).toEqual([]);
  expect((await list("archived", "river")).page).toMatchObject([{ _id: sponsorProfileId, status: "archived" }]);
  expect((await detail())?.linkedStudents).toMatchObject([{ studentId: second, status: "inactive" }]);
  await f.maker.mutation(profiles.setSponsorProfileStatus, { ...scope, status: "active", idempotencyKey: "restore" });
  await f.maker.mutation(profiles.setSponsorProfileStatus, archiveRequest);
  expect((await detail())?.linkedStudents).toMatchObject([{ studentId: second, status: "active" }]);
  const events = await f.t.run(ctx => ctx.db.query("auditEvents").take(10));
  expect(events.map(event => event.action)).toEqual([
    "sponsor_profile_created", "sponsor_profile_updated", "sponsor_profile_archived", "sponsor_profile_restored",
  ]);
  expect(JSON.stringify(events)).not.toMatch(/Annual sponsorship|blueriver/);
});

test("linked sponsor deposits retain exact gross kobo totals and ledger history across reversals", async () => {
  const f = await fixture();
  const { billingCredits: credits, billingSponsorProfiles: profiles } = finance;
  const schoolId = f.schoolId;
  const sponsorProfileId = await f.maker.mutation(profiles.saveSponsorProfile, { schoolId,
    name: "Sponsor", sponsorType: "organization", idempotencyKey: "create" });
  const detail = () => f.maker.query(profiles.getSponsorProfileDetail, { schoolId, sponsorProfileId });
  const credit = { schoolId, sponsorProfileId, amountMinor: 15_007, reference: "sponsor-reference", reason: "Sponsor deposit", idempotencyKey: "deposit" };
  const otherSchoolId = await f.otherSchool();
  const foreignSponsor = await f.t.run(async ctx => {
    const profile = await ctx.db.get("sponsorProfiles", sponsorProfileId);
    if (!profile) throw new Error("Missing fixture profile");
    const { _id, _creationTime, ...fields } = profile;
    return ctx.db.insert("sponsorProfiles", { ...fields, schoolId: otherSchoolId });
  });
  await expect(f.maker.mutation(credits.recordSponsorCredit, { ...credit, sponsorProfileId: foreignSponsor })).rejects.toThrow(/active sponsor from this school/);
  await expect(f.maker.mutation(credits.recordSponsorCredit, { ...credit, amountMinor: 15_007.5 })).rejects.toThrow();
  const { idempotencyKey: _idempotencyKey, ...creditPreview } = credit;
  expect(await f.maker.query(credits.previewSponsorCredit, creditPreview)).toMatchObject({ sponsorProfileId, amountMinor: 15_007, conflict: null });
  const sponsorCreditId = await f.maker.mutation(credits.recordSponsorCredit, credit);
  expect(await f.maker.mutation(credits.recordSponsorCredit, credit)).toBe(sponsorCreditId);
  await expect(f.maker.mutation(credits.recordSponsorCredit, { ...credit, sponsorProfileId: undefined })).rejects.toThrow(/different details/);
  await expect(f.maker.mutation(credits.recordSponsorCredit, { ...credit, idempotencyKey: "new-key" })).rejects.toThrow(/settlement reference/);
  await f.maker.mutation(credits.recordSponsorCredit, { ...credit, sponsorProfileId: undefined, amountMinor: 365, reference: "unlinked", idempotencyKey: "unlinked" });
  const [invoiceId] = f.invoiceIds;
  const [studentId] = f.studentIds;
  const [entryId] = await f.maker.mutation(credits.allocateSponsorCredit, { schoolId, sponsorCreditId,
    targets: [{ invoiceId, amountMinor: 521 }], reason: "Sponsor allocation", idempotencyKey: "allocate" });
  expect(await detail()).toMatchObject({ profile: { totalCreditRecordedMinor: 15_007 }, history: { page: [
    { kind: "sponsor_allocation", entryId, studentId, invoiceId, sponsorCreditId, amountMinor: 521, reversed: false, currency: "NGN" },
    { kind: "sponsor_credit", sponsorCreditId, amountMinor: 15_007, reversed: false },
  ] } });
  const historyFirst = await f.maker.query(profiles.getSponsorProfileDetail, { schoolId, sponsorProfileId, historyPaginationOpts: { cursor: null, numItems: 1 } });
  if (!historyFirst) throw new Error("Missing sponsor");
  expect(historyFirst.history.page).toMatchObject([{ kind: "sponsor_allocation" }]);
  expect(await f.maker.query(profiles.getSponsorProfileDetail, { schoolId, sponsorProfileId,
    historyPaginationOpts: { cursor: historyFirst.history.continueCursor, numItems: 1 } })).toMatchObject({ history: { page: [{ kind: "sponsor_credit" }] } });
  const deposit = await f.maker.query(credits.getSponsorCredit, { schoolId, credit: { id: sponsorCreditId } });
  if (!deposit) throw new Error("Missing deposit");
  expect(deposit).toMatchObject({ sponsorProfileId, remainingMinor: 14_486 });
  await f.maker.mutation(profiles.setSponsorProfileStatus, { schoolId, sponsorProfileId, status: "archived", idempotencyKey: "archive" });
  expect(await f.maker.mutation(credits.recordSponsorCredit, credit)).toBe(sponsorCreditId);
  await expect(f.maker.mutation(credits.recordSponsorCredit, { ...credit, reference: "new-deposit", idempotencyKey: "new-ref" })).rejects.toThrow(/active sponsor/);
  await f.checker.mutation(credits.reverseLedgerEntry, { schoolId, entryId, idempotencyKey: "reverse-allocation", reason: "Allocation correction" });
  await f.checker.mutation(credits.reverseLedgerEntry, { schoolId, entryId: deposit.entryId, idempotencyKey: "reverse-deposit", reason: "Deposit correction" });
  expect(await detail()).toMatchObject({ profile: { status: "archived", totalCreditRecordedMinor: 15_007 }, history: { page: [
    { entryId, reversed: true }, { entryId: deposit.entryId, reversed: true },
  ] } });
  expect(await f.maker.query(credits.getSponsorCredit, { schoolId, credit: { id: sponsorCreditId } })).toMatchObject({ remainingMinor: 0 });
});

test("a prepaid sponsor receipt can fund multiple siblings; reversing allocations restores credit and leaves receipts unchanged", async () => {
  const f = await fixture();
  const [first, second] = f.invoiceIds;
  const scope = { schoolId: f.schoolId };
  const credit = { ...scope, amountMinor: 15_007, reference: "sponsor-cash-ref", reason: "Sponsor deposit", idempotencyKey: "deposit", paymentMethod: "cash" as const };
  await expect(f.parent.mutation(finance.billingCredits.recordSponsorCredit, credit)).rejects.toThrow();
  const sponsorCreditId = await f.maker.mutation(finance.billingCredits.recordSponsorCredit, credit);
  expect(await f.maker.mutation(finance.billingCredits.recordSponsorCredit, credit)).toBe(sponsorCreditId);
  expect(await f.invoice(first)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  const deposit = await f.maker.query(finance.billingCredits.getSponsorCredit, { ...scope, credit: { reference: credit.reference } });
  if (!deposit) throw new Error("Missing recorded deposit");
  expect(deposit).toMatchObject({ _id: sponsorCreditId, remainingMinor: 15_007, receipt: { sponsorPaymentMethod: "cash" } });
  const otherSchoolId = await f.t.run(ctx => ctx.db.insert("schools", { name: "Other School", slug: "other-school", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, createdAt: 1, updatedAt: 1 }));
  await expect(f.maker.query(finance.billingCredits.getSponsorCredit, { schoolId: otherSchoolId, credit: { id: sponsorCreditId } })).rejects.toThrow();
  const targets = [{ invoiceId: first, amountMinor: 10_000 }, { invoiceId: second, amountMinor: 5001 }];
  const quote = await f.maker.query(finance.billingCredits.previewSponsorAllocation, { ...scope, sponsorCreditId, targets });
  const allocation = { ...scope, sponsorCreditId, targets, reviewedVersion: quote.version,
    idempotencyKey: "allocate", reason: "Sponsor named both students" };
  await expect(f.maker.mutation(finance.billingCredits.allocateSponsorCredit, { ...allocation, reviewedVersion: "stale-credit" })).rejects.toThrow(/review the allocation again/i);
  await expect(f.maker.mutation(finance.billingCredits.allocateSponsorCredit, { ...allocation, reviewedVersion: undefined,
    targets: [{ invoiceId: first, amountMinor: 10_000 }, { invoiceId: second, amountMinor: 6000 }] })).rejects.toThrow(/allocation conflicts/i);
  expect(await f.invoice(second)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", second, { manualOutstandingFee: { sourceReference: "ARREARS", asOf: 1 } }));
  const arrearsQuote = await f.maker.query(finance.billingCredits.previewSponsorAllocation, { ...scope, sponsorCreditId, targets });
  expect(arrearsQuote.rows[1].conflict).toMatch(/oldest-first/);
  await expect(f.maker.mutation(finance.billingCredits.allocateSponsorCredit, { ...allocation, reviewedVersion: arrearsQuote.version })).rejects.toThrow(/allocation conflicts/i);
  expect(await f.invoice(first)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  await f.t.run(ctx => ctx.db.patch("studentInvoices", second, { manualOutstandingFee: undefined }));
  const [firstEntry, secondEntry] = await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, allocation);
  expect(await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, allocation)).toEqual([firstEntry, secondEntry]);
  expect(await f.invoice(second)).toMatchObject({ amountPaid: 50.01, balanceDue: 49.99, collectionFundingMinor: { sponsor: 5001 } });
  const before = await f.t.run(ctx => ctx.db.query("billingPayments").collect());
  expect(before).toHaveLength(2);
  expect(before.every(row => row.paymentMethod === "cash" && row.fundingSource === "sponsor")).toBe(true);
  const historyArgs = { ...scope, sponsorCreditId, paginationOpts };
  expect((await f.maker.query(finance.billingCredits.listSponsorAllocations, historyArgs)).page.map(row => row.entryId)).toEqual(expect.arrayContaining([firstEntry, secondEntry]));
  await expect(f.parent.query(finance.billingCredits.listSponsorAllocations, historyArgs)).rejects.toThrow();
  const reverseDeposit = { ...scope, entryId: deposit.entryId, idempotencyKey: "reverse-deposit", reason: "Sponsor deposit correction" };
  expect(await f.checker.query(finance.billingCredits.previewLedgerReversal, { ...scope, entryId: deposit.entryId })).toMatchObject({ blockedReason: expect.stringMatching(/reverse the allocations/i) });
  await expect(f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reverseDeposit)).rejects.toThrow(/reverse the allocations/i);
  const reversal = { ...scope, entryId: secondEntry, idempotencyKey: "reverse", reason: "Sponsor corrected its allocation" };
  await expect(f.parent.mutation(finance.billingCredits.reverseLedgerEntry, reversal)).rejects.toThrow();
  const reversalId = await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reversal);
  expect(await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reversal)).toBe(reversalId);
  await expect(f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...reversal, idempotencyKey: "again" })).rejects.toThrow(/already been reversed/);
  expect(await f.t.run(ctx => ctx.db.get("sponsorCredits", sponsorCreditId))).toMatchObject({ remainingMinor: 5007 });
  expect(await f.invoice(second)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").collect())).toEqual(before);
  expect(await f.t.run(ctx => ctx.db.get("ledgerEntries", reversalId))).toMatchObject({ amountMinor: -5001, reversesEntryId: secondEntry });
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[1] });
  expect(portal.payments[0]).toMatchObject({ fundingSource: "sponsor", status: "reversed" });
  expect(portal.studentSummary.outstandingBalance).toBe(100);
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...reversal, entryId: firstEntry, idempotencyKey: "reverse-first" });
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reverseDeposit);
  expect(await f.maker.query(finance.billingCredits.getSponsorCredit, { ...scope, credit: { id: sponsorCreditId } })).toMatchObject({ remainingMinor: 0, reversed: true });
  expect(await f.t.run(ctx => ctx.db.query("billingPayments").collect())).toEqual(before);
});

test("manual Paystack recording cannot reuse a sponsor deposit reference but distinct settlements and replay work", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "sponsor-settlement-123";
  const sponsorCreditId = await f.maker.mutation(finance.billingCredits.recordSponsorCredit, {
    schoolId: f.schoolId, amountMinor: 3500, reference, reason: "Sponsor deposit",
    paymentMethod: "bank_transfer", idempotencyKey: "sponsor-settlement",
  });
  const payment = { invoiceId, reference, amountReceived: 35, paymentMethod: "bank_transfer" as const,
    settlementProvider: "paystack" as const, idempotencyKey: "manual-paystack-settlement" };
  await expect(f.maker.mutation(finance.billing.recordManualPayment, payment)).rejects.toThrow(/already recorded as a sponsor deposit/);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  expect(await f.maker.query(finance.billingCredits.getSponsorCredit, { schoolId: f.schoolId, credit: { id: sponsorCreditId } })).toMatchObject({ remainingMinor: 3500 });
  const distinct = { ...payment, reference: "different-bank-settlement" };
  const receipt = await f.maker.mutation(finance.billing.recordManualPayment, distinct);
  expect(receipt.payment).toMatchObject({ reference: distinct.reference, provider: "paystack", amountApplied: 35 });
  expect((await f.maker.mutation(finance.billing.recordManualPayment, distinct)).payment._id).toBe(receipt.payment._id);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 35, balanceDue: 65 });
  expect((await f.ledger()).filter(entry => entry.kind === "sponsor_credit" || entry.kind === "payment")).toHaveLength(2);
});

test("maker-checker rejects self-approval and stale invoice versions, then posts an approved waiver once", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const [invoiceId] = f.invoiceIds;
  const target = { invoiceId, amountMinor: 2000 };
  const args = { ...scope, target };
  const [preview] = (await f.maker.query(finance.billingApprovals.previewWaiver, args)).rows;
  expect(preview).toMatchObject({ beforeMinor: 10_000, afterMinor: 8000, conflict: null });
  const relief = { kind: "waiver" as const, target, reviewedVersion: preview.version };
  const request = { ...scope, relief, reason: "Approved financial assistance", idempotencyKey: "waiver-stale" };
  await expect(f.parent.mutation(finance.billingApprovals.requestReliefApproval, request)).rejects.toThrow();
  await expect(f.maker.query(finance.billingApprovals.previewWaiver, { ...args, schoolId: await f.otherSchool() })).rejects.toThrow();
  const staleId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request);
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 100, waiverAmount: 0 });
  expect(await f.checker.query(finance.billingApprovals.listReliefApprovals, { ...scope, paginationOpts, waiversOnly: true, pendingOnly: true }))
    .toMatchObject({ page: [{ _id: staleId }] });
  const decision = { ...scope, approvalRequestId: staleId, decision: "approved" as const, idempotencyKey: "approve" };
  await expect(f.maker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/different person/);
  const receipt = await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId, reference: "cash-proof", amountReceived: 5, paymentMethod: "cash" });
  const before = await f.t.run(ctx => ctx.db.get("billingPayments", receipt.payment._id));
  expect(await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request)).toBe(staleId);
  await expect(f.maker.mutation(finance.billingApprovals.requestReliefApproval, { ...request, idempotencyKey: "stale-first-submit" }))
    .rejects.toThrow(/Invoice details changed/);
  expect(await f.maker.query(finance.billingApprovals.previewReliefDecision, { ...scope, approvalRequestId: staleId })).toMatchObject({ canDecide: false, canApprove: false });
  expect(await f.checker.query(finance.billingApprovals.previewReliefDecision, { ...scope, approvalRequestId: staleId })).toMatchObject({ canDecide: true, canApprove: false });
  await expect(f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/Invoice details changed/);
  expect(await f.t.run(ctx => ctx.db.get("approvalRequests", staleId))).not.toHaveProperty("decision");
  await f.checker.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, decision: "rejected" });
  const [fresh] = (await f.maker.query(finance.billingApprovals.previewWaiver, args)).rows;
  await expect(f.maker.mutation(finance.billingApprovals.requestReliefApproval, { ...request, relief: { ...relief, reviewedVersion: fresh.version } })).rejects.toThrow(/different details/);
  const approvalRequestId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, {
    ...request, relief: { ...relief, reviewedVersion: fresh.version }, idempotencyKey: "waiver-fresh",
  });
  await expect(f.parent.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, approvalRequestId })).rejects.toThrow();
  const approved = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, approvalRequestId });
  expect(await f.checker.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, approvalRequestId })).toEqual(approved);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 5, waiverAmount: 20, totalAmount: 80, balanceDue: 75 });
  expect((await f.ledger()).filter(entry => entry.kind === "waiver")).toHaveLength(1);
  expect(await f.t.run(ctx => ctx.db.get("billingPayments", receipt.payment._id))).toEqual(before);
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] });
  expect(portal.invoices[0]).toMatchObject({ waiverAmount: 20, amountPaid: 5, balanceDue: 75 });
});

test("percentage reductions use only provable eligible fees and own history stays scoped through reversal", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const [invoiceId, otherInvoice] = f.invoiceIds;
  await f.t.run(async ctx => {
    const lineItems = [{ id: "tuition", label: "Tuition", amount: 60, category: "tuition" as const, order: 0 },
      { id: "transport", label: "Transport", amount: 40, category: "transport" as const, order: 1, isOptional: true },
      { id: "exam", label: "Exam", amount: 99, category: "exam" as const, order: 2, isOptional: true, isSelected: false }];
    await ctx.db.patch("studentInvoices", invoiceId, { lineItems });
    await ctx.db.patch("studentInvoices", otherInvoice, { lineItems });
  });
  const input = { invoiceId, kind: "discount" as const,
    calculation: { mode: "percentage" as const, rateBps: 1000, categories: ["tuition" as const] } };
  const quote = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input });
  expect(quote).toMatchObject({ row: { beforeMinor: 10_000, afterMinor: 9400, amountMinor: 600, conflict: null }, snapshot: { baseMinor: 6000 } });
  const payload = { ...scope, relief: { kind: "invoice_reduction" as const, input, reviewedVersion: quote.snapshot.reviewedVersion },
    reason: "Student fee assistance", idempotencyKey: "percent-of-tuition" };
  const approvalRequestId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, payload);
  expect(await f.maker.mutation(finance.billingApprovals.requestReliefApproval, payload)).toBe(approvalRequestId);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  const approval = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, {
    ...scope, approvalRequestId, decision: "approved", idempotencyKey: "approve-percent-of-tuition",
  });
  const [entryId] = approval.entryIds;
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, discountAmount: 6, balanceDue: 94 });
  expect(await f.maker.query(finance.billingApprovals.listOwnReliefRequests, { ...scope, paginationOpts })).toMatchObject({ page: [{ id: approvalRequestId, status: "approved" }] });
  expect(await f.checker.query(finance.billingApprovals.listOwnReliefRequests, { ...scope, paginationOpts })).toMatchObject({ page: [] });
  await expect(f.maker.query(finance.billingApprovals.listOwnReliefRequests, { schoolId: await f.otherSchool(), paginationOpts })).rejects.toThrow();
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...scope, entryId, reason: "Not applicable", idempotencyKey: "reverse-discount" });
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, discountAmount: 0, balanceDue: 100 });
  expect(await f.maker.query(finance.billingApprovals.listOwnReliefRequests, { ...scope, paginationOpts })).toMatchObject({ page: [{ status: "reversed" }] });
  await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId: otherInvoice, reference: "partial-mixed", amountReceived: 25, paymentMethod: "cash" });
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input: { ...input, invoiceId: otherInvoice } }))
    .toMatchObject({ row: { amountMinor: 0, afterMinor: 7500, conflict: expect.stringMatching(/can't be verified/) } });
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input: {
    ...input, invoiceId: otherInvoice, calculation: { ...input.calculation, categories: ["tuition", "transport"] },
  } })).toMatchObject({ row: { amountMinor: 750, afterMinor: 6750, conflict: null }, snapshot: { baseMinor: 7500 } });
});

test("direct reductions require the exact proprietor, an explicit cap and a matching policy version", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  await f.t.run(async ctx => {
    const now = Date.now();
    const personId = await ctx.db.insert("persons", { name: "School owner", email: "maker@example.test", authTokenIdentifier: identity("maker").tokenIdentifier, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.patch("users", f.adminId, { personId });
    await ctx.db.insert("branchMemberships", { ...scope, personId, legacyUserId: f.adminId, isDefaultBranch: true, status: "active", joinedAt: now, updatedAt: now });
    const groupId = await ctx.db.insert("schoolGroups", { name: "School group", slug: "school-group", proprietorPersonId: personId, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolGroupBranches", { ...scope, groupId, isHeadquarters: true, linkedAt: now });
  });
  expect(await f.maker.query(finance.billingApprovals.getInvoiceReductionPolicy, scope)).toMatchObject({ revision: 0, directEnabled: false, canConfigure: true });
  const save = { ...scope, directEnabled: true, expectedRevision: 0, idempotencyKey: "enable-direct" };
  await expect(f.maker.mutation(finance.billingApprovals.saveInvoiceReductionPolicy, save)).rejects.toThrow(/positive cap/);
  const { idempotencyKey, ...policyPreview } = save;
  const past = { ...policyPreview, directCapMinor: 800, sibling: {
    effectiveAt: 1, tiers: [{ minimumChildren: 2 as const, rateBps: 500 }], categories: ["tuition" as const],
  } };
  await expect(f.maker.query(finance.billingApprovals.previewInvoiceReductionPolicy, { ...past, asOf: Date.now() })).rejects.toThrow(/take effect in the future/);
  await expect(f.maker.mutation(finance.billingApprovals.saveInvoiceReductionPolicy, { ...past, idempotencyKey })).rejects.toThrow(/take effect in the future/);
  await expect(f.checker.mutation(finance.billingApprovals.saveInvoiceReductionPolicy, { ...save, directCapMinor: 800 })).rejects.toThrow(/proprietor/);
  const input = { invoiceId: f.invoiceIds[0], kind: "waiver" as const, calculation: { mode: "fixed" as const, amountMinor: 800 } };
  const before = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input });
  expect(before.directPolicyVersion).toBeNull();
  const rev = await f.maker.mutation(finance.billingApprovals.saveInvoiceReductionPolicy, { ...save, directCapMinor: 800 });
  expect(await f.maker.mutation(finance.billingApprovals.saveInvoiceReductionPolicy, { ...save, directCapMinor: 800 })).toBe(rev);
  const quote = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input });
  expect(quote.directPolicyVersion).toBe(rev);
  const action = { ...scope, input, reviewedVersion: quote.snapshot.reviewedVersion, policyVersion: rev,
    reason: "School assistance", idempotencyKey: "apply-direct" };
  await expect(f.checker.mutation(finance.billingApprovals.applyInvoiceReductionDirectly, action)).rejects.toThrow(/proprietor/);
  await expect(f.maker.mutation(finance.billingApprovals.applyInvoiceReductionDirectly, { ...action, policyVersion: 0 })).rejects.toThrow(/new review or independent approval/);
  const above = { ...input, calculation: { ...input.calculation, amountMinor: 801 } };
  const aboveQuote = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input: above });
  expect(aboveQuote.directPolicyVersion).toBeNull();
  await expect(f.maker.mutation(finance.billingApprovals.applyInvoiceReductionDirectly, { ...action, input: above, reviewedVersion: aboveQuote.snapshot.reviewedVersion })).rejects.toThrow(/independent approval/);
  const id = await f.maker.mutation(finance.billingApprovals.applyInvoiceReductionDirectly, action);
  expect(await f.maker.mutation(finance.billingApprovals.applyInvoiceReductionDirectly, action)).toBe(id);
  expect(await f.invoice(input.invoiceId)).toMatchObject({ amountPaid: 0, waiverAmount: 8, balanceDue: 92 });
  expect((await f.ledger()).find(entry => entry._id === id)).toMatchObject({ fundingSource: "waiver", reduction: { policyRevision: rev } });
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...scope, entryId: id, reason: "Correction", idempotencyKey: "reverse-direct" });
  expect(await f.invoice(input.invoiceId)).toMatchObject({ amountPaid: 0, waiverAmount: 0, balanceDue: 100 });
});

test("sibling reductions use the highest household tier and cannot be applied twice after reversal", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const [invoiceId] = f.invoiceIds;
  const third = await f.t.run(async ctx => {
    const student = await ctx.db.get("students", f.studentIds[0]);
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!student || !invoice) throw new Error("Missing fixture records");
    const { _id, _creationTime, ...fields } = student;
    await ctx.db.insert("invoiceReductionPolicies", { ...scope, savedAt: 1, savedBy: f.adminId, revision: 1, idempotencyKey: "sibling-rule", directEnabled: false,
      sibling: { effectiveAt: 1, tiers: [{ minimumChildren: 2, rateBps: 500 }, { minimumChildren: 3, rateBps: 800 }, { minimumChildren: 5, rateBps: 1000 }],
        categories: ["tuition", "boarding", "transport", "exam", "activity", "other"] } });
    return ctx.db.insert("students", { ...fields, admissionNumber: "third-sibling", enrollmentStatus: "active" });
  });
  const input = { invoiceId, kind: "discount" as const, calculation: { mode: "sibling" as const } };
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).toMatchObject({
    row: { conflict: expect.stringMatching(/complete set.*can't be reviewed/) }, rows: [], candidates: [],
  });
  const { reverseId, thirdPersonId } = await f.t.run(async ctx => {
    const first = await ctx.db.get("students", f.studentIds[0]);
    if (!first) throw new Error("Missing fixture student");
    const personId = await ctx.db.insert("persons", { name: "First child", email: "first@example.test", status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch("users", first.userId, { personId });
    const userId = await ctx.db.insert("users", { ...scope, name: "Third child", email: "third@example.test", authId: "third", role: "student", createdAt: 1, updatedAt: 1 });
    const reverseId = await ctx.db.insert("branchMemberships", { ...scope, personId, legacyUserId: userId,
      isDefaultBranch: true, status: "active", joinedAt: 1, updatedAt: 1 });
    const thirdPersonId = await ctx.db.insert("persons", { name: "Third child", email: "third@example.test", status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch("students", third, { userId });
    return { reverseId, thirdPersonId };
  });
  const blocked = { row: { conflict: expect.stringMatching(/complete set.*can't be reviewed/) }, rows: [], candidates: [] };
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).toMatchObject(blocked);
  await f.t.run(async ctx => {
    const link = await ctx.db.get("branchMemberships", reverseId);
    if (!link?.legacyUserId) throw new Error("Missing fixture identity link");
    await ctx.db.patch("users", link.legacyUserId, { personId: thirdPersonId });
  });
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).toMatchObject(blocked);
  const ambiguousId = await f.t.run(async ctx => {
    const link = await ctx.db.get("branchMemberships", reverseId);
    if (!link?.legacyUserId) throw new Error("Missing fixture identity link");
    await ctx.db.patch("users", link.legacyUserId, { personId: undefined });
    await ctx.db.patch("branchMemberships", reverseId, { personId: thirdPersonId });
    const { _id, _creationTime, ...fields } = link;
    return ctx.db.insert("branchMemberships", { ...fields, personId: thirdPersonId });
  });
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).toMatchObject(blocked);
  await f.t.run(ctx => ctx.db.delete("branchMemberships", ambiguousId));
  const quote = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input });
  expect(quote).toMatchObject({ householdCount: 3, tierMinimum: 3, row: { amountMinor: 800 }, snapshot: { policyRevision: 1, rateBps: 800 } });
  const subset = await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input: {
    ...input, calculation: { mode: "sibling", selectedInvoiceIds: [f.invoiceIds[1]] },
  } });
  expect(subset).toMatchObject({ householdCount: 3, tierMinimum: 3, rows: [{ invoiceId: f.invoiceIds[1], amountMinor: 800 }] });
  const approvalRequestId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, {
    ...scope, relief: { kind: "invoice_reduction", input, reviewedVersion: quote.snapshot.reviewedVersion }, reason: "Sibling rule", idempotencyKey: "request-sibling",
  });
  const approve = { ...scope, approvalRequestId, decision: "approved" as const, idempotencyKey: "approve-sibling" };
  await f.t.run(ctx => ctx.db.patch("students", third, { isArchived: true }));
  await expect(f.checker.mutation(finance.billingApprovals.decideReliefApproval, approve)).rejects.toThrow(/rule is no longer current/);
  await f.t.run(ctx => ctx.db.patch("students", third, { isArchived: false }));
  const { entryIds: [entryId] } = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, approve);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, discountAmount: 8, balanceDue: 92 });
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...scope, entryId, reason: "Correction", idempotencyKey: "reverse-sibling" });
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).toMatchObject({ row: { conflict: expect.stringMatching(/already applied/) } });
});

test("family sibling review binds the full set and posts the rounded shares only once", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const [first, second] = f.invoiceIds;
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", first);
    if (!invoice) throw new Error("Missing fixture invoice");
    const current = invoice.issuedAt;
    await ctx.db.patch("studentInvoices", first, { subtotal: 46_875.05, totalAmount: 46_875.05, balanceDue: 46_875.05, issuedAt: current - 1,
      lineItems: [{ id: "tuition", label: "Tuition", amount: 46_875.05, category: "tuition", order: 0 }] });
    await ctx.db.patch("studentInvoices", second, { subtotal: 28_125.02, totalAmount: 28_125.02, balanceDue: 28_125.02, issuedAt: current,
      lineItems: [{ id: "tuition", label: "Tuition", amount: 28_125.02, category: "tuition", order: 0 }] });
    await ctx.db.insert("invoiceReductionPolicies", { ...scope, savedAt: 1, savedBy: f.adminId, revision: 1, idempotencyKey: "family-rule", directEnabled: false,
      sibling: { scope: "family", effectiveAt: 1, tiers: [{ minimumChildren: 2, rateBps: 800 }], categories: ["tuition"] } });
  });
  const input = { invoiceId: first, kind: "discount" as const, calculation: { mode: "sibling" as const } };
  const preview = () => f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input });
  const quote = await preview();
  expect(quote).toMatchObject({ siblingScope: "family", directPolicyVersion: null, row: { amountMinor: 600_001 }, rows: [
    { invoiceId: first, amountMinor: 375_001 }, { invoiceId: second, amountMinor: 225_000 },
  ] });
  await expect(f.parent.query(finance.billingApprovals.previewInvoiceReduction, { ...scope, input })).rejects.toThrow();
  expect(await f.maker.query(finance.billingApprovals.previewInvoiceReduction, { ...scope,
    input: { ...input, calculation: { ...input.calculation, selectedInvoiceIds: [first] } },
  })).toMatchObject({ rows: [], candidates: [], row: { conflict: expect.any(String) } });
  const request = { ...scope, relief: { kind: "invoice_reduction" as const, input, reviewedVersion: quote.snapshot.reviewedVersion },
    reason: "Sibling discount policy", idempotencyKey: "family-review" };
  const approvalRequestId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request);
  expect(await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request)).toBe(approvalRequestId);
  const decision = { ...scope, approvalRequestId, decision: "approved" as const, idempotencyKey: "family-approve" };
  const approvalRead = { ...scope, approvalRequestId };
  const page = { ...scope, paginationOpts };
  const restricted = await f.t.run(async ctx => {
    const account = identity("limited-approver");
    const personId = await ctx.db.insert("persons", { name: "Limited approver", authTokenIdentifier: account.tokenIdentifier,
      email: "limited@example.test", status: "active", createdAt: 1, updatedAt: 1 });
    const userId = await ctx.db.insert("users", { ...scope, personId, name: "Limited approver", email: "limited@example.test",
      authId: account.subject, authTokenIdentifier: account.tokenIdentifier, role: "admin", createdAt: 1, updatedAt: 1 });
    const membershipId = await ctx.db.insert("branchMemberships", { ...scope, personId, legacyUserId: userId,
      isDefaultBranch: true, status: "active", joinedAt: 1, updatedAt: 1, permissionsManagedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "finance.waivers.approve", grantedAt: 1 });
    return account;
  });
  const limited = f.t.withIdentity(restricted);
  expect((await f.checker.query(finance.billingApprovals.listReliefApprovals, page)).page).toEqual([
    { _id: approvalRequestId, kind: "discount", method: "sibling", requestedAt: expect.any(Number), target: { invoiceId: first, amountMinor: 375_001 } },
  ]);
  expect((await limited.query(finance.billingApprovals.listReliefApprovals, page)).page).toEqual([]);
  expect(await limited.query(finance.billingApprovals.previewReliefDecision, approvalRead)).toBeNull();
  await expect(limited.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/Approval request not found/);
  await expect(f.maker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/different person/);
  await f.t.run(async ctx => {
    const invoice = await ctx.db.get("studentInvoices", second);
    if (!invoice) throw new Error("Missing fixture invoice");
    await ctx.db.insert("invoiceReductionPolicies", { ...scope, savedAt: 2, savedBy: f.adminId, revision: 2, idempotencyKey: "other-family-rule", directEnabled: false,
      sibling: { scope: "family", effectiveAt: invoice.issuedAt, tiers: [{ minimumChildren: 2, rateBps: 900 }], categories: ["transport"] } });
  });
  expect(await preview()).toMatchObject({ rows: [], candidates: [], row: { conflict: expect.any(String) } });
  await expect(f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/no longer current/);
  expect(await f.ledger()).toEqual([]);
  await f.t.run(async ctx => {
    const next = await ctx.db.query("invoiceReductionPolicies").withIndex("by_school_and_key", q => q.eq("schoolId", f.schoolId).eq("idempotencyKey", "other-family-rule")).unique();
    if (!next) throw new Error("Missing rule fixture");
    await ctx.db.delete("invoiceReductionPolicies", next._id);
  });
  const posted = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision);
  expect(await f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision)).toEqual(posted);
  expect(await f.invoice(first)).toMatchObject({ discountAmount: 3750.01, amountPaid: 0 });
  expect(await f.invoice(second)).toMatchObject({ discountAmount: 2250, amountPaid: 0 });
  expect(posted.entryIds).toHaveLength(2);
  expect((await limited.query(finance.billingApprovals.listAppliedInvoiceReductions, page)).page).toEqual([]);
  expect((await f.checker.query(finance.billingApprovals.listAppliedInvoiceReductions, page)).page).toHaveLength(2);
  const reversal = { ...scope, entryId: posted.entryIds[0] };
  expect(await f.checker.query(finance.billingCredits.previewLedgerReversal, reversal)).toEqual({
    entry: { kind: "discount", currency: "NGN" }, alreadyReversed: false, invoiceBalanceChangeMinor: 375_001,
  });
  const reverse = { ...reversal, reason: "Correction", idempotencyKey: "family-reverse" };
  await expect(limited.query(finance.billingCredits.previewLedgerReversal, reversal)).rejects.toThrow(/Ledger entry not found/);
  await expect(limited.mutation(finance.billingCredits.reverseLedgerEntry, reverse)).rejects.toThrow(/Ledger entry not found/);
  const reversalId = await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reverse);
  await expect(limited.mutation(finance.billingCredits.reverseLedgerEntry, reverse)).rejects.toThrow(/Ledger entry not found/);
  expect(await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, reverse)).toBe(reversalId);
  expect(await f.checker.query(finance.billingCredits.previewLedgerReversal, reversal)).toMatchObject({ alreadyReversed: true });
  for (const viewer of [f.checker, limited]) {
    await expect(viewer.query(finance.billingCredits.previewLedgerReversal, { ...scope, entryId: reversalId })).rejects.toThrow(/cannot be reversed/);
  }
  await expect(f.checker.mutation(finance.billingCredits.reverseLedgerEntry, { ...reverse, entryId: reversalId, idempotencyKey: "reverse-the-reversal" }))
    .rejects.toThrow(/cannot be reversed/);
  expect(await preview()).toMatchObject({ rows: [], row: { conflict: expect.stringMatching(/already applied/) } });
  expect(await f.maker.query(finance.billingApprovals.listOwnReliefRequests, page)).toMatchObject({ page: [{ status: "partly_reversed", targetCount: 2 }] });
  await f.t.run(async ctx => {
    const personId = await ctx.db.insert("persons", { name: "Maker", email: "maker@example.test", authTokenIdentifier: identity("maker").tokenIdentifier,
      status: "active", createdAt: 1, updatedAt: 1 });
    await ctx.db.patch("users", f.adminId, { personId });
    const membershipId = await ctx.db.insert("branchMemberships", { ...scope, personId, legacyUserId: f.adminId, isDefaultBranch: true,
      status: "active", joinedAt: 1, updatedAt: 1, permissionsManagedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "finance.waivers.request", grantedAt: 1 });
  });
  expect(await f.maker.query(finance.billingApprovals.listOwnReliefRequests, page)).toMatchObject({ page: [{ id: approvalRequestId, method: "sibling",
    status: "partly_reversed", invoiceNumber: null, targetCount: null, amountMinor: null, currency: null }] });
  await expect(f.maker.mutation(finance.billingApprovals.requestReliefApproval, request)).rejects.toThrow(/required capability/);
});

test("legacy sibling requests cannot start, but exact existing requests and decisions remain valid", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const targets = f.invoiceIds.map(invoiceId => ({ invoiceId, amountMinor: 95 }));
  const request = { ...scope, relief: { kind: "discount" as const, targets }, reason: "Sibling discount",
    idempotencyKey: "legacy-sibling-request" };
  await expect(f.maker.query(finance.billingApprovals.previewSiblingDiscountBatch, { ...scope, targets })).rejects.toThrow(/Review the school's sibling rule/);
  await expect(f.maker.mutation(finance.billingApprovals.requestReliefApproval, request)).rejects.toThrow(/Review the school's sibling rule/);
  const reviewed = await Promise.all(targets.map(async target => ({ ...target,
    version: (await f.maker.query(finance.billingApprovals.previewWaiver, { ...scope, target })).rows[0].version,
  })));
  const approvalRequestId = await f.t.run(ctx => ctx.db.insert("approvalRequests", { ...scope, kind: "discount", targets: reviewed,
    reason: request.reason, requestedBy: f.adminId, idempotencyKey: request.idempotencyKey, requestedAt: Date.now() }));
  expect(await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request)).toBe(approvalRequestId);
  expect(await f.checker.query(finance.billingApprovals.previewReliefDecision, { ...scope, approvalRequestId })).toMatchObject({ canApprove: true, method: "sibling" });
  const decision = { ...scope, approvalRequestId, decision: "approved" as const, idempotencyKey: "legacy-sibling-approval" };
  const posted = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision);
  expect(posted.entryIds).toHaveLength(2);
  expect(await f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision)).toEqual(posted);
});

test("ad-hoc recipient roster requires issuance access and keeps paging until historical enrollment is checked", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId, studentIds } = f;
  const roster = finance.billingClassBills.listAdHocBillRecipients;
  const active = { schoolId, classId, sessionId, termId, paginationOpts: { cursor: null, numItems: 1 } };
  await expect(f.parent.query(roster, active)).rejects.toThrow();
  await expect(f.maker.query(roster, { ...active, schoolId: await f.otherSchool() })).rejects.toThrow();
  const current = await f.maker.query(roster, active);
  expect(current.isDone).toBe(true);
  expect(current.page.map(row => row.studentId)).toEqual(studentIds);
  expect(Object.keys(current.page[0]).sort()).toEqual(["admissionNumber", "name", "studentId"]);

  const past = await f.t.run(async ctx => {
    const dates = { isActive: false, startDate: Date.UTC(2023, 0, 1), endDate: Date.UTC(2023, 5, 1), createdAt: 1, updatedAt: 1 };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Past session", ...dates });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Past term", ...dates });
    await ctx.db.patch("students", studentIds[1], { enrollmentRevision: 1 });
    await ctx.db.insert("studentEnrollmentPeriods", { schoolId, classId, sessionId, termId, studentId: studentIds[1],
      startProvenance: "legacy_unknown", recordedAt: 1 });
    return { sessionId, termId };
  });
  await expect(f.maker.query(roster, { ...active, termId: past.termId })).rejects.toThrow(/class and term/);
  const first = await f.maker.query(roster, { ...active, ...past });
  expect(first).toMatchObject({ page: [], isDone: false });
  const second = await f.maker.query(roster, { ...active, ...past, paginationOpts: { cursor: first.continueCursor, numItems: 1 } });
  expect(second).toMatchObject({ page: [{ studentId: studentIds[1] }], isDone: true });
  expect(await f.ledger()).toEqual([]);
});

test("ad-hoc itemized billing preview is read-only until posting; collections match the parent balance", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId, dueDate, studentIds } = f;
  const bankAccountId = await f.t.run(ctx => ctx.db.insert("schoolBankAccounts", {
    schoolId, bankName: "Example Bank", accountName: "Ledger School", accountNumber: "1234567890",
    currency: "NGN", status: "active", isDefault: false, createdAt: 1, updatedAt: 1,
  }));
  const bill = { schoolId, classId, sessionId, termId, dueDate, studentIds, bankAccountId, name: "School trip",
    lineItems: [{ label: "Transport", amountMinor: 801, category: "transport" as const }, { label: "Admission", amountMinor: 204, category: "activity" as const }] };
  expect(await f.maker.query(finance.billingClassBills.previewAdHocClassBill, bill)).toMatchObject({ count: 2, conflictCount: 0, totalMinor: 2010 });
  expect(await f.ledger()).toEqual([]);
  const request = { ...bill, idempotencyKey: "trip" };
  const entryIds = await f.maker.mutation(finance.billingClassBills.issueAdHocClassBill, request);
  expect(await f.maker.mutation(finance.billingClassBills.issueAdHocClassBill, request)).toEqual(entryIds);
  const invoices = await f.t.run(ctx => ctx.db.query("studentInvoices").collect());
  const adhoc = invoices.filter(invoice => invoice.origin === "adhoc");
  expect(adhoc).toHaveLength(2);
  expect(adhoc[0]).toMatchObject({ balanceDue: 10.05, lineItems: [{ amount: 8.01 }, { amount: 2.04 }],
    paymentInstructionsSnapshot: { bankAccountId, accountNumber: "1234567890" } });
  expect(adhoc[0]).not.toHaveProperty("feePlanId");
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: studentIds[0] });
  const collections = await f.maker.query(finance.billingCollections.getCollectionsOverview, { schoolId, classId, sessionId, termId, currency: "NGN" });
  expect(collections.totals).toMatchObject({ expectedMinor: 22010, collectedMinor: 0, unpaidMinor: 22010 });
  expect(collections.classes).toEqual([expect.objectContaining({ classId, studentCount: 2 })]);
  expect(collections.students.find(row => row.studentId === studentIds[0])).toMatchObject({ status: "unpaid", subtotalMinor: 11005, unpaidMinor: 11005 });
  expect(portal.studentSummary.outstandingBalance).toBe(110.05);
  const dashboard = await f.maker.query(finance.billing.getBillingDashboard, {});
  expect(dashboard.invoices.filter(row => row.invoice.origin === "adhoc")).toHaveLength(2);
});

test("backfilling open invoices records their opening balances without changing legacy amounts", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { amountPaid: 12.34, balanceDue: 87.66 }));
  const args = { schoolId: f.schoolId, paginationOpts: { cursor: null, numItems: 10 } };
  expect((await f.t.query(internal.functions.billingReconciliation.previewOpeningBalances, args)).page)
    .toContainEqual({ invoiceId, reconciled: true, amountMinor: 8766 });
  expect(await f.ledger()).toHaveLength(0);
  expect(await f.t.mutation(internal.functions.billingReconciliation.reconcileOpeningBalances, args)).toMatchObject({ posted: 2, conflicts: [] });
  expect(await f.t.mutation(internal.functions.billingReconciliation.reconcileOpeningBalances, args)).toMatchObject({ posted: 0 });
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 12.34, balanceDue: 87.66 });
  expect((await f.ledger()).find(entry => entry.invoiceId === invoiceId)).toMatchObject({
    kind: "opening_balance", amountMinor: 8766, effect: { subtotalMinor: 10_000, paidMinor: 1234 },
  });
});

test("an unmatched signed event is queued once, then reconciled against an invoice without double-posting", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const event = gatewayEvent(f.schoolId, "unmatched-bank-ref", 3210);
  const record = () => f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event);
  expect((await record()).payment).toBeNull();
  expect((await record()).payment).toBeNull();
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  const match = { schoolId: f.schoolId, invoiceId, transferId: transfer._id, idempotencyKey: "match-once", reason: "Matched the bank receipt" };
  const paymentId = await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match);
  expect(await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match)).toBe(paymentId);
  expect((await record()).payment?._id).toBe(paymentId);
  expect((await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts })).page).toEqual([]);
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 67.9, amountPaid: 32.1 });
  const entry = (await f.ledger()).find(entry => entry.paymentId === paymentId);
  if (!entry) throw new Error("Missing matched ledger entry");
  await f.checker.mutation(finance.billingCredits.reverseLedgerEntry, {
    schoolId: f.schoolId, entryId: entry._id,
    idempotencyKey: "reverse-matched", reason: "Recorded against the wrong invoice",
  });
  expect(await record()).toMatchObject({
    event: { verificationStatus: "ignored", verificationMessage: "This payment was reversed" }, payment: null,
  });
});

test("a checker replaces the wrong manual amount atomically and can match verified overpayments", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "correct-transfer";
  const attempt = await checkoutAttempt(f, reference, invoiceId);
  const manual = { invoiceId, reference, settlementProvider: "paystack" as const, amountReceived: 60,
    paymentMethod: "bank_transfer" as const, idempotencyKey: "original-request" };
  const { payment: originalReceipt } = await f.maker.mutation(finance.billing.recordManualPayment, manual);
  const verified = gatewayEvent(f.schoolId, reference, 12_500, invoiceId);
  expect((await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, verified)).payment).toBeNull();
  expect((await f.maker.mutation(finance.billing.recordManualPayment, manual)).payment._id).toBe(originalReceipt._id);
  const { page: [transfer] } = await f.checker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  const match = { schoolId: f.schoolId, transferId: transfer._id, invoiceId };
  const draft = await f.checker.query(finance.billingReconciliation.previewUnmatchedTransfer, match);
  expect(draft.conflict).toMatch(/conflicts/);
  if (!draft.replaceableEntryId) throw new Error("Missing original ledger entry");
  const correction = { ...match, replaceEntryId: draft.replaceableEntryId, idempotencyKey: "replace", reason: "Bank statement shows the correct amount" };
  expect(await f.checker.query(finance.billingReconciliation.previewUnmatchedTransfer, { ...match, replaceEntryId: draft.replaceableEntryId }))
    .toMatchObject({ conflict: null, beforeMinor: 4000, afterMinor: 0, appliedMinor: 10_000, unappliedMinor: 2500 });
  const paymentId = await f.checker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, correction);
  expect(await f.checker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, correction)).toBe(paymentId);
  expect((await f.maker.mutation(finance.billing.recordManualPayment, manual)).payment).toMatchObject({ _id: originalReceipt._id, status: "reversed" });
  await expect(f.maker.mutation(finance.billing.recordManualPayment, { ...manual, amountReceived: 61 })).rejects.toThrow(/different payment details/);
  const receipts = await f.t.run(ctx => ctx.db.query("billingPayments").collect());
  expect(receipts.find(payment => payment._id === originalReceipt._id)).toMatchObject({ status: "successful", amountReceived: 60, amountApplied: 60 });
  expect(receipts.find(payment => payment._id === paymentId)).toMatchObject({ amountReceived: 125, amountApplied: 100, unappliedAmount: 25 });
  expect((await f.ledger()).filter(entry => entry.kind === "reversal")).toHaveLength(1);
  expect(await f.t.run(ctx => ctx.db.get("billingPaymentAttempts", attempt._id))).toMatchObject({ status: "verified", paymentId });
  expect((await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, { ...verified, eventId: "another-delivery" })).payment?._id).toBe(paymentId);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 100, balanceDue: 0 });
});

test("a merchant-specific webhook receives signed charges without Melo metadata but will not apply test money to a live invoice", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  try {
    await configurePaystack(f);
    await f.maker.mutation(finance.billing.upsertBillingSettings, {
      invoicePrefix: "LEDGER", defaultCurrency: "NGN", defaultDueDays: 14, allowOnlinePayments: true,
      allowManualPayments: true, paymentProviderMode: "live",
    });
    expect((await sendPaystackWebhook(f, "test", "signed-no-metadata", "live")).status).toBe(401);
    expect((await sendPaystackWebhook(f, "test", "signed-no-metadata")).status).toBe(200);
    expect((await sendPaystackWebhook(f, "test", "outbound", "test", "transfer.success")).status).toBe(200);
    const { page } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
    expect(page).toHaveLength(1);
    expect(page[0]).toMatchObject({ providerMode: "test", externalSettlementRef: "signed-no-metadata" });
    await expect(f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, {
      schoolId: f.schoolId, transferId: page[0]._id, invoiceId, idempotencyKey: "wrong-mode", reason: "Fixture verification",
    })).rejects.toThrow(/different Paystack mode/);
    const manual = { invoiceId, reference: "signed-no-metadata", amountReceived: 50, paymentMethod: "bank_transfer" as const };
    await expect(f.maker.mutation(finance.billing.recordManualPayment, { ...manual, settlementProvider: "paystack" }))
      .rejects.toThrow(/different Paystack mode/);
    await expect(f.maker.mutation(finance.billing.recordManualPayment, manual)).rejects.toThrow(/different Paystack mode/);
    await expect(f.maker.mutation(finance.billingCredits.recordSponsorCredit, {
      schoolId: f.schoolId, reference: manual.reference, amountMinor: 5000, reason: "Sponsor deposit", idempotencyKey: "wrong-mode",
    })).rejects.toThrow(/already been recorded/);
    expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("test and live deliveries with the same provider event ID are never mistaken for replays", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "reference-shared-by-provider-modes";
  const testEvent = gatewayEvent(f.schoolId, reference, 5000);
  const record = (event: Omit<typeof testEvent, "providerMode"> & { providerMode: "test" | "live" }) =>
    f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, event);
  const testResult = await record(testEvent);
  const list = () => f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  const { page: [testTransfer] } = await list();
  const match = { invoiceId, schoolId: f.schoolId, idempotencyKey: "match-provider-test", reason: "Synthetic settlement" };
  const testPaymentId = await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, { ...match, transferId: testTransfer._id });
  await f.maker.mutation(finance.billing.upsertBillingSettings, {
    invoicePrefix: "LEDGER", defaultCurrency: "NGN", defaultDueDays: 14, allowOnlinePayments: true,
    allowManualPayments: true, paymentProviderMode: "live",
  });
  const liveResult = await record({ ...testEvent, invoiceId, providerMode: "live" });
  expect(liveResult.payment).toBeNull();
  expect(liveResult.event._id).not.toBe(testResult.event._id);
  expect((await record(testEvent)).payment?._id).toBe(testPaymentId);
  const { page: [liveTransfer] } = await list();
  expect(liveTransfer).toMatchObject({ providerMode: "live", gatewayEventId: liveResult.event._id });
  await expect(f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, {
    ...match, transferId: liveTransfer._id, idempotencyKey: "match-provider-live",
  })).rejects.toThrow(/recorded in a different Paystack mode/);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 50, balanceDue: 50 });
});

test("a verified transfer with an existing non-family bank receipt needs an explicit correction", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "grant-transfer";
  await f.maker.mutation(finance.billing.recordManualPayment, {
    invoiceId, reference, amountReceived: 50, paymentMethod: "bank_transfer", fundingSource: "grant",
  });

  const result = await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
    ...gatewayEvent(f.schoolId, reference, 5000), invoiceId,
  });
  expect(result.payment).toBeNull();
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, {
    schoolId: f.schoolId, paginationOpts,
  });
  const preview = await f.maker.query(finance.billingReconciliation.previewUnmatchedTransfer, {
    schoolId: f.schoolId, invoiceId, transferId: transfer._id,
  });
  expect(preview).toMatchObject({ conflict: "Transfer conflicts with an existing receipt", appliedMinor: 0 });
  expect(preview.replaceableEntryId).not.toBeNull();
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 50, balanceDue: 50 });
});

test("a verified alias of a manual receipt cannot be claimed in another mode", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "manual-receipt-mode";
  const { payment } = await f.maker.mutation(finance.billing.recordManualPayment, {
    invoiceId, reference, amountReceived: 50, paymentMethod: "bank_transfer",
  });
  const event = gatewayEvent(f.schoolId, reference, 5000);
  const record = (input: Omit<typeof event, "providerMode"> & { providerMode: "test" | "live" }) =>
    f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, input);
  const list = () => f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  await record(event);
  const { page: [testTransfer] } = await list();
  const match = { invoiceId, schoolId: f.schoolId, idempotencyKey: "match-manual-receipt", reason: "Synthetic settlement" };
  expect(await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, { ...match, transferId: testTransfer._id })).toBe(payment._id);
  await f.maker.mutation(finance.billing.upsertBillingSettings, {
    invoicePrefix: "LEDGER", defaultCurrency: "NGN", defaultDueDays: 14, allowOnlinePayments: true,
    allowManualPayments: true, paymentProviderMode: "live",
  });
  expect((await record({ ...event, providerMode: "live", invoiceId })).payment).toBeNull();
  const { page: [liveTransfer] } = await list();
  expect(liveTransfer).toMatchObject({ providerMode: "live" });
  const liveMatch = { invoiceId, schoolId: f.schoolId, transferId: liveTransfer._id };
  const preview = await f.maker.query(finance.billingReconciliation.previewUnmatchedTransfer, liveMatch);
  expect(preview.conflict).toMatch(/recorded in a different Paystack mode/);
  await expect(f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, { ...match, ...liveMatch }))
    .rejects.toThrow(/recorded in a different Paystack mode/);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 50 });
});

test("the live merchant webhook queues a signed refund and charge that share a test Mode B checkout reference", async () => {
  const f = await fixture();
  const [testInvoiceId, liveInvoiceId] = f.invoiceIds;
  const reference = "opposite-mode-checkout";
  const attempt = await f.t.mutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
    schoolId: f.schoolId, invoiceId: testInvoiceId, reference, provider: "paystack", providerMode: "test",
    amount: 53, currency: "NGN", checkoutPayload: {}, status: "awaiting_payer_return",
    routingMode: "mode_b_split", schoolAmountKobo: 5000, grossAmountKobo: 5300,
    subaccountCode: "ACCT_test", meloSaasFeeKobo: 100, meloConvenienceFeeKobo: 100, estimatedPaystackFeeKobo: 100,
  });
  const readAttempt = () => f.t.run(ctx => ctx.db.get("billingPaymentAttempts", attempt._id));
  const testAttemptBefore = await readAttempt();
  try {
    await configurePaystack(f, "live");
    await f.maker.mutation(finance.billing.upsertBillingSettings, {
      invoicePrefix: "LEDGER", defaultCurrency: "NGN", defaultDueDays: 14, allowOnlinePayments: true,
      allowManualPayments: true, paymentProviderMode: "live",
    });
    const refund = {
      event: "refund.processed",
      data: { id: 402, amount: 1200, transaction: { reference, domain: "live", currency: "NGN" } },
    };
    expect((await postPaystackWebhook(f, "live", refund, "test")).status).toBe(401);
    expect((await postPaystackWebhook(f, "live", refund)).status).toBe(200);
    expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").unique())).toMatchObject({
      schoolId: f.schoolId, providerMode: "live", transactionRef: reference, status: "pending",
    });
    expect(await f.ledger()).toEqual([]);

    expect((await sendPaystackWebhook(f, "live", reference, "test")).status).toBe(401);
    expect((await sendPaystackWebhook(f, "live", reference)).status).toBe(200);
    const { page } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
    expect(page).toHaveLength(1);
    expect(page[0]).toMatchObject({ providerMode: "live", externalSettlementRef: reference });
    expect(page[0].modeBMismatchReason).toBeUndefined();
    expect(page[0].splitBreakdown).toBeUndefined();
    const event = await f.t.run(ctx => ctx.db.get("paymentGatewayEvents", page[0].gatewayEventId));
    expect(event?.invoiceId).toBeUndefined();
    await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, {
      schoolId: f.schoolId, invoiceId: liveInvoiceId, transferId: page[0]._id,
      idempotencyKey: "match-live-after-refund", reason: "Matched verified live transfer",
    });
    expect((await postPaystackWebhook(f, "live", refund)).status).toBe(200);
    expect((await f.ledger()).map(row => [row.kind, row.amountMinor])).toEqual([
      ["opening_balance", 10_000], ["payment", 5000], ["payment_refund", -1200],
    ]);
    expect(await f.invoice(liveInvoiceId)).toMatchObject({ amountPaid: 38, balanceDue: 62 });
    expect(await f.t.run(ctx => ctx.db.query("pendingSettlementReversals").unique())).toMatchObject({ status: "applied" });
    expect(await readAttempt()).toEqual(testAttemptBefore);
    expect(await f.invoice(testInvoiceId)).toMatchObject({ amountPaid: 0 });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("portal payment verification requires a matching reference and explicit currency", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const reference = "portal-verification";
  await checkoutAttempt(f, reference, invoiceId);
  try {
    await configurePaystack(f);
    const fetchGateway = vi.fn();
    vi.stubGlobal("fetch", fetchGateway);
    const providerTransaction = { reference, amount: 5000, status: "success", currency: "NGN" };
    for (const mismatch of [{ reference: "different-payment" }, { currency: undefined }]) {
      fetchGateway.mockResolvedValueOnce(Response.json({ status: true, data: { ...providerTransaction, ...mismatch } }));
      await expect(f.parent.action(finance.billing.verifyPortalOnlinePaymentByReference, { reference }))
        .rejects.toThrow(/did not match the payment reference|response was incomplete/);
    }
    expect(await f.ledger()).toEqual([]);
    expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 0, balanceDue: 100 });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("portal checkout replay cannot disclose an invoice the payment was reassigned to", async () => {
  const f = await fixture();
  const [checkoutInvoiceId, matchedInvoiceId] = f.invoiceIds;
  const reference = "wrong-household";
  await f.t.run(ctx => ctx.db.patch("students", f.studentIds[1], { familyId: undefined }));
  await expect(f.parent.query(finance.portal.resolvePortalInvoicePaymentContext, { invoiceId: matchedInvoiceId })).rejects.toThrow();
  const attempt = await checkoutAttempt(f, reference, checkoutInvoiceId);
  await f.t.mutation(internal.functions.billing.recordVerifiedGatewayEventInternal, {
    ...gatewayEvent(f.schoolId, reference, 5000), eventId: "paystack:1234",
  });
  const { page: [transfer] } = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId, paginationOpts });
  await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, {
    schoolId: f.schoolId, transferId: transfer._id, invoiceId: matchedInvoiceId, idempotencyKey: "match-other", reason: "Verified bank record",
  });
  try {
    await configurePaystack(f);
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify({ status: true,
      data: { id: "1234", reference, status: "success", amount: 5000, currency: "NGN" } }))));
    const result = await f.parent.action(finance.billing.verifyPortalOnlinePaymentByReference, { reference });
    expect(result).toMatchObject({ verificationStatus: "ignored", paymentRecorded: false, invoiceNumber: "V1-0" });
    expect(JSON.stringify(result)).not.toContain("V1-1");
    expect(await f.t.run(ctx => ctx.db.get("billingPaymentAttempts", attempt._id))).toMatchObject({
      invoiceId: checkoutInvoiceId, status: "manual_attention_needed", paymentId: null, gatewayEventId: null,
    });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("sponsor credit pages respect Convex's end cursor when a reactive query grows its page size", async () => {
  const f = await fixture();
  for (const reference of ["deposit-one", "deposit-two", "deposit-three"]) {
    await f.maker.mutation(finance.billingCredits.recordSponsorCredit, {
      schoolId: f.schoolId, idempotencyKey: reference, reference, amountMinor: 100, reason: "Sponsor deposit",
    });
  }
  const input = { schoolId: f.schoolId, availableOnly: true };
  const first = await f.maker.query(finance.billingCredits.listSponsorCredits, { ...input, paginationOpts: { cursor: null, numItems: 1 } });
  const bounded = await f.maker.query(finance.billingCredits.listSponsorCredits, {
    ...input, paginationOpts: { ...paginationOpts, endCursor: first.continueCursor },
  });
  expect(bounded.page).toEqual(first.page);
  const next = await f.maker.query(finance.billingCredits.listSponsorCredits, {
    ...input, paginationOpts: { ...paginationOpts, cursor: first.continueCursor },
  });
  expect(next.page).toHaveLength(2);
});

const baseTuition = { id: "tuition", label: "Tuition", amount: 100, category: "tuition" as const, order: 0 };
const optionalCardigan = { id: "cardigan", label: "Cardigan", amount: 25.55, category: "other" as const, order: 1, isOptional: true, isSelected: false };

test("linked guardian adjusts an open bill in kobo; duplicate selections are no-ops", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const args = { invoiceId, lineItemId: optionalCardigan.id };
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { lineItems: [baseTuition, optionalCardigan] }));
  const select = (isSelected: boolean) => f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, { ...args, isSelected });
  const read = async () => (await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] })).invoices[0];
  expect((await read()).lineItems).toMatchObject([{ isOptional: false, isSelected: true }, { isOptional: true, isSelected: false }]);
  await select(true);
  await select(true);
  expect(await read()).toMatchObject({ subtotal: 125.55, totalAmount: 125.55, balanceDue: 125.55,
    lineItems: [expect.objectContaining({ id: "tuition" }), expect.objectContaining({ id: "cardigan", isSelected: true })] });
  await select(false);
  expect(await read()).toMatchObject({ subtotal: 100, totalAmount: 100, balanceDue: 100,
    lineItems: [expect.objectContaining({ id: "tuition" }), expect.objectContaining({ id: "cardigan", isSelected: false })] });
  const adjustments = (await f.ledger()).filter(entry => entry.kind === "adjustment");
  expect(adjustments.map(({ actorRole, amountMinor }) => ({ actorRole, amountMinor }))).toEqual([
    { actorRole: "parent", amountMinor: 2555 }, { actorRole: "parent", amountMinor: -2555 },
  ]);
  const audits = await f.t.run(ctx => ctx.db.query("auditEvents").collect());
  expect(audits.filter(event => event.action === "adjustment").map(event => event.targetId)).toEqual(adjustments.map(entry => entry._id));
});

test("legacy optional invoice items stay included until explicitly removed", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, {
    subtotal: 125.55, totalAmount: 125.55, balanceDue: 125.55,
    lineItems: [baseTuition, { ...optionalCardigan, isSelected: undefined }],
  }));
  const read = async () => (await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] })).invoices[0];
  expect(await read()).toMatchObject({ balanceDue: 125.55,
    lineItems: [expect.objectContaining({ id: "tuition" }), expect.objectContaining({ id: "cardigan", isSelected: true })] });
  const args = { schoolId: f.schoolId, invoiceId, lineItemId: "cardigan" };
  expect(await f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem, { ...args, isSelected: true })).toMatchObject({ balanceDue: 125.55 });
  expect(await f.ledger()).toEqual([]);
  expect(await f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem, { ...args, isSelected: false })).toMatchObject({ balanceDue: 100 });
});

test("an add-on-only fee plan stays open at zero and keeps its bank instructions after opt-in", async () => {
  const f = await fixture("mode_b_split");
  const plan = await f.maker.mutation(finance.billing.createFeePlan, { name: "Uniforms", billingMode: "manual_extra",
    lineItems: [{ label: "Cardigan", amount: 125.55, isOptional: true }] });
  const bill = await f.maker.mutation(finance.billing.createInvoiceFromFeePlan, { feePlanId: plan._id,
    studentId: f.studentIds[0], classId: f.classId, sessionId: f.sessionId, termId: f.termId });
  expect(bill).toMatchObject({ status: "issued", totalAmount: 0, balanceDue: 0 });
  const snapshot = (await f.invoice(bill._id))?.paymentInstructionsSnapshot;
  expect(snapshot?.accountNumber).toBe("1234567890");
  const args = { invoiceId: bill._id, lineItemId: bill.lineItems[0].id };
  await f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, { ...args, isSelected: true });
  expect(await f.invoice(bill._id)).toMatchObject({ status: "issued", balanceDue: 125.55, paymentInstructionsSnapshot: snapshot });
  await f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, { ...args, isSelected: false });
  expect(await f.invoice(bill._id)).toMatchObject({ status: "issued", balanceDue: 0 });
});

test("both callers reject closed or draft bills, underpayment after reductions, and unresolved direct checkout", async () => {
  const f = await fixture("mode_a_direct");
  await enableTestCheckout(f);
  const [invoiceId] = f.invoiceIds;
  const args = { invoiceId, lineItemId: optionalCardigan.id };
  const actions = (isSelected: boolean) => [
    f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, { ...args, isSelected }),
    f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem, { ...args, schoolId: f.schoolId, isSelected }),
  ];
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { lineItems: [baseTuition, optionalCardigan] }));
  for (const status of ["waived", "paid", "cancelled", "draft"] as const) {
    await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { status }));
    await Promise.all(actions(true).map(result => expect(result).rejects.toThrow(/only be changed on open bills/i)));
  }
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { status: "partially_paid", subtotal: 125.55,
    totalAmount: 105.55, amountPaid: 90, balanceDue: 15.55, waiverAmount: 13, discountAmount: 7,
    lineItems: [baseTuition, { ...optionalCardigan, isSelected: true }],
  }));
  await Promise.all(actions(false).map(result => expect(result).rejects.toThrow(/less than the amount already paid/i)));
  const checkout = await f.t.query(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, { schoolId: f.schoolId, invoiceId });
  if (!checkout) throw new Error("Missing checkout context");
  await f.t.mutation(internal.functions.billing.reserveInvoicePaymentLinkInternal, { schoolId: f.schoolId, invoiceId,
    quote: checkout.quote, reference: "optional-item-pending" });
  const selectAnother = { invoiceId, lineItemId: "bus", isSelected: true };
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { lineItems: [baseTuition, { ...optionalCardigan, isSelected: true },
    { ...optionalCardigan, id: "bus", label: "Bus", order: 2 }],
  }));
  await expect(f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, selectAnother)).rejects.toThrow(/payment may still be in progress/i);
  await expect(f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem, { ...selectAnother, schoolId: f.schoolId }))
    .rejects.toThrow(/payment may still be in progress/i);
  expect(await f.ledger()).toEqual([]);
});

test("only the linked guardian or authorized staff in the invoice school can change add-ons", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const otherSchoolId = await f.otherSchool();
  const otherGuardian = identity("unrelated-guardian");
  const foreignInvoiceId = await f.t.run(async ctx => {
    const times = { createdAt: 1, updatedAt: 1 };
    const familyId = await ctx.db.insert("families", { schoolId: f.schoolId, name: "Another household", createdBy: f.adminId, updatedBy: f.adminId, ...times });
    const parentUserId = await ctx.db.insert("users", { schoolId: f.schoolId, name: "Other guardian", email: "other@example.test",
      role: "parent", authId: otherGuardian.subject, authTokenIdentifier: otherGuardian.tokenIdentifier, ...times });
    await ctx.db.insert("familyMembers", { schoolId: f.schoolId, familyId, parentUserId, isPrimaryContact: true,
      createdBy: f.adminId, updatedBy: f.adminId, ...times });
    const bill = await ctx.db.get("studentInvoices", invoiceId);
    if (!bill) throw new Error("Missing fixture bill");
    const { _id, _creationTime, ...fields } = bill;
    const lineItems = [baseTuition, optionalCardigan];
    await ctx.db.patch("studentInvoices", invoiceId, { lineItems });
    return ctx.db.insert("studentInvoices", { ...fields, schoolId: otherSchoolId, lineItems });
  });
  const args = { invoiceId, lineItemId: optionalCardigan.id, isSelected: true };
  for (const viewer of [f.t.withIdentity(otherGuardian), f.t.withIdentity(identity("student-one"))]) {
    await expect(viewer.mutation(finance.portal.togglePortalInvoiceOptionalItem, args)).rejects.toThrow(/bill not found/i);
  }
  await expect(f.parent.mutation(finance.portal.togglePortalInvoiceOptionalItem, { ...args, invoiceId: foreignInvoiceId })).rejects.toThrow(/bill not found/i);
  await expect(f.parent.mutation(finance.billing.toggleInvoiceOptionalLineItem, { ...args, schoolId: f.schoolId })).rejects.toThrow(/forbidden/i);
  await expect(f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem,
    { ...args, invoiceId: foreignInvoiceId, schoolId: f.schoolId })).rejects.toThrow(/invoice not found/i);
  expect(await f.ledger()).toEqual([]);
});

test("delegated billing staff can change add-ons only in the branch granting invoice issuance", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const defaultSchoolId = await f.otherSchool();
  const staff = identity("branch-bursar");
  const membershipId = await f.t.run(async ctx => {
    const times = { createdAt: 1, updatedAt: 1 };
    const personId = await ctx.db.insert("persons", { name: "Branch bursar", email: "bursar@example.test",
      authTokenIdentifier: staff.tokenIdentifier, status: "active", ...times });
    const addMembership = async (schoolId: Id<"schools">, isDefaultBranch: boolean) => {
      const legacyUserId = await ctx.db.insert("users", { schoolId, personId, name: "Branch bursar", email: "bursar@example.test",
        role: "teacher", authId: staff.subject, authTokenIdentifier: staff.tokenIdentifier, ...times });
      return ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId, isDefaultBranch, status: "active",
        permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
    };
    await addMembership(defaultSchoolId, true);
    await ctx.db.patch("studentInvoices", invoiceId, { lineItems: [baseTuition, optionalCardigan] });
    return addMembership(f.schoolId, false);
  });
  const viewer = f.t.withIdentity(staff);
  const args = { invoiceId, lineItemId: optionalCardigan.id, isSelected: true };
  const scoped = { ...args, schoolId: f.schoolId };
  await expect(viewer.mutation(finance.billing.toggleInvoiceOptionalLineItem, scoped)).rejects.toThrow(/finance.invoices.issue/);
  await f.t.run(ctx => ctx.db.insert("membershipDirectGrants", { membershipId, capability: "finance.invoices.issue", grantedAt: 1 }));
  await expect(viewer.mutation(finance.billing.toggleInvoiceOptionalLineItem, args)).rejects.toThrow(/finance.invoices.issue/);
  expect(await viewer.mutation(finance.billing.toggleInvoiceOptionalLineItem, scoped)).toMatchObject({ balanceDue: 125.55 });
  expect((await f.ledger()).find(entry => entry.kind === "adjustment")).toMatchObject({ schoolId: f.schoolId, actorRole: "school_finance" });
});

test("fee-plan issue and optional-item edits cannot use negative charges to bypass approvals", async () => {
  const f = await fixture();
  const charge = { label: "Tuition", amount: 100, category: "tuition" as const };
  const discount = { label: "Discount", amount: -20, category: "other" as const };
  await expect(f.maker.mutation(finance.billing.createFeePlan, {
    name: "Negative fee plan", lineItems: [charge, discount],
  })).rejects.toThrow(/cannot be negative/);
  const [invoiceId] = f.invoiceIds;
  await f.t.run(ctx => ctx.db.patch("studentInvoices", invoiceId, { lineItems: [
    { ...charge, id: "tuition", order: 0 }, { ...discount, id: "discount", order: 1, isOptional: true, isSelected: false },
  ] }));
  await expect(f.maker.mutation(finance.billing.toggleInvoiceOptionalLineItem, { invoiceId, lineItemId: "discount", isSelected: true }))
    .rejects.toThrow(/Negative invoice items/);
  expect(await f.invoice(invoiceId)).toMatchObject({ totalAmount: 100, balanceDue: 100 });
});

test("a historical bank receipt cannot be reposted as a sponsor deposit", async () => {
  const f = await fixture();
  const [invoiceId] = f.invoiceIds;
  const input = { schoolId: f.schoolId, reference: "old-bank-receipt", amountMinor: 1000, reason: "School deposit" };
  await f.t.run(async ctx => {
    await ctx.db.insert("billingPayments", { schoolId: f.schoolId, invoiceId, reference: input.reference,
      paymentMethod: "bank_transfer", amountReceived: 10, amountApplied: 10, unappliedAmount: 0,
      status: "successful", applicationStatus: "applied", receivedAt: 1, recordedBy: f.adminId,
      reconciliationStatus: "reconciled", reconciledBy: f.adminId, createdAt: 1, updatedAt: 1 });
  });
  expect(await f.maker.query(finance.billingCredits.previewSponsorCredit, input)).toMatchObject({ conflict: expect.stringMatching(/already been recorded/) });
  await expect(f.maker.mutation(finance.billingCredits.recordSponsorCredit, { ...input, idempotencyKey: "duplicate" }))
    .rejects.toThrow(/already been recorded/);
});

test("Collections pages cover a term beyond 750 invoices without sharing student profiles in the term view", async () => {
  const f = await fixture();
  const [first, second] = f.studentIds;
  const { otherClassId, otherTermId } = await f.t.run(async (ctx) => {
    const invoice = await ctx.db.get(f.invoiceIds[0]);
    const term = await ctx.db.get(f.termId);
    if (!invoice || !term) throw new Error("Missing Collections fixture");
    const { _id, _creationTime, ...fields } = invoice;
    const otherClassId = await ctx.db.insert("classes", { schoolId: f.schoolId, level: "Primary", name: "Primary 2", createdAt: 1, updatedAt: 1 });
    const otherSessionId = await ctx.db.insert("academicSessions", { schoolId: f.schoolId, name: "Next", startDate: 1, endDate: 2, isActive: false, createdAt: 1, updatedAt: 1 });
    const otherTermId = await ctx.db.insert("academicTerms", { schoolId: f.schoolId, sessionId: otherSessionId,
      name: "Next term", startDate: 1, endDate: 2, isActive: false, createdAt: 1, updatedAt: 1 });
    for (let i = 0; i < 751; i++) {
      await ctx.db.insert("studentInvoices", { ...fields, studentId: first, invoiceNumber: `Bulk-${i}` });
    }
    await ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "Sponsor", studentId: first, subtotal: 100,
      waiverAmount: 20, discountAmount: 5, totalAmount: 75, amountPaid: 75, balanceDue: 0, status: "paid",
      collectionFundingMinor: { family: 0, sponsor: 7500, grant: 0, loan: 0 } });
    await ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "Other class", classId: otherClassId, studentId: second,
      amountPaid: 10, balanceDue: 90, status: "partially_paid" });
    for (const extra of [{ status: "draft" }, { status: "cancelled" }, { currency: "USD" }, { termId: otherTermId, sessionId: otherSessionId }] as const) {
      await ctx.db.insert("studentInvoices", { ...fields, invoiceNumber: "Excluded", ...extra });
    }
    return { otherClassId, otherTermId };
  });
  const termScope = { schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, currency: "NGN" };
  const endpoint = finance.billingCollections.getCollectionsContributionPage;
  await expect(f.maker.query(finance.billingCollections.getCollectionsOverview, termScope)).rejects.toThrow("overview limit");
  await expect(f.parent.query(endpoint, { ...termScope, paginationOpts })).rejects.toThrow("Forbidden");
  await expect(f.maker.query(endpoint, { ...termScope, termId: otherTermId, paginationOpts })).rejects.toThrow("Choose a class and term");
  async function paginate(classId?: Id<"classes">) {
    let page = await f.maker.query(endpoint, { ...termScope, classId, paginationOpts: { cursor: null, numItems: 50 } });
    const rows = [...page.page];
    expect(summarizeCollections(rows, "CanLoadMore", classId)).toBeNull();
    for (let i = 0; i < 20 && !page.isDone; i++) {
      page = await f.maker.query(endpoint, { ...termScope, classId, paginationOpts: { cursor: page.continueCursor, numItems: 50 } });
      rows.push(...page.page);
    }
    expect(page.isDone).toBe(true);
    return rows;
  }
  const rows = await paginate();
  expect(rows).toHaveLength(755);
  expect(rows.every((row) => row.student === null)).toBe(true);
  expect(summarizeCollections(rows, "Exhausted")).toMatchObject({
    totals: { subtotalMinor: 7_550_000, expectedMinor: 7_547_500, collectedMinor: 8_500, unpaidMinor: 7_539_000,
      discountMinor: 500, fundingMinor: { sponsor: 7_500, waiver: 2_000, family: 0, legacyUnattributed: 1_000 } },
    classes: expect.arrayContaining([{ classId: f.classId, studentCount: 2 }, { classId: otherClassId, studentCount: 1 }]
      .map((group) => expect.objectContaining(group))),
    students: [],
  });
  const roster = summarizeCollections(await paginate(f.classId), "Exhausted", f.classId);
  expect(roster?.students).toHaveLength(2);
  expect(roster?.students).toEqual(expect.arrayContaining([
    expect.objectContaining({ studentId: first, classId: f.classId, status: "part_paid", collectedMinor: 7_500, displayName: "Student-One" }),
    expect.objectContaining({ studentId: second, classId: f.classId, status: "unpaid" }),
  ]));
});

test("Collections and ledger endpoints reject calls when collectionsV2 or billing is disabled", async () => {
  const f = await fixture();
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.schoolId, { features: { ...ALL_SCHOOL_MODULE_FEATURES, collectionsV2: false } });
  });
  await expect(f.maker.query(finance.billingCollections.listCollectionTerms, { schoolId: f.schoolId }))
    .rejects.toThrow("Collections and ledger is not enabled");
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.schoolId, { features: { ...ALL_SCHOOL_MODULE_FEATURES, billing: false, collectionsV2: true } });
  });
  await expect(f.maker.query(finance.billingCollections.listCollectionTerms, { schoolId: f.schoolId }))
    .rejects.toThrow("Finance and collections is not enabled");
});

const transferInstructions = finance.billingTransferInstructions;
async function transferFixture() {
  const f = await fixture();
  const scope = { schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, currency: "NGN" };
  const bankAccountId = await f.t.run(ctx => ctx.db.insert("schoolBankAccounts", {
    schoolId: f.schoolId, bankName: "Example Bank", accountName: "Ledger School", accountNumber: "1234567890", status: "active",
    currency: "NGN", isDefault: false, createdAt: 1, updatedAt: 1,
  }));
  const all = { scope, bankAccountId, selection: { mode: "all" as const } };
  const preview = (input: FunctionArgs<typeof transferInstructions.previewFillMissingTransferInstructions> = all) =>
    f.maker.query(transferInstructions.previewFillMissingTransferInstructions, input);
  async function propose(input: FunctionArgs<typeof transferInstructions.previewFillMissingTransferInstructions> = all) {
    const review = await preview(input);
    if (review.status !== "ready") throw new Error("Expected a review");
    const request = { ...input, targets: review.targets, reviewedVersion: review.reviewedVersion, reason: "Issued without bank details", idempotencyKey: "transfer-proposal" };
    const proposalId = await f.maker.mutation(transferInstructions.requestFillMissingTransferInstructions, request);
    const decision = { schoolId: f.schoolId, proposalId, reviewedVersion: review.reviewedVersion, decision: "approved" as const, idempotencyKey: "transfer-approval" };
    return { request, decision, proposalId };
  }
  return { ...f, all, bankAccountId, preview, propose };
}

test("transfer instructions preview masks the destination and counts all matching or selected skips", async () => {
  const f = await transferFixture();
  const [eligible, already] = f.invoiceIds;
  const otherIds = await f.t.run(async ctx => {
    const existing = await ctx.db.get("studentInvoices", already);
    if (!existing) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...invoice } = existing;
    await ctx.db.patch("studentInvoices", _id, { paymentInstructionsSnapshot: {
      bankName: "Original Bank", accountName: "Ledger School", accountNumber: "9876543210", currency: "NGN", snapshottedAt: 1,
    } });
    return Promise.all((["paid", "cancelled", "draft", "waived", "otherCurrency"] as const).map(status => ctx.db.insert("studentInvoices", {
      ...invoice, invoiceNumber: `${invoice.invoiceNumber}-${status}`, currency: status === "otherCurrency" ? "USD" : invoice.currency,
      status: status === "otherCurrency" ? "issued" : status, balanceDue: status === "paid" || status === "waived" ? 0 : invoice.balanceDue,
    })));
  });
  const selected = { ...f.all, selection: { mode: "selected" as const, invoiceIds: [eligible, already, ...otherIds.slice(0, 2)] } };
  for (const [mode, input, counts] of [
    ["all", f.all, { eligible: 1, alreadyHasInstructions: 1, paid: 1, cancelledOrDraft: 2, other: 1 }],
    ["selected", selected, { eligible: 1, alreadyHasInstructions: 1, paid: 1, cancelledOrDraft: 1, other: 0 }],
  ] as const) {
    const review = await f.preview(input);
    expect(review, mode).toMatchObject({ status: "ready", counts, targets: [{ invoiceId: eligible, version: expect.any(String) }],
      destination: { bankName: "Example Bank", accountName: "Ledger School", maskedAccountNumber: expect.stringMatching(/7890$/) } });
    expect(JSON.stringify(review)).not.toContain("1234567890");
  }
  const before = await Promise.all([eligible, already, ...otherIds].map(f.invoice));
  const proposal = await f.propose(selected);
  await f.checker.mutation(transferInstructions.decideTransferInstructionProposal, proposal.decision);
  const after = await Promise.all([eligible, already, ...otherIds].map(f.invoice));
  expect(after.slice(1)).toEqual(before.slice(1));
  expect(after[0]?.paymentInstructionsSnapshot?.bankAccountId).toBe(f.bankAccountId);
});

test("transfer instructions require two approvers and change only snapshot fields, once, on exact replay", async () => {
  const f = await transferFixture();
  const [invoiceId] = f.invoiceIds;
  const { payment } = await f.maker.mutation(finance.billing.recordManualPayment, {
    invoiceId, reference: "transfer-test-cash", amountReceived: 10, paymentMethod: "cash",
  });
  const receiptBefore = await f.t.run(ctx => ctx.db.get("billingPayments", payment._id));
  const portal = () => f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] });
  const before = await Promise.all(f.invoiceIds.map(f.invoice));
  const { request, decision, proposalId } = await f.propose();
  expect(await Promise.all(f.invoiceIds.map(f.invoice))).toEqual(before);
  expect((await portal()).invoices).toMatchObject([{ invoiceId, paymentInstructions: null }]);
  await expect(f.maker.mutation(transferInstructions.requestFillMissingTransferInstructions, { ...request, reason: "Different reason" })).rejects.toThrow(/already been used/);
  expect(await f.maker.mutation(transferInstructions.requestFillMissingTransferInstructions, request)).toBe(proposalId);
  const queue = await f.maker.query(transferInstructions.listTransferInstructionProposals, { schoolId: f.schoolId, recorded: false, paginationOpts });
  expect(queue.page).toMatchObject([{ id: proposalId, isRequester: true, count: 2 }]);
  const approval = { schoolId: f.schoolId, proposalId };
  expect(await f.maker.query(transferInstructions.previewApproveTransferInstructionProposal, approval)).toMatchObject({ isRequester: true });
  expect(await f.checker.query(transferInstructions.previewApproveTransferInstructionProposal, approval)).toMatchObject({
    isRequester: false, matchesReview: true, targets: expect.arrayContaining(f.invoiceIds.map(invoiceId => expect.objectContaining({ invoiceId }))),
  });
  await expect(f.maker.mutation(transferInstructions.decideTransferInstructionProposal, decision)).rejects.toThrow(/different authorized approver/);
  await expect(f.parent.mutation(transferInstructions.decideTransferInstructionProposal, decision)).rejects.toThrow(/Forbidden/);
  await expect(f.checker.mutation(transferInstructions.decideTransferInstructionProposal, { ...decision, reviewedVersion: "not-reviewed" })).rejects.toThrow(/fresh review/);
  const addedAfterReview = await f.t.run(async ctx => {
    const row = await ctx.db.get("studentInvoices", f.invoiceIds[1]);
    if (!row) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...invoice } = row;
    return ctx.db.insert("studentInvoices", { ...invoice, invoiceNumber: "NEW-AFTER-REQUEST" });
  });
  const posted = await f.checker.mutation(transferInstructions.decideTransferInstructionProposal, decision);
  expect(posted).toMatchObject({ kind: "approved", updatedCount: 2 });
  expect((await f.invoice(addedAfterReview))?.paymentInstructionsSnapshot).toBeUndefined();
  expect(await f.checker.mutation(transferInstructions.decideTransferInstructionProposal, decision)).toEqual(posted);
  const after = await Promise.all(f.invoiceIds.map(f.invoice));
  for (const [i, row] of after.entries()) {
    const { paymentInstructionsSnapshot, ...unchanged } = row ?? {};
    expect(unchanged).toEqual(before[i]);
    expect(paymentInstructionsSnapshot).toMatchObject({ bankAccountId: f.bankAccountId, accountNumber: "1234567890", snapshottedAt: posted?.decidedAt });
  }
  expect(await f.t.run(ctx => ctx.db.get("billingPayments", payment._id))).toEqual(receiptBefore);
  expect(await f.maker.query(finance.academic.bankAccounts.getInvoicePaymentView, { invoiceId })).toMatchObject({
    showPaymentInstructions: true, paymentInstructions: { bankAccountId: f.bankAccountId },
  });
  expect((await portal()).invoices).toMatchObject([{ invoiceId, paymentInstructions: { bankAccountId: f.bankAccountId } }]);
  const audit = await f.t.run(ctx => ctx.db.query("auditEvents").filter(q => q.eq(q.field("targetId"), proposalId)).collect());
  expect(audit.map(row => row.action)).toEqual(["requested_invoice_transfer_instructions", "approved_invoice_transfer_instructions"]);
  expect((await f.checker.query(transferInstructions.listTransferInstructionProposals, { schoolId: f.schoolId, recorded: true, paginationOpts })).page)
    .toMatchObject([{ id: proposalId, decision: posted }]);
});

test.each(["invoice", "bank", "expiry", "requester", "approver", "rejection"] as const)(
  "transfer instructions leave the entire batch untouched after %s", async failure => {
    const f = await transferFixture();
    const { decision, proposalId } = await f.propose();
    await f.t.run(async ctx => {
      if (failure === "invoice") await ctx.db.patch("studentInvoices", f.invoiceIds[1], { notes: "Changed after review" });
      if (failure === "bank") await ctx.db.patch("schoolBankAccounts", f.bankAccountId, { accountNumber: "9999967890" });
      if (failure === "expiry") await ctx.db.patch("transferInstructionProposals", proposalId, { expiresAt: 1 });
      if (failure === "requester") await ctx.db.patch("users", f.adminId, { role: "teacher" });
      if (failure === "approver") {
        const checker = await ctx.db.query("users").withIndex("by_auth", q => q.eq("authId", "checker")).unique();
        if (checker) await ctx.db.patch("users", checker._id, { role: "teacher" });
      }
    });
    const before = await Promise.all(f.invoiceIds.map(f.invoice));
    if (failure === "rejection") {
      const reject = { ...decision, decision: "rejected" as const };
      await expect(f.checker.mutation(transferInstructions.decideTransferInstructionProposal, reject)).rejects.toThrow(/Enter a reason/);
      const args = { ...reject, reason: "Use the term's other account" };
      const result = await f.checker.mutation(transferInstructions.decideTransferInstructionProposal, args);
      expect(result).toMatchObject({ kind: "rejected", reason: args.reason, updatedCount: 0 });
      expect(await f.checker.mutation(transferInstructions.decideTransferInstructionProposal, args)).toEqual(result);
      await expect(f.checker.mutation(transferInstructions.decideTransferInstructionProposal, decision)).rejects.toThrow(/already been decided/);
    } else {
      await expect(f.checker.mutation(transferInstructions.decideTransferInstructionProposal, decision)).rejects.toThrow(
        failure === "expiry" ? /expired/ : failure === "approver" ? /Forbidden/ : /changed/);
      expect(await f.t.run(ctx => ctx.db.get("transferInstructionProposals", proposalId))).not.toHaveProperty("decision");
    }
    expect(await Promise.all(f.invoiceIds.map(f.invoice))).toEqual(before);
  });

test("transfer instructions refuse an oversized all-matching review and reject an out-of-scope selection", async () => {
  const f = await transferFixture();
  const review = await f.preview();
  if (review.status !== "ready") throw new Error("Expected a review");
  await f.t.run(async ctx => {
    const row = await ctx.db.get("studentInvoices", f.invoiceIds[0]);
    if (!row) throw new Error("Missing fixture invoice");
    const { _id, _creationTime, ...invoice } = row;
    for (let i = 0; i < 499; i += 1) await ctx.db.insert("studentInvoices", { ...invoice, invoiceNumber: `OVER-${i}` });
    await ctx.db.patch("studentInvoices", _id, { currency: "USD" });
    await ctx.db.insert("studentInvoices", { ...invoice, invoiceNumber: "OVER-CAP" });
  });
  expect(await f.preview()).toEqual({ status: "over_limit", limit: 500 });
  await expect(f.maker.mutation(transferInstructions.requestFillMissingTransferInstructions, {
    ...f.all, targets: review.targets, reviewedVersion: review.reviewedVersion, reason: "Stale review", idempotencyKey: "over-cap",
  })).rejects.toThrow(/fresh review/);
  await expect(f.preview({ ...f.all, selection: { mode: "selected", invoiceIds: [f.invoiceIds[0]] } })).rejects.toThrow(/no longer in this branch, term or currency/);
  const selected = await f.preview({ ...f.all, selection: { mode: "selected", invoiceIds: [f.invoiceIds[1]] } });
  expect(selected).toMatchObject({ status: "ready", targets: [{ invoiceId: f.invoiceIds[1] }], counts: { eligible: 1 } });
});
