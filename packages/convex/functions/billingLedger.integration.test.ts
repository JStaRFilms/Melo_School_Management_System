import { convexTest } from "convex-test";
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

async function fixture() {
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
  return { t, ...ids, maker, checker, parent, invoice, ledger };
}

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
    id: issued?.lineItems[0].id, label: "Tuition", amount: 12500, category: "tuition", order: 0,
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

    for (const options of [{ quote: "" }, { requestedAmount: 50 }, { requestedAmount: 100 }]) {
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
