import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "../../../_generated/api";
import schema from "../../../schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const ops = internal.functions.academic.directMeloRefundReconciliation;
const record = internal.functions.academic.splitBilling.recordVerifiedMeloDirectPaymentInternal;
const billingPeriodKey = "test-historical-period";
const providerMode = "test" as const;
const target = { kind: "period", billingPeriodKey, providerMode } as const;
const reference = "melo_refund_reconciliation_fixture";

async function fixture({ duplicate = false, drift = false, conflicting = false } = {}) {
  const t = convexTest(schema, modules);
  const now = 1_000;
  const ids = await t.run(async ({ db }) => {
    const schoolId = await db.insert("schools", { name: "School", slug: "school", createdAt: now, updatedAt: now });
    const paymentId = await db.insert("platformSchoolPayments", {
      schoolId, reference, providerMode, billingPeriodKey, provider: "paystack", currency: "NGN",
      amountKobo: 10_000, refundedAmountKobo: drift ? 100 : 102, status: "paid", paidAt: now, createdAt: now, updatedAt: now,
    });
    const settlementId = await db.insert("settlementLedgers", {
      schoolId, transactionRef: reference, providerMode, billingPeriodKey, routingMode: "mode_b_split", grossAmountKobo: 10_000,
      platformFeeKobo: 10_000, paystackFeeKobo: 0, netPayoutKobo: 0, transactionKind: "saas_direct", currency: "NGN",
      status: "settled", clearingCycle: "unavailable", createdAt: now,
    });
    for (let i = 0; i < 102; i++) await db.insert("settlementLegs", {
      schoolId, settlementId, evidenceReference: `evidence-${i}`, kind: "refund", amountMinor: -1, createdAt: now + i,
    });
    if (duplicate) await db.insert("settlementLegs", {
      schoolId, settlementId, evidenceReference: "evidence-101", kind: "refund", amountMinor: conflicting ? -5 : -1, createdAt: now + 200,
    });
    // Manual money and the other gateway mode must not be rewritten by the repair.
    const manualId = await db.insert("platformSchoolPayments", {
      schoolId, provider: "bank_transfer", reference: "manual", providerMode, billingPeriodKey, currency: "NGN",
      amountKobo: 80, status: "paid", paidAt: now, createdAt: now, updatedAt: now,
    });
    await db.insert("platformSchoolPayments", {
      schoolId, provider: "bank_transfer", reference: "other mode", providerMode: "live", billingPeriodKey, currency: "NGN",
      amountKobo: 700, status: "paid", paidAt: now, createdAt: now, updatedAt: now,
    });
    const aggregateId = await db.insert("schoolReceivablesPeriodAggregates", {
      schoolId, billingPeriodKey, providerMode, cadence: "termly", saasFeePerStudentKobo: 5_000,
      autoCollectedSplitsKobo: 17, overcollectedCreditKobo: 1, settledStudentCount: 0, partiallySettledStudentCount: 0,
      convenienceMarginKobo: 0, paystackFeeVarianceKobo: 0, directPaymentsPaidKobo: drift ? 9_970 : 9_978, updatedAt: now,
    });
    return { schoolId, paymentId, settlementId, manualId, aggregateId };
  });
  const read = () => t.run(async ({ db }) => ({
    payment: await db.get(ids.paymentId), manual: await db.get(ids.manualId), aggregate: await db.get(ids.aggregateId),
    legs: await db.query("settlementLegs").withIndex("by_settlementId", (q) => q.eq("settlementId", ids.settlementId)).take(105),
    audits: await db.query("auditEvents").take(5),
  }));
  return { t, ...ids, read };
}

test("deduplicates evidence beyond leg 100 and posts a new dispute against the complete history", async () => {
  const f = await fixture();
  const before = await f.read();
  const args = { platformPaymentId: f.paymentId, schoolId: f.schoolId, reference, providerMode,
    eventType: "refund.processed", financialOutcome: "refunded", amountKobo: 1, receivedAt: 2_000 } as const;
  await f.t.mutation(record, { ...args, eventId: "evidence-101" });
  expect(await f.read()).toEqual(before);
  await f.t.mutation(record, { ...args, eventId: "new-dispute", eventType: "charge.dispute.resolve", financialOutcome: "reversed", amountKobo: 42 });
  const after = await f.read();
  expect(after.legs).toHaveLength(103);
  expect(after.legs.at(-1)).toMatchObject({ kind: "dispute", amountMinor: -42 });
  expect(after.payment).toMatchObject({ status: "paid", refundedAmountKobo: 144 });
  expect(after.aggregate?.directPaymentsPaidKobo).toBe(9_936);
});

test("dry run reports duplicates and both forms of drift; apply preserves evidence and consistently replays", async () => {
  const f = await fixture({ drift: true, duplicate: true });
  const before = await f.read();
  const args = { schoolId: f.schoolId, target };
  const page = await f.t.query(ops.previewDirectMeloRefundReconciliation, { schoolId: f.schoolId, target: { kind: "scan", cursor: null } });
  expect(page.payments).toMatchObject([{ legCount: 103, duplicateLegCount: 1, correction: { refundedKobo: 102 } }]);
  const preview = await f.t.query(ops.previewDirectMeloRefundReconciliation, args);
  expect(preview.aggregate).toMatchObject({ beforeKobo: 9_970, expectedKobo: 9_978 });
  expect(await f.read()).toEqual(before);
  if (!preview.reviewToken) throw new Error("Expected a complete preview");
  const apply = { ...args, reviewToken: preview.reviewToken, idempotencyKey: "refund-fixture-1", confirmation: "APPLY_DIRECT_MELO_REFUND_REPAIR" } as const;
  await expect(f.t.mutation(ops.reconcileDirectMeloRefundEvidence, { ...apply, reviewToken: "a".repeat(64) })).rejects.toThrow("review changed");
  expect(await f.t.mutation(ops.reconcileDirectMeloRefundEvidence, apply)).toEqual({ replayed: false, paymentsCorrected: 1, aggregateCorrected: true });
  const after = await f.read();
  expect(after.payment).toMatchObject({ refundedAmountKobo: 102, status: "paid" });
  expect(after.aggregate).toMatchObject({ directPaymentsPaidKobo: 9_978, autoCollectedSplitsKobo: 17, overcollectedCreditKobo: 1 });
  expect(after.legs).toEqual(before.legs);
  expect(after.manual).toEqual(before.manual);
  expect(after.audits).toMatchObject([{ action: "commercial.direct_melo_refunds", correlationId: apply.idempotencyKey }]);
  expect((await f.t.mutation(ops.reconcileDirectMeloRefundEvidence, apply)).replayed).toBe(true);
  expect(await f.read()).toEqual(after);
  const consistent = await f.t.query(ops.previewDirectMeloRefundReconciliation, args);
  if (!consistent.reviewToken) throw new Error("Expected a complete preview");
  await f.t.mutation(ops.reconcileDirectMeloRefundEvidence, { ...apply, reviewToken: consistent.reviewToken, idempotencyKey: "refund-fixture-2" });
  const noOp = await f.read();
  expect(noOp.payment).toEqual(after.payment);
  expect(noOp.aggregate).toEqual(after.aggregate);
});

test("repairs an incorrect full reversal only when a previous verified payment is known", async () => {
  const f = await fixture({ duplicate: true });
  await f.t.run(({ db }) => db.patch(f.paymentId, { status: "reversed", refundedAmountKobo: 10_000, reversedAt: 2_000 }));
  const args = { schoolId: f.schoolId, target };
  const review = await f.t.query(ops.previewDirectMeloRefundReconciliation, args);
  expect(review.payments).toMatchObject([{ correction: { refundedKobo: 102, status: "paid", reversedAt: null } }]);
  if (!review.reviewToken) throw new Error("Expected a complete preview");
  await f.t.mutation(ops.reconcileDirectMeloRefundEvidence, { ...args, confirmation: "APPLY_DIRECT_MELO_REFUND_REPAIR",
    idempotencyKey: "refund-status-repair", reviewToken: review.reviewToken });
  const after = await f.read();
  expect(after.payment).toMatchObject({ status: "paid", paidAt: 1_000, refundedAmountKobo: 102 });
  expect(after.payment?.reversedAt).toBeUndefined();
  expect(after.aggregate?.updatedAt).toBe(1_000);
  await f.t.run(({ db }) => db.patch(f.paymentId, { status: "reversed", paidAt: undefined, refundedAmountKobo: 10_000 }));
  expect(await f.t.query(ops.previewDirectMeloRefundReconciliation, args)).toMatchObject({ blocked: "unknown_prior_status", reviewToken: null });
});

test("conflicting copies of evidence block automatic correction", async () => {
  const f = await fixture({ duplicate: true, conflicting: true, drift: true });
  const before = await f.read();
  const preview = await f.t.query(ops.previewDirectMeloRefundReconciliation, { schoolId: f.schoolId, target });
  expect(preview).toMatchObject({ blocked: "conflicting_evidence", reviewToken: null });
  expect(await f.read()).toEqual(before);
});
