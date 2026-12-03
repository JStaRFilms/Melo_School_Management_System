import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../**/*.ts")).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const finance = api.functions;
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://auth.school.test|${subject}` });

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const times = { createdAt: now, updatedAt: now };
    const schoolId = await ctx.db.insert("schools", { name: "Ledger School", slug: "ledger-school", status: "active", ...times });
    async function addUser(subject: string, role: "admin" | "student" | "parent") {
      return ctx.db.insert("users", { schoolId, ...times, role, name: subject, email: `${subject}@example.test`,
        authId: subject, authTokenIdentifier: identity(subject).tokenIdentifier });
    }
    const adminId = await addUser("maker", "admin");
    await addUser("checker", "admin");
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
    return { schoolId, classId, sessionId, termId, studentIds, invoiceIds, dueDate: dates.endDate };
  });
  const maker = t.withIdentity(identity("maker"));
  const checker = t.withIdentity(identity("checker"));
  const parent = t.withIdentity(identity("parent"));
  const invoice = (id: Id<"studentInvoices">) => t.run(ctx => ctx.db.get("studentInvoices", id));
  const ledger = () => t.run(ctx => ctx.db.query("ledgerEntries").collect());
  return { t, ...ids, maker, checker, parent, invoice, ledger };
}

function gatewayEvent(schoolId: Id<"schools">, reference: string, amountMinor: number, invoiceId?: Id<"studentInvoices">) {
  return { schoolId, provider: "paystack" as const, providerMode: "test" as const, reference, invoiceId, amountMinor,
    currency: "NGN", eventId: `event:${reference}`, eventType: "charge.success", rawBody: "{}", payload: {},
    signatureValid: true, attemptReconciliationSource: "webhook" as const };
}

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

test("a prepaid sponsor receipt can fund multiple siblings; reversing allocations restores credit and leaves receipts unchanged", async () => {
  const f = await fixture();
  const [first, second] = f.invoiceIds;
  const scope = { schoolId: f.schoolId };
  const credit = { ...scope, amountMinor: 15_007, reference: "bulk-bank-ref", reason: "Sponsor deposit", idempotencyKey: "deposit" };
  const sponsorCreditId = await f.maker.mutation(finance.billingCredits.recordSponsorCredit, credit);
  expect(await f.maker.mutation(finance.billingCredits.recordSponsorCredit, credit)).toBe(sponsorCreditId);
  const allocation = { ...scope, sponsorCreditId, targets: [{ invoiceId: first, amountMinor: 10_000 }, { invoiceId: second, amountMinor: 5001 }],
    idempotencyKey: "allocate", reason: "Sponsor named both students" };
  const [firstEntry, secondEntry] = await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, allocation);
  expect(await f.maker.mutation(finance.billingCredits.allocateSponsorCredit, allocation)).toEqual([firstEntry, secondEntry]);
  expect(await f.invoice(second)).toMatchObject({ amountPaid: 50.01, balanceDue: 49.99, collectionFundingMinor: { sponsor: 5001 } });
  const before = await f.t.run(ctx => ctx.db.query("billingPayments").collect());
  const reversal = { ...scope, entryId: secondEntry, idempotencyKey: "reverse", reason: "Sponsor corrected its allocation" };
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
});

test("maker-checker rejects self-approval and stale invoice versions, then posts an approved waiver once", async () => {
  const f = await fixture();
  const scope = { schoolId: f.schoolId };
  const [invoiceId] = f.invoiceIds;
  const relief = { kind: "waiver" as const, target: { invoiceId, amountMinor: 2000 } };
  const request = { ...scope, relief, reason: "Approved financial assistance", idempotencyKey: "waiver-stale" };
  const staleId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, request);
  const decision = { ...scope, approvalRequestId: staleId, decision: "approved" as const, idempotencyKey: "approve" };
  await expect(f.maker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/different person/);
  await f.maker.mutation(finance.billing.recordManualPayment, { invoiceId, reference: "cash-proof", amountReceived: 5, paymentMethod: "cash" });
  await expect(f.checker.mutation(finance.billingApprovals.decideReliefApproval, decision)).rejects.toThrow(/Invoice details changed/);
  expect(await f.t.run(ctx => ctx.db.get("approvalRequests", staleId))).not.toHaveProperty("decision");
  const approvalRequestId = await f.maker.mutation(finance.billingApprovals.requestReliefApproval, { ...request, idempotencyKey: "waiver-fresh" });
  const approved = await f.checker.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, approvalRequestId });
  expect(await f.checker.mutation(finance.billingApprovals.decideReliefApproval, { ...decision, approvalRequestId })).toEqual(approved);
  expect(await f.invoice(invoiceId)).toMatchObject({ amountPaid: 5, waiverAmount: 20, totalAmount: 80, balanceDue: 75 });
  expect((await f.ledger()).filter(entry => entry.kind === "waiver")).toHaveLength(1);
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: f.studentIds[0] });
  expect(portal.invoices[0]).toMatchObject({ waiverAmount: 20, amountPaid: 5, balanceDue: 75 });
});

test("ad-hoc itemized billing and sibling previews are read-only until posting; collections match the parent balance", async () => {
  const f = await fixture();
  const { schoolId, classId, sessionId, termId, dueDate, studentIds } = f;
  const bill = { schoolId, classId, sessionId, termId, dueDate, studentIds, name: "School trip",
    lineItems: [{ label: "Transport", amountMinor: 801, category: "transport" as const }, { label: "Admission", amountMinor: 204, category: "activity" as const }] };
  expect(await f.maker.query(finance.billingClassBills.previewAdHocClassBill, bill)).toMatchObject({ count: 2, conflictCount: 0, totalMinor: 2010 });
  expect(await f.maker.query(finance.billingApprovals.previewSiblingDiscountBatch, { schoolId,
    targets: f.invoiceIds.map(invoiceId => ({ invoiceId, amountMinor: 95 })) })).toMatchObject({ count: 2, conflictCount: 0 });
  expect(await f.ledger()).toEqual([]);
  const request = { ...bill, idempotencyKey: "trip" };
  const entryIds = await f.maker.mutation(finance.billingClassBills.issueAdHocClassBill, request);
  expect(await f.maker.mutation(finance.billingClassBills.issueAdHocClassBill, request)).toEqual(entryIds);
  const invoices = await f.t.run(ctx => ctx.db.query("studentInvoices").collect());
  const adhoc = invoices.filter(invoice => invoice.origin === "adhoc");
  expect(adhoc).toHaveLength(2);
  expect(adhoc[0]).toMatchObject({ balanceDue: 10.05, lineItems: [{ amount: 8.01 }, { amount: 2.04 }] });
  expect(adhoc[0]).not.toHaveProperty("feePlanId");
  const portal = await f.parent.query(finance.portal.getBillingData, { studentId: studentIds[0] });
  const collections = await f.maker.query(finance.billingCollections.getCollectionsOverview, { schoolId, classId, sessionId, termId, currency: "NGN" });
  expect(collections.totals).toMatchObject({ expectedMinor: 22010, collectedMinor: 0, unpaidMinor: 22010 });
  expect(collections.students.find(row => row.studentId === studentIds[0])).toMatchObject({ status: "unpaid", unpaidMinor: 11005 });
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
  const [transfer] = await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId });
  const match = { schoolId: f.schoolId, invoiceId, transferId: transfer._id, idempotencyKey: "match-once", reason: "Matched the bank receipt" };
  const paymentId = await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match);
  expect(await f.maker.mutation(finance.billingReconciliation.matchUnmatchedTransfer, match)).toBe(paymentId);
  expect((await record()).payment?._id).toBe(paymentId);
  expect(await f.maker.query(finance.billingReconciliation.listUnmatchedTransfers, { schoolId: f.schoolId })).toEqual([]);
  expect(await f.invoice(invoiceId)).toMatchObject({ balanceDue: 67.9, amountPaid: 32.1 });
});
